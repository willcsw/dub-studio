import Foundation

private let names = ["scribe": "ElevenLabs Scribe", "eleven": "ElevenLabs"]

private func cap(_ w: String) -> String { w.prefix(1).uppercased() + w.dropFirst() }

/// Capture groups of a full-string match, or nil.
private func match(_ pattern: String, _ s: String, caseInsensitive: Bool = false) -> [String]? {
    guard let re = try? NSRegularExpression(pattern: pattern, options: caseInsensitive ? [.caseInsensitive] : []) else { return nil }
    let ns = s as NSString
    guard let m = re.firstMatch(in: s, range: NSRange(location: 0, length: ns.length)) else { return nil }
    return (1..<m.numberOfRanges).map { ns.substring(with: m.range(at: $0)) }
}

/// Readable names for the AI models recorded on each step (mirrors src/lib/models.ts).
public func modelLabel(_ id: String) -> String {
    if id.hasPrefix("tokendock/") { return "\(modelLabel(String(id.dropFirst("tokendock/".count)))) via TokenDock" }
    if let g = match(#"^kimi-(.+)\z"#, id, caseInsensitive: true) {
        return "Kimi " + g[0].split(separator: "-", omittingEmptySubsequences: false).map { $0.uppercased() }.joined(separator: " ")
    }
    if let g = match(#"^claude-([a-z]+)-([0-9]+)-([0-9]+)(?:-[0-9]{8})?\z"#, id) {
        return "Claude \(cap(g[0])) \(g[1]).\(g[2])"
    }
    if let g = match(#"^deepseek-(.+)\z"#, id) {
        return "DeepSeek " + g[0].split(separator: "-", omittingEmptySubsequences: false).map { cap(String($0)) }.joined(separator: " ")
    }
    if let g = match(#"^(scribe|eleven)_(.+)\z"#, id) {
        let rest = g[1].split(separator: "_", omittingEmptySubsequences: false).map { w -> String in
            match(#"^v[0-9]"#, String(w)) != nil ? String(w) : cap(String(w))
        }.joined(separator: " ")
        return "\(names[g[0]]!) \(rest)"
    }
    return id
}

public func modelsLabel(_ models: [String]?) -> String {
    guard let models, !models.isEmpty else { return "model not recorded" }
    return models.map(modelLabel).joined(separator: " + ")
}

public func modelsLabel(_ model: String) -> String { modelsLabel([model]) }

public struct Credits: Sendable, Hashable {
    public var transcription: String
    public var translation: String
    public var review: String
    public var voice: String
    public init(transcription: String, translation: String, review: String, voice: String) {
        self.transcription = transcription; self.translation = translation
        self.review = review; self.voice = voice
    }
}

/// Which model did each step, from the steps' saved meta (`models` array, else `model`).
public func jobCredits(steps: [Step]) -> Credits {
    func pick(_ name: String) -> String {
        guard let meta = steps.first(where: { $0.step == name })?.meta else { return modelsLabel(nil as [String]?) }
        var value = meta["models"] ?? .null
        if value == .null { value = meta["model"] ?? .null }
        switch value {
        case .string(let s): return modelsLabel(s)
        case .array(let a): return modelsLabel(a.compactMap { if case .string(let s) = $0 { s } else { nil } })
        default: return modelsLabel(nil as [String]?)
        }
    }
    return Credits(transcription: pick("transcribe"), translation: pick("translate"),
                   review: pick("review"), voice: pick("synthesize"))
}

/// One line naming the models behind a transcript (source or translated).
public func creditText(_ c: Credits, side: Side) -> String {
    var parts = ["Transcribed by \(c.transcription)"]
    if side == .target { parts += ["Translated by \(c.translation)", "AI review by \(c.review)"] }
    return parts.joined(separator: " · ")
}
