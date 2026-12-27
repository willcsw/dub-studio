import Foundation
import Observation

/// Pipeline step names as the web labels them (src/config/pipeline.ts `STEP_LABELS`).
public enum StepLabel {
    public static func label(_ step: String) -> String {
        switch step {
        case "transcribe": String(localized: "Transcribe")
        case "translate": String(localized: "Translate")
        case "review": String(localized: "AI review")
        case "synthesize": String(localized: "Voice")
        case "assemble": String(localized: "Combine")
        default: step
        }
    }
}

/// The status chip on a jobs-list row.
public struct JobChip: Equatable, Sendable {
    public enum Kind: Sendable { case uploading, running, paused, failed, done }

    public var text: String
    public var kind: Kind

    public init(_ job: JobSummary) {
        switch job.status {
        case "running":
            kind = .running
            text = job.currentStep.map { String(localized: "Running · \(StepLabel.label($0))") } ?? String(localized: "Running")
        case "paused":
            if let failed = job.failedStep {
                kind = .failed
                text = String(localized: "Failed · \(StepLabel.label(failed))")
            } else {
                kind = .paused
                text = String(localized: "Paused")
            }
        case "done":
            kind = .done
            text = String(localized: "Done")
        default:
            kind = .uploading
            text = String(localized: "Uploading")
        }
    }
}

/// The jobs list: cached rows first, refreshed from the server, polled every 5 s while a job runs.
@Observable @MainActor
public final class JobsListModel {
    static let cacheKey = "jobs"
    /// Global Constraints: the jobs list polls every 5 s while any job is running.
    public static let runningPollInterval: Duration = .seconds(5)

    public private(set) var jobs: [JobSummary] = []
    /// True once rows are on screen (from the cache or the server).
    public private(set) var hasLoaded = false
    /// The last refresh failed for lack of a connection; `jobs` are the cached ones.
    public private(set) var isOffline = false
    /// When the rows on screen were fetched, while offline.
    public private(set) var cachedAt: Date?
    /// A failed action (delete): shown once, as an alert.
    public var errorMessage: String?
    /// The last refresh or poll failed (not for lack of a connection): a banner above the list,
    /// cleared by the next good refresh, so a failing 5 s poll doesn't raise an alert each time.
    public private(set) var refreshError: String?
    /// Language code → label, from `GET /api/config`.
    public private(set) var languageLabels: [String: String] = [:]

    @ObservationIgnored private let api: any DubAPI
    @ObservationIgnored private let cache: Cache

    public init(api: any DubAPI, cache: Cache) {
        self.api = api
        self.cache = cache
    }

    public var anyRunning: Bool { jobs.contains { $0.status == "running" } }

    /// How long to wait before the next poll, or nil when nothing is running.
    public var pollInterval: Duration? { anyRunning ? Self.runningPollInterval : nil }

    /// Show the last-known rows before the first answer arrives.
    public func loadCached() async {
        guard !hasLoaded, let (saved, at) = await cache.load([JobSummary].self, key: Self.cacheKey) else { return }
        jobs = saved
        cachedAt = at
        hasLoaded = true
    }

    public func refresh() async {
        let generation = await cache.generation
        do {
            let fresh = try await api.jobs()
            jobs = fresh
            isOffline = false
            refreshError = nil
            cachedAt = nil
            hasLoaded = true
            await cache.save(fresh, key: Self.cacheKey, generation: generation)
            if languageLabels.isEmpty, let config = try? await api.config() {
                languageLabels = Dictionary(config.languages.map { ($0.code, $0.label) }, uniquingKeysWith: { a, _ in a })
            }
        } catch APIError.offline {
            isOffline = true
            hasLoaded = true
        } catch is CancellationError {
            // The view went away mid-request.
        } catch APIError.unauthorized {
            // SessionStore has signed out.
        } catch {
            refreshError = Self.message(for: error)
            hasLoaded = true
        }
    }

    /// Refresh every `pollInterval` until nothing is running or the task is cancelled.
    public func poll() async {
        while let interval = pollInterval {
            do { try await Task.sleep(for: interval) } catch { return }
            await refresh()
        }
    }

    public func delete(id: String) async {
        let generation = await cache.generation
        do {
            try await api.deleteJob(id: id)
            jobs.removeAll { $0.id == id }
            await cache.save(jobs, key: Self.cacheKey, generation: generation)
            await JobModel.forgetCached(jobId: id, in: cache)
        } catch APIError.unauthorized {
        } catch {
            errorMessage = Self.message(for: error)
        }
    }

    public func languageLabel(_ code: String) -> String { languageLabels[code] ?? code.uppercased() }

    static func message(for error: Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}

extension JobSummary {
    public var createdDate: Date? { APIClient.parseISO(createdAt) }
}
