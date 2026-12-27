import Foundation
import os
@testable import DubStudioKit

/// A `DubAPI` for view-model tests: records auth calls, everything else is unused.
final class FakeAPI: DubAPI, @unchecked Sendable {
    struct State {
        var startedEmails: [String] = []
        var verifyCalls: [(email: String, code: String)] = []
        var deleteCalls = 0
    }
    private let lock = OSAllocatedUnfairLock(initialState: State())
    var state: State { lock.withLock { $0 } }

    var verifyResult: Result<String, Error> = .success("tok")
    var startResult: Result<Void, Error> = .success(())
    var deleteResult: Result<Void, Error> = .success(())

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
    func config() async throws -> AppConfig { fatalError("unused") }
    func refresh() async throws -> String { fatalError("unused") }
    func jobs() async throws -> [JobSummary] { fatalError("unused") }
    func job(id: String) async throws -> JobDetail { fatalError("unused") }
    func createUploadJob(title: String, fileName: String, contentType: String, size: Int, durationS: Double?, sourceLang: String, targetLang: String) async throws -> (id: String, uploadURL: URL) { fatalError("unused") }
    func startJob(id: String) async throws { fatalError("unused") }
    func resolveLink(url: String) async throws -> ResolvedLink { fatalError("unused") }
    func createLinkJob(audioUrl: String, title: String, durationS: Double?, sourceLang: String, targetLang: String) async throws -> String { fatalError("unused") }
    func deleteJob(id: String) async throws { fatalError("unused") }
    func retry(id: String, step: String) async throws { fatalError("unused") }
    func redo(id: String, step: String) async throws { fatalError("unused") }
    func continueJob(id: String, step: String) async throws { fatalError("unused") }
    func saveLine(jobId: String, segmentId: String, text: String) async throws -> Segment { fatalError("unused") }
    func audioURL(jobId: String, source: AudioSource, download: Bool) async throws -> (url: URL, expiresAt: Date) { fatalError("unused") }
    func downloadDub(jobId: String) async throws -> URL { fatalError("unused") }
    func export(jobId: String, format: ExportFormat, lang: Side) async throws -> URL { fatalError("unused") }
    func comments(jobId: String) async throws -> [ThreadDTO] { fatalError("unused") }
    func createThread(jobId: String, side: Side, anchor: Anchor, quote: String, body: String) async throws -> String { fatalError("unused") }
    func reply(threadId: String, body: String) async throws -> String { fatalError("unused") }
    func editComment(commentId: String, body: String) async throws { fatalError("unused") }
    func deleteComment(commentId: String) async throws { fatalError("unused") }
    func setStatus(threadId: String, status: ThreadStatus) async throws { fatalError("unused") }
    func markRead(threadId: String) async throws { fatalError("unused") }
    func members() async throws -> [Member] { fatalError("unused") }
}
