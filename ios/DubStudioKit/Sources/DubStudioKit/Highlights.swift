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
