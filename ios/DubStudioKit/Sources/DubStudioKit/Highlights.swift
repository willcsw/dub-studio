import Foundation

/// Length of a string in UTF-16 code units, the unit anchors use (same as JS `.length`).
public func utf16Length(_ s: String) -> Int { s.utf16.count }

public struct HighlightRange: Sendable, Hashable {
    public var start: Int
    public var end: Int
    public var threadIds: [String]
    public init(start: Int, end: Int, threadIds: [String]) {
        self.start = start; self.end = end; self.threadIds = threadIds
    }
}

/// Does the anchor include this line (first, last, or any line between)?
public func anchorCovers(order: [String], anchor a: Anchor, segId: String) -> Bool {
    guard let i = order.firstIndex(of: a.startSeg), let j = order.firstIndex(of: a.endSeg),
          let k = order.firstIndex(of: segId) else { return false }
    return k >= i && k <= j
}

/// Each line's highlight ranges for one column, from threads' anchors.
/// `lengths` are UTF-16 lengths of each line's text; one range per thread per line.
public func rangesBySegment(
    threads: [ThreadDTO], side: Side, order: [String], lengths: [String: Int]
) -> [String: [HighlightRange]] {
    var out: [String: [HighlightRange]] = [:]
    for t in threads {
        guard t.side == side, let a = t.anchor else { continue }
        guard let i = order.firstIndex(of: a.startSeg), let j = order.firstIndex(of: a.endSeg), j >= i else { continue }
        for k in i...j {
            let seg = order[k]
            let len = lengths[seg] ?? 0
            out[seg, default: []].append(HighlightRange(
                start: k == i ? a.startOffset : 0,
                end: k == j ? a.endOffset : len,
                threadIds: [t.id]))
        }
    }
    return out
}

// MARK: - Pieces (highlights.ts `pieces`)

/// The pseudo thread id of the comment being written (highlighted like the web's draft).
public let draftThreadId = "draft"

/// A run of one line's text with the threads highlighting all of it. `range` is in UTF-16 units.
public struct Piece: Sendable, Hashable {
    public var text: String
    public var threads: [String]
    public var range: NSRange
}

/// Split one line's text at highlight boundaries (overlaps allowed); offsets are UTF-16 units.
/// Out-of-range highlights are clamped; empty ones are dropped.
public func pieces(text: String, ranges: [HighlightRange]) -> [Piece] {
    let ns = text as NSString
    let len = ns.length
    let clamped = ranges.flatMap { r in r.threadIds.map { (id: $0, start: r.start, end: r.end) } }
        .map { (id: $0.id, start: max(0, min($0.start, len)), end: max(0, min($0.end, len))) }
        .filter { $0.start < $0.end }
    let cuts = Array(Set([0, len] + clamped.flatMap { [$0.start, $0.end] })).sorted()
    var out: [Piece] = []
    for i in 0..<max(0, cuts.count - 1) {
        let a = cuts[i], b = cuts[i + 1]
        let r = NSRange(location: a, length: b - a)
        out.append(Piece(text: ns.substring(with: r), threads: clamped.filter { $0.start <= a && $0.end >= b }.map(\.id), range: r))
    }
    return out.isEmpty ? [Piece(text: text, threads: [], range: NSRange(location: 0, length: len))] : out
}

/// The thread a tap at this UTF-16 offset opens: a real thread before the draft, nil outside highlights.
public func threadAt(offset: Int, text: String, ranges: [HighlightRange]) -> String? {
    guard let p = pieces(text: text, ranges: ranges).first(where: {
        !$0.threads.isEmpty && offset >= $0.range.location && offset < NSMaxRange($0.range)
    }) else { return nil }
    return p.threads.first { $0 != draftThreadId } ?? p.threads.first
}

// MARK: - Selection → anchor

/// A text view selection (an `NSRange`, UTF-16, the backend's units) as a comment anchor and quote.
/// Nil when nothing (or only whitespace) is selected, or the range doesn't fit the text.
public func anchorFor(range: NSRange, text: String, segmentId: String, side: Side) -> (Anchor, String)? {
    let ns = text as NSString
    guard range.location != NSNotFound, range.length > 0, range.location >= 0, NSMaxRange(range) <= ns.length else { return nil }
    let quote = ns.substring(with: range)
    // As the web's readSelection: a selection of only whitespace isn't a comment.
    guard !quote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
    return (Anchor(startSeg: segmentId, startOffset: range.location, endSeg: segmentId, endOffset: NSMaxRange(range)), quote)
}

#if canImport(UIKit)
import UIKit

/// Comment highlight backgrounds: yellow #fde68a (dark: amber at 35%), darker when focused;
/// the comment being written is indigo, as on the web.
public enum HighlightColors {
    private static func rgb(_ hex: UInt32, _ alpha: CGFloat = 1) -> UIColor {
        UIColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
                blue: CGFloat(hex & 0xff) / 255, alpha: alpha)
    }
    public static let normal = UIColor { $0.userInterfaceStyle == .dark ? rgb(0xf59e0b, 0.35) : rgb(0xfde68a) }
    public static let focused = UIColor { $0.userInterfaceStyle == .dark ? rgb(0xf59e0b, 0.6) : rgb(0xfbbf24) }
    public static let draft = UIColor { $0.userInterfaceStyle == .dark ? rgb(0x6366f1, 0.4) : rgb(0xe0e7ff) }
}

/// One line's text with comment highlights as background colours (UTF-16 ranges, overlaps allowed).
public func attributedText(text: String, highlights: [HighlightRange], focused: String?,
                           font: UIFont = .preferredFont(forTextStyle: .body),
                           color: UIColor = .label) -> NSAttributedString {
    let out = NSMutableAttributedString(string: text, attributes: [.font: font, .foregroundColor: color])
    for p in pieces(text: text, ranges: highlights) where !p.threads.isEmpty {
        let bg: UIColor = p.threads.contains(draftThreadId) ? HighlightColors.draft
            : (focused.map(p.threads.contains) ?? false) ? HighlightColors.focused : HighlightColors.normal
        out.addAttribute(.backgroundColor, value: bg, range: p.range)
    }
    return out
}
#endif
