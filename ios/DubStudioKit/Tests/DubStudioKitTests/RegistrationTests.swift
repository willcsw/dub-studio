import Testing
@testable import DubStudioKit

@MainActor
@Suite struct RegistrationTests {
    final class Counter { var made = 0; var released: [Int] = [] }

    func make(_ c: Counter) -> Registration<Int> {
        Registration(make: { c.made += 1; return c.made }, release: { c.released.append($0) })
    }

    @Test func ensureRegistersOnce() {
        let c = Counter()
        let r = make(c)
        #expect(!r.isActive)
        r.ensure()
        r.ensure()
        #expect(r.isActive)
        #expect(c.made == 1)
    }

    /// Mirrors Player: load → tearDown → load must observe again.
    @Test func cancelIsReversible() {
        let c = Counter()
        let r = make(c)
        r.ensure()
        r.cancel()
        #expect(!r.isActive)
        #expect(c.released == [1])
        r.ensure()
        #expect(r.isActive)
        #expect(c.made == 2)
        r.cancel()
        r.cancel()
        #expect(c.released == [1, 2])
    }
}
