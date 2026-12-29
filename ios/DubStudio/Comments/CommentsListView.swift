import SwiftUI
import UIKit
import DubStudioKit

/// Every thread of the job: Open / Resolved, unread dots, "text has changed" for lost anchors.
struct CommentsListView: View {
    @Bindable var model: CommentsModel
    let onSelect: (ThreadDTO) -> Void
    @State private var tab: CommentsTab = .open

    var body: some View {
        VStack(spacing: 12) {
            Picker("Show", selection: $tab) {
                Text("Open").tag(CommentsTab.open)
                Text("Resolved").tag(CommentsTab.resolved)
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("commentsTab")

            if model.isOffline {
                Label("Offline. Showing saved comments (read-only).", systemImage: "wifi.slash")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }

            let shown = model.threads(in: tab)
            if shown.isEmpty {
                Text("No comments here.")
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 40)
            } else {
                ForEach(shown, id: \.id) { t in
                    Button { onSelect(t) } label: { row(t) }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("threadRow-\(t.id)")
                }
            }
        }
    }

    private func row(_ t: ThreadDTO) -> some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 6) {
                QuoteView(thread: t)
                if let first = t.comments.first {
                    (Text(verbatim: first.authorName).fontWeight(.semibold) + Text(verbatim: "  ")
                        + Text(commentBody(first.body, names: model.memberName)))
                        .font(.subheadline)
                        .lineLimit(3)
                }
                HStack(spacing: 6) {
                    if t.comments.count > 1 {
                        Text("\(t.comments.count - 1) replies")
                    }
                    Text(verbatim: ago(t.updatedAt))
                }
                .font(.caption)
                .foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
            if t.unread {
                Circle().fill(.indigo).frame(width: 8, height: 8).padding(.top, 4)
                    .accessibilityLabel(Text("New"))
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.background, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(.separator))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

/// What the comments sheet (compact) / inspector (regular) shows: the comment being written,
/// the focused thread, or the list.
struct CommentsPane: View {
    @Bindable var model: CommentsModel
    let onSelect: (ThreadDTO) -> Void
    let onClose: () -> Void
    @State private var toast: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let draft = model.draft, model.focusedId == draftThreadId {
                        Text(verbatim: model.me?.name ?? "").font(.subheadline.weight(.semibold))
                        Text(verbatim: draft.quote)
                            .font(.caption).foregroundStyle(.secondary).lineLimit(2)
                            .padding(.leading, 8)
                            .overlay(alignment: .leading) { Rectangle().fill(Color(HighlightColors.focused)).frame(width: 2) }
                        if draft.kind == .ai {
                            ComposerView(members: model.members, initial: AskAI.defaultQuestion, placeholder: "Ask about this text…",
                                         submitLabel: "Ask AI", autoFocus: true, maxLength: AskAI.maxQuestionChars,
                                         onCancel: { model.cancelDraft() }) { body in
                                await model.submitDraft(body: body)
                            }
                            .id(draft)
                        } else {
                            ComposerView(members: model.members, placeholder: "Comment or add others with @", submitLabel: "Comment",
                                         autoFocus: true, onCancel: { model.cancelDraft() }) { body in
                                await model.submitDraft(body: body)
                            }
                            .id(draft)
                        }
                    } else if let thread = model.focused {
                        ThreadView(thread: thread, model: model) { url in
                            UIPasteboard.general.url = url
                            show(String(localized: "Link copied"))
                        }
                        .id(thread.id)
                    } else {
                        CommentsListView(model: model, onSelect: onSelect)
                    }
                }
                .padding()
            }
            .navigationTitle(Text("Comments"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if model.focusedId != nil && model.focusedId != draftThreadId {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { model.showList() } label: { Label("All comments", systemImage: "chevron.backward") }
                            .labelStyle(.titleAndIcon)
                            .accessibilityIdentifier("allComments")
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { onClose() } label: { Label("Close", systemImage: "xmark") }
                        .accessibilityIdentifier("closeComments")
                }
            }
            .overlay(alignment: .bottom) {
                if let text = toast ?? model.error {
                    ToastView(text: text)
                }
            }
            .onChange(of: model.error) { _, e in
                guard e != nil else { return }
                Task { try? await Task.sleep(for: .seconds(2.5)); if model.error == e { model.error = nil } }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationBackgroundInteraction(.enabled(upThrough: .medium))
    }

    private func show(_ text: String) {
        toast = text   // ToastView announces it
        Task { try? await Task.sleep(for: .seconds(2.5)); if toast == text { toast = nil } }
    }
}

/// A short message at the bottom (the web's toast).
struct ToastView: View {
    let text: String

    var body: some View {
        Text(verbatim: text)
            .font(.subheadline)
            .foregroundStyle(.white)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(Color.black.opacity(0.85), in: RoundedRectangle(cornerRadius: 10))
            .padding(.bottom, 16)
            .accessibilityIdentifier("toast")
            .announcing(text)
    }
}
