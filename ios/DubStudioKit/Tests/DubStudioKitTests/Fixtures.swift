import Foundation
@testable import DubStudioKit

nonisolated(unsafe) private var segCounter = 0

/// Test helper mirroring the `seg()` builder in src/lib/transcript.test.ts.
func seg(
    reviewStatus: String? = "ok",
    humanEdited: Bool = false,
    ttsStatus: String? = nil,
    ttsDurationS: Double? = nil,
    draftText: String? = "черновик",
    finalText: String? = nil
) -> Segment {
    segCounter += 1
    return Segment(
        id: "s\(segCounter)", jobId: "j", idx: segCounter, startS: 10, endS: 13, speaker: nil,
        sourceText: "原文", draftText: draftText, finalText: finalText,
        reviewStatus: reviewStatus, reviewNote: nil, humanEdited: humanEdited,
        ttsStatus: ttsStatus, ttsPath: nil, ttsDurationS: ttsDurationS, ttsSpeed: nil, updatedAt: ""
    )
}

func json<T: Decodable>(_ type: T.Type, _ s: String) throws -> T {
    try JSONDecoder().decode(T.self, from: Data(s.utf8))
}
