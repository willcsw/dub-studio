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

/// One discussion: the quote, its comments (Edit/Delete on your own), Resolve/Reopen, Copy link, and Reply.
struct ThreadView: View {
    let thread: ThreadDTO
    @Bindable var model: CommentsModel
    let onCopyLink: (URL) -> Void
    @State private var editing: String?
    @State private var deleting: (comment: CommentDTO, isFirst: Bool)?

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

            if thread.status == "resolved", let at = thread.resolvedAt {
                Text("Resolved \(ago(at))").font(.caption).foregroundStyle(.green)
            }

            if model.canComment && thread.status == "open" {
                ComposerView(members: model.members, placeholder: "Reply or add others with @", submitLabel: "Reply") { body in
                    await model.reply(threadId: thread.id, body: body)
                }
                .id("reply-\(thread.id)")
            }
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
                Text(verbatim: ago(c.createdAt) + (c.editedAt != nil ? String(localized: " (edited)") : ""))
                    .font(.caption).foregroundStyle(.secondary)
                Spacer(minLength: 0)
                if (model.canEdit(c) || model.canDelete(c)) && editing != c.id {
                    Menu {
                        if model.canEdit(c) {
                            Button { editing = c.id } label: { Label("Edit", systemImage: "pencil") }
                        }
                        if model.canDelete(c) {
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
