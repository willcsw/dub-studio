import Foundation

// MARK: - Response types not covered by Models.swift

/// `GET /api/jobs/:id` → `{ job, steps, segments }`.
public struct JobDetail: Codable, Sendable, Hashable {
    public var job: Job
    public var steps: [Step]
    public var segments: [Segment]

    /// The step the web's Continue button resumes: the first step not done, else "assemble".
    public static func continueStep(_ steps: [Step]) -> String {
        steps.sorted { $0.position < $1.position }.first { $0.status != "done" }?.step ?? "assemble"
    }
}

/// One episode from `POST /api/jobs/link/resolve` (src/lib/podcast.ts `Episode`).
public struct Episode: Codable, Sendable, Hashable {
    public var title: String
    public var audioUrl: String
    public var durationS: Double?
    public var sizeBytes: Int?
    public var published: String?

    public init(title: String, audioUrl: String, durationS: Double?, sizeBytes: Int?, published: String?) {
        self.title = title; self.audioUrl = audioUrl; self.durationS = durationS
        self.sizeBytes = sizeBytes; self.published = published
    }
}

/// `POST /api/jobs/link/resolve` → `{ show, episodes }`.
public struct ResolvedLink: Codable, Sendable, Hashable {
    public var show: String?
    public var episodes: [Episode]

    public init(show: String?, episodes: [Episode]) { self.show = show; self.episodes = episodes }
}

/// Which audio `GET /api/jobs/:id/audio` signs: `?kind=original|output` or `?line=<idx>`.
public enum AudioSource: Sendable, Hashable {
    case original
    case output
    case line(Int)
}

public enum ExportFormat: String, Sendable, CaseIterable { case srt, txt, json }

public enum ThreadStatus: String, Sendable, Codable { case open, resolved }

// MARK: - API surface

public protocol DubAPI: Sendable {
    // Auth
    func startSignIn(email: String) async throws
    func verify(email: String, code: String) async throws -> String
    func me() async throws -> Me
    func config() async throws -> AppConfig
    func refresh() async throws -> String
    func deleteAccount() async throws

    // Jobs
    func jobs() async throws -> [JobSummary]
    func job(id: String) async throws -> JobDetail
    func createUploadJob(title: String, fileName: String, contentType: String, size: Int, durationS: Double?,
                         sourceLang: String, targetLang: String) async throws -> (id: String, uploadURL: URL)
    func startJob(id: String) async throws
    func resolveLink(url: String) async throws -> ResolvedLink
    func createLinkJob(audioUrl: String, title: String, durationS: Double?,
                       sourceLang: String, targetLang: String) async throws -> String
    func deleteJob(id: String) async throws
    /// `{step, mode:"retry"}`: continue a failed step.
    func retry(id: String, step: String) async throws
    /// `{step, mode:"redo"}`: rerun a step from scratch.
    func redo(id: String, step: String) async throws
    /// The web's Continue: `mode:"retry"` on `JobDetail.continueStep(steps)`.
    func continueJob(id: String, step: String) async throws

    // Lines and audio
    @discardableResult
    func saveLine(jobId: String, segmentId: String, text: String) async throws -> Segment
    func audioURL(jobId: String, source: AudioSource, download: Bool) async throws -> (url: URL, expiresAt: Date)
    /// The finished dub, downloaded (signed URL, no auth) to a temp file.
    func downloadDub(jobId: String) async throws -> URL
    /// A transcript export, written to a temp file.
    func export(jobId: String, format: ExportFormat, lang: Side) async throws -> URL

    // Comments
    func comments(jobId: String) async throws -> [ThreadDTO]
    @discardableResult
    func createThread(jobId: String, side: Side, anchor: Anchor, quote: String, body: String) async throws -> String
    @discardableResult
    func reply(threadId: String, body: String) async throws -> String
    func editComment(commentId: String, body: String) async throws
    func deleteComment(commentId: String) async throws
    func setStatus(threadId: String, status: ThreadStatus) async throws
    func markRead(threadId: String) async throws
    /// Ask PodBridge AI about a selection: starts a thread with the question; the answer follows as a comment.
    @discardableResult
    func askAI(jobId: String, side: Side, anchor: Anchor, quote: String, question: String) async throws -> String
    /// Ask again in a thread: a follow-up `question`, or nil to retry the last one.
    func askAIAgain(threadId: String, question: String?) async throws
    func members() async throws -> [Member]
}

// MARK: - Client

/// Talks to the Next.js backend with `Authorization: Bearer <token>`. Never uses cookies.
public actor APIClient: DubAPI {
    private let base: URL
    private let session: URLSession
    private let token: @Sendable () async -> String?
    private let onUnauthorized: @Sendable (_ tokenUsed: String) async -> Void
    private let retryDelay: Duration
    /// Tokens already reported to `onUnauthorized`, so N concurrent 401s report once.
    private var reported: Set<String> = []

    public init(base: URL,
                session: URLSession,
                token: @escaping @Sendable () async -> String?,
                onUnauthorized: @escaping @Sendable (_ tokenUsed: String) async -> Void,
                retryDelay: Duration = .milliseconds(500)) {
        self.base = base
        self.session = session
        self.token = token
        self.onUnauthorized = onUnauthorized
        self.retryDelay = retryDelay
    }

    /// Ephemeral, no cookie storage, no cookies sent or stored, no HTTP cache.
    public static func makeConfiguration() -> URLSessionConfiguration {
        let c = URLSessionConfiguration.ephemeral
        c.httpCookieStorage = nil
        c.httpShouldSetCookies = false
        c.httpCookieAcceptPolicy = .never
        c.urlCache = nil
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        // Per-request timeouts (30/70/310 s) are set on each URLRequest; keep the
        // session limits above the longest of them.
        c.timeoutIntervalForRequest = 310
        c.timeoutIntervalForResource = 900
        return c
    }

    public static func makeSession() -> URLSession { URLSession(configuration: makeConfiguration()) }

    // MARK: Auth

    public func startSignIn(email: String) async throws {
        _ = try await send(.post("api/auth/start", ["email": .string(email)], auth: false))
    }

    public func verify(email: String, code: String) async throws -> String {
        struct R: Decodable { var token: String }
        return try await decode(R.self, .post("api/auth/verify", ["email": .string(email), "code": .string(code)], auth: false)).token
    }

    public func me() async throws -> Me {
        struct R: Decodable { var me: Me }
        return try await decode(R.self, .get("api/me")).me
    }

    public func config() async throws -> AppConfig {
        try await decode(AppConfig.self, .get("api/config", auth: false))
    }

    public func refresh() async throws -> String {
        struct R: Decodable { var token: String }
        return try await decode(R.self, .post("api/auth/refresh", nil)).token
    }

    public func deleteAccount() async throws {
        _ = try await send(.init(method: "DELETE", path: "api/me"))
    }

    // MARK: Jobs

    public func jobs() async throws -> [JobSummary] {
        struct R: Decodable { var jobs: [JobSummary] }
        return try await decode(R.self, .get("api/jobs")).jobs
    }

    public func job(id: String) async throws -> JobDetail {
        try await decode(JobDetail.self, .get("api/jobs/\(seg(id))"))
    }

    public func createUploadJob(title: String, fileName: String, contentType: String, size: Int, durationS: Double?,
                                sourceLang: String, targetLang: String) async throws -> (id: String, uploadURL: URL) {
        struct R: Decodable { var id: String; var uploadUrl: String }
        let r = try await decode(R.self, .post("api/jobs", [
            "title": .string(title), "fileName": .string(fileName), "contentType": .string(contentType),
            "size": .number(Double(size)), "durationS": durationS.map(JSONValue.number) ?? .null,
            "sourceLang": .string(sourceLang), "targetLang": .string(targetLang),
        ]))
        guard let url = URL(string: r.uploadUrl) else { throw APIError.decoding }
        return (r.id, url)
    }

    public func startJob(id: String) async throws {
        _ = try await send(.post("api/jobs/\(seg(id))/start", nil))
    }

    public func resolveLink(url: String) async throws -> ResolvedLink {
        try await decode(ResolvedLink.self, .post("api/jobs/link/resolve", ["url": .string(url)], timeout: 70))
    }

    public func createLinkJob(audioUrl: String, title: String, durationS: Double?,
                              sourceLang: String, targetLang: String) async throws -> String {
        struct R: Decodable { var id: String }
        return try await decode(R.self, .post("api/jobs/link", [
            "audioUrl": .string(audioUrl), "title": .string(title),
            "durationS": durationS.map(JSONValue.number) ?? .null,
            "sourceLang": .string(sourceLang), "targetLang": .string(targetLang),
        ], timeout: 310)).id
    }

    public func deleteJob(id: String) async throws {
        _ = try await send(.init(method: "DELETE", path: "api/jobs/\(seg(id))"))
    }

    public func retry(id: String, step: String) async throws { try await retryRoute(id, step, "retry") }
    public func redo(id: String, step: String) async throws { try await retryRoute(id, step, "redo") }
    public func continueJob(id: String, step: String) async throws { try await retryRoute(id, step, "retry") }

    private func retryRoute(_ id: String, _ step: String, _ mode: String) async throws {
        _ = try await send(.post("api/jobs/\(seg(id))/retry", ["step": .string(step), "mode": .string(mode)]))
    }

    // MARK: Lines and audio

    @discardableResult
    public func saveLine(jobId: String, segmentId: String, text: String) async throws -> Segment {
        struct R: Decodable { var segment: Segment }
        return try await decode(R.self, .init(method: "PATCH", path: "api/jobs/\(seg(jobId))/segments/\(seg(segmentId))",
                                              body: ["text": .string(text)])).segment
    }

    public func audioURL(jobId: String, source: AudioSource, download: Bool) async throws -> (url: URL, expiresAt: Date) {
        struct R: Decodable { var url: String; var expiresAt: String }
        var q: [URLQueryItem]
        switch source {
        case .original: q = [.init(name: "kind", value: "original")]
        case .output: q = [.init(name: "kind", value: "output")]
        case .line(let idx): q = [.init(name: "line", value: String(idx))]
        }
        if download { q.append(.init(name: "download", value: "1")) }
        q.append(.init(name: "format", value: "json"))
        let r = try await decode(R.self, .get("api/jobs/\(seg(jobId))/audio", query: q))
        guard let url = URL(string: r.url), let exp = Self.parseISO(r.expiresAt) else { throw APIError.decoding }
        return (url, exp)
    }

    public func downloadDub(jobId: String) async throws -> URL {
        let signed = try await audioURL(jobId: jobId, source: .output, download: true).url
        // A signed storage URL: no Authorization header, no cookies.
        var req = URLRequest(url: signed, timeoutInterval: 300)
        req.httpShouldHandleCookies = false
        let (tmp, resp): (URL, URLResponse)
        do { (tmp, resp) = try await session.download(for: req) } catch { throw Self.map(error) }
        guard let http = resp as? HTTPURLResponse else { throw APIError.decoding }
        guard (200..<300).contains(http.statusCode) else {
            try? FileManager.default.removeItem(at: tmp)
            throw APIError.server(status: http.statusCode, message: APIError.genericMessage(http.statusCode))
        }
        let dest = try Self.tempFile(named: Self.filename(http) ?? "dub.mp3")
        try FileManager.default.moveItem(at: tmp, to: dest)
        return dest
    }

    public func export(jobId: String, format: ExportFormat, lang: Side) async throws -> URL {
        let (data, http) = try await send(.get("api/jobs/\(seg(jobId))/export", query: [
            .init(name: "format", value: format.rawValue), .init(name: "lang", value: lang.rawValue),
        ]))
        let dest = try Self.tempFile(named: Self.filename(http) ?? "transcript.\(format.rawValue)")
        try data.write(to: dest, options: .atomic)
        return dest
    }

    // MARK: Comments

    public func comments(jobId: String) async throws -> [ThreadDTO] {
        struct R: Decodable { var threads: [ThreadDTO] }
        return try await decode(R.self, .get("api/jobs/\(seg(jobId))/comments")).threads
    }

    @discardableResult
    public func createThread(jobId: String, side: Side, anchor: Anchor, quote: String, body: String) async throws -> String {
        struct R: Decodable { var id: String }
        let a: JSONValue = .object([
            "startSeg": .string(anchor.startSeg), "startOffset": .number(Double(anchor.startOffset)),
            "endSeg": .string(anchor.endSeg), "endOffset": .number(Double(anchor.endOffset)),
        ])
        return try await decode(R.self, .post("api/jobs/\(seg(jobId))/comments", [
            "side": .string(side.rawValue), "anchor": a, "quote": .string(quote), "body": .string(body),
        ])).id
    }

    @discardableResult
    public func reply(threadId: String, body: String) async throws -> String {
        struct R: Decodable { var id: String }
        return try await decode(R.self, .post("api/comments/threads/\(seg(threadId))/replies", ["body": .string(body)])).id
    }

    public func editComment(commentId: String, body: String) async throws {
        _ = try await send(.init(method: "PATCH", path: "api/comments/\(seg(commentId))", body: ["body": .string(body)]))
    }

    public func deleteComment(commentId: String) async throws {
        _ = try await send(.init(method: "DELETE", path: "api/comments/\(seg(commentId))"))
    }

    public func setStatus(threadId: String, status: ThreadStatus) async throws {
        _ = try await send(.init(method: "PATCH", path: "api/comments/threads/\(seg(threadId))",
                                 body: ["status": .string(status.rawValue)]))
    }

    public func markRead(threadId: String) async throws {
        _ = try await send(.post("api/comments/threads/\(seg(threadId))/read", nil))
    }

    @discardableResult
    public func askAI(jobId: String, side: Side, anchor: Anchor, quote: String, question: String) async throws -> String {
        struct R: Decodable { var id: String }
        let a: JSONValue = .object([
            "startSeg": .string(anchor.startSeg), "startOffset": .number(Double(anchor.startOffset)),
            "endSeg": .string(anchor.endSeg), "endOffset": .number(Double(anchor.endOffset)),
        ])
        return try await decode(R.self, .post("api/jobs/\(seg(jobId))/ask", [
            "side": .string(side.rawValue), "anchor": a, "quote": .string(quote), "question": .string(question),
        ])).id
    }

    public func askAIAgain(threadId: String, question: String?) async throws {
        let body: [String: JSONValue] = question.map { ["question": .string($0)] } ?? ["retry": .bool(true)]
        _ = try await send(.post("api/comments/threads/\(seg(threadId))/ask", body))
    }

    public func members() async throws -> [Member] {
        struct R: Decodable { var members: [Member] }
        return try await decode(R.self, .get("api/members")).members
    }

    // MARK: Transport

    struct Endpoint: Sendable {
        var method: String
        var path: String
        var query: [URLQueryItem] = []
        var body: [String: JSONValue]? = nil
        var auth = true
        var timeout: TimeInterval = 30

        static func get(_ path: String, query: [URLQueryItem] = [], auth: Bool = true) -> Endpoint {
            .init(method: "GET", path: path, query: query, auth: auth)
        }

        static func post(_ path: String, _ body: [String: JSONValue]?, auth: Bool = true, timeout: TimeInterval = 30) -> Endpoint {
            .init(method: "POST", path: path, body: body, auth: auth, timeout: timeout)
        }
    }

    private func decode<T: Decodable>(_ type: T.Type, _ e: Endpoint) async throws -> T {
        let (data, _) = try await send(e)
        do { return try JSONDecoder().decode(T.self, from: data) } catch { throw APIError.decoding }
    }

    /// Send one request. GETs retry twice on 502/503/504; writes never retry.
    private func send(_ e: Endpoint) async throws -> (Data, HTTPURLResponse) {
        var url = base.appending(path: e.path)
        if !e.query.isEmpty { url.append(queryItems: e.query) }
        var attempt = 0
        while true {
            let used = e.auth ? await token() : nil
            var req = URLRequest(url: url, timeoutInterval: e.timeout)
            req.httpMethod = e.method
            req.httpShouldHandleCookies = false
            req.setValue("application/json", forHTTPHeaderField: "Accept")
            if let used { req.setValue("Bearer \(used)", forHTTPHeaderField: "Authorization") }
            if let body = e.body {
                req.setValue("application/json", forHTTPHeaderField: "Content-Type")
                req.httpBody = try JSONEncoder().encode(body)
            }

            let (data, resp): (Data, URLResponse)
            do { (data, resp) = try await session.data(for: req) } catch { throw Self.map(error) }
            guard let http = resp as? HTTPURLResponse else { throw APIError.decoding }
            let status = http.statusCode

            if e.method == "GET", [502, 503, 504].contains(status), attempt < 2 {
                attempt += 1
                try await Task.sleep(for: retryDelay * attempt)
                continue
            }
            if (200..<300).contains(status) { return (data, http) }
            if status == 401 {
                if let used, !reported.contains(used) {
                    reported.insert(used)   // before the await: concurrent 401s see it
                    await onUnauthorized(used)
                }
                throw APIError.unauthorized
            }
            throw APIError.server(status: status, body: data)
        }
    }

    private func seg(_ s: String) -> String {
        var allowed = CharacterSet.urlPathAllowed
        allowed.remove("/")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
    }

    static func map(_ error: Error) -> Error {
        guard let u = error as? URLError else { return error }
        switch u.code {
        case .cancelled:
            return CancellationError()
        case .notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotFindHost, .cannotConnectToHost,
             .dnsLookupFailed, .dataNotAllowed, .internationalRoamingOff, .callIsActive:
            return APIError.offline
        default:
            return error
        }
    }

    static func parseISO(_ s: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: s) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: s)
    }

    /// The name from `Content-Disposition` (`filename*=UTF-8''…` or `filename="…"`).
    static func filename(_ http: HTTPURLResponse) -> String? {
        var name: String?
        if let cd = http.value(forHTTPHeaderField: "Content-Disposition") {
            for part in cd.split(separator: ";").map({ $0.trimmingCharacters(in: .whitespaces) }) {
                if part.lowercased().hasPrefix("filename*=") {
                    let v = part.dropFirst("filename*=".count)
                    let enc = v.range(of: "''").map { String(v[$0.upperBound...]) } ?? String(v)
                    name = enc.removingPercentEncoding ?? enc
                    break
                } else if part.lowercased().hasPrefix("filename=") {
                    name = String(part.dropFirst("filename=".count)).trimmingCharacters(in: CharacterSet(charactersIn: "\""))
                }
            }
        }
        let clean = name?.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
            .trimmingCharacters(in: .whitespaces)
        return clean?.isEmpty == false ? clean : nil
    }

    /// Where exports and downloads go (deleted on sign-out).
    public nonisolated static var tempFilesDirectory: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("DubStudioFiles", isDirectory: true)
    }

    /// A fresh file URL in its own temp folder, so the share sheet shows the real name.
    static func tempFile(named name: String) throws -> URL {
        let dir = tempFilesDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(name)
    }
}
