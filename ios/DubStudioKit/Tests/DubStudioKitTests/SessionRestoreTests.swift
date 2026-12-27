import Foundation
import Testing
@testable import DubStudioKit

/// A token store whose Keychain read fails (device locked before first unlock).
final class LockedTokenStore: TokenStore {
    nonisolated(unsafe) var deleted = false
    func get() -> String? { nil }
    func lookup() -> TokenLookup { .unavailable }
    func set(_ token: String) throws {}
    func delete() { deleted = true }
}

@Suite(.serialized) @MainActor struct SessionRestoreTests {
    @Test func signInWith401DoesNotLeaveSessionEndedMessage() async throws {
        let stub = Stub { _, _ in .json(401, #"{"error":"Not signed in"}"#) }
        let (store, tokens, _) = makeStore(stub)
        await #expect(throws: APIError.unauthorized) { try await store.signIn(token: "bad") }
        #expect(store.sessionEndedMessage == nil)
        #expect(tokens.get() == nil)
        #expect(store.state == .signedOut)
    }

    @Test func offlineWithTokenButNoCacheNeedsRetry() async throws {
        let stub = Stub { _, _ in .failure(.notConnectedToInternet) }
        let (store, tokens, _) = makeStore(stub, token: "tok")
        await store.restore()
        #expect(store.needsRetry)
        #expect(store.state == .signedOut)
        #expect(tokens.get() == "tok")
    }

    @Test func retryRecoversWhenOnline() async throws {
        let online = OnlineFlag()
        let stub = Stub { _, _ in online.value ? .json(200, meJSON) : .failure(.notConnectedToInternet) }
        let (store, _, _) = makeStore(stub, token: "tok")
        await store.restore()
        #expect(store.needsRetry)
        online.value = true
        await store.restore()
        #expect(!store.needsRetry)
        #expect(store.state == .signedIn(Me(memberId: "m1", email: "a@b.test", name: "Ann", role: "member")))
    }

    /// A Retry in flight must not look like "signed out, no retry" (that flashes the sign-in screen).
    @Test func needsRetryStaysSetWhileRetryIsInFlight() async throws {
        let online = OnlineFlag()
        let stub = Stub { _, _ in online.value ? .json(200, meJSON) : .failure(.notConnectedToInternet) }
        let (store, _, _) = makeStore(stub, token: "tok")
        await store.restore()
        #expect(store.needsRetry)
        online.value = true
        let task = Task { await store.restore() }
        await Task.yield()
        #expect(store.needsRetry || store.state != .signedOut)
        await task.value
        #expect(!store.needsRetry)
        #expect(store.state != .signedOut)
    }

    @Test func offlineWithCachedMeStaysSignedIn() async throws {
        let stub = Stub { _, _ in .failure(.notConnectedToInternet) }
        let tokens = MemoryTokenStore("tok")
        let cache = tempCache()
        await cache.save(Me(memberId: "m1", email: "a@b.test", name: "Ann", role: "member"), key: "me")
        let store = SessionStore(tokens: tokens, cache: cache)
        store.connect(base: testBase, session: stub.session, retryDelay: .zero)
        await store.restore()
        #expect(!store.needsRetry)
        #expect(store.state != .signedOut)
    }

    @Test func keychainUnavailableKeepsTokenAndAsksToRetry() async throws {
        let locked = LockedTokenStore()
        let store = SessionStore(tokens: locked, cache: tempCache())
        await store.restore()
        #expect(store.needsRetry)
        #expect(!locked.deleted)
        #expect(store.state == .signedOut)
    }
}

final class OnlineFlag: @unchecked Sendable { nonisolated(unsafe) var value = false }
