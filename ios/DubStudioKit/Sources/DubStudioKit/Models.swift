import Foundation

/// Any JSON value. Used for `Step.meta`, whose keys are preserved exactly as sent.
public enum JSONValue: Codable, Sendable, Hashable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let n = try? c.decode(Double.self) { self = .number(n) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        }
    }
}

extension KeyedDecodingContainer {
    /// A numeric column that Postgres may serialise as a number or a numeric string.
    func lossyDouble(forKey key: Key) throws -> Double? {
        guard contains(key), try !decodeNil(forKey: key) else { return nil }
        if let d = try? decode(Double.self, forKey: key) { return d }
        let s = try decode(String.self, forKey: key)
        guard let d = Double(s.trimmingCharacters(in: .whitespaces)) else {
            throw DecodingError.dataCorruptedError(forKey: key, in: self, debugDescription: "Not a number: \(s)")
        }
        return d
    }

    func lossyInt(forKey key: Key) throws -> Int? {
        guard let d = try lossyDouble(forKey: key) else { return nil }
        return Int(d)
    }
}

public enum Side: String, Codable, Sendable, Hashable { case source, target }

public struct Job: Codable, Sendable, Hashable {
    public var id: String
    public var createdAt: String
    public var updatedAt: String
    public var createdBy: String?
    public var title: String
    public var sourceLang: String
    public var targetLang: String
    public var voiceId: String?
    public var status: String
    public var originalPath: String?
    public var originalName: String?
    public var originalMime: String?
    public var originalBytes: Int?
    public var durationS: Double?
    public var outputPath: String?
    public var leaseUntil: String?
    public var runToken: String?
    public var sourceUrl: String?

    enum CodingKeys: String, CodingKey {
        case id, title, status
        case createdAt = "created_at", updatedAt = "updated_at", createdBy = "created_by"
        case sourceLang = "source_lang", targetLang = "target_lang", voiceId = "voice_id"
        case originalPath = "original_path", originalName = "original_name", originalMime = "original_mime"
        case originalBytes = "original_bytes", durationS = "duration_s", outputPath = "output_path"
        case leaseUntil = "lease_until", runToken = "run_token", sourceUrl = "source_url"
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        updatedAt = try c.decode(String.self, forKey: .updatedAt)
        createdBy = try c.decodeIfPresent(String.self, forKey: .createdBy)
        title = try c.decode(String.self, forKey: .title)
        sourceLang = try c.decode(String.self, forKey: .sourceLang)
        targetLang = try c.decode(String.self, forKey: .targetLang)
        voiceId = try c.decodeIfPresent(String.self, forKey: .voiceId)
        status = try c.decode(String.self, forKey: .status)
        originalPath = try c.decodeIfPresent(String.self, forKey: .originalPath)
        originalName = try c.decodeIfPresent(String.self, forKey: .originalName)
        originalMime = try c.decodeIfPresent(String.self, forKey: .originalMime)
        originalBytes = try c.lossyInt(forKey: .originalBytes)
        durationS = try c.lossyDouble(forKey: .durationS)
        outputPath = try c.decodeIfPresent(String.self, forKey: .outputPath)
        leaseUntil = try c.decodeIfPresent(String.self, forKey: .leaseUntil)
        runToken = try c.decodeIfPresent(String.self, forKey: .runToken)
        sourceUrl = try c.decodeIfPresent(String.self, forKey: .sourceUrl)
    }
}

/// One row of `GET /api/jobs`.
public struct JobSummary: Codable, Sendable, Hashable {
    public var id: String
    public var createdAt: String
    public var createdBy: String?
    public var title: String
    public var sourceLang: String
    public var targetLang: String
    public var status: String
    public var durationS: Double?
    public var currentStep: String?
    public var failedStep: String?

    enum CodingKeys: String, CodingKey {
        case id, title, status
        case createdAt = "created_at", createdBy = "created_by"
        case sourceLang = "source_lang", targetLang = "target_lang", durationS = "duration_s"
        case currentStep = "current_step", failedStep = "failed_step"
    }

    public init(id: String, createdAt: String, createdBy: String?, title: String, sourceLang: String,
                targetLang: String, status: String, durationS: Double?, currentStep: String?, failedStep: String?) {
        self.id = id; self.createdAt = createdAt; self.createdBy = createdBy; self.title = title
        self.sourceLang = sourceLang; self.targetLang = targetLang; self.status = status
        self.durationS = durationS; self.currentStep = currentStep; self.failedStep = failedStep
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        createdBy = try c.decodeIfPresent(String.self, forKey: .createdBy)
        title = try c.decode(String.self, forKey: .title)
        sourceLang = try c.decode(String.self, forKey: .sourceLang)
        targetLang = try c.decode(String.self, forKey: .targetLang)
        status = try c.decode(String.self, forKey: .status)
        durationS = try c.lossyDouble(forKey: .durationS)
        currentStep = try c.decodeIfPresent(String.self, forKey: .currentStep)
        failedStep = try c.decodeIfPresent(String.self, forKey: .failedStep)
    }
}

public struct Step: Codable, Sendable, Hashable {
    public var jobId: String
    public var step: String
    public var position: Int
    public var status: String
    public var attempts: Int
    public var error: String?
    public var nextAttemptAt: String?
    public var startedAt: String?
    public var finishedAt: String?
    /// Keys are kept exactly as the server sent them (never snake/camel converted).
    public var meta: [String: JSONValue]

    enum CodingKeys: String, CodingKey {
        case step, position, status, attempts, error, meta
        case jobId = "job_id", nextAttemptAt = "next_attempt_at"
        case startedAt = "started_at", finishedAt = "finished_at"
    }

    public init(jobId: String, step: String, position: Int, status: String, attempts: Int, error: String?,
                nextAttemptAt: String?, startedAt: String?, finishedAt: String?, meta: [String: JSONValue]) {
        self.jobId = jobId; self.step = step; self.position = position; self.status = status
        self.attempts = attempts; self.error = error; self.nextAttemptAt = nextAttemptAt
        self.startedAt = startedAt; self.finishedAt = finishedAt; self.meta = meta
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        jobId = try c.decode(String.self, forKey: .jobId)
        step = try c.decode(String.self, forKey: .step)
        position = try c.decode(Int.self, forKey: .position)
        status = try c.decode(String.self, forKey: .status)
        attempts = try c.decode(Int.self, forKey: .attempts)
        error = try c.decodeIfPresent(String.self, forKey: .error)
        nextAttemptAt = try c.decodeIfPresent(String.self, forKey: .nextAttemptAt)
        startedAt = try c.decodeIfPresent(String.self, forKey: .startedAt)
        finishedAt = try c.decodeIfPresent(String.self, forKey: .finishedAt)
        meta = try c.decodeIfPresent([String: JSONValue].self, forKey: .meta) ?? [:]
    }
}

public struct Segment: Codable, Sendable, Hashable {
    public var id: String
    public var jobId: String
    public var idx: Int
    public var startS: Double
    public var endS: Double
    public var speaker: String?
    public var sourceText: String
    public var draftText: String?
    public var finalText: String?
    public var reviewStatus: String?   // "ok" | "fixed" | "flagged" | nil
    public var reviewNote: String?
    public var humanEdited: Bool
    public var ttsStatus: String?      // "done" | "skipped" | nil
    public var ttsPath: String?
    public var ttsDurationS: Double?
    public var ttsSpeed: Double?
    public var updatedAt: String

    enum CodingKeys: String, CodingKey {
        case id, idx, speaker
        case jobId = "job_id", startS = "start_s", endS = "end_s"
        case sourceText = "source_text", draftText = "draft_text", finalText = "final_text"
        case reviewStatus = "review_status", reviewNote = "review_note", humanEdited = "human_edited"
        case ttsStatus = "tts_status", ttsPath = "tts_path", ttsDurationS = "tts_duration_s"
        case ttsSpeed = "tts_speed", updatedAt = "updated_at"
    }

    public init(id: String, jobId: String, idx: Int, startS: Double, endS: Double, speaker: String?,
                sourceText: String, draftText: String?, finalText: String?, reviewStatus: String?,
                reviewNote: String?, humanEdited: Bool, ttsStatus: String?, ttsPath: String?,
                ttsDurationS: Double?, ttsSpeed: Double?, updatedAt: String) {
        self.id = id; self.jobId = jobId; self.idx = idx; self.startS = startS; self.endS = endS
        self.speaker = speaker; self.sourceText = sourceText; self.draftText = draftText
        self.finalText = finalText; self.reviewStatus = reviewStatus; self.reviewNote = reviewNote
        self.humanEdited = humanEdited; self.ttsStatus = ttsStatus; self.ttsPath = ttsPath
        self.ttsDurationS = ttsDurationS; self.ttsSpeed = ttsSpeed; self.updatedAt = updatedAt
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        jobId = try c.decode(String.self, forKey: .jobId)
        idx = try c.decode(Int.self, forKey: .idx)
        guard let s = try c.lossyDouble(forKey: .startS), let e = try c.lossyDouble(forKey: .endS) else {
            throw DecodingError.dataCorruptedError(forKey: .startS, in: c, debugDescription: "start_s/end_s required")
        }
        startS = s; endS = e
        speaker = try c.decodeIfPresent(String.self, forKey: .speaker)
        sourceText = try c.decode(String.self, forKey: .sourceText)
        draftText = try c.decodeIfPresent(String.self, forKey: .draftText)
        finalText = try c.decodeIfPresent(String.self, forKey: .finalText)
        reviewStatus = try c.decodeIfPresent(String.self, forKey: .reviewStatus)
        reviewNote = try c.decodeIfPresent(String.self, forKey: .reviewNote)
        humanEdited = try c.decode(Bool.self, forKey: .humanEdited)
        ttsStatus = try c.decodeIfPresent(String.self, forKey: .ttsStatus)
        ttsPath = try c.decodeIfPresent(String.self, forKey: .ttsPath)
        ttsDurationS = try c.lossyDouble(forKey: .ttsDurationS)
        ttsSpeed = try c.lossyDouble(forKey: .ttsSpeed)
        updatedAt = try c.decode(String.self, forKey: .updatedAt)
    }
}

/// `Anchor` for app code, where SwiftUI's `Anchor` shadows it.
public typealias CommentAnchor = Anchor

/// A comment range: offsets are UTF-16 code units into a line's exact stored text.
public struct Anchor: Codable, Sendable, Hashable {
    public var startSeg: String
    public var startOffset: Int
    public var endSeg: String
    public var endOffset: Int

    public init(startSeg: String, startOffset: Int, endSeg: String, endOffset: Int) {
        self.startSeg = startSeg; self.startOffset = startOffset
        self.endSeg = endSeg; self.endOffset = endOffset
    }
}

/// JSON keys are camelCase here (built in src/lib/comments.ts, not a raw DB row).
public struct CommentDTO: Codable, Sendable, Hashable {
    public var id: String
    public var authorId: String
    public var authorName: String
    public var body: String
    public var mentions: [String]
    public var createdAt: String
    public var editedAt: String?
    /// An answer from PodBridge AI (`authorId` is "ai"); missing in older servers and caches.
    public var isAi: Bool
    /// The model that wrote an AI answer.
    public var aiModel: String?

    public init(id: String, authorId: String, authorName: String, body: String,
                mentions: [String], createdAt: String, editedAt: String?, isAi: Bool = false, aiModel: String? = nil) {
        self.id = id; self.authorId = authorId; self.authorName = authorName; self.body = body
        self.mentions = mentions; self.createdAt = createdAt; self.editedAt = editedAt
        self.isAi = isAi; self.aiModel = aiModel
    }

    enum CodingKeys: String, CodingKey { case id, authorId, authorName, body, mentions, createdAt, editedAt, isAi, aiModel }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        authorId = try c.decode(String.self, forKey: .authorId)
        authorName = try c.decode(String.self, forKey: .authorName)
        body = try c.decode(String.self, forKey: .body)
        mentions = try c.decode([String].self, forKey: .mentions)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        editedAt = try c.decodeIfPresent(String.self, forKey: .editedAt)
        isAi = try c.decodeIfPresent(Bool.self, forKey: .isAi) ?? false
        aiModel = try c.decodeIfPresent(String.self, forKey: .aiModel)
    }
}

public struct ThreadDTO: Codable, Sendable, Hashable {
    public var id: String
    public var side: Side
    public var anchor: Anchor?
    public var quote: String
    public var originalQuote: String
    public var anchorLost: Bool
    public var status: String          // "open" | "resolved"
    public var resolvedBy: String?
    public var resolvedAt: String?
    public var createdBy: String
    public var createdAt: String
    public var updatedAt: String
    public var comments: [CommentDTO]
    public var unread: Bool
    /// "pending" while PodBridge AI answers, "failed" when it couldn't, else nil.
    public var aiStatus: String?
    /// When the current AI answer was requested (a pending answer goes stale after 2 minutes).
    public var aiRequestedAt: String?

    public init(id: String, side: Side, anchor: Anchor?, quote: String, originalQuote: String,
                anchorLost: Bool, status: String, resolvedBy: String?, resolvedAt: String?,
                createdBy: String, createdAt: String, updatedAt: String, comments: [CommentDTO], unread: Bool,
                aiStatus: String? = nil, aiRequestedAt: String? = nil) {
        self.id = id; self.side = side; self.anchor = anchor; self.quote = quote
        self.originalQuote = originalQuote; self.anchorLost = anchorLost; self.status = status
        self.resolvedBy = resolvedBy; self.resolvedAt = resolvedAt; self.createdBy = createdBy
        self.createdAt = createdAt; self.updatedAt = updatedAt; self.comments = comments; self.unread = unread
        self.aiStatus = aiStatus; self.aiRequestedAt = aiRequestedAt
    }

    /// PodBridge AI is part of this thread (an answer, or one pending or failed), so it offers "Ask AI" follow-ups.
    public var hasAI: Bool { aiStatus != nil || comments.contains { $0.isAi } }
}

/// One row of `GET /api/members` (raw DB columns, snake_case).
public struct Member: Codable, Sendable, Hashable {
    public var id: String
    public var email: String
    public var name: String
    public var role: String
    public var createdAt: String

    enum CodingKeys: String, CodingKey {
        case id, email, name, role
        case createdAt = "created_at"
    }

    public init(id: String, email: String, name: String, role: String, createdAt: String) {
        self.id = id; self.email = email; self.name = name; self.role = role; self.createdAt = createdAt
    }
}

/// `GET /api/me` → `{ me }`. memberId/email are null only for legacy passcode sessions.
public struct Me: Codable, Sendable, Hashable {
    public var memberId: String?
    public var email: String?
    public var name: String
    public var role: String

    public init(memberId: String?, email: String?, name: String, role: String) {
        self.memberId = memberId; self.email = email; self.name = name; self.role = role
    }
}

public struct LanguageOption: Codable, Sendable, Hashable {
    public var code: String
    public var label: String
    public init(code: String, label: String) { self.code = code; self.label = label }
}

/// Dotted-number version comparison for the update gate ("1.9" < "1.10").
public enum AppVersion {
    /// True when `version` is older than `minimum`. Unparseable input never gates.
    public static func isOlder(_ version: String, than minimum: String) -> Bool {
        guard let a = parts(version), let b = parts(minimum) else { return false }
        for i in 0..<max(a.count, b.count) {
            let x = i < a.count ? a[i] : 0, y = i < b.count ? b[i] : 0
            if x != y { return x < y }
        }
        return false
    }

    private static func parts(_ v: String) -> [Int]? {
        let pieces = v.split(separator: ".", omittingEmptySubsequences: false)
        let nums = pieces.compactMap { Int($0) }
        return !pieces.isEmpty && nums.count == pieces.count ? nums : nil
    }
}

public struct AppConfig: Codable, Sendable, Hashable {
    public var languages: [LanguageOption]
    public var maxUploadMb: Double
    public var maxDurationMin: Double
    public var minAppVersion: String

    public init(languages: [LanguageOption], maxUploadMb: Double, maxDurationMin: Double, minAppVersion: String) {
        self.languages = languages; self.maxUploadMb = maxUploadMb
        self.maxDurationMin = maxDurationMin; self.minAppVersion = minAppVersion
    }
}
