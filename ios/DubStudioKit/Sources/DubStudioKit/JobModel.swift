import Foundation
import Observation

// MARK: - Step text (mirrors src/app/studio/jobs/[id]/page.tsx)

/// "m:ss.s", as the web's `formatTime`.
public func formatTime(_ seconds: Double) -> String {
    let n = max(0, seconds)
    let m = Int(n / 60)
    // Round half away from zero, as JS `toFixed(1)` does for these values.
    let rem = (n.truncatingRemainder(dividingBy: 60) * 10).rounded() / 10
    let sec = String(format: "%04.1f", rem)
    return "\(m):\(sec)"
}

private func number(_ v: JSONValue?) -> Double? {
    switch v {
    case .number(let d): d
    case .string(let s): Double(s)
    default: nil
    }
}

/// A count as the web prints it (`${m.lines}`): integers without ".0".
private func show(_ v: JSONValue?) -> String {
    guard let d = number(v) else {
        if case .string(let s) = v { return s }
        return "undefined"
    }
    return d == d.rounded() && abs(d) < 1e15 ? String(Int(d)) : String(d)
}

/// " · by <model>" when the step recorded which model did it.
private func by(_ step: Step) -> String {
    switch step.meta["models"] ?? step.meta["model"] {
    case .string(let s) where !s.isEmpty: " · by \(modelsLabel(s))"
    case .array(let a) where !a.isEmpty:
        " · by \(modelsLabel(a.compactMap { if case .string(let s) = $0 { s } else { nil } }))"
    default: ""
    }
}

/// The step card's summary line, e.g. "19 lines · by DeepSeek Flash". Empty when there's nothing to say.
public func stepSummary(_ step: Step) -> String {
    let m = step.meta
    func truthy(_ k: String) -> Bool {
        if let d = number(m[k]) { return d != 0 }
        if case .string(let s) = m[k] { return !s.isEmpty }
        return false
    }
    // Unlike the web (which prints "undefined lines"), a count the step didn't record is left out.
    func lines(_ key: String, _ noun: String) -> String { number(m[key]).map { _ in "\(show(m[key])) \(noun)" } ?? "" }
    func trim(_ s: String) -> String { s.hasPrefix(" · ") ? String(s.dropFirst(3)) : s }
    if step.status == "pending", truthy("remaining") { return "\(show(m["remaining"])) lines left" }
    guard step.status == "done" else { return "" }
    switch step.step {
    case "transcribe":
        let d = truthy("duration_s") ? " · \(formatTime(number(m["duration_s"]) ?? 0))" : ""
        return trim("\(lines("lines", "lines"))\(d)\(by(step))")
    case "translate":
        let t = truthy("terms") ? " · \(show(m["terms"])) glossary terms" : ""
        return trim("\(lines("lines", "lines"))\(t)\(by(step))")
    case "review":
        func n(_ k: String) -> String { m[k] == nil || m[k] == .null ? "0" : show(m[k]) }
        return "\(n("ok")) ok · \(n("fixed")) fixed · \(n("flagged")) flagged\(by(step))"
    case "synthesize":
        let long = truthy("too_long") ? " · \(show(m["too_long"])) run long" : ""
        return trim("\(lines("lines", "lines voiced"))\(long)\(by(step))")
    case "assemble":
        let delay = truthy("max_delay_s") ? " · up to \(show(m["max_delay_s"]))s behind" : ""
        return trim("\(number(m["length_s"]) != nil ? "\(show(m["length_s"]))s track" : "")\(delay)")
    default:
        return ""
    }
}

/// The summary, else "Running…" / "Waiting".
public func stepStatusText(_ step: Step) -> String {
    let s = stepSummary(step)
    if !s.isEmpty { return s }
    switch step.status {
    case "running": return String(localized: "Running…")
    case "pending": return String(localized: "Waiting")
    default: return ""
    }
}

/// What VoiceOver reads for a step: "Translate, done, 19 lines, by DeepSeek Flash".
public func stepAccessibilityLabel(_ step: Step) -> String {
    let status: String = switch step.status {
    case "done": String(localized: "done")
    case "failed": String(localized: "failed")
    case "running": String(localized: "running")
    case "paused": String(localized: "paused")
    default: String(localized: "waiting")
    }
    var parts = [StepLabel.label(step.step), status]
    let summary = stepSummary(step)
    if !summary.isEmpty { parts.append(summary.replacingOccurrences(of: " · ", with: ", ")) }
    if let error = step.error, !error.isEmpty { parts.append(error) }
    return parts.joined(separator: ", ")
}

// MARK: - Signed URLs

public enum SignedURL {
    /// Never refetch sooner than this, so a short-lived or already-expired URL can't spin.
    public static let minimumRefreshDelay: TimeInterval = 5

    /// Seconds to wait before fetching a fresh signed URL: `lead` seconds before it expires, at least 5 s.
    public static func refreshDelay(expiresAt: Date, now: Date = Date(), lead: TimeInterval = 60) -> TimeInterval {
        max(minimumRefreshDelay, expiresAt.timeIntervalSince(now) - lead)
    }
}

// MARK: - Job page model

/// The job page: steps and their actions, the transcript and its filter, polling and the offline copy.
@Observable @MainActor
public final class JobModel {
    /// Global Constraints: 4 s while the job runs or a re-voice is pending, else 60 s.
    public static let fastPoll: Duration = .seconds(4)
    public static let slowPoll: Duration = .seconds(60)

    public let jobId: String
    public private(set) var detail: JobDetail?
    public private(set) var hasLoaded = false
    /// The last refresh failed for lack of a connection; `detail` is the cached copy.
    public private(set) var isOffline = false
    public private(set) var cachedAt: Date?
    /// Loading the job failed (and there's nothing to show).
    public var errorMessage: String?
    /// A step action or delete failed: the server's text, verbatim.
    public var actionError: String?
    public private(set) var isBusy = false
    public var filter: LineFilter = .all
    /// Lines saved here that the server hasn't re-voiced yet.
    public private(set) var pendingRevoice: Set<String> = []

    @ObservationIgnored private let api: any DubAPI
    @ObservationIgnored private let cache: Cache

    public init(jobId: String, api: any DubAPI, cache: Cache) {
        self.jobId = jobId
        self.api = api
        self.cache = cache
    }

    private var cacheKey: String { Self.cacheKey(jobId) }
    static func cacheKey(_ jobId: String) -> String { "job-\(jobId)" }

    /// A deleted job: drop its cached page and comment threads.
    public static func forgetCached(jobId: String, in cache: Cache) async {
        await cache.remove(key: cacheKey(jobId))
        await cache.remove(key: CommentsModel.cacheKey(jobId))
    }

    // MARK: Derived

    public var job: Job? { detail?.job }
    public var steps: [Step] { (detail?.steps ?? []).sorted { $0.position < $1.position } }
    public var segments: [Segment] { detail?.segments ?? [] }
    public var lines: [Segment] { filterLines(segments, filter) }
    public var counts: [LineFilter: Int] { lineCounts(segments) }
    public var isRunning: Bool { job?.status == "running" }

    /// What the transcript area says when it has no lines to show, else nil.
    public var emptyText: String? {
        if segments.isEmpty {
            if steps.first(where: { $0.step == "transcribe" })?.status == "running" {
                return String(localized: "Transcribing…")
            }
            return String(localized: "The transcript appears here after the first step.")
        }
        return lines.isEmpty ? String(localized: "No lines match this filter.") : nil
    }

    public var pollInterval: Duration { isRunning || !pendingRevoice.isEmpty ? Self.fastPoll : Self.slowPoll }

    public func canRetry(_ step: Step) -> Bool { step.status == "failed" }

    /// Redo on done or failed steps, only while the job isn't running (as the web).
    public func canRedo(_ step: Step) -> Bool {
        (step.status == "done" || step.status == "failed") && job != nil && !isRunning
    }

    public var canContinue: Bool { job?.status == "paused" && !steps.contains { $0.status == "failed" } }

    /// The web's confirmation text for Redo.
    public static func redoConfirmation(_ step: Step) -> String {
        let label = StepLabel.label(step.step)
        let base = String(localized: "Redo \"\(label)\" and every step after it?")
        return step.step == "translate" ? base + " " + String(localized: "Your manual edits will be lost.") : base
    }

    public var credits: String { creditText(jobCredits(steps: steps), side: .target) }

    // MARK: Loading

    public func loadCached() async {
        guard !hasLoaded, let (saved, at) = await cache.load(JobDetail.self, key: cacheKey) else { return }
        detail = saved
        cachedAt = at
        hasLoaded = true
    }

    public func refresh() async {
        let generation = await cache.generation
        do {
            let fresh = try await api.job(id: jobId)
            apply(fresh)
            isOffline = false
            cachedAt = nil
            errorMessage = nil
            hasLoaded = true
            await cache.save(fresh, key: cacheKey, generation: generation)
        } catch APIError.offline {
            isOffline = true
            hasLoaded = true
        } catch is CancellationError {
        } catch APIError.unauthorized {
        } catch {
            if detail == nil { errorMessage = Self.message(for: error) }
            hasLoaded = true
        }
    }

    private func apply(_ fresh: JobDetail) {
        detail = fresh
        // A saved line is done waiting once it's voiced (or skipped), or the job stopped running.
        if !pendingRevoice.isEmpty {
            let byId = Dictionary(fresh.segments.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            pendingRevoice = pendingRevoice.filter { id in
                guard let s = byId[id] else { return false }
                return s.ttsStatus == nil && fresh.job.status == "running"
            }
        }
    }

    /// Refresh every `pollInterval` until the task is cancelled (view gone or app in background).
    public func poll() async {
        while true {
            do { try await Task.sleep(for: pollInterval) } catch { return }
            await refresh()
        }
    }

    // MARK: Actions

    public func retry(_ step: Step) async { await act { try await $0.retry(id: self.jobId, step: step.step) } }
    public func redo(_ step: Step) async { await act { try await $0.redo(id: self.jobId, step: step.step) } }

    public func continueJob() async {
        let next = JobDetail.continueStep(steps)
        await act { try await $0.continueJob(id: self.jobId, step: next) }
    }

    private func act(_ call: (any DubAPI) async throws -> Void) async {
        actionError = nil
        isBusy = true
        defer { isBusy = false }
        do {
            try await call(api)
            await refresh()
        } catch APIError.unauthorized {
        } catch is CancellationError {
        } catch {
            actionError = Self.message(for: error)
        }
    }

    /// Delete the job. True when it's gone.
    public func delete() async -> Bool {
        actionError = nil
        isBusy = true
        defer { isBusy = false }
        do {
            try await api.deleteJob(id: jobId)
            await Self.forgetCached(jobId: jobId, in: cache)
            return true
        } catch APIError.unauthorized {
            return false
        } catch {
            actionError = Self.message(for: error)
            return false
        }
    }

    /// A line was saved ("Save & re-voice"): show it now and poll fast until it's voiced.
    public func lineSaved(_ segment: Segment) {
        guard var d = detail, let i = d.segments.firstIndex(where: { $0.id == segment.id }) else { return }
        d.segments[i] = segment
        detail = d
        if segment.ttsStatus == nil { pendingRevoice.insert(segment.id) }
    }

    public func segment(id: String) -> Segment? { segments.first { $0.id == id } }

    static func message(for error: Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}
