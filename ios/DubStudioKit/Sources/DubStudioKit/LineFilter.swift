import Foundation

public enum LineFilter: String, Sendable, Hashable, CaseIterable { case all, flagged, fixed, long, edited }

/// The translation people see: the reviewed text, else the first draft.
public func displayedTarget(_ s: Segment) -> String? { s.finalText ?? s.draftText }

/// The voiced line runs noticeably longer than the original line's slot.
public func isLong(_ s: Segment) -> Bool {
    s.ttsStatus == "done" && (s.ttsDurationS ?? 0) > (s.endS - s.startS) + 0.3
}

private func matches(_ f: LineFilter, _ s: Segment) -> Bool {
    switch f {
    case .all: true
    case .flagged: s.reviewStatus == "flagged"
    case .fixed: s.reviewStatus == "fixed"
    case .long: isLong(s)
    case .edited: s.humanEdited
    }
}

public func filterLines(_ segs: [Segment], _ f: LineFilter) -> [Segment] {
    f == .all ? segs : segs.filter { matches(f, $0) }
}

/// Counts for every filter except `.all`.
public func lineCounts(_ segs: [Segment]) -> [LineFilter: Int] {
    var out: [LineFilter: Int] = [:]
    for f in LineFilter.allCases where f != .all { out[f] = segs.filter { matches(f, $0) }.count }
    return out
}
