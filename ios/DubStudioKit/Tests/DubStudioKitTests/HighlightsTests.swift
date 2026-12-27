import Testing
@testable import DubStudioKit

private func thread(_ id: String, _ side: Side, _ anchor: Anchor?) -> ThreadDTO {
    ThreadDTO(
        id: id, side: side, anchor: anchor, quote: "", originalQuote: "", anchorLost: false,
        status: "open", resolvedBy: nil, resolvedAt: nil, createdBy: "m", createdAt: "", updatedAt: "",
        comments: [], unread: false
    )
}

@Suite struct HighlightsTests {
    // highlights.test.ts: "a multi-line highlight covers the end of the first line, middle lines, and the start of the last"
    @Test func multiLineHighlightCoversEndOfFirstMiddleAndStartOfLast() {
        let order = ["a", "b", "c", "d"]
        let lengths = ["a": 10, "b": 5, "c": 8, "d": 4]
        let m = rangesBySegment(
            threads: [thread("t", .target, Anchor(startSeg: "a", startOffset: 6, endSeg: "c", endOffset: 3))],
            side: .target, order: order, lengths: lengths)
        #expect(m["a"] == [HighlightRange(start: 6, end: 10, threadIds: ["t"])])
        #expect(m["b"] == [HighlightRange(start: 0, end: 5, threadIds: ["t"])])
        #expect(m["c"] == [HighlightRange(start: 0, end: 3, threadIds: ["t"])])
        #expect(m["d"] == nil)
    }

    // "threads on the other column or without an anchor are skipped"
    @Test func otherColumnOrNoAnchorSkipped() {
        let m = rangesBySegment(
            threads: [
                thread("s", .source, Anchor(startSeg: "a", startOffset: 0, endSeg: "a", endOffset: 2)),
                thread("x", .target, nil),
            ],
            side: .target, order: ["a"], lengths: ["a": 5])
        #expect(m.isEmpty)
    }

    // Added by brief: offsets are UTF-16 code units.
    @Test func offsetsAreUTF16Units() {
        let text = "𠀋 字"
        let lengths = ["a": text.utf16.count]
        #expect(lengths["a"] == 4)
        let m = rangesBySegment(
            threads: [thread("t", .target, Anchor(startSeg: "a", startOffset: 0, endSeg: "a", endOffset: 2))],
            side: .target, order: ["a"], lengths: lengths)
        #expect(m["a"] == [HighlightRange(start: 0, end: 2, threadIds: ["t"])])
        #expect(utf16Length("𠀋 字") == 4)
    }

    // Extra: anchorCovers and invalid ordering
    @Test func anchorCoversAndBadOrder() {
        let a = Anchor(startSeg: "a", startOffset: 0, endSeg: "c", endOffset: 1)
        #expect(anchorCovers(order: ["a", "b", "c", "d"], anchor: a, segId: "b"))
        #expect(!anchorCovers(order: ["a", "b", "c", "d"], anchor: a, segId: "d"))
        let bad = Anchor(startSeg: "c", startOffset: 0, endSeg: "a", endOffset: 1)
        #expect(rangesBySegment(threads: [thread("t", .target, bad)], side: .target, order: ["a", "b", "c"], lengths: [:]).isEmpty)
    }
}
