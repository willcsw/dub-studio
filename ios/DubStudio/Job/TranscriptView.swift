import SwiftUI
import DubStudioKit

/// The transcript document: a filter menu with counts, then each line as a card (compact width)
/// or a two-column row matching the web (regular width, and iPhone landscape).
struct TranscriptView: View {
    @Bindable var model: JobModel
    let originalLanguage: String
    let dubbedLanguage: String
    let playingLine: Int?
    let actions: LineActions
    /// Nil until the comments have loaded (lines then show plain selectable text).
    var comments: CommentsModel?
    var onComment: (Side, CommentAnchor, String, CommentDraft.Kind) -> Void = { _, _, _, _ in }
    var onOpenThread: (String) -> Void = { _ in }
    @Environment(\.horizontalSizeClass) private var hSize
    @Environment(\.verticalSizeClass) private var vSize
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Spec: "iPhone landscape and iPad (regular width): two columns". A non-Max iPhone in
    /// landscape is still horizontally compact, so a compact height counts too. At accessibility
    /// text sizes lines are always cards, so the text has the full width to wrap in.
    private var twoColumns: Bool { (hSize == .regular || vSize == .compact) && !typeSize.isAccessibilitySize }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            // At accessibility text sizes the filter goes under the heading, so neither is squeezed.
            let header = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                                                      : AnyLayout(HStackLayout())
            header {
                Text("Transcript").font(.title3.weight(.semibold))
                if !typeSize.isAccessibilitySize { Spacer() }
                filterMenu
            }

            if let empty = model.emptyText {
                Text(verbatim: empty)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 32)
                    .accessibilityIdentifier("transcriptEmpty")
            } else {
                if twoColumns {
                    HStack(spacing: 20) {
                        Color.clear.frame(width: 64, height: 1)
                        Text("Original · \(originalLanguage)").frame(maxWidth: .infinity, alignment: .leading)
                        Text("Translation · \(dubbedLanguage)").foregroundStyle(Color.translation)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .font(.caption.weight(.semibold))
                    .textCase(.uppercase)
                    .foregroundStyle(.secondary)
                    .accessibilityHidden(true)
                    Divider()
                }
                let ranges = highlightRanges
                LazyVStack(alignment: .leading, spacing: twoColumns ? 0 : 10) {
                    ForEach(model.lines, id: \.id) { line in
                        LineRow(segment: line, twoColumns: twoColumns, isPlaying: playingLine == line.idx, actions: actions,
                                comments: lineComments(line, ranges))
                        if twoColumns { Divider() }
                    }
                }
            }

            Text(verbatim: model.credits)
                .font(.caption)
                .foregroundStyle(.secondary)
                .padding(.top, 4)
        }
    }

    /// Each line's highlight ranges in both columns (offsets are UTF-16, as the backend's).
    private var highlightRanges: (source: [String: [HighlightRange]], target: [String: [HighlightRange]])? {
        guard let comments else { return nil }
        let segs = model.segments
        let order = segs.map(\.id)
        let src = Dictionary(segs.map { ($0.id, utf16Length($0.sourceText)) }, uniquingKeysWith: { a, _ in a })
        let tgt = Dictionary(segs.map { ($0.id, utf16Length(displayedTarget($0) ?? "")) }, uniquingKeysWith: { a, _ in a })
        return (comments.highlights(side: .source, order: order, lengths: src),
                comments.highlights(side: .target, order: order, lengths: tgt))
    }

    private func lineComments(_ line: Segment,
                              _ ranges: (source: [String: [HighlightRange]], target: [String: [HighlightRange]])?) -> LineComments? {
        guard let comments, let ranges else { return nil }
        return LineComments(source: ranges.source[line.id] ?? [], target: ranges.target[line.id] ?? [],
                            focusedId: comments.focusedId,
                            threadIds: comments.threadsStarting(on: line.id).map(\.id),
                            onComment: onComment, onOpen: onOpenThread)
    }

    private var filterMenu: some View {
        let counts = model.counts
        return Menu {
            Picker("Show", selection: $model.filter) {
                Text("All (\(model.segments.count))").tag(LineFilter.all)
                Text("Flagged (\(counts[.flagged] ?? 0))").tag(LineFilter.flagged)
                Text("AI-fixed (\(counts[.fixed] ?? 0))").tag(LineFilter.fixed)
                Text("Too long (\(counts[.long] ?? 0))").tag(LineFilter.long)
                Text("Edited (\(counts[.edited] ?? 0))").tag(LineFilter.edited)
            }
        } label: {
            Label(filterTitle(counts), systemImage: "line.3.horizontal.decrease.circle")
                .font(.subheadline)
        }
        .accessibilityIdentifier("filterMenu")
    }

    private func filterTitle(_ counts: [LineFilter: Int]) -> String {
        switch model.filter {
        case .all: String(localized: "All (\(model.segments.count))")
        case .flagged: String(localized: "Flagged (\(counts[.flagged] ?? 0))")
        case .fixed: String(localized: "AI-fixed (\(counts[.fixed] ?? 0))")
        case .long: String(localized: "Too long (\(counts[.long] ?? 0))")
        case .edited: String(localized: "Edited (\(counts[.edited] ?? 0))")
        }
    }
}
