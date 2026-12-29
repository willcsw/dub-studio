import Foundation
import Observation

// MARK: - Relative time (comments/time.ts `ago`)

/// Parse the server's timestamps (ISO 8601, with or without fractional seconds of any length).
func parseCommentDate(_ s: String) -> Date? {
    if let d = APIClient.parseISO(s) { return d }
    // Postgres can send microseconds ("…:00.123456+00:00"); keep milliseconds.
    guard let dot = s.firstIndex(of: ".") else { return nil }
    let digits = s[s.index(after: dot)...].prefix { $0.isNumber }
    let rest = s[s.index(after: dot)...].dropFirst(digits.count)
    return APIClient.parseISO(String(s[..<dot]) + "." + String(digits.prefix(3)) + rest)
}

/// "just now", "5 min ago", "3 h ago", else a short date like "Dec 24" (as the web).
public func ago(_ iso: String, now: Date = Date()) -> String {
    guard let date = parseCommentDate(iso) else { return "" }
    let s = max(0, now.timeIntervalSince(date))
    if s < 60 { return String(localized: "just now") }
    if s < 3600 { return String(localized: "\(Int(s / 60)) min ago") }
    if s < 86_400 { return String(localized: "\(Int(s / 3600)) h ago") }
    return date.formatted(.dateTime.month(.abbreviated).day())
}

// MARK: - Comments model

/// The comment being written: a selection in one column (not yet saved).
public struct CommentDraft: Sendable, Hashable {
    /// A comment, or a question for PodBridge AI ("Ask AI").
    public enum Kind: Sendable, Hashable { case comment, ai }
    public var side: Side
    public var anchor: Anchor
    public var quote: String
    public var kind: Kind = .comment
}

/// Tabs of the comments list.
public enum CommentsTab: String, CaseIterable, Sendable { case open, resolved }

/// A job's comment threads (mirrors the web's useComments + TranscriptDoc actions): polled every 5 s,
/// with the thread in focus, the comment being written, and every thread action.
@Observable @MainActor
public final class CommentsModel {
    public static let pollInterval: Duration = .seconds(5)
    public static let webBase = URL(string: "https://dub-studio-zeta.vercel.app")!

    public let jobId: String
    public let me: Me?
    public private(set) var threads: [ThreadDTO] = []
    public private(set) var members: [Member] = []
    public private(set) var hasLoaded = false
    /// The last refresh failed for lack of a connection: `threads` are the cached ones, read-only.
    public private(set) var isOffline = false
    /// The thread shown (highlight darker, card open), else nil.
    public var focusedId: String?
    public private(set) var draft: CommentDraft?
    /// The comments list is showing (the pane also shows for a focused thread or the draft).
    public private(set) var listOpen = false
    /// The last action's failure (server text verbatim), shown as a toast.
    public var error: String?

    @ObservationIgnored private let api: any DubAPI
    @ObservationIgnored private let cache: Cache?

    public init(jobId: String, api: any DubAPI, me: Me?, cache: Cache? = nil) {
        self.jobId = jobId
        self.api = api
        self.me = me
        self.cache = cache
    }

    static func cacheKey(_ jobId: String) -> String { "threads-\(jobId)" }

    // MARK: Derived

    /// Passcode sessions (no member id) can read but not comment; offline is read-only too.
    public var canComment: Bool { me?.memberId != nil && !isOffline }
    public var openCount: Int { threads.filter { $0.status == "open" }.count }
    /// Unread open threads (the web's "n new").
    public var unreadCount: Int { threads.filter { $0.unread && $0.status == "open" }.count }
    /// Whether the comments sheet (compact) / inspector (regular) is up.
    public var isPanePresented: Bool { listOpen || focusedId != nil }
    public var focused: ThreadDTO? { focusedId.flatMap { id in threads.first { $0.id == id } } }

    public func thread(_ id: String) -> ThreadDTO? { threads.first { $0.id == id } }

    /// The list's threads for a tab, most recently updated first.
    public func threads(in tab: CommentsTab) -> [ThreadDTO] {
        threads.filter { $0.status == tab.rawValue }.sorted { $0.updatedAt > $1.updatedAt }
    }

    /// Open, anchored threads plus the comment being written, as each line's highlight ranges.
    public func highlights(side: Side, order: [String], lengths: [String: Int]) -> [String: [HighlightRange]] {
        var shown = threads.filter { $0.status == "open" && $0.anchor != nil }
        if let d = draft {
            shown.append(ThreadDTO(id: draftThreadId, side: d.side, anchor: d.anchor, quote: d.quote, originalQuote: d.quote,
                                   anchorLost: false, status: "open", resolvedBy: nil, resolvedAt: nil, createdBy: "",
                                   createdAt: "", updatedAt: "", comments: [], unread: false))
        }
        return rangesBySegment(threads: shown, side: side, order: order, lengths: lengths)
    }

    /// Open, anchored threads starting on this line (the line's "💬 n" chip).
    public func threadsStarting(on segmentId: String) -> [ThreadDTO] {
        threads.filter { $0.status == "open" && $0.anchor?.startSeg == segmentId }
    }

    public func memberName(_ id: String) -> String? { members.first { $0.id == id }?.name }
    public func isMine(_ c: CommentDTO) -> Bool { me?.memberId != nil && me?.memberId == c.authorId }
    public func canEdit(_ c: CommentDTO) -> Bool { !c.isAi && isMine(c) }
    /// Your own comments; AI answers for whoever started the thread; anything for an admin.
    public func canDelete(_ c: CommentDTO, in thread: ThreadDTO) -> Bool {
        if me?.role == "admin" { return true }
        guard let id = me?.memberId else { return false }
        return c.isAi ? thread.createdBy == id : c.authorId == id
    }

    public static func link(jobId: String, threadId: String) -> URL {
        var c = URLComponents(url: webBase.appending(path: "studio/jobs/\(jobId)"), resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "comment", value: threadId)]
        return c.url!
    }

    public func link(_ threadId: String) -> URL { Self.link(jobId: jobId, threadId: threadId) }

    // MARK: Loading

    /// The last-known threads (shown offline, or until the first poll returns).
    public func loadCached() async {
        guard !hasLoaded, let cache, let (saved, _) = await cache.load([ThreadDTO].self, key: Self.cacheKey(jobId)) else { return }
        threads = saved
        hasLoaded = true
    }

    public func refresh() async {
        let generation = await cache?.generation
        do {
            let fresh = try await api.comments(jobId: jobId)
            threads = fresh
            hasLoaded = true
            isOffline = false
            if let f = focusedId, f != draftThreadId, thread(f) == nil { focusedId = nil }
            await cache?.save(fresh, key: Self.cacheKey(jobId), generation: generation)
        } catch APIError.offline {
            isOffline = true
            if !hasLoaded { await loadCached() }
        } catch {
            // Keep what we have; the next poll tries again (as the web).
        }
    }

    public func loadMembers() async {
        if let list = try? await api.members() { members = list }
    }

    /// Refresh now, then every 5 s until cancelled (view gone or app in background).
    public func poll() async {
        await loadCached()
        if members.isEmpty { await loadMembers() }
        while !Task.isCancelled {
            await refresh()
            do { try await Task.sleep(for: Self.pollInterval) } catch { return }
        }
    }

    // MARK: Focus and draft

    /// Show a thread; an unread one is marked read (optimistically, as the web).
    public func open(_ threadId: String) async {
        focusedId = threadId
        guard let i = threads.firstIndex(where: { $0.id == threadId }), threads[i].unread else { return }
        threads[i].unread = false
        try? await api.markRead(threadId: threadId)
    }

    /// Show every thread ("Comments" button, or "All comments" from a thread).
    public func showList() {
        listOpen = true
        focusedId = nil
    }

    /// Dismiss the pane: no list, no focus, no draft.
    public func close() {
        listOpen = false
        focusedId = nil
        draft = nil
    }

    public func startDraft(side: Side, anchor: Anchor, quote: String, kind: CommentDraft.Kind = .comment) {
        guard canComment else {
            error = me?.memberId != nil ? String(localized: "You're offline. Comments are read-only until you reconnect.")
                : kind == .ai ? String(localized: "Sign in with your email to ask AI.")
                : String(localized: "Sign in with your email to comment.")
            return
        }
        if kind == .ai && quote.utf16.count > AskAI.maxQuoteChars {
            error = String(localized: "Select up to \(String(AskAI.maxQuoteChars)) characters to ask about.")
            return
        }
        draft = CommentDraft(side: side, anchor: anchor, quote: quote, kind: kind)
        focusedId = draftThreadId
    }

    public func cancelDraft() {
        draft = nil
        if focusedId == draftThreadId { focusedId = nil }
    }

    // MARK: Actions

    /// Save a new thread. On 409 the text changed under the selection: "The text changed, select again."
    @discardableResult
    public func create(side: Side, anchor: Anchor, quote: String, body: String) async -> Bool {
        error = nil
        do {
            let id = try await api.createThread(jobId: jobId, side: side, anchor: anchor, quote: quote, body: body)
            draft = nil
            await refresh()
            focusedId = id
            return true
        } catch APIError.server(status: 409, _) {
            error = String(localized: "The text changed, select again.")
            cancelDraft()
            return false
        } catch {
            self.error = Self.message(error, fallback: String(localized: "Could not save the comment."))
            return false
        }
    }

    /// Save the draft with this body (for "Ask AI", the body is the question).
    public func submitDraft(body: String) async -> Bool {
        guard let d = draft else { return false }
        switch d.kind {
        case .comment: return await create(side: d.side, anchor: d.anchor, quote: d.quote, body: body)
        case .ai: return await ask(side: d.side, anchor: d.anchor, quote: d.quote, question: body)
        }
    }

    /// Ask PodBridge AI about a selection: a new thread whose first comment is the question.
    @discardableResult
    public func ask(side: Side, anchor: Anchor, quote: String, question: String) async -> Bool {
        error = nil
        do {
            let id = try await api.askAI(jobId: jobId, side: side, anchor: anchor, quote: quote, question: question)
            draft = nil
            await refresh()
            focusedId = id
            return true
        } catch APIError.server(status: 409, _) {
            error = String(localized: "The text changed, select again.")
            cancelDraft()
            return false
        } catch {
            self.error = Self.message(error, fallback: String(localized: "Could not ask AI."))
            return false
        }
    }

    /// A follow-up question to PodBridge AI in a thread (posted as your reply).
    public func askFollowUp(threadId: String, question: String) async -> Bool {
        await act(String(localized: "Could not ask AI.")) { try await $0.askAIAgain(threadId: threadId, question: question) }
    }

    /// Ask PodBridge AI to answer the thread's last question again.
    public func retryAI(threadId: String) async {
        await act(String(localized: "Could not ask AI.")) { try await $0.askAIAgain(threadId: threadId, question: nil) }
    }

    public func reply(threadId: String, body: String) async -> Bool {
        await act(String(localized: "Could not reply.")) { try await $0.reply(threadId: threadId, body: body) }
    }

    public func edit(commentId: String, body: String) async -> Bool {
        await act(String(localized: "Could not save.")) { try await $0.editComment(commentId: commentId, body: body) }
    }

    public func delete(commentId: String) async {
        await act(String(localized: "Could not delete.")) { try await $0.deleteComment(commentId: commentId) }
    }

    public func resolve(_ threadId: String) async {
        if focusedId == threadId { focusedId = nil }
        await act(String(localized: "Could not update.")) { try await $0.setStatus(threadId: threadId, status: .resolved) }
    }

    public func reopen(_ threadId: String) async {
        await act(String(localized: "Could not update.")) { try await $0.setStatus(threadId: threadId, status: .open) }
    }

    @discardableResult
    private func act(_ fallback: String, _ call: (any DubAPI) async throws -> Void) async -> Bool {
        error = nil
        var ok = true
        do {
            try await call(api)
        } catch APIError.unauthorized {
            ok = false
        } catch is CancellationError {
            ok = false
        } catch {
            self.error = Self.message(error, fallback: fallback)
            ok = false
        }
        await refresh()
        return ok
    }

    static func message(_ error: Error, fallback: String) -> String {
        if case APIError.server(let status, let message) = error, message == APIError.genericMessage(status) { return fallback }
        return (error as? LocalizedError)?.errorDescription ?? fallback
    }
}

// MARK: - Composer

/// A comment box with @mentions (mirrors Composer.tsx): typing "@" lists members filtered by the
/// following text; picking one inserts "@Name", saved as a mention token. `text` is never touched by polls.
@Observable @MainActor
public final class ComposerModel {
    public var text: String
    public private(set) var picked: [MentionRef]
    public private(set) var members: [Member]
    public private(set) var isBusy = false

    public init(members: [Member], initial: String = "") {
        let start = fromStored(initial)
        text = start.text
        picked = start.picked
        self.members = members
    }

    /// New member list from a poll; the draft stays as typed.
    public func apply(poll members: [Member]) { self.members = members }

    /// The text after an "@" at the end of the box (the caret), else nil.
    public var query: String? {
        let ns = text as NSString
        guard let re = try? NSRegularExpression(pattern: #"(^|\s)@([^\s@]{0,30})$"#),
              let m = re.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return ns.substring(with: m.range(at: 2))
    }

    /// Members whose name contains the query (case-insensitive), at most 6.
    public var matches: [Member] {
        guard let q = query else { return [] }
        return Array(members.filter { q.isEmpty || $0.name.localizedCaseInsensitiveContains(q) }.prefix(6))
    }

    /// Replace the "@query" being typed with "@Name ".
    public func choose(_ m: Member) {
        guard let q = query else { return }
        text = String(text.dropLast(q.count + 1)) + "@\(m.name) "
        if !picked.contains(where: { $0.id == m.id }) { picked.append(MentionRef(id: m.id, name: m.name)) }
    }

    /// The body to send: trimmed, each still-present "@Name" as a token.
    public var storedBody: String {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return toStored(t, picked: picked.filter { t.contains("@\($0.name)") })
    }

    public var canSubmit: Bool { !isBusy && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Send; the box empties only when it worked.
    public func submit(_ send: (String) async -> Bool) async {
        let body = storedBody
        guard !body.isEmpty, !isBusy else { return }
        isBusy = true
        let ok = await send(body)
        isBusy = false
        if ok {
            text = ""
            picked = []
        }
    }
}
