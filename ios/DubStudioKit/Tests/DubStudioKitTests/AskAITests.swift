import Foundation
import Testing
@testable import DubStudioKit

private func aiComment(_ id: String = "a1") -> CommentDTO {
    CommentDTO(id: id, authorId: "ai", authorName: "PodBridge AI", body: "Answer", mentions: [],
               createdAt: "2026-12-29T10:00:00Z", editedAt: nil, isAi: true, aiModel: "deepseek-flash")
}

@Suite struct AIMarkdownTests {
    @Test func paragraphsBulletsAndBold() {
        #expect(parseAIMarkdown("Hi **there**\n\n- one\n- **two**") == [
            AIBlock(.paragraph, [AIPart("Hi "), AIPart("there", bold: true)]),
            AIBlock(.bullet, [AIPart("one")]),
            AIBlock(.bullet, [AIPart("two", bold: true)]),
        ])
    }

    @Test func htmlStaysLiteralText() {
        #expect(parseAIMarkdown("<script>x</script>") == [AIBlock(.paragraph, [AIPart("<script>x</script>")])])
    }

    @Test func linesOfOneParagraphStayTogetherAndUnclosedBoldIsLiteral() {
        #expect(parseAIMarkdown("a\nb **c") == [AIBlock(.paragraph, [AIPart("a\nb **c")])])
    }

    @Test func suggestedWordingLine() {
        #expect(parseAIMarkdown("**Suggested:** Привет, мир") == [
            AIBlock(.paragraph, [AIPart("Suggested:", bold: true), AIPart(" Привет, мир")]),
        ])
    }
}

@Suite struct AIStateTests {
    let now = parseCommentDate("2026-12-29T10:05:00Z")!

    @Test func pendingIsThinkingForTwoMinutesThenFailed() {
        var t = makeThread("t")
        t.aiStatus = "pending"
        t.aiRequestedAt = "2026-12-29T10:04:50Z"
        #expect(aiState(t, now: now) == .thinking)
        t.aiRequestedAt = "2026-12-29T10:02:50.123456+00:00"
        #expect(aiState(t, now: now) == .failed)
    }

    @Test func staleDateIsTwoMinutesAfterAsking() {
        var t = makeThread("t")
        #expect(aiStaleDate(t) == nil)
        t.aiStatus = "pending"
        t.aiRequestedAt = "2026-12-29T10:04:50Z"
        #expect(aiStaleDate(t) == parseCommentDate("2026-12-29T10:06:50Z"))
    }

    @Test func followUpsAreOfferedOnceAIIsInTheThread() {
        var t = makeThread("t", comments: [makeComment("c1")])
        #expect(!t.hasAI)
        t.aiStatus = "failed"          // the first ask failed: no answer yet, but AI is in the thread (as the web)
        #expect(t.hasAI)
        t.aiStatus = nil
        t.comments.append(aiComment())
        #expect(t.hasAI)
    }

    @Test func failedAndNone() {
        var t = makeThread("t")
        #expect(aiState(t, now: now) == nil)
        t.aiStatus = "failed"
        #expect(aiState(t, now: now) == .failed)
    }

    @Test func threadsWithAIAnswersDecodeAndOlderJSONStillDecodes() throws {
        let json = """
        {"id":"t","side":"target","anchor":null,"quote":"q","originalQuote":"q","anchorLost":true,"status":"open",
         "resolvedBy":null,"resolvedAt":null,"createdBy":"m1","createdAt":"x","updatedAt":"x","unread":false,
         "aiStatus":"pending","aiRequestedAt":"2026-12-29T10:00:00Z",
         "comments":[{"id":"c1","authorId":"m1","authorName":"Ann","body":"Why?","mentions":[],"createdAt":"x","editedAt":null},
                     {"id":"c2","authorId":"ai","authorName":"PodBridge AI","body":"Because.","mentions":[],"createdAt":"x",
                      "editedAt":null,"isAi":true,"aiModel":"deepseek-flash"}]}
        """
        let t = try JSONDecoder().decode(ThreadDTO.self, from: Data(json.utf8))
        #expect(t.aiStatus == "pending")
        #expect(t.comments.map(\.isAi) == [false, true])
        #expect(t.comments[1].aiModel == "deepseek-flash")
        #expect(t.hasAI)
        // Round trip (the offline cache) keeps the fields.
        let back = try JSONDecoder().decode(ThreadDTO.self, from: JSONEncoder().encode(t))
        #expect(back == t)
    }
}

@Suite @MainActor struct AskAIModelTests {
    let me = Me(memberId: "m1", email: "a@x.test", name: "Ann", role: "member")
    let a = Anchor(startSeg: "s1", startOffset: 0, endSeg: "s1", endOffset: 2)

    @Test func askDraftSendsTheQuestionAndFocusesTheThread() async {
        let api = FakeAPI()
        api.askResult = .success("t9")
        api.commentsResult = .success([makeThread("t9")])
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        m.startDraft(side: .target, anchor: a, quote: "hi", kind: .ai)
        #expect(m.draft?.kind == .ai)
        #expect(await m.submitDraft(body: "Is this right?"))
        #expect(api.state.askCalls.first?.question == "Is this right?")
        #expect(api.state.askCalls.first?.quote == "hi")
        #expect(api.state.createThreadCalls.isEmpty)
        #expect(m.draft == nil)
        #expect(m.focusedId == "t9")
    }

    @Test func dailyLimitMessageIsShownVerbatim() async {
        let api = FakeAPI()
        api.askResult = .failure(APIError.server(status: 429, message: "You've reached today's limit of 30 AI questions."))
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        m.startDraft(side: .target, anchor: a, quote: "hi", kind: .ai)
        #expect(!(await m.submitDraft(body: "Q")))
        #expect(m.error == "You've reached today's limit of 30 AI questions.")
        #expect(m.draft != nil)
    }

    @Test func staleSelectionAsksToSelectAgain() async {
        let api = FakeAPI()
        api.askResult = .failure(APIError.server(status: 409, message: "The text changed, select again."))
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        m.startDraft(side: .source, anchor: a, quote: "hi", kind: .ai)
        #expect(!(await m.submitDraft(body: "Q")))
        #expect(m.error == "The text changed, select again.")
        #expect(m.draft == nil)
    }

    @Test func selectionsOverTheQuoteLimitAreRefusedUpFront() {
        let m = CommentsModel(jobId: "j1", api: FakeAPI(), me: me)
        m.startDraft(side: .target, anchor: a, quote: String(repeating: "a", count: 1001), kind: .ai)
        #expect(m.draft == nil)
        #expect(m.error == "Select up to 1000 characters to ask about.")
        // Comments have no such limit, and 1,000 is still fine for Ask AI.
        m.startDraft(side: .target, anchor: a, quote: String(repeating: "a", count: 1001), kind: .comment)
        #expect(m.draft != nil)
        m.startDraft(side: .target, anchor: a, quote: String(repeating: "a", count: 1000), kind: .ai)
        #expect(m.draft?.kind == .ai)
    }

    @Test func followUpWhileStillAnsweringShowsTheServerText() async {
        let api = FakeAPI()
        api.commentActionResult = .failure(APIError.server(status: 409, message: "PodBridge AI is still answering."))
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        #expect(!(await m.askFollowUp(threadId: "t1", question: "And?")))
        #expect(m.error == "PodBridge AI is still answering.")
    }

    @Test func followUpAndRetry() async {
        let api = FakeAPI()
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        #expect(await m.askFollowUp(threadId: "t1", question: "And this?"))
        await m.retryAI(threadId: "t1")
        #expect(api.state.askAgainCalls.map(\.threadId) == ["t1", "t1"])
        #expect(api.state.askAgainCalls.map(\.question) == ["And this?", nil])
    }

    @Test func passcodeSessionsCannotAsk() {
        let m = CommentsModel(jobId: "j1", api: FakeAPI(), me: Me(memberId: nil, email: nil, name: "Guest", role: "member"))
        m.startDraft(side: .target, anchor: a, quote: "hi", kind: .ai)
        #expect(m.draft == nil)
        #expect(m.error == "Sign in with your email to ask AI.")
    }

    @Test func aiAnswersCannotBeEditedAndOnlyTheAskerOrAnAdminDeletesThem() {
        let mine = makeThread("t") // created by m1
        var theirs = makeThread("u")
        theirs.createdBy = "m2"
        let m = CommentsModel(jobId: "j1", api: FakeAPI(), me: me)
        #expect(!m.canEdit(aiComment()))
        #expect(m.canDelete(aiComment(), in: mine))
        #expect(!m.canDelete(aiComment(), in: theirs))
        let admin = CommentsModel(jobId: "j1", api: FakeAPI(), me: Me(memberId: "m9", email: nil, name: "Ad", role: "admin"))
        #expect(admin.canDelete(aiComment(), in: theirs))
    }
}
