import Foundation
import Testing
#if canImport(UIKit)
import UIKit
#endif
@testable import DubStudioKit

func makeThread(_ id: String, status: String = "open", unread: Bool = false, side: Side = .target,
                anchor: Anchor? = Anchor(startSeg: "s1", startOffset: 0, endSeg: "s1", endOffset: 2),
                updatedAt: String = "2026-12-27T10:00:00Z", comments: [CommentDTO] = []) -> ThreadDTO {
    ThreadDTO(id: id, side: side, anchor: anchor, quote: "q", originalQuote: "q", anchorLost: anchor == nil,
              status: status, resolvedBy: nil, resolvedAt: nil, createdBy: "m1", createdAt: updatedAt,
              updatedAt: updatedAt, comments: comments, unread: unread)
}

func makeComment(_ id: String, author: String = "m1", body: String = "hi") -> CommentDTO {
    CommentDTO(id: id, authorId: author, authorName: "Ann", body: body, mentions: [], createdAt: "2026-12-27T10:00:00Z", editedAt: nil)
}

// MARK: - pieces (ported from highlights.test.ts)

private struct PT: Equatable {
    var text: String
    var threads: [String]
    init(text: String, threads: [String]) { self.text = text; self.threads = threads }
    init(_ p: Piece) { text = p.text; threads = p.threads }
}

@Suite struct PiecesTests {
    private func r(_ id: String, _ s: Int, _ e: Int) -> HighlightRange { HighlightRange(start: s, end: e, threadIds: [id]) }

    // "a line splits into plain and highlighted pieces"
    @Test func splitsIntoPlainAndHighlighted() {
        #expect(pieces(text: "abcdef", ranges: [r("t", 2, 4)]).map { PT($0) } == [
            .init(text: "ab", threads: []), .init(text: "cd", threads: ["t"]), .init(text: "ef", threads: []),
        ])
    }

    // "overlapping highlights share the overlap"
    @Test func overlappingShareOverlap() {
        #expect(pieces(text: "abcdef", ranges: [r("t1", 0, 4), r("t2", 2, 6)]).map { PT($0) } == [
            .init(text: "ab", threads: ["t1"]), .init(text: "cd", threads: ["t1", "t2"]), .init(text: "ef", threads: ["t2"]),
        ])
    }

    // "out-of-range highlights are clamped, never crash"
    @Test func outOfRangeClamped() {
        #expect(pieces(text: "abc", ranges: [r("t", 1, 99)]).map { PT($0) } == [
            .init(text: "a", threads: []), .init(text: "bc", threads: ["t"]),
        ])
        #expect(pieces(text: "", ranges: [r("t", 0, 3)]).map { PT($0) } == [.init(text: "", threads: [])])
    }

    @Test func piecesUseUTF16Offsets() {
        let p = pieces(text: "𠀋 字", ranges: [r("t", 0, 2)])
        #expect(p.map { PT($0) } == [.init(text: "𠀋", threads: ["t"]), .init(text: " 字", threads: [])])
        #expect(p[0].range == NSRange(location: 0, length: 2))
    }

    @Test func tapPicksARealThreadOverTheDraft() {
        let ranges = [r(draftThreadId, 0, 4), r("t", 2, 6)]
        #expect(threadAt(offset: 3, text: "abcdef", ranges: ranges) == "t")
        #expect(threadAt(offset: 1, text: "abcdef", ranges: ranges) == draftThreadId)
        #expect(threadAt(offset: 6, text: "abcdef", ranges: ranges) == nil)
    }
}

// MARK: - Selection → anchor

@Suite struct AnchorForTests {
    @Test func surrogatePairSelectionMapsToUTF16Offsets() throws {
        let (anchor, quote) = try #require(anchorFor(range: NSRange(location: 0, length: 2), text: "𠀋 字", segmentId: "s1", side: .target))
        #expect(anchor == Anchor(startSeg: "s1", startOffset: 0, endSeg: "s1", endOffset: 2))
        #expect(quote == "𠀋")
    }

    @Test func emptyRangeIsNil() {
        #expect(anchorFor(range: NSRange(location: 1, length: 0), text: "𠀋 字", segmentId: "s1", side: .target) == nil)
    }

    @Test func whitespaceOnlyOrOutOfBoundsIsNil() {
        #expect(anchorFor(range: NSRange(location: 2, length: 1), text: "𠀋 字", segmentId: "s1", side: .source) == nil)
        #expect(anchorFor(range: NSRange(location: 3, length: 5), text: "𠀋 字", segmentId: "s1", side: .source) == nil)
    }
}

// MARK: - Highlighted text

#if canImport(UIKit)
@Suite struct AttributedTextTests {
    /// Review Focus 1: the background covers exactly the UTF-16 range of the anchor.
    @Test func backgroundCoversExactlyTheAnchor() {
        let s = attributedText(text: "𠀋 字", highlights: [HighlightRange(start: 0, end: 2, threadIds: ["t"])], focused: nil)
        #expect(s.string == "𠀋 字")
        var covered: [NSRange] = []
        s.enumerateAttribute(.backgroundColor, in: NSRange(location: 0, length: s.length)) { value, range, _ in
            if value != nil { covered.append(range) }
        }
        #expect(covered == [NSRange(location: 0, length: 2)])
    }

    @Test func focusedThreadIsDarker() {
        let hl = [HighlightRange(start: 0, end: 1, threadIds: ["a"]), HighlightRange(start: 2, end: 3, threadIds: ["b"])]
        let s = attributedText(text: "abc", highlights: hl, focused: "b")
        let a = s.attribute(.backgroundColor, at: 0, effectiveRange: nil) as? UIColor
        let b = s.attribute(.backgroundColor, at: 2, effectiveRange: nil) as? UIColor
        #expect(a == HighlightColors.normal)
        #expect(b == HighlightColors.focused)
    }
}
#endif

// MARK: - Composer

@Suite @MainActor struct ComposerModelTests {
    let lena = Member(id: "1", email: "lena@x.test", name: "Lena", role: "member", createdAt: "")
    let leo = Member(id: "2", email: "leo@x.test", name: "Leo", role: "member", createdAt: "")

    @Test func draftSurvivesPolls() {
        let m = ComposerModel(members: [lena])
        m.text = "half-typed"
        m.apply(poll: [lena, leo])
        #expect(m.text == "half-typed")
        #expect(m.members.count == 2)
    }

    @Test func choosingAMemberStoresAToken() {
        let m = ComposerModel(members: [lena, leo])
        m.text = "hi @le"
        #expect(m.query == "le")
        #expect(m.matches.map(\.name) == ["Lena", "Leo"])
        m.choose(lena)
        #expect(m.text == "hi @Lena ")
        #expect(m.query == nil)
        #expect(m.storedBody == "hi @[Lena](member:1)")
    }

    @Test func noQueryWithoutAt() {
        let m = ComposerModel(members: [lena])
        m.text = "email@x"
        #expect(m.query == nil)
    }

    @Test func editStartsFromStoredBody() {
        let m = ComposerModel(members: [lena], initial: "ok @[Lena](member:1)")
        #expect(m.text == "ok @Lena")
        #expect(m.storedBody == "ok @[Lena](member:1)")
    }

    @Test func removedMentionIsNotStored() {
        let m = ComposerModel(members: [lena])
        m.text = "hi @le"
        m.choose(lena)
        m.text = "hi there"
        #expect(m.storedBody == "hi there")
    }

    @Test func submitClearsOnlyOnSuccess() async {
        let m = ComposerModel(members: [])
        m.text = "  hello  "
        var sent: [String] = []
        await m.submit { sent.append($0); return false }
        #expect(m.text == "  hello  ")
        await m.submit { sent.append($0); return true }
        #expect(m.text == "")
        #expect(sent == ["hello", "hello"])
    }
}

// MARK: - Comments model

@Suite @MainActor struct CommentsModelTests {
    let me = Me(memberId: "m1", email: "a@x.test", name: "Ann", role: "member")

    @Test func createConflictAsksToSelectAgain() async {
        let api = FakeAPI()
        api.createThreadResult = .failure(APIError.server(status: 409, message: "Conflict"))
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        let a = Anchor(startSeg: "s1", startOffset: 0, endSeg: "s1", endOffset: 2)
        m.startDraft(side: .target, anchor: a, quote: "𠀋")
        let ok = await m.create(side: .target, anchor: a, quote: "𠀋", body: "hi")
        #expect(!ok)
        #expect(m.error == "The text changed, select again.")
        #expect(m.draft == nil)
    }

    @Test func createSendsAndFocusesTheNewThread() async {
        let api = FakeAPI()
        api.createThreadResult = .success("t9")
        api.commentsResult = .success([makeThread("t9")])
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        let a = Anchor(startSeg: "s1", startOffset: 0, endSeg: "s1", endOffset: 2)
        m.startDraft(side: .target, anchor: a, quote: "𠀋")
        #expect(await m.create(side: .target, anchor: a, quote: "𠀋", body: "hi"))
        #expect(api.state.createThreadCalls.first?.quote == "𠀋")
        #expect(m.draft == nil)
        #expect(m.focusedId == "t9")
        #expect(m.threads.map(\.id) == ["t9"])
    }

    @Test func otherServerErrorsAreShownVerbatim() async {
        let api = FakeAPI()
        api.createThreadResult = .failure(APIError.server(status: 400, message: "Comment is empty."))
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        let a = Anchor(startSeg: "s1", startOffset: 0, endSeg: "s1", endOffset: 1)
        _ = await m.create(side: .source, anchor: a, quote: "x", body: "")
        #expect(m.error == "Comment is empty.")
    }

    @Test func unreadCountCountsOnlyUnreadThreads() async {
        let api = FakeAPI()
        api.commentsResult = .success([
            makeThread("a", unread: true), makeThread("b"), makeThread("c", unread: true),
            makeThread("d", status: "resolved", unread: true),
        ])
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        await m.refresh()
        #expect(m.unreadCount == 2)
        #expect(m.openCount == 3)
    }

    @Test func openingAnUnreadThreadMarksItRead() async {
        let api = FakeAPI()
        api.commentsResult = .success([makeThread("a", unread: true)])
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        await m.refresh()
        await m.open("a")
        #expect(m.focusedId == "a")
        #expect(m.unreadCount == 0)
        #expect(api.state.markReadCalls == ["a"])
        await m.open("a")
        #expect(api.state.markReadCalls == ["a"])
    }

    @Test func resolveClearsFocusAndHidesTheHighlight() async {
        let api = FakeAPI()
        api.commentsResult = .success([makeThread("a")])
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        await m.refresh()
        await m.open("a")
        #expect(m.highlights(side: .target, order: ["s1"], lengths: ["s1": 4])["s1"]?.count == 1)
        api.commentsResult = .success([makeThread("a", status: "resolved")])
        await m.resolve("a")
        #expect(api.state.setStatusCalls.map(\.status) == [.resolved])
        #expect(m.focusedId == nil)
        #expect(m.highlights(side: .target, order: ["s1"], lengths: ["s1": 4]).isEmpty)
        await m.reopen("a")
        #expect(api.state.setStatusCalls.map(\.status) == [.resolved, .open])
    }

    @Test func draftIsHighlightedWhileWriting() {
        let m = CommentsModel(jobId: "j1", api: FakeAPI(), me: me)
        m.startDraft(side: .source, anchor: Anchor(startSeg: "s1", startOffset: 1, endSeg: "s1", endOffset: 3), quote: "bc")
        #expect(m.highlights(side: .source, order: ["s1"], lengths: ["s1": 4])["s1"] ==
                [HighlightRange(start: 1, end: 3, threadIds: [draftThreadId])])
        m.cancelDraft()
        #expect(m.highlights(side: .source, order: ["s1"], lengths: ["s1": 4]).isEmpty)
    }

    @Test func listTabsSortNewestFirst() async {
        let api = FakeAPI()
        api.commentsResult = .success([
            makeThread("old", updatedAt: "2026-12-01T00:00:00Z"), makeThread("new", updatedAt: "2026-12-20T00:00:00Z"),
            makeThread("done", status: "resolved"),
        ])
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        await m.refresh()
        #expect(m.threads(in: .open).map(\.id) == ["new", "old"])
        #expect(m.threads(in: .resolved).map(\.id) == ["done"])
    }

    @Test func editAndDeleteRights() {
        let m = CommentsModel(jobId: "j1", api: FakeAPI(), me: me)
        #expect(m.canEdit(makeComment("c", author: "m1")))
        #expect(!m.canEdit(makeComment("c", author: "m2")))
        #expect(!m.canDelete(makeComment("c", author: "m2"), in: makeThread("t")))
        let admin = CommentsModel(jobId: "j1", api: FakeAPI(), me: Me(memberId: "m9", email: nil, name: "Ad", role: "admin"))
        #expect(admin.canDelete(makeComment("c", author: "m2"), in: makeThread("t")))
        #expect(!admin.canEdit(makeComment("c", author: "m2")))
    }

    @Test func replyEditDeleteCallTheAPI() async {
        let api = FakeAPI()
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        #expect(await m.reply(threadId: "t", body: "yo"))
        #expect(await m.edit(commentId: "c", body: "fixed"))
        await m.delete(commentId: "c")
        #expect(api.state.replyCalls.map(\.body) == ["yo"])
        #expect(api.state.editCommentCalls.map(\.body) == ["fixed"])
        #expect(api.state.deleteCommentCalls == ["c"])
        api.commentActionResult = .failure(APIError.server(status: 403, message: "Not yours."))
        #expect(await m.reply(threadId: "t", body: "yo") == false)
        #expect(m.error == "Not yours.")
    }

    /// Fix round 1: "All comments" from a thread opened by a highlight/chip/new post shows the list, not a closed pane.
    @Test func allCommentsFromAFocusedThreadShowsTheList() async {
        let api = FakeAPI()
        api.commentsResult = .success([makeThread("a")])
        let m = CommentsModel(jobId: "j1", api: api, me: me)
        await m.refresh()
        #expect(!m.isPanePresented)
        await m.open("a")              // highlight tap, chip, or a just-posted thread
        #expect(m.isPanePresented)
        m.showList()
        #expect(m.isPanePresented)
        #expect(m.listOpen)
        #expect(m.focusedId == nil)
        m.close()
        #expect(!m.isPanePresented)
        #expect(!m.listOpen)
    }

    @Test func copyLinkURL() {
        #expect(CommentsModel.link(jobId: "j1", threadId: "t2").absoluteString
                == "https://dub-studio-zeta.vercel.app/studio/jobs/j1?comment=t2")
    }

    @Test func passcodeSessionCannotComment() {
        let m = CommentsModel(jobId: "j1", api: FakeAPI(), me: Me(memberId: nil, email: nil, name: "Team", role: "member"))
        #expect(!m.canComment)
        m.startDraft(side: .target, anchor: Anchor(startSeg: "s1", startOffset: 0, endSeg: "s1", endOffset: 1), quote: "a")
        #expect(m.draft == nil)
        #expect(m.error == "Sign in with your email to comment.")
    }
}

// MARK: - Relative time (time.ts `ago`)

@Suite struct AgoTests {
    @Test func relativeTimes() {
        let now = ISO8601DateFormatter().date(from: "2026-12-27T12:00:00Z")!
        #expect(ago("2026-12-27T11:59:30Z", now: now) == "just now")
        #expect(ago("2026-12-27T11:55:00Z", now: now) == "5 min ago")
        #expect(ago("2026-12-27T09:00:00Z", now: now) == "3 h ago")
        #expect(ago("2026-12-27T11:59:30.123+00:00", now: now) == "just now")
        #expect(ago("2026-12-24T12:00:00Z", now: now).contains("24"))
    }
}
