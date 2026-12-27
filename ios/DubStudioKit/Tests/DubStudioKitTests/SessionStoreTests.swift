import Foundation
import Testing
@testable import DubStudioKit

func tempCache() -> Cache {
    Cache(directory: FileManager.default.temporaryDirectory.appendingPathComponent("cache-\(UUID().uuidString)"))
}

@MainActor
func makeStore(_ stub: Stub, token: String? = nil, now: Date = Date()) -> (SessionStore, MemoryTokenStore, Cache) {
    let tokens = MemoryTokenStore(token)
    let cache = tempCache()
    let store = SessionStore(tokens: tokens, cache: cache, now: { now })
    store.connect(base: testBase, session: stub.session, retryDelay: .zero)
    return (store, tokens, cache)
}

@Suite(.serialized) @MainActor struct SessionStoreTests {
    @Test func signInFetchesMe() async throws {
        let stub = Stub { _, _ in .json(200, meJSON) }
        let (store, tokens, _) = makeStore(stub)
        try await store.signIn(token: "new")
        #expect(store.state == .signedIn(Me(memberId: "m1", email: "a@b.test", name: "Ann", role: "member")))
        #expect(tokens.get() == "new")
        #expect(stub.requests[0].header("Authorization") == "Bearer new")
    }

    @Test func staleUnauthorizedDoesNotSignOut() async throws {
        let stub = Stub { _, _ in .json(200, meJSON) }
        let (store, tokens, _) = makeStore(stub, token: "old")
        try await store.signIn(token: "new")
        await store.handleUnauthorized(tokenUsed: "old")
        #expect(store.state != .signedOut)
        #expect(tokens.get() == "new")
        #expect(store.sessionEndedMessage == nil)
    }

    @Test func currentUnauthorizedSignsOutWithMessage() async throws {
        let stub = Stub { _, _ in .json(200, meJSON) }
        let (store, tokens, _) = makeStore(stub)
        try await store.signIn(token: "new")
        await store.handleUnauthorized(tokenUsed: "new")
        #expect(store.state == .signedOut)
        #expect(tokens.get() == nil)
        #expect(store.sessionEndedMessage == "Your session ended. Please sign in again.")
    }

    /// Review Focus 2: the session ends while the app is open.
    @Test func concurrent401sSignOutOnce() async throws {
        let stub = Stub { r, _ in r.path == "/api/me" ? .json(200, meJSON) : .json(401, #"{"error":"Not signed in"}"#) }
        let (store, tokens, _) = makeStore(stub)
        try await store.signIn(token: "tok")
        let api = try #require(store.api)
        async let a = capture { try await api.jobs() }
        async let b = capture { try await api.comments(jobId: "j1") }
        _ = await (a, b)
        #expect(store.state == .signedOut)
        #expect(tokens.get() == nil)
        #expect(store.sessionEndedMessage == "Your session ended. Please sign in again.")
    }

    @Test func realTokenFixtureExpiryIsMilliseconds() {
        let exp = SessionStore.expiry(of: TokenFixture.real)
        #expect(exp == Date(timeIntervalSince1970: TokenFixture.realExpMs / 1000))
        let year = Calendar(identifier: .gregorian).component(.year, from: exp!)
        #expect(year == 2027)
        #expect(SessionStore.expiry(of: "garbage") == nil)
    }

    @Test func refreshesWhenSixDaysRemain() async throws {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let old = TokenFixture.make(exp: now.addingTimeInterval(6 * 86_400))
        let stub = Stub { _, _ in .json(200, #"{"token":"fresh"}"#) }
        let (store, tokens, _) = makeStore(stub, token: old, now: now)
        await store.refreshIfNeeded()
        #expect(stub.requests.count == 1)
        #expect(stub.requests[0].method == "POST" && stub.requests[0].path == "/api/auth/refresh")
        #expect(stub.requests[0].header("Authorization") == "Bearer \(old)")
        #expect(tokens.get() == "fresh")
    }

    @Test func doesNotRefreshAtEightDays() async throws {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let old = TokenFixture.make(exp: now.addingTimeInterval(8 * 86_400))
        let stub = Stub { _, _ in .json(200, #"{"token":"fresh"}"#) }
        let (store, tokens, _) = makeStore(stub, token: old, now: now)
        await store.refreshIfNeeded()
        #expect(stub.requests.isEmpty)
        #expect(tokens.get() == old)
    }

    @Test func signOutClearsTokenAndCache() async throws {
        let stub = Stub { _, _ in .json(200, meJSON) }
        let (store, tokens, cache) = makeStore(stub)
        try await store.signIn(token: "tok")
        await cache.save(["a", "b"], key: "jobs")
        await store.signOut(message: nil)
        #expect(tokens.get() == nil)
        #expect(await cache.load([String].self, key: "jobs") == nil)
        #expect(await cache.load(Me.self, key: "me") == nil)
        #expect(store.state == .signedOut)
        #expect(store.sessionEndedMessage == nil)
    }

    @Test func restoreUsesCachedMeThenRefreshesIt() async throws {
        let stub = Stub { _, _ in .json(200, meJSON) }
        let tokens = MemoryTokenStore("tok")
        let cache = tempCache()
        await cache.save(Me(memberId: "m1", email: "a@b.test", name: "Old name", role: "member"), key: "me")
        let store = SessionStore(tokens: tokens, cache: cache)
        store.connect(base: testBase, session: stub.session, retryDelay: .zero)
        await store.restore()
        #expect(store.state == .signedIn(Me(memberId: "m1", email: "a@b.test", name: "Ann", role: "member")))
    }

    @Test func restoreWithoutTokenIsSignedOut() async throws {
        let stub = Stub { _, _ in .json(200, meJSON) }
        let (store, _, _) = makeStore(stub)
        await store.restore()
        #expect(store.state == .signedOut)
        #expect(stub.requests.isEmpty)
    }
}

@Suite struct CacheTests {
    @Test func roundTrip() async throws {
        let cache = tempCache()
        let before = Date()
        let me = Me(memberId: "m1", email: nil, name: "Ann", role: "admin")
        await cache.save(me, key: "jobs/j1 detail")
        let got = try #require(await cache.load(Me.self, key: "jobs/j1 detail"))
        #expect(got.0 == me)
        #expect(got.savedAt >= before.addingTimeInterval(-1))
        #expect(await cache.load(Me.self, key: "other") == nil)
        await cache.clear()
        #expect(await cache.load(Me.self, key: "jobs/j1 detail") == nil)
    }

    @Test func defaultDirectoryIsInCaches() async {
        let dir = await Cache().directory
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        #expect(dir.path.hasPrefix(caches.path))
    }

    @Test func memoryTokenStore() throws {
        let s = MemoryTokenStore()
        #expect(s.get() == nil)
        try s.set("a")
        #expect(s.get() == "a")
        s.delete()
        #expect(s.get() == nil)
    }
}
