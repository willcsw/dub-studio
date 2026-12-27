import Foundation
import Observation

/// Who is signed in, and the token's lifecycle (sign in, refresh, sign out, 401).
@Observable @MainActor
public final class SessionStore {
    public enum State: Equatable, Sendable {
        case signedOut
        case signedIn(Me)
    }

    /// Renew when fewer than this many seconds remain (Global Constraints: 7 days).
    public static let refreshWindow: TimeInterval = 7 * 86_400
    static let meKey = "me"

    public private(set) var state: State = .signedOut
    /// Shown on the sign-in screen after a 401 ended the session. The UI may clear it.
    public var sessionEndedMessage: String?
    /// A token exists (or may exist) but `restore()` couldn't confirm who it belongs to
    /// (offline with nothing cached, or the Keychain was unreadable). The UI shows Retry,
    /// not the sign-in screen.
    public private(set) var needsRetry = false

    @ObservationIgnored public let tokens: any TokenStore
    @ObservationIgnored public let cache: Cache
    @ObservationIgnored public private(set) var api: (any DubAPI)?
    @ObservationIgnored private let now: @Sendable () -> Date
    /// Pending uploads, reset on sign-out (set by the app).
    @ObservationIgnored public var uploads: UploadCoordinator?
    /// Exports and downloads (`APIClient.tempFile`), deleted on sign-out.
    @ObservationIgnored public var tempFilesDirectory: URL = APIClient.tempFilesDirectory

    public init(tokens: any TokenStore, cache: Cache, now: @escaping @Sendable () -> Date = { Date() }) {
        self.tokens = tokens
        self.cache = cache
        self.now = now
    }

    /// Build the app's `APIClient`: token from `tokens`, 401s routed to `handleUnauthorized`.
    @discardableResult
    public func connect(base: URL, session: URLSession = APIClient.makeSession(),
                        retryDelay: Duration = .milliseconds(500)) -> APIClient {
        let tokens = self.tokens
        let client = APIClient(
            base: base,
            session: session,
            token: { tokens.get() },
            onUnauthorized: { [weak self] used in await self?.handleUnauthorized(tokenUsed: used) },
            retryDelay: retryDelay
        )
        api = client
        return client
    }

    /// Use another `DubAPI` (fakes in previews / view-model tests).
    public func use(api: any DubAPI) { self.api = api }

    public var token: String? { tokens.get() }

    /// At launch: signed in from the cached `me` if a token exists, then refresh `me` and the token.
    public func restore() async {
        // `needsRetry` keeps its value until this resolves, so a Retry in flight never
        // flashes the sign-in screen.
        needsRetry = await resolveRestore()
    }

    /// Returns whether the UI should offer Retry.
    private func resolveRestore() async -> Bool {
        switch tokens.lookup() {
        case .none:
            state = .signedOut
            return false
        case .unavailable:
            state = .signedOut
            return true   // maybe not yet unlocked: keep the token, try again later
        case .found:
            break
        }
        if let (me, _) = await cache.load(Me.self, key: Self.meKey) { state = .signedIn(me) }
        guard let api else { return false }
        let generation = await cache.generation
        do {
            let me = try await api.me()
            guard tokens.get() != nil else { return false }   // signed out meanwhile
            state = .signedIn(me)
            await cache.save(me, key: Self.meKey, generation: generation)
        } catch {
            // 401 already signed out via handleUnauthorized. Otherwise keep any cached state;
            // with none, offer Retry rather than the sign-in screen.
            return state == .signedOut && tokens.get() != nil
        }
        await refreshIfNeeded()
        return false
    }

    /// Store the token from `verify` (or `-uiTestToken`) and load who it belongs to.
    public func signIn(token: String) async throws {
        guard let api else { throw APIError.server(status: 0, message: "Not connected.") }
        try tokens.set(token)
        let generation = await cache.generation
        do {
            let me = try await api.me()
            state = .signedIn(me)
            sessionEndedMessage = nil
            needsRetry = false
            await cache.save(me, key: Self.meKey, generation: generation)
        } catch {
            if tokens.get() == token { tokens.delete() }
            // A 401 here is "sign-in failed", not "your session ended": the sign-in screen
            // reports the error itself.
            if case APIError.unauthorized = error { sessionEndedMessage = nil }
            throw error
        }
    }

    /// Forget the token, every cached answer, pending uploads (and their copies) and exported files.
    /// Also the end of account deletion.
    public func signOut(message: String? = nil) async {
        tokens.delete()
        uploads?.reset()
        try? FileManager.default.removeItem(at: tempFilesDirectory)
        await cache.clear()
        state = .signedOut
        sessionEndedMessage = message
    }

    /// Renew the token via `POST /api/auth/refresh` when under 7 days remain.
    /// Failures are ignored (a 401 signs out through `handleUnauthorized`).
    public func refreshIfNeeded() async {
        guard let current = tokens.get(), let exp = Self.expiry(of: current), let api else { return }
        guard exp.timeIntervalSince(now()) < Self.refreshWindow else { return }
        guard let fresh = try? await api.refresh() else { return }
        // Only replace the token we refreshed (not one from a sign-in that raced us).
        if tokens.get() == current { try? tokens.set(fresh) }
    }

    /// A request got 401 with `tokenUsed`. Sign out only if that is still our token,
    /// so a stale request finishing after a new sign-in doesn't end the new session.
    public func handleUnauthorized(tokenUsed: String) async {
        guard let current = tokens.get(), current == tokenUsed else { return }
        await signOut(message: APIError.sessionEndedMessage)
    }

    /// `exp` from the token payload (base64url JSON before the "."), in **milliseconds** since 1970.
    public nonisolated static func expiry(of token: String) -> Date? {
        guard let payload = token.split(separator: ".", omittingEmptySubsequences: false).first else { return nil }
        var b64 = payload.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        guard let data = Data(base64Encoded: b64),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let ms = (obj["exp"] as? NSNumber)?.doubleValue else { return nil }
        return Date(timeIntervalSince1970: ms / 1000)
    }
}
