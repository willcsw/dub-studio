import Foundation
import os
@testable import DubStudioKit

/// What the stub saw for one request.
struct RecordedRequest: Sendable {
    var method: String
    var url: URL
    var headers: [String: String]
    var body: Data?
    var timeout: TimeInterval

    var path: String { url.path }
    var query: [String: String] {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
    }
    var jsonBody: [String: JSONValue]? {
        guard let body, case .object(let o)? = try? JSONDecoder().decode(JSONValue.self, from: body) else { return nil }
        return o
    }
    func header(_ name: String) -> String? {
        headers.first { $0.key.caseInsensitiveCompare(name) == .orderedSame }?.value
    }
}

enum StubReply: Sendable {
    case response(status: Int, body: Data, headers: [String: String])
    case failure(URLError.Code)

    static func json(_ status: Int, _ body: String) -> StubReply {
        .response(status: status, body: Data(body.utf8), headers: ["Content-Type": "application/json"])
    }
}

/// One test's stub. Requests carry `X-Stub-Id`, looked up in a lock-protected
/// registry (no mutable statics), so serialized suites never see each other's replies.
final class Stub: Sendable {
    typealias Handler = @Sendable (RecordedRequest, Int) -> StubReply

    let id = UUID().uuidString
    private let handler: Handler
    private let recorded = OSAllocatedUnfairLock<[RecordedRequest]>(initialState: [])

    init(_ handler: @escaping Handler) {
        self.handler = handler
        StubRegistry.register(self)
    }

    deinit { StubRegistry.unregister(id) }

    var requests: [RecordedRequest] { recorded.withLock { $0 } }

    /// A URLSession built on the app's own configuration, routed to this stub.
    var session: URLSession {
        let config = APIClient.makeConfiguration()
        config.protocolClasses = [StubProtocol.self]
        config.httpAdditionalHeaders = [StubProtocol.header: id]
        return URLSession(configuration: config)
    }

    fileprivate func handle(_ r: RecordedRequest) -> StubReply {
        let n = recorded.withLock { list -> Int in
            list.append(r)
            return list.count - 1
        }
        return handler(r, n)
    }
}

enum StubRegistry {
    private static let stubs = OSAllocatedUnfairLock<[String: Stub]>(initialState: [:])
    static func register(_ s: Stub) { stubs.withLock { $0[s.id] = s } }
    static func unregister(_ id: String) { stubs.withLock { _ = $0.removeValue(forKey: id) } }
    static func get(_ id: String) -> Stub? { stubs.withLock { $0[id] } }
}

final class StubProtocol: URLProtocol, @unchecked Sendable {
    static let header = "X-Stub-Id"

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let id = request.value(forHTTPHeaderField: Self.header), let stub = StubRegistry.get(id) else {
            client?.urlProtocol(self, didFailWithError: URLError(.unsupportedURL))
            return
        }
        let rec = RecordedRequest(
            method: request.httpMethod ?? "GET",
            url: request.url!,
            headers: request.allHTTPHeaderFields ?? [:],
            body: request.httpBody ?? Self.read(request.httpBodyStream),
            timeout: request.timeoutInterval
        )
        switch stub.handle(rec) {
        case .failure(let code):
            client?.urlProtocol(self, didFailWithError: URLError(code))
        case .response(let status, let body, let headers):
            let resp = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
            client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: body)
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    override func stopLoading() {}

    private static func read(_ stream: InputStream?) -> Data? {
        guard let stream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buf = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let n = stream.read(&buf, maxLength: buf.count)
            if n <= 0 { break }
            data.append(buf, count: n)
        }
        return data
    }
}

/// Counts calls from `onUnauthorized`.
actor CallLog {
    private(set) var calls: [String] = []
    func add(_ s: String) { calls.append(s) }
}

let testBase = URL(string: "https://api.test")!

func makeClient(_ stub: Stub, token: String? = "tok", log: CallLog? = nil) -> APIClient {
    APIClient(
        base: testBase,
        session: stub.session,
        token: { token },
        onUnauthorized: { used in await log?.add(used) },
        retryDelay: .zero
    )
}

let meJSON = #"{"me":{"memberId":"m1","email":"a@b.test","name":"Ann","role":"member"}}"#

func capture<T: Sendable>(_ f: @Sendable () async throws -> T) async -> Result<T, Error> {
    do { return .success(try await f()) } catch { return .failure(error) }
}
