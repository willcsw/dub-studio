import SwiftUI
import UIKit
import DubStudioKit

extension UIColor {
    /// Translation text: #6b21a8 in light mode; #d8b4fe (≥ 4.5:1 on dark backgrounds) in dark mode.
    static let translation = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0xd8 / 255, green: 0xb4 / 255, blue: 0xfe / 255, alpha: 1)
            : UIColor(red: 0x6b / 255, green: 0x21 / 255, blue: 0xa8 / 255, alpha: 1)
    }
}

/// One line's text in one column, exactly as stored, selectable like a document: the edit menu
/// gets "Comment", comment highlights sit behind the text, and tapping a highlight opens its thread.
///
/// Selections are `NSRange`s in UTF-16 units, the same units as the backend's anchor offsets.
struct SelectableText: UIViewRepresentable {
    let text: String
    let segmentId: String
    let side: Side
    let highlights: [HighlightRange]
    let focusedThreadId: String?
    let onComment: (CommentAnchor, String) -> Void
    let onTapHighlight: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.isScrollEnabled = false
        view.isEditable = false
        view.isSelectable = true
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.adjustsFontForContentSizeCategory = true
        view.backgroundColor = .clear
        view.dataDetectorTypes = []
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentHuggingPriority(.defaultHigh, for: .vertical)
        view.delegate = context.coordinator

        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapped(_:)))
        tap.delegate = context.coordinator
        view.addGestureRecognizer(tap)
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.parent = self
        let category = UIContentSizeCategory(context.environment.dynamicTypeSize)
        let font = UIFont.preferredFont(forTextStyle: .body, compatibleWith: UITraitCollection(preferredContentSizeCategory: category))
        // Rebuild only when something visible changed, so a poll doesn't drop the user's selection.
        let key = Key(text: text, highlights: highlights, focused: focusedThreadId, pointSize: font.pointSize)
        if context.coordinator.key != key {
            context.coordinator.key = key
            view.attributedText = attributedText(text: text, highlights: highlights, focused: focusedThreadId,
                                                 font: font, color: side == .target ? .translation : .label)
            view.invalidateIntrinsicContentSize()
        }
        view.accessibilityHint = side == .target ? String(localized: "Translation") : String(localized: "Original")
        view.accessibilityIdentifier = "lineText-\(side.rawValue)-\(segmentId)"
        view.accessibilityCustomActions = accessibilityActions(context.coordinator)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        let width = proposal.width ?? UIView.layoutFittingExpandedSize.width
        guard width.isFinite, width > 0 else { return nil }
        let fit = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        return CGSize(width: width, height: ceil(fit.height))
    }

    private func accessibilityActions(_ c: Coordinator) -> [UIAccessibilityCustomAction] {
        var actions = [UIAccessibilityCustomAction(name: String(localized: "Comment on line")) { [weak c] _ in
            c?.commentOnWholeLine()
            return true
        }]
        var seen = Set<String>()
        for p in pieces(text: text, ranges: highlights) {
            for id in p.threads where id != draftThreadId && seen.insert(id).inserted {
                actions.append(UIAccessibilityCustomAction(name: String(localized: "Open comment on “\(p.text)”")) { [weak c] _ in
                    c?.parent.onTapHighlight(id)
                    return true
                })
            }
        }
        return actions
    }

    struct Key: Equatable {
        var text: String
        var highlights: [HighlightRange]
        var focused: String?
        var pointSize: CGFloat
    }

    @MainActor
    final class Coordinator: NSObject, UITextViewDelegate, UIGestureRecognizerDelegate {
        var parent: SelectableText
        var key: Key?

        init(_ parent: SelectableText) { self.parent = parent }

        // MARK: Edit menu: "Comment"

        func textView(_ textView: UITextView, editMenuForTextIn range: NSRange,
                      suggestedActions: [UIMenuElement]) -> UIMenu? {
            guard anchorFor(range: range, text: parent.text, segmentId: parent.segmentId, side: parent.side) != nil else {
                return UIMenu(children: suggestedActions)
            }
            let comment = UIAction(title: String(localized: "Comment"), image: UIImage(systemName: "text.bubble")) { [weak self, weak textView] _ in
                guard let self, let textView else { return }
                self.comment(range: textView.selectedRange)
                textView.selectedRange = NSRange(location: 0, length: 0)
            }
            return UIMenu(children: [comment] + suggestedActions)
        }

        private func comment(range: NSRange) {
            guard let (anchor, quote) = anchorFor(range: range, text: parent.text, segmentId: parent.segmentId, side: parent.side) else { return }
            parent.onComment(anchor, quote)
        }

        func commentOnWholeLine() {
            comment(range: NSRange(location: 0, length: (parent.text as NSString).length))
        }

        // MARK: Tapping a highlight

        /// The thread under a point, only inside a highlighted character (else selection gets the touch).
        private func thread(at point: CGPoint, in textView: UITextView) -> String? {
            guard let range = textView.characterRange(at: point) else { return nil }
            let rect = textView.firstRect(for: range)
            guard rect.insetBy(dx: -2, dy: -2).contains(point) else { return nil }
            let offset = textView.offset(from: textView.beginningOfDocument, to: range.start)
            return threadAt(offset: offset, text: parent.text, ranges: parent.highlights)
        }

        func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool {
            guard let tv = g.view as? UITextView else { return false }
            return thread(at: g.location(in: tv), in: tv) != nil
        }

        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            true
        }

        /// Wait for the text view's double-tap to fail, so double-tapping a word inside a highlight selects it.
        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
            guard let tap = other as? UITapGestureRecognizer, other.view === g.view else { return false }
            return tap.numberOfTapsRequired >= 2
        }

        @objc func tapped(_ g: UITapGestureRecognizer) {
            guard g.state == .ended, let tv = g.view as? UITextView,
                  let id = thread(at: g.location(in: tv), in: tv) else { return }
            parent.onTapHighlight(id)
        }
    }
}
