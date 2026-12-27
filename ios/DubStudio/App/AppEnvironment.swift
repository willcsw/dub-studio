import Foundation
import DubStudioKit

/// The app's long-lived objects, built once at launch.
@MainActor
final class AppEnvironment {
    static let productionBase = URL(string: "https://dub-studio-zeta.vercel.app")!

    let base: URL
    let session: SessionStore
    /// The app's API client (the one `session` routes 401s for).
    let api: any DubAPI
    /// Background uploads (survive the app being suspended or killed).
    let uploads: UploadCoordinator

    init() {
        var base = Self.productionBase
        #if DEBUG
        if let override = UserDefaults.standard.string(forKey: "apiBase"), let url = URL(string: override) {
            base = url
        }
        #endif
        self.base = base
        session = SessionStore(tokens: KeychainTokenStore(), cache: Cache())
        api = session.connect(base: base)
        // Wire the background session at launch so its pending events reach the coordinator.
        uploads = UploadCoordinator(api: api, transport: Uploader.shared)
        session.uploads = uploads
        Uploader.shared.coordinator = uploads
        Uploader.shared.activate()
    }

    /// Launch work: restore the session. In Debug, `-uiTestToken <t>` signs in directly and
    /// `-uiTestSignedOut YES` starts signed out (UI tests).
    func start() async {
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "uiTestSignedOut") {
            await session.signOut()
            return
        }
        if let token = UserDefaults.standard.string(forKey: "uiTestToken"), !token.isEmpty {
            try? await session.signIn(token: token)
            return
        }
        #endif
        await session.restore()
    }

    var appVersion: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0" }
    var buildNumber: String { Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0" }
}
