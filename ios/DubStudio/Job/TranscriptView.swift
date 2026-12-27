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
    @Environment(\.horizontalSizeClass) private var hSize
    @Environment(\.verticalSizeClass) private var vSize

    /// Spec: "iPhone landscape and iPad (regular width): two columns". A non-Max iPhone in
    /// landscape is still horizontally compact, so a compact height counts too.
    private var twoColumns: Bool { hSize == .regular || vSize == .compact }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Transcript").font(.title3.weight(.semibold))
                Spacer()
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
                LazyVStack(alignment: .leading, spacing: twoColumns ? 0 : 10) {
                    ForEach(model.lines, id: \.id) { line in
                        LineRow(segment: line, twoColumns: twoColumns, isPlaying: playingLine == line.idx, actions: actions)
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
