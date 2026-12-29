import Foundation

// MARK: - Ask AI (mirrors src/lib/ask-ai-shared.ts and src/lib/ai-markdown.ts)

public enum AskAI {
    /// The question the draft box starts with.
    public static let defaultQuestion = String(localized: "Explain this and check the translation")
    public static let maxQuestionChars = 500
    /// Longest selection (UTF-16 units, as the server's `.length`) a question can be about.
    public static let maxQuoteChars = 1000
    /// A pending answer older than this is treated as failed (and may be retried).
    public static let pendingSeconds: TimeInterval = 120
}

/// What a thread shows under its comments while PodBridge AI works or after it failed.
public enum AIState: Sendable, Equatable { case thinking, failed }

public func aiState(_ t: ThreadDTO, now: Date = Date()) -> AIState? {
    switch t.aiStatus {
    case "failed": return .failed
    case "pending":
        guard let at = t.aiRequestedAt.flatMap(parseCommentDate) else { return .failed }
        return now.timeIntervalSince(at) < AskAI.pendingSeconds ? .thinking : .failed
    default: return nil
    }
}

/// When a pending answer stops counting as "thinking", else nil (not pending, or no time).
public func aiStaleDate(_ t: ThreadDTO) -> Date? {
    guard t.aiStatus == "pending", let at = t.aiRequestedAt.flatMap(parseCommentDate) else { return nil }
    return at.addingTimeInterval(AskAI.pendingSeconds)
}

/// A run of an AI answer's text, bold or not.
public struct AIPart: Sendable, Equatable {
    public var text: String
    public var bold: Bool
    public init(_ text: String, bold: Bool = false) { self.text = text; self.bold = bold }
}

/// A paragraph or a bullet of an AI answer.
public struct AIBlock: Sendable, Equatable {
    public enum Kind: Sendable { case paragraph, bullet }
    public var kind: Kind
    public var parts: [AIPart]
    public init(_ kind: Kind, _ parts: [AIPart]) { self.kind = kind; self.parts = parts }
}

private func inlineParts(_ text: String) -> [AIPart] {
    var parts: [AIPart] = []
    var rest = Substring(text)
    while let open = rest.range(of: "**"),
          let close = rest[open.upperBound...].range(of: "**"),
          close.lowerBound > open.upperBound {
        if open.lowerBound > rest.startIndex { parts.append(AIPart(String(rest[..<open.lowerBound]))) }
        parts.append(AIPart(String(rest[open.upperBound..<close.lowerBound]), bold: true))
        rest = rest[close.upperBound...]
    }
    if !rest.isEmpty { parts.append(AIPart(String(rest))) }
    return parts
}

/// The small Markdown subset AI answers use: blank-line paragraphs, "- " bullets and **bold**.
/// Everything else (HTML included) stays literal text.
public func parseAIMarkdown(_ text: String) -> [AIBlock] {
    var blocks: [AIBlock] = []
    var para: [String] = []
    func flush() {
        if !para.isEmpty { blocks.append(AIBlock(.paragraph, inlineParts(para.joined(separator: "\n")))) }
        para = []
    }
    for raw in text.components(separatedBy: "\n") {
        let line = raw.replacingOccurrences(of: #"\s+$"#, with: "", options: .regularExpression)
        if let m = line.firstMatch(of: /^\s*[-*]\s+(.*)$/) {
            flush()
            blocks.append(AIBlock(.bullet, inlineParts(String(m.1))))
        } else if line.trimmingCharacters(in: .whitespaces).isEmpty {
            flush()
        } else {
            para.append(line)
        }
    }
    flush()
    return blocks
}
