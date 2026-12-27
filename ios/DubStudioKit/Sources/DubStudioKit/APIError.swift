import Foundation

/// Every failure the API client reports.
public enum APIError: Error, Equatable, Sendable {
    /// A non-2xx answer (other than 401). `message` is the server's `error` text,
    /// shown to the user verbatim, or "Something went wrong (<status>)."
    case server(status: Int, message: String)
    /// 401: the session ended. The client has already told `onUnauthorized`.
    case unauthorized
    /// No connection (or it dropped / timed out).
    case offline
    /// The server answered 2xx but the body wasn't what we expected.
    case decoding

    public static let sessionEndedMessage = "Your session ended. Please sign in again."

    static func genericMessage(_ status: Int) -> String { "Something went wrong (\(status))." }

    /// Build `.server` from an error body like `{"error": "..."}`.
    static func server(status: Int, body: Data) -> APIError {
        struct Body: Decodable { var error: String }
        let text = (try? JSONDecoder().decode(Body.self, from: body))?.error
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return .server(status: status, message: text?.isEmpty == false ? text! : genericMessage(status))
    }
}

extension APIError: LocalizedError {
    public var errorDescription: String? {
        switch self {
        case .server(_, let message): message
        case .unauthorized: Self.sessionEndedMessage
        case .offline: "You're offline. Check your connection and try again."
        case .decoding: "Something went wrong reading the server's answer."
        }
    }
}
