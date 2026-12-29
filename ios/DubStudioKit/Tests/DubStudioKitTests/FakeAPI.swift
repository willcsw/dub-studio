import Foundation
import os
@testable import DubStudioKit

/// A `DubAPI` for view-model tests: records auth, jobs and job-page calls, everything else is unused.
final class FakeAPI: DubAPI, @unchecked Sendable {
    struct State {
        var startedEmails: [String] = []
        var verifyCalls: [(email: String, code: String)] = []
        var deleteCalls = 0
        var jobsCalls = 0
        var startJobCalls: [String] = []
        var createUploadCalls: [(title: String, fileName: String, size: Int, sourceLang: String, targetLang: String)] = []
        var deleteJobCalls: [String] = []
        var resolveCalls: [String] = []
        var createLinkCalls: [(audioUrl: String, title: String, sourceLang: String, targetLang: String)] = []
        var jobCalls = 0
        var retryCalls: [String] = []
        var redoCalls: [String] = []
        var continueCalls: [String] = []
        var saveLineCalls: [(segmentId: String, text: String)] = []
        var audioCalls: [AudioSource] = []
        var commentsCalls = 0
        var createThreadCalls: [(side: Side, anchor: Anchor, quote: String, body: String)] = []
        var replyCalls: [(threadId: String, body: String)] = []
        var editCommentCalls: [(commentId: String, body: String)] = []
        var deleteCommentCalls: [String] = []
        var setStatusCalls: [(threadId: String, status: ThreadStatus)] = []
        var markReadCalls: [String] = []
        var askCalls: [(side: Side, anchor: Anchor, quote: String, question: String)] = []
        var askAgainCalls: [(threadId: String, question: String?)] = []
    }
    private let lock = OSAllocatedUnfairLock(initialState: State())
    var state: State { lock.withLock { $0 } }

    var verifyResult: Result<String, Error> = .success("tok")
    var startResult: Result<Void, Error> = .success(())
    var deleteResult: Result<Void, Error> = .success(())
    var jobsResult: Result<[JobSummary], Error> = .success([])
    var configResult: Result<AppConfig, Error> = .success(AppConfig(
        languages: [.init(code: "zh", label: "Chinese (Mandarin)"), .init(code: "ru", label: "Russian")],
        maxUploadMb: 50, maxDurationMin: 30, minAppVersion: "1.0.0"))
    /// Per job id; ids not listed succeed.
    var startJobResults: [String: Result<Void, Error>] = [:]
    var createUploadResult: Result<(id: String, uploadURL: URL), Error> = .success(("new-job", URL(string: "https://storage.test/upload/new")!))
    var deleteJobResult: Result<Void, Error> = .success(())
    var resolveResult: Result<ResolvedLink, Error> = .success(ResolvedLink(show: nil, episodes: []))
    var createLinkResult: Result<String, Error> = .success("link-job")
    var jobResult: Result<JobDetail, Error> = .failure(APIError.offline)
    var actionResult: Result<Void, Error> = .success(())
    var saveLineResult: Result<Segment, Error> = .failure(APIError.offline)
    var audioResult: Result<(url: URL, expiresAt: Date), Error> = .success((URL(string: "https://storage.test/a.mp3")!, Date().addingTimeInterval(3600)))

    func startSignIn(email: String) async throws {
        lock.withLock { $0.startedEmails.append(email) }
        try startResult.get()
    }
    func verify(email: String, code: String) async throws -> String {
        lock.withLock { $0.verifyCalls.append((email, code)) }
        return try verifyResult.get()
    }
    func deleteAccount() async throws {
        lock.withLock { $0.deleteCalls += 1 }
        try deleteResult.get()
    }

    func me() async throws -> Me { fatalError("unused") }
    func config() async throws -> AppConfig { try configResult.get() }
    func refresh() async throws -> String { fatalError("unused") }
    func jobs() async throws -> [JobSummary] {
        lock.withLock { $0.jobsCalls += 1 }
        return try jobsResult.get()
    }
    /// Runs while `job(id:)` is "in flight" (e.g. a sign-out racing a refresh).
    var duringJob: (@Sendable () async -> Void)?
    func job(id: String) async throws -> JobDetail {
        lock.withLock { $0.jobCalls += 1 }
        await duringJob?()
        return try jobResult.get()
    }
    func createUploadJob(title: String, fileName: String, contentType: String, size: Int, durationS: Double?, sourceLang: String, targetLang: String) async throws -> (id: String, uploadURL: URL) {
        lock.withLock { $0.createUploadCalls.append((title, fileName, size, sourceLang, targetLang)) }
        return try createUploadResult.get()
    }
    func startJob(id: String) async throws {
        lock.withLock { $0.startJobCalls.append(id) }
        try startJobResults[id]?.get()
    }
    func resolveLink(url: String) async throws -> ResolvedLink {
        lock.withLock { $0.resolveCalls.append(url) }
        return try resolveResult.get()
    }
    func createLinkJob(audioUrl: String, title: String, durationS: Double?, sourceLang: String, targetLang: String) async throws -> String {
        lock.withLock { $0.createLinkCalls.append((audioUrl, title, sourceLang, targetLang)) }
        return try createLinkResult.get()
    }
    func deleteJob(id: String) async throws {
        lock.withLock { $0.deleteJobCalls.append(id) }
        try deleteJobResult.get()
    }
    func retry(id: String, step: String) async throws {
        lock.withLock { $0.retryCalls.append(step) }
        try actionResult.get()
    }
    func redo(id: String, step: String) async throws {
        lock.withLock { $0.redoCalls.append(step) }
        try actionResult.get()
    }
    func continueJob(id: String, step: String) async throws {
        lock.withLock { $0.continueCalls.append(step) }
        try actionResult.get()
    }
    func saveLine(jobId: String, segmentId: String, text: String) async throws -> Segment {
        lock.withLock { $0.saveLineCalls.append((segmentId, text)) }
        return try saveLineResult.get()
    }
    func audioURL(jobId: String, source: AudioSource, download: Bool) async throws -> (url: URL, expiresAt: Date) {
        lock.withLock { $0.audioCalls.append(source) }
        return try audioResult.get()
    }
    func downloadDub(jobId: String) async throws -> URL { fatalError("unused") }
    func export(jobId: String, format: ExportFormat, lang: Side) async throws -> URL { fatalError("unused") }
    var commentsResult: Result<[ThreadDTO], Error> = .success([])
    var createThreadResult: Result<String, Error> = .success("new-thread")
    var commentActionResult: Result<Void, Error> = .success(())
    var membersResult: Result<[Member], Error> = .success([])

    func comments(jobId: String) async throws -> [ThreadDTO] {
        lock.withLock { $0.commentsCalls += 1 }
        return try commentsResult.get()
    }
    func createThread(jobId: String, side: Side, anchor: Anchor, quote: String, body: String) async throws -> String {
        lock.withLock { $0.createThreadCalls.append((side, anchor, quote, body)) }
        return try createThreadResult.get()
    }
    func reply(threadId: String, body: String) async throws -> String {
        lock.withLock { $0.replyCalls.append((threadId, body)) }
        try commentActionResult.get()
        return "new-comment"
    }
    func editComment(commentId: String, body: String) async throws {
        lock.withLock { $0.editCommentCalls.append((commentId, body)) }
        try commentActionResult.get()
    }
    func deleteComment(commentId: String) async throws {
        lock.withLock { $0.deleteCommentCalls.append(commentId) }
        try commentActionResult.get()
    }
    var askResult: Result<String, Error> = .success("ai-thread")
    func askAI(jobId: String, side: Side, anchor: Anchor, quote: String, question: String) async throws -> String {
        lock.withLock { $0.askCalls.append((side, anchor, quote, question)) }
        return try askResult.get()
    }
    func askAIAgain(threadId: String, question: String?) async throws {
        lock.withLock { $0.askAgainCalls.append((threadId, question)) }
        try commentActionResult.get()
    }
    func setStatus(threadId: String, status: ThreadStatus) async throws {
        lock.withLock { $0.setStatusCalls.append((threadId, status)) }
        try commentActionResult.get()
    }
    func markRead(threadId: String) async throws {
        lock.withLock { $0.markReadCalls.append(threadId) }
        try commentActionResult.get()
    }
    func members() async throws -> [Member] { try membersResult.get() }
}
