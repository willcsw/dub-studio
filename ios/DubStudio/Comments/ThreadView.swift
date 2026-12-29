import SwiftUI
import DubStudioKit

/// The quoted text a thread is on, with the "text has changed" note when its anchor is lost.
struct QuoteView: View {
    let thread: ThreadDTO

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            if thread.anchorLost {
                Text("The text this comment was on has changed.")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.orange)
            }
            Text(verbatim: thread.anchorLost ? thread.originalQuote : thread.quote)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(2)
                .padding(.leading, 8)
                .overlay(alignment: .leading) {
                    Rectangle().fill(Color(HighlightColors.focused)).frame(width: 2)
                }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A comment body with mention chips; a chip shows the member's current name (as the web).
func commentBody(_ body: String, names: (String) -> String?) -> AttributedString {
    var out = AttributedString()
    for part in splitBody(body) {
        switch part {
        case .text(let t):
            out += AttributedString(t)
        case .mention(let id, let name):
            var chip = AttributedString("@" + (names(id) ?? name))
            chip.foregroundColor = .indigo
            chip.backgroundColor = Color.indigo.opacity(0.12)
            chip.inlinePresentationIntent = .stronglyEmphasized
            out += chip
        }
    }
    return out
}

/// An answer from PodBridge AI: paragraphs, bullets and bold, always as plain text (never HTML).
struct AIAnswerView: View {
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(parseAIMarkdown(text).enumerated()), id: \.offset) { _, block in
                switch block.kind {
                case .paragraph:
                    Text(runs(block.parts))
                case .bullet:
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(verbatim: "•").accessibilityHidden(true)
                        Text(runs(block.parts))
                    }
                }
            }
        }
        .font(.subheadline)
        .frame(maxWidth: .infinity, alignment: .leading)
        .textSelection(.enabled)
    }

    private func runs(_ parts: [AIPart]) -> AttributedString {
        parts.reduce(into: AttributedString()) { out, p in
            var run = AttributedString(p.text)
            if p.bold { run.inlinePresentationIntent = .stronglyEmphasized }
            out += run
        }
    }
}

/// "PodBridge AI is thinking…" / "couldn't answer" + Try again, under a thread's comments.
struct AIStatusView: View {
    let thread: ThreadDTO
    let canRetry: Bool
    let onRetry: () async -> Void
    @State private var retrying = false

    var body: some View {
        // Re-evaluated every few seconds so a stuck "thinking" turns into "Try again" after 2 minutes.
        TimelineView(.periodic(from: .now, by: 5)) { context in
            switch aiState(thread, now: context.date) {
            case .thinking:
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text("PodBridge AI is thinking…")
                }
                .font(.caption).foregroundStyle(.secondary)
                .accessibilityElement(children: .combine)
            case .failed:
                HStack(spacing: 8) {
                    Text("PodBridge AI couldn't answer.").font(.caption).foregroundStyle(.orange)
                    if canRetry {
                        Button("Try again") {
                            retrying = true
                            Task {
                                await onRetry()
                                retrying = false
                            }
                        }
                        .font(.caption.weight(.semibold))
                        .disabled(retrying)
                        .accessibilityIdentifier("retryAI")
                    }
                }
            case nil:
                EmptyView()
            }
        }
    }
}

/// One discussion: the quote, its comments (Edit/Delete on your own), Resolve/Reopen, Copy link, and Reply.
struct ThreadView: View {
    let thread: ThreadDTO
    @Bindable var model: CommentsModel
    let onCopyLink: (URL) -> Void
    @State private var editing: String?
    @State private var deleting: (comment: CommentDTO, isFirst: Bool)?
    /// Bumped when a pending answer goes stale, so the follow-up button comes back without a poll.
    @State private var staleTick = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 8) {
                QuoteView(thread: thread)
                if thread.unread {
                    Circle().fill(.indigo).frame(width: 8, height: 8)
                        .padding(.top, 4)
                        .accessibilityLabel(Text("New"))
                }
                if model.canComment {
                    if thread.status == "open" {
                        Button { Task { await model.resolve(thread.id) } } label: {
                            Image(systemName: "checkmark")
                        }
                        .accessibilityLabel(Text("Resolve"))
                        .accessibilityIdentifier("resolveThread")
                    } else {
                        Button("Reopen") { Task { await model.reopen(thread.id) } }
                            .accessibilityIdentifier("reopenThread")
                    }
                }
                Menu {
                    Button { onCopyLink(model.link(thread.id)) } label: {
                        Label("Copy link to comment", systemImage: "link")
                    }
                } label: {
                    Image(systemName: "ellipsis").frame(minWidth: 28, minHeight: 28)
                }
                .accessibilityLabel(Text("More"))
            }
            .buttonStyle(.borderless)

            ForEach(Array(thread.comments.enumerated()), id: \.element.id) { i, c in
                comment(c, isFirst: i == 0)
            }

            if thread.aiStatus != nil {
                AIStatusView(thread: thread, canRetry: model.canComment) { await model.retryAI(threadId: thread.id) }
            }

            if thread.status == "resolved", let at = thread.resolvedAt {
                Text("Resolved \(ago(at))").font(.caption).foregroundStyle(.green)
            }

            if model.canComment && thread.status == "open" {
                let _ = staleTick
                let followUp = thread.hasAI && aiState(thread) != .thinking
                ComposerView(members: model.members,
                             placeholder: thread.hasAI ? "Reply, or ask AI a follow-up" : "Reply or add others with @",
                             submitLabel: "Reply",
                             secondary: followUp ? ("Ask AI", "askAIFollowUp", { body in
                                 await model.askFollowUp(threadId: thread.id, question: body)
                             }) : nil) { body in
                    await model.reply(threadId: thread.id, body: body)
                }
                .id("reply-\(thread.id)")
            }
        }
        .task(id: thread.aiRequestedAt) {
            // Re-render once when a pending answer turns stale (2 minutes after it was asked).
            guard let stale = aiStaleDate(thread) else { return }
            let left = stale.timeIntervalSinceNow
            if left > 0 { try? await Task.sleep(for: .seconds(left + 0.5)) }
            if !Task.isCancelled { staleTick += 1 }
        }
        .onChange(of: thread.comments.filter(\.isAi).count) { old, new in
            if new > old { AccessibilityNotification.Announcement(String(localized: "PodBridge AI answered.")).post() }
        }
        .onChange(of: thread.aiStatus) { _, status in
            if status == "failed" { AccessibilityNotification.Announcement(String(localized: "PodBridge AI couldn't answer.")).post() }
        }
        .confirmationDialog(deleting?.isFirst == true ? "Delete this comment thread?" : "Delete this comment?",
                            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible) {
            Button("Delete", role: .destructive) {
                if let d = deleting { Task { await model.delete(commentId: d.comment.id) } }
                deleting = nil
            }
            Button("Cancel", role: .cancel) { deleting = nil }
        }
    }

    @ViewBuilder private func comment(_ c: CommentDTO, isFirst: Bool) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text(verbatim: c.authorName).font(.subheadline.weight(.semibold))
                if c.isAi {
                    Text("AI")
                        .font(.caption2.weight(.bold))
                        .padding(.horizontal, 5).padding(.vertical, 1)
                        .foregroundStyle(.indigo)
                        .background(Color.indigo.opacity(0.12), in: Capsule())
                        .accessibilityLabel(Text("AI answer by \(c.aiModel.map(modelLabel) ?? "PodBridge AI")"))
                }
                Text(verbatim: ago(c.createdAt) + (c.editedAt != nil ? String(localized: " (edited)") : ""))
                    .font(.caption).foregroundStyle(.secondary)
                Spacer(minLength: 0)
                if (model.canEdit(c) || model.canDelete(c, in: thread)) && editing != c.id {
                    Menu {
                        if model.canEdit(c) {
                            Button { editing = c.id } label: { Label("Edit", systemImage: "pencil") }
                        }
                        if model.canDelete(c, in: thread) {
                            Button(role: .destructive) { deleting = (c, isFirst) } label: { Label("Delete", systemImage: "trash") }
                        }
                    } label: {
                        Image(systemName: "ellipsis").frame(minWidth: 28, minHeight: 28)
                    }
                    .accessibilityLabel(Text("Comment actions"))
                }
            }
            if editing == c.id {
                ComposerView(members: model.members, initial: c.body, placeholder: "Edit comment", submitLabel: "Save",
                             autoFocus: true, onCancel: { editing = nil }) { body in
                    let ok = await model.edit(commentId: c.id, body: body)
                    if ok { editing = nil }
                    return ok
                }
            } else if c.isAi {
                AIAnswerView(text: c.body)
            } else {
                Text(commentBody(c.body, names: model.memberName))
                    .font(.subheadline)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
            }
        }
        .accessibilityElement(children: .contain)
    }
}
