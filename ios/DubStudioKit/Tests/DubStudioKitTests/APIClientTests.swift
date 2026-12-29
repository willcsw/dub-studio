import Foundation
import Testing
@testable import DubStudioKit

@Suite(.serialized) struct APIClientTests {
    @Test func bearerHeaderIsSentAndServerErrorTextIsKept() async throws {
        let wrong = "That code is wrong or has expired. Request a new one."
        let stub = Stub { r, _ in
            r.path == "/api/me" ? .json(200, meJSON) : .json(400, #"{"error":"\#(wrong)"}"#)
        }
        let api = makeClient(stub)
        let me = try await api.me()
        #expect(me.name == "Ann")
        #expect(stub.requests[0].header("Authorization") == "Bearer tok")
        #expect(stub.requests[0].method == "GET")

        await #expect(throws: APIError.server(status: 400, message: wrong)) {
            _ = try await api.verify(email: "a@b.test", code: "123456")
        }
        let v = stub.requests[1]
        #expect(v.method == "POST")
        #expect(v.path == "/api/auth/verify")
        #expect(v.jsonBody == ["email": .string("a@b.test"), "code": .string("123456")])
        #expect(v.header("Content-Type") == "application/json")
    }

    @Test func verifyReturnsToken() async throws {
        let stub = Stub { _, _ in .json(200, #"{"ok":true,"token":"T"}"#) }
        #expect(try await makeClient(stub, token: nil).verify(email: "a@b.test", code: "1") == "T")
        #expect(stub.requests[0].header("Authorization") == nil)
    }

    @Test func nonJSONErrorGetsGenericMessage() async throws {
        let stub = Stub { _, _ in .response(status: 500, body: Data("<html>".utf8), headers: [:]) }
        await #expect(throws: APIError.server(status: 500, message: "Something went wrong (500).")) {
            try await makeClient(stub).startJob(id: "j1")
        }
    }

    @Test func unauthorizedIsReportedOnceForConcurrentRequests() async throws {
        let log = CallLog()
        let stub = Stub { _, _ in .json(401, #"{"error":"Not signed in"}"#) }
        let api = makeClient(stub, token: "tok", log: log)
        async let a: Result<[JobSummary], Error> = capture { try await api.jobs() }
        async let b: Result<JobDetail, Error> = capture { try await api.job(id: "j1") }
        let (ra, rb) = await (a, b)
        #expect(throws: APIError.unauthorized) { try ra.get() }
        #expect(throws: APIError.unauthorized) { try rb.get() }
        #expect(stub.requests.count == 2)
        #expect(await log.calls == ["tok"])
    }

    @Test func sessionHasNoCookies() {
        let c = APIClient.makeConfiguration()
        #expect(c.httpCookieStorage == nil)
        #expect(c.httpShouldSetCookies == false)
        let s = APIClient.makeSession()
        #expect(s.configuration.httpCookieStorage == nil)
        #expect(s.configuration.httpShouldSetCookies == false)
    }

    @Test func noNetworkIsOffline() async throws {
        let stub = Stub { _, _ in .failure(.notConnectedToInternet) }
        await #expect(throws: APIError.offline) { _ = try await makeClient(stub).jobs() }
    }

    @Test func getRetriesTwiceOn503ThenSucceeds() async throws {
        let stub = Stub { _, n in n < 2 ? .json(503, "{}") : .json(200, #"{"jobs":[]}"#) }
        #expect(try await makeClient(stub).jobs().isEmpty)
        #expect(stub.requests.count == 3)
    }

    @Test func getGivesUpAfterTwoRetries() async throws {
        let stub = Stub { _, _ in .json(503, #"{"error":"busy"}"#) }
        await #expect(throws: APIError.server(status: 503, message: "busy")) { _ = try await makeClient(stub).jobs() }
        #expect(stub.requests.count == 3)
    }

    @Test func postNeverRetries() async throws {
        let stub = Stub { _, _ in .json(503, "{}") }
        await #expect(throws: APIError.server(status: 503, message: "Something went wrong (503).")) {
            try await makeClient(stub).startJob(id: "j1")
        }
        #expect(stub.requests.count == 1)
    }

    @Test func timeoutsPerRoute() async throws {
        let stub = Stub { r, _ in
            switch r.path {
            case "/api/jobs/link": .json(200, #"{"id":"new"}"#)
            case "/api/jobs/link/resolve": .json(200, #"{"show":null,"episodes":[]}"#)
            default: .json(200, #"{"jobs":[]}"#)
            }
        }
        let api = makeClient(stub)
        _ = try await api.createLinkJob(audioUrl: "https://a/x.mp3", title: "T", durationS: nil, sourceLang: "zh", targetLang: "ru")
        _ = try await api.resolveLink(url: "https://feed")
        _ = try await api.jobs()
        #expect(stub.requests.map(\.timeout) == [310, 70, 30])
    }

    @Test func decodingFailureIsDecoding() async throws {
        let stub = Stub { _, _ in .json(200, #"{"nope":1}"#) }
        await #expect(throws: APIError.decoding) { _ = try await makeClient(stub).jobs() }
    }
}

/// Each method hits the exact route the web backend serves.
@Suite(.serialized) struct APIRouteTests {
    @Test func authRoutes() async throws {
        let stub = Stub { r, _ in
            switch r.path {
            case "/api/auth/start": .json(200, #"{"ok":true}"#)
            case "/api/auth/refresh": .json(200, #"{"token":"fresh"}"#)
            case "/api/config": .json(200, #"{"languages":[{"code":"zh","label":"Chinese"}],"maxUploadMb":50,"maxDurationMin":90,"minAppVersion":"1.0"}"#)
            default: .json(200, #"{"ok":true}"#)
            }
        }
        let api = makeClient(stub)
        try await api.startSignIn(email: "a@b.test")
        #expect(try await api.refresh() == "fresh")
        let cfg = try await api.config()
        #expect(cfg.maxUploadMb == 50)
        try await api.deleteAccount()
        let r = stub.requests
        #expect(r[0].method == "POST" && r[0].path == "/api/auth/start")
        #expect(r[0].jsonBody == ["email": .string("a@b.test")])
        #expect(r[1].method == "POST" && r[1].path == "/api/auth/refresh")
        #expect(r[1].header("Authorization") == "Bearer tok")
        #expect(r[2].method == "GET" && r[2].path == "/api/config")
        #expect(r[2].header("Authorization") == nil)
        #expect(r[3].method == "DELETE" && r[3].path == "/api/me")
    }

    @Test func jobRoutes() async throws {
        let stub = Stub { r, _ in
            switch (r.method, r.path) {
            case ("POST", "/api/jobs"): .json(200, #"{"id":"j9","uploadUrl":"https://store.test/upload/sign/x?token=abc"}"#)
            case ("GET", "/api/jobs/j1"): .json(200, #"{"job":{"id":"j1","created_at":"c","updated_at":"u","title":"T","source_lang":"zh","target_lang":"ru","status":"running"},"steps":[],"segments":[]}"#)
            case ("PATCH", _): .json(200, #"{"segment":{"id":"s1","job_id":"j1","idx":0,"start_s":0,"end_s":1,"source_text":"a","human_edited":true,"final_text":"new","updated_at":"u"}}"#)
            case ("POST", "/api/jobs/link/resolve"): .json(200, #"{"show":"Pod","episodes":[{"title":"E1","audioUrl":"https://a/1.mp3","durationS":61.5,"sizeBytes":1000,"published":"2026-01-01"}]}"#)
            default: .json(200, #"{"ok":true}"#)
            }
        }
        let api = makeClient(stub)
        let up = try await api.createUploadJob(title: "T", fileName: "a.m4a", contentType: "audio/mp4", size: 1024,
                                               durationS: 12.5, sourceLang: "zh", targetLang: "ru")
        #expect(up.id == "j9")
        #expect(up.uploadURL.absoluteString == "https://store.test/upload/sign/x?token=abc")
        try await api.startJob(id: "j9")
        let d = try await api.job(id: "j1")
        #expect(d.job.title == "T" && d.steps.isEmpty)
        try await api.deleteJob(id: "j1")
        try await api.retry(id: "j1", step: "translate")
        try await api.redo(id: "j1", step: "review")
        try await api.continueJob(id: "j1", step: "voice")
        let seg = try await api.saveLine(jobId: "j1", segmentId: "s1", text: "new")
        #expect(seg.finalText == "new")
        let link = try await api.resolveLink(url: "https://feed")
        #expect(link.show == "Pod" && link.episodes[0].durationS == 61.5 && link.episodes[0].sizeBytes == 1000)

        let r = stub.requests
        #expect(r[0].method == "POST" && r[0].path == "/api/jobs")
        #expect(r[0].jsonBody == ["title": .string("T"), "fileName": .string("a.m4a"), "contentType": .string("audio/mp4"),
                                  "size": .number(1024), "durationS": .number(12.5), "sourceLang": .string("zh"), "targetLang": .string("ru")])
        #expect(r[1].method == "POST" && r[1].path == "/api/jobs/j9/start")
        #expect(r[2].method == "GET" && r[2].path == "/api/jobs/j1")
        #expect(r[3].method == "DELETE" && r[3].path == "/api/jobs/j1")
        #expect(r[4].path == "/api/jobs/j1/retry" && r[4].jsonBody == ["step": .string("translate"), "mode": .string("retry")])
        #expect(r[5].path == "/api/jobs/j1/retry" && r[5].jsonBody == ["step": .string("review"), "mode": .string("redo")])
        #expect(r[6].path == "/api/jobs/j1/retry" && r[6].jsonBody == ["step": .string("voice"), "mode": .string("retry")])
        #expect(r[7].method == "PATCH" && r[7].path == "/api/jobs/j1/segments/s1" && r[7].jsonBody == ["text": .string("new")])
        #expect(r[8].method == "POST" && r[8].path == "/api/jobs/link/resolve" && r[8].jsonBody == ["url": .string("https://feed")])
    }

    @Test func linkJobBody() async throws {
        let stub = Stub { _, _ in .json(200, #"{"id":"L1"}"#) }
        let id = try await makeClient(stub).createLinkJob(audioUrl: "https://a/x.mp3", title: "Ep", durationS: 90,
                                                          sourceLang: "zh", targetLang: "ru")
        #expect(id == "L1")
        let r = stub.requests[0]
        #expect(r.method == "POST" && r.path == "/api/jobs/link")
        #expect(r.jsonBody == ["audioUrl": .string("https://a/x.mp3"), "title": .string("Ep"), "durationS": .number(90),
                               "sourceLang": .string("zh"), "targetLang": .string("ru")])
    }

    @Test func retry409IsShownVerbatim() async throws {
        let msg = "A step is running right now. Try again when it finishes."
        let stub = Stub { _, _ in .json(409, #"{"error":"\#(msg)"}"#) }
        await #expect(throws: APIError.server(status: 409, message: msg)) {
            try await makeClient(stub).redo(id: "j1", step: "voice")
        }
    }

    @Test func continueStepIsFirstNotDone() {
        func st(_ name: String, _ status: String, _ p: Int) -> Step {
            Step(jobId: "j", step: name, position: p, status: status, attempts: 0, error: nil,
                 nextAttemptAt: nil, startedAt: nil, finishedAt: nil, meta: [:])
        }
        #expect(JobDetail.continueStep([st("transcribe", "done", 0), st("translate", "paused", 1), st("voice", "pending", 2)]) == "translate")
        #expect(JobDetail.continueStep([st("transcribe", "done", 0)]) == "assemble")
    }

    @Test func audioURLQueries() async throws {
        let stub = Stub { _, _ in .json(200, #"{"url":"https://store.test/sign/a.mp3?token=x","expiresAt":"2026-12-27T11:00:00.000Z"}"#) }
        let api = makeClient(stub)
        let a = try await api.audioURL(jobId: "j1", source: .output, download: true)
        #expect(a.url.absoluteString == "https://store.test/sign/a.mp3?token=x")
        #expect(a.expiresAt == ISO8601DateFormatter().date(from: "2026-12-27T11:00:00Z"))
        _ = try await api.audioURL(jobId: "j1", source: .original, download: false)
        _ = try await api.audioURL(jobId: "j1", source: .line(3), download: false)
        let r = stub.requests
        #expect(r.allSatisfy { $0.method == "GET" && $0.path == "/api/jobs/j1/audio" })
        #expect(r[0].query == ["kind": "output", "download": "1", "format": "json"])
        #expect(r[1].query == ["kind": "original", "format": "json"])
        #expect(r[2].query == ["line": "3", "format": "json"])
    }

    @Test func downloadDubFetchesSignedURLWithoutAuth() async throws {
        let mp3 = Data([0x49, 0x44, 0x33, 0x04])
        let stub = Stub { r, _ in
            r.path == "/api/jobs/j1/audio"
                ? .json(200, #"{"url":"https://store.test/sign/out.mp3?token=x&download=Show.ru.mp3","expiresAt":"2026-12-27T11:00:00.000Z"}"#)
                : .response(status: 200, body: mp3, headers: ["Content-Type": "audio/mpeg",
                                                              "Content-Disposition": #"attachment; filename="Show.ru.mp3""#])
        }
        let file = try await makeClient(stub).downloadDub(jobId: "j1")
        defer { try? FileManager.default.removeItem(at: file) }
        #expect(try Data(contentsOf: file) == mp3)
        #expect(file.lastPathComponent == "Show.ru.mp3")
        let r = stub.requests
        #expect(r[0].query == ["kind": "output", "download": "1", "format": "json"])
        #expect(r[0].header("Authorization") == "Bearer tok")
        #expect(r[1].url.host == "store.test")
        #expect(r[1].header("Authorization") == nil)
    }

    @Test func exportWritesTempFile() async throws {
        let srt = "1\n00:00:00,000 --> 00:00:01,000\nПривет\n"
        let stub = Stub { _, _ in
            .response(status: 200, body: Data(srt.utf8), headers: [
                "Content-Type": "application/x-subrip; charset=utf-8",
                "Content-Disposition": "attachment; filename*=UTF-8''My%20Show.ru.srt",
            ])
        }
        let file = try await makeClient(stub).export(jobId: "j1", format: .srt, lang: .target)
        defer { try? FileManager.default.removeItem(at: file) }
        #expect(try String(contentsOf: file, encoding: .utf8) == srt)
        #expect(file.lastPathComponent == "My Show.ru.srt")
        let r = stub.requests[0]
        #expect(r.method == "GET" && r.path == "/api/jobs/j1/export")
        #expect(r.query == ["format": "srt", "lang": "target"])
    }

    @Test func commentRoutes() async throws {
        let threads = #"""
        {"threads":[{"id":"t1","side":"target","anchor":{"startSeg":"s1","startOffset":0,"endSeg":"s1","endOffset":2},
         "quote":"ab","originalQuote":"ab","anchorLost":false,"status":"open","resolvedBy":null,"resolvedAt":null,
         "createdBy":"m1","createdAt":"c","updatedAt":"u","unread":true,
         "comments":[{"id":"c1","authorId":"m1","authorName":"Ann","body":"hi","mentions":[],"createdAt":"c","editedAt":null}]}]}
        """#
        let stub = Stub { r, _ in
            switch (r.method, r.path) {
            case ("GET", "/api/jobs/j1/comments"): .json(200, threads)
            case ("POST", "/api/jobs/j1/comments"): .json(200, #"{"id":"t2"}"#)
            case ("POST", "/api/comments/threads/t1/replies"): .json(200, #"{"id":"c2"}"#)
            case ("GET", "/api/members"): .json(200, #"{"members":[{"id":"m1","email":"a@b.test","name":"Ann","role":"admin","created_at":"c"}]}"#)
            default: .json(200, #"{"ok":true}"#)
            }
        }
        let api = makeClient(stub)
        let ts = try await api.comments(jobId: "j1")
        #expect(ts.count == 1 && ts[0].unread && ts[0].comments[0].authorName == "Ann")
        let anchor = Anchor(startSeg: "s1", startOffset: 0, endSeg: "s1", endOffset: 2)
        #expect(try await api.createThread(jobId: "j1", side: .target, anchor: anchor, quote: "ab", body: "look") == "t2")
        #expect(try await api.reply(threadId: "t1", body: "ok") == "c2")
        try await api.setStatus(threadId: "t1", status: .resolved)
        try await api.markRead(threadId: "t1")
        try await api.editComment(commentId: "c1", body: "edited")
        try await api.deleteComment(commentId: "c1")
        let ms = try await api.members()
        #expect(ms.map(\.name) == ["Ann"])

        let r = stub.requests
        #expect(r[1].jsonBody == ["side": .string("target"), "quote": .string("ab"), "body": .string("look"),
                                  "anchor": .object(["startSeg": .string("s1"), "startOffset": .number(0),
                                                     "endSeg": .string("s1"), "endOffset": .number(2)])])
        #expect(r[2].jsonBody == ["body": .string("ok")])
        #expect(r[3].method == "PATCH" && r[3].path == "/api/comments/threads/t1" && r[3].jsonBody == ["status": .string("resolved")])
        #expect(r[4].method == "POST" && r[4].path == "/api/comments/threads/t1/read")
        #expect(r[5].method == "PATCH" && r[5].path == "/api/comments/c1" && r[5].jsonBody == ["body": .string("edited")])
        #expect(r[6].method == "DELETE" && r[6].path == "/api/comments/c1")
        #expect(r[7].method == "GET" && r[7].path == "/api/members")
    }

    @Test func askAIRoutes() async throws {
        let stub = Stub { r, _ in
            r.path == "/api/jobs/j1/ask" ? .json(200, #"{"id":"t3"}"#) : .json(200, #"{"ok":true}"#)
        }
        let api = makeClient(stub)
        let anchor = Anchor(startSeg: "s1", startOffset: 1, endSeg: "s2", endOffset: 3)
        #expect(try await api.askAI(jobId: "j1", side: .source, anchor: anchor, quote: "ab", question: "Why?") == "t3")
        try await api.askAIAgain(threadId: "t1", question: "And?")
        try await api.askAIAgain(threadId: "t1", question: nil)

        let r = stub.requests
        #expect(r[0].method == "POST" && r[0].path == "/api/jobs/j1/ask")
        #expect(r[0].jsonBody == ["side": .string("source"), "quote": .string("ab"), "question": .string("Why?"),
                                  "anchor": .object(["startSeg": .string("s1"), "startOffset": .number(1),
                                                     "endSeg": .string("s2"), "endOffset": .number(3)])])
        #expect(r[1].method == "POST" && r[1].path == "/api/comments/threads/t1/ask" && r[1].jsonBody == ["question": .string("And?")])
        #expect(r[2].path == "/api/comments/threads/t1/ask" && r[2].jsonBody == ["retry": .bool(true)])
    }
}
