/// A registration (an observer token, a notification observer…) that is created on demand,
/// can be released, and is created again on the next `ensure()`.
///
/// The job page's player uses it for its periodic time observer and its audio-session
/// interruption observer, so tearing the player down is reversible: a player that was torn
/// down while its view's state survived starts observing again on the next play.
@MainActor
public final class Registration<Token> {
    private let make: () -> Token
    private let release: (Token) -> Void
    private var token: Token?

    public init(make: @escaping () -> Token, release: @escaping (Token) -> Void) {
        self.make = make
        self.release = release
    }

    public var isActive: Bool { token != nil }

    /// Register unless already registered.
    public func ensure() {
        if token == nil { token = make() }
    }

    /// Unregister (no-op when not registered).
    public func cancel() {
        if let token { release(token) }
        token = nil
    }
}
