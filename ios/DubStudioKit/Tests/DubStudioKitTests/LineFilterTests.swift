import Testing
@testable import DubStudioKit

@Suite struct LineFilterTests {
    // transcript.test.ts: "displayed target falls back from reviewed text to the draft to nothing"
    @Test func displayedTargetFallsBackFromReviewedTextToDraftToNothing() {
        #expect(displayedTarget(seg(draftText: "черновик", finalText: "итог")) == "итог")
        #expect(displayedTarget(seg(draftText: "черновик", finalText: nil)) == "черновик")
        #expect(displayedTarget(seg(draftText: nil, finalText: nil)) == nil)
    }

    // "a voiced line is too long only when it overruns its slot by more than 0.3 s"
    @Test func voicedLineIsTooLongOnlyWhenOverrunningSlotByMoreThanPointThree() {
        #expect(isLong(seg(ttsStatus: "done", ttsDurationS: 3.5)) == true)
        #expect(isLong(seg(ttsStatus: "done", ttsDurationS: 3.2)) == false)
        #expect(isLong(seg(ttsStatus: nil, ttsDurationS: 9)) == false)
    }

    // "filters pick the right lines and counts match"
    @Test func filtersPickTheRightLinesAndCountsMatch() {
        let lines = [
            seg(reviewStatus: "flagged"),
            seg(reviewStatus: "fixed"),
            seg(reviewStatus: "fixed", humanEdited: true),
            seg(ttsStatus: "done", ttsDurationS: 5),
            seg(),
        ]
        #expect(filterLines(lines, .all).count == 5)
        #expect(filterLines(lines, .flagged) == [lines[0]])
        #expect(filterLines(lines, .fixed) == [lines[1], lines[2]])
        #expect(filterLines(lines, .long) == [lines[3]])
        #expect(filterLines(lines, .edited) == [lines[2]])
        #expect(lineCounts(lines) == [.flagged: 1, .fixed: 2, .long: 1, .edited: 1])
    }
}
