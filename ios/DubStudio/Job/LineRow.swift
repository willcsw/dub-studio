import SwiftUI
import UIKit
import DubStudioKit

extension Color {
    /// Translation text: #6b21a8 in light mode; a lighter purple (≥ 4.5:1 on dark backgrounds) in dark mode.
    static let translation = Color(UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0xd8 / 255, green: 0xb4 / 255, blue: 0xfe / 255, alpha: 1)   // #d8b4fe
            : UIColor(red: 0x6b / 255, green: 0x21 / 255, blue: 0xa8 / 255, alpha: 1)   // #6b21a8
    })
}

/// One line's text in one column: exactly the stored string (never trimmed), selectable.
///
/// The slot Task 15 replaces with `SelectableText` (a `UITextView` with a "Comment" menu and highlights).
struct LineText: View {
    let text: String
    let segmentId: String
    let side: Side

    var body: some View {
        Text(verbatim: text)
            .font(.body)
            .foregroundStyle(side == .target ? Color.translation : Color.primary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
            .accessibilityHint(side == .target ? Text("Translation") : Text("Original"))
    }
}

/// What a line's long-press menu and buttons do. `comment` is nil until comments exist (Task 15).
struct LineActions {
    var playLine: (Segment) -> Void
    var playOriginal: (Segment) -> Void
    var playDub: ((Segment) -> Void)?
    var edit: (Segment) -> Void
    var comment: ((Segment) -> Void)?
}

/// A transcript line: a card (compact width) or a two-column row (regular width).
struct LineRow: View {
    let segment: Segment
    let twoColumns: Bool
    let isPlaying: Bool
    let actions: LineActions

    private var target: String? { displayedTarget(segment) }

    var body: some View {
        Group {
            if twoColumns {
                HStack(alignment: .top, spacing: 20) {
                    gutter(vertical: true).frame(width: 64, alignment: .leading)
                    LineText(text: segment.sourceText, segmentId: segment.id, side: .source)
                        .frame(maxWidth: .infinity, alignment: .topLeading)
                    translationColumn.frame(maxWidth: .infinity, alignment: .topLeading)
                }
                .padding(.vertical, 12)
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    gutter(vertical: false)
                    LineText(text: segment.sourceText, segmentId: segment.id, side: .source)
                    translationColumn
                }
                .padding(14)
                .background(.background.secondary, in: RoundedRectangle(cornerRadius: 12))
            }
        }
        .contentShape(Rectangle())
        .contextMenu { menu }
        .accessibilityElement(children: .contain)
        .accessibilityActions { menu }
        .id(segment.id)
    }

    // MARK: Parts

    private var canPlayLine: Bool { segment.ttsStatus == "done" }

    private func gutter(vertical: Bool) -> some View {
        let layout = vertical ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                              : AnyLayout(HStackLayout(spacing: 10))
        return layout {
            Text(verbatim: "#\(segment.idx + 1)")
            Button {
                actions.playLine(segment)
            } label: {
                HStack(spacing: 3) {
                    if canPlayLine {
                        Image(systemName: isPlaying ? "stop.fill" : "play.fill").imageScale(.small)
                    }
                    Text(verbatim: formatTime(segment.startS))
                }
            }
            .buttonStyle(.borderless)
            .disabled(!canPlayLine)
            .accessibilityLabel(isPlaying ? Text("Stop line \(segment.idx + 1)")
                                          : Text("Play line \(segment.idx + 1) at \(formatTime(segment.startS))"))
            Text(verbatim: String(format: "%.1fs", segment.endS - segment.startS))
                .accessibilityLabel(Text("\(String(format: "%.1f", segment.endS - segment.startS)) seconds"))
        }
        .font(.caption.monospaced())
        .foregroundStyle(.secondary)
    }

    @ViewBuilder private var translationColumn: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let target {
                LineText(text: target, segmentId: segment.id, side: .target)
            } else {
                Text("Not translated yet")
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            badges
            if let note = segment.reviewNote, !note.isEmpty {
                Text(verbatim: note).font(.caption).foregroundStyle(.secondary)
            }
            if segment.reviewStatus == "fixed", let draft = segment.draftText, !draft.isEmpty, draft != segment.finalText {
                DisclosureGroup {
                    Text(verbatim: draft)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                } label: {
                    Text("First draft").font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }

    @ViewBuilder private var badges: some View {
        let speed = segment.ttsSpeed ?? 0
        let hasBadges = segment.reviewStatus == "flagged" || segment.reviewStatus == "fixed" || segment.humanEdited
            || isLong(segment) || speed > 1
        if hasBadges {
            FlowLayout(spacing: 6) {
                if segment.reviewStatus == "flagged" { Badge(text: String(localized: "Flagged"), color: .orange) }
                if segment.reviewStatus == "fixed" { Badge(text: String(localized: "AI-fixed"), color: .teal) }
                if segment.humanEdited { Badge(text: String(localized: "Edited"), color: .purple) }
                if isLong(segment) {
                    let over = (segment.ttsDurationS ?? 0) - (segment.endS - segment.startS)
                    Badge(text: String(localized: "Runs \(String(format: "%.1f", over))s long"), color: .red)
                }
                if speed > 1 {
                    Text("spoken at \(speed.formatted(.number.precision(.fractionLength(0...2))))×")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }

    @ViewBuilder private var menu: some View {
        Button { actions.playOriginal(segment) } label: {
            Label("Play original from here", systemImage: "play")
        }
        if let playDub = actions.playDub {
            Button { playDub(segment) } label: {
                Label("Play dub from here", systemImage: "play.fill")
            }
        }
        if target != nil {
            Button { actions.edit(segment) } label: {
                Label("Edit line", systemImage: "pencil")
            }
        }
        if let comment = actions.comment {
            Button { comment(segment) } label: {
                Label("Comment on line", systemImage: "text.bubble")
            }
        }
    }
}

private struct Badge: View {
    let text: String
    let color: Color

    var body: some View {
        Text(verbatim: text)
            .font(.caption)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .foregroundStyle(color)
            .background(color.opacity(0.15), in: RoundedRectangle(cornerRadius: 4))
    }
}

/// Wraps its children onto new lines like text (badges at large Dynamic Type sizes).
struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(rows.count - 1, 0))
        let width = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for i in row.items {
                let size = subviews[i].sizeThatFits(ProposedViewSize(width: bounds.width, height: nil))
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row { var items: [Int] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = [Row()]
        for i in subviews.indices {
            let size = subviews[i].sizeThatFits(ProposedViewSize(width: width, height: nil))
            if !rows[rows.count - 1].items.isEmpty, rows[rows.count - 1].width + spacing + size.width > width {
                rows.append(Row())
            }
            var row = rows[rows.count - 1]
            row.width += (row.items.isEmpty ? 0 : spacing) + size.width
            row.height = max(row.height, size.height)
            row.items.append(i)
            rows[rows.count - 1] = row
        }
        return rows.filter { !$0.items.isEmpty }
    }
}
