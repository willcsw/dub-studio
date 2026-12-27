import Foundation
import Observation

/// Email → "Send code" → 6-digit code → token. Server errors are shown verbatim.
@Observable @MainActor
public final class SignInModel {
    public enum Step: Equatable, Sendable { case email, code }

    public var email = ""
    public var code = "" {
        didSet {
            let clean = String(code.filter(\.isASCII).filter(\.isNumber).prefix(Self.codeLength))
            if clean != code { code = clean }
        }
    }
    public private(set) var step: Step = .email
    public private(set) var isBusy = false
    public private(set) var errorMessage: String?
    public private(set) var notice: String?

    public static let codeLength = 6

    @ObservationIgnored private let api: any DubAPI
    @ObservationIgnored private let signIn: (String) async throws -> Void

    /// `signIn` receives the token from `verify` (the app passes `SessionStore.signIn(token:)`).
    public init(api: any DubAPI, signIn: @escaping (String) async throws -> Void) {
        self.api = api
        self.signIn = signIn
    }

    private var trimmedEmail: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }
    public var canSendCode: Bool { !trimmedEmail.isEmpty && !isBusy }

    public func sendCode() async {
        guard canSendCode else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }
        do {
            try await api.startSignIn(email: trimmedEmail)
            code = ""
            notice = String(localized: "Check your email for a 6-digit code")
            step = .code
        } catch {
            errorMessage = Self.message(for: error)
        }
    }

    /// Called whenever `code` changes: verifies once it has 6 digits.
    public func submitIfComplete() async {
        guard code.count == Self.codeLength, !isBusy else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }
        do {
            let token = try await api.verify(email: trimmedEmail, code: code)
            try await signIn(token)
        } catch {
            errorMessage = Self.message(for: error)
            code = ""
        }
    }

    /// Back to the email step to use another address.
    public func changeEmail() {
        step = .email
        code = ""
        errorMessage = nil
        notice = nil
    }

    static func message(for error: Error) -> String {
        if case APIError.unauthorized = error {
            return String(localized: "Couldn't sign in. Please try again.")
        }
        return (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}
