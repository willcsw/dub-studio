import Foundation

/// @mentions are stored in comment bodies as `@[Name](member:<id>)`.
public let mentionPattern = #"@\[([^\]\n]{1,60})\]\(member:([0-9a-zA-Z-]{1,64})\)"#
private let mentionRegex = try! NSRegularExpression(pattern: mentionPattern)

public struct MentionRef: Sendable, Hashable {
    public var id: String
    public var name: String
    public init(id: String, name: String) { self.id = id; self.name = name }
}

public enum BodyPart: Sendable, Hashable {
    case text(String)
    case mention(id: String, name: String)
}

public func mentionToken(name: String, id: String) -> String {
    let clean = name.filter { !"[]()\n".contains($0) }
    return "@[\(clean)](member:\(id))"
}

private func matches(_ body: String) -> [(range: NSRange, name: String, id: String)] {
    let ns = body as NSString
    return mentionRegex.matches(in: body, range: NSRange(location: 0, length: ns.length)).map {
        ($0.range, ns.substring(with: $0.range(at: 1)), ns.substring(with: $0.range(at: 2)))
    }
}

public func mentionIds(_ body: String) -> [String] {
    var seen = Set<String>(), out: [String] = []
    for m in matches(body) where seen.insert(m.id).inserted { out.append(m.id) }
    return out
}

public func splitBody(_ body: String) -> [BodyPart] {
    let ns = body as NSString
    var parts: [BodyPart] = []
    var last = 0
    for m in matches(body) {
        if m.range.location > last { parts.append(.text(ns.substring(with: NSRange(location: last, length: m.range.location - last)))) }
        parts.append(.mention(id: m.id, name: m.name))
        last = m.range.location + m.range.length
    }
    if last < ns.length || parts.isEmpty { parts.append(.text(ns.substring(from: last))) }
    return parts
}

/// Comment box text to stored body: each picked "@Name" becomes a token (longest names first).
public func toStored(_ text: String, picked: [MentionRef]) -> String {
    var out = text
    let byLength = picked.enumerated()
        .sorted { ($0.element.name.utf16.count, $1.offset) > ($1.element.name.utf16.count, $0.offset) }
        .map(\.element)
    for p in byLength {
        out = out.components(separatedBy: "@\(p.name)").joined(separator: "\u{0}\(p.id)\u{0}")
    }
    for p in picked {
        out = out.components(separatedBy: "\u{0}\(p.id)\u{0}").joined(separator: mentionToken(name: p.name, id: p.id))
    }
    return out
}

/// Stored body to comment box text plus the people it mentions (for editing).
public func fromStored(_ body: String) -> (text: String, picked: [MentionRef]) {
    let ns = body as NSString
    var picked: [MentionRef] = []
    var text = ""
    var last = 0
    for m in matches(body) {
        text += ns.substring(with: NSRange(location: last, length: m.range.location - last)) + "@" + m.name
        last = m.range.location + m.range.length
        if let i = picked.firstIndex(where: { $0.id == m.id }) { picked[i].name = m.name }
        else { picked.append(MentionRef(id: m.id, name: m.name)) }
    }
    text += ns.substring(from: last)
    return (text, picked)
}
