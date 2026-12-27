import Foundation
import Observation

/// An upload the app started and hasn't finished with: the server job is still `uploading`.
/// Kept on disk so a killed app can sort it out on the next launch.
public struct PendingUpload: Codable, Sendable, Hashable, Identifiable {
    public var jobId: String
    /// The copy's file name inside the uploads folder. Relative on purpose: the app
    /// container's absolute path can change between launches and updates.
    public var filePath: String
    /// The background `URLSessionTask.taskIdentifier`, or nil before the PUT started or once it
    /// was given up. Informational only: identifiers repeat across launches, so callbacks and
    /// "is it still running" go by the task's `taskDescription` (the job id).
    public var taskId: Int?
    // What Retry needs to create a fresh job.
    public var title: String
    public var fileName: String
    public var contentType: String
    public var size: Int
    public var durationS: Double?
    public var sourceLang: String
    public var targetLang: String

    public var id: String { jobId }

    public init(jobId: String, filePath: String, taskId: Int?, title: String, fileName: String, contentType: String,
                size: Int, durationS: Double?, sourceLang: String, targetLang: String) {
        self.jobId = jobId; self.filePath = filePath; self.taskId = taskId; self.title = title
        self.fileName = fileName; self.contentType = contentType; self.size = size; self.durationS = durationS
        self.sourceLang = sourceLang; self.targetLang = targetLang
    }
}

/// `pending.json` in the uploads folder.
public struct PendingUploadStore: Sendable {
    public let directory: URL
    public init(directory: URL) { self.directory = directory }

    var file: URL { directory.appendingPathComponent("pending.json") }

    public func load() -> [PendingUpload] {
        guard let data = try? Data(contentsOf: file) else { return [] }
        return (try? JSONDecoder().decode([PendingUpload].self, from: data)) ?? []
    }

    public func save(_ records: [PendingUpload]) {
        do {
            try UploadCoordinator.prepare(directory)
            try JSONEncoder().encode(records).write(to: file, options: .atomic)
        } catch {
            // Best effort: losing the file only loses the "Upload didn't finish" prompt.
        }
    }
}

/// Starts PUTs on the background session. The app's `Uploader` implements it.
@MainActor
public protocol UploadTransport: AnyObject {
    /// Start a background PUT of `file` to `url`, tagged with `jobId` (the task's
    /// `taskDescription`, which callbacks are routed by); returns the task identifier.
    func startUpload(file: URL, to url: URL, contentType: String, jobId: String) throws -> Int
    /// Job ids (task descriptions) of upload tasks the background session still has.
    func liveUploadJobIds() async -> Set<String>
    /// Cancel every upload task (sign-out).
    func cancelAll()
}

/// Owns pending uploads: starts them, follows their progress, starts the job when the
/// file arrives, and turns uploads that died with the app into "Upload didn't finish".
@Observable @MainActor
public final class UploadCoordinator {
    /// Every pending upload, in progress or interrupted.
    public private(set) var records: [PendingUpload]
    /// Uploads that didn't finish: shown with Retry / Discard (Review Focus 4).
    public private(set) var interruptedUploads: [PendingUpload] = []
    /// jobId → fraction sent (0…1).
    public private(set) var progress: [String: Double] = [:]
    /// A Retry or Discard that failed, shown under the row.
    public private(set) var errorMessage: String?
    /// Called with the job id once a finished upload has started its job.
    @ObservationIgnored public var onJobStarted: (@MainActor (String) -> Void)?

    @ObservationIgnored private let api: any DubAPI
    @ObservationIgnored private let transport: any UploadTransport
    @ObservationIgnored private let store: PendingUploadStore
    @ObservationIgnored public let directory: URL
    /// Job ids with a startJob / retry / discard in flight, so racing callbacks act once.
    @ObservationIgnored private var busy: Set<String> = []
    @ObservationIgnored private var reconciled = false

    public nonisolated static var defaultDirectory: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("uploads", isDirectory: true)
    }

    public init(api: any DubAPI, transport: any UploadTransport, directory: URL = UploadCoordinator.defaultDirectory) {
        self.api = api
        self.transport = transport
        self.directory = directory
        self.store = PendingUploadStore(directory: directory)
        self.records = store.load()
    }

    /// Uploads still sending.
    public var activeUploads: [PendingUpload] {
        let stuck = Set(interruptedUploads.map(\.jobId))
        return records.filter { !stuck.contains($0.jobId) }
    }

    public func clearError() { errorMessage = nil }

    // MARK: Files

    /// Copy a picked file to `uploads/<uuid>.<ext>` so it outlives the picker's
    /// security-scoped access and can be sent from disk by the background session.
    public nonisolated static func importCopy(of source: URL, into directory: URL = defaultDirectory) throws -> URL {
        try prepare(directory)
        let ext = source.pathExtension.isEmpty ? "bin" : source.pathExtension.lowercased()
        let dest = directory.appendingPathComponent("\(UUID().uuidString).\(ext)")
        let scoped = source.startAccessingSecurityScopedResource()
        defer { if scoped { source.stopAccessingSecurityScopedResource() } }
        try FileManager.default.copyItem(at: source, to: dest)
        return dest
    }

    /// Create the uploads folder, excluded from iCloud/iTunes backup (copies are temporary).
    public nonisolated static func prepare(_ directory: URL) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var dir = directory
        try dir.setResourceValues(values)
    }

    private func fileURL(_ r: PendingUpload) -> URL { directory.appendingPathComponent(r.filePath) }

    // MARK: Start

    /// Record the upload, then start the background PUT.
    public func enqueue(jobId: String, file: URL, uploadURL: URL, title: String, fileName: String, contentType: String,
                        size: Int, durationS: Double?, sourceLang: String, targetLang: String) throws {
        var r = PendingUpload(jobId: jobId, filePath: file.lastPathComponent, taskId: nil, title: title,
                              fileName: fileName, contentType: contentType, size: size, durationS: durationS,
                              sourceLang: sourceLang, targetLang: targetLang)
        records.append(r)
        persist()
        do {
            r.taskId = try transport.startUpload(file: fileURL(r), to: uploadURL, contentType: contentType, jobId: jobId)
        } catch {
            markInterrupted(jobId)
            throw error
        }
        update(r)
        progress[jobId] = 0
    }

    // MARK: Session callbacks

    /// `jobId` is the task's `taskDescription`; tasks without one (or for a record we no longer
    /// have, or one already given up) are ignored.
    public func taskProgressed(jobId: String?, fraction: Double) {
        guard let r = activeRecord(jobId) else { return }
        progress[r.jobId] = min(max(fraction, 0), 1)
    }

    /// The PUT ended. `failed` is a transport error; `statusCode` the storage answer.
    public func taskFinished(jobId: String?, statusCode: Int?, failed: Bool) async {
        guard let r = activeRecord(jobId) else { return }
        progress[r.jobId] = nil
        if failed || !(200..<300).contains(statusCode ?? 0) {
            markInterrupted(r.jobId)
            return
        }
        await startJob(r, showOnlyOn409: false)
    }

    // MARK: Launch

    /// For each record whose task is gone: `startJob` first. 200 means the file arrived
    /// (clear it silently); only a 409 shows "Upload didn't finish". Runs once per launch.
    public func reconcile() async {
        guard !reconciled else { return }
        reconciled = true
        let live = await transport.liveUploadJobIds()
        for r in records where !live.contains(r.jobId) {
            await startJob(r, showOnlyOn409: true)
        }
    }

    private func startJob(_ r: PendingUpload, showOnlyOn409: Bool) async {
        guard !busy.contains(r.jobId) else { return }
        busy.insert(r.jobId)
        defer { busy.remove(r.jobId) }
        do {
            try await api.startJob(id: r.jobId)
            finish(r.jobId)
            onJobStarted?(r.jobId)
        } catch APIError.server(status: 409, _) {
            markInterrupted(r.jobId)
        } catch APIError.server(status: 404, _) {
            finish(r.jobId)   // the job was deleted elsewhere
        } catch {
            // Offline or a server hiccup: keep the record; the next launch asks again.
            // A finished PUT whose start failed is still worth a visible prompt.
            if !showOnlyOn409 { markInterrupted(r.jobId) }
        }
    }

    // MARK: Retry / Discard

    /// Re-PUT the kept copy into a fresh job, then delete the stale one.
    public func retry(jobId: String) async {
        guard let old = records.first(where: { $0.jobId == jobId }), !busy.contains(jobId) else { return }
        busy.insert(jobId)
        defer { busy.remove(jobId) }
        errorMessage = nil
        let file = fileURL(old)
        guard FileManager.default.fileExists(atPath: file.path) else {
            errorMessage = String(localized: "The file is no longer on this device. Discard this upload and choose it again.")
            return
        }
        do {
            let fresh = try await api.createUploadJob(title: old.title, fileName: old.fileName, contentType: old.contentType,
                                                      size: old.size, durationS: old.durationS,
                                                      sourceLang: old.sourceLang, targetLang: old.targetLang)
            // The new record takes over the same copy.
            remove(jobId, deleteFile: false)
            try? await api.deleteJob(id: jobId)
            try enqueue(jobId: fresh.id, file: file, uploadURL: fresh.uploadURL, title: old.title, fileName: old.fileName,
                        contentType: old.contentType, size: old.size, durationS: old.durationS,
                        sourceLang: old.sourceLang, targetLang: old.targetLang)
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    /// Delete the stale job and the copy.
    public func discard(jobId: String) async {
        guard records.contains(where: { $0.jobId == jobId }), !busy.contains(jobId) else { return }
        busy.insert(jobId)
        defer { busy.remove(jobId) }
        errorMessage = nil
        do {
            try await api.deleteJob(id: jobId)
        } catch APIError.server(status: 404, _) {
            // Already gone.
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return
        }
        finish(jobId)
    }

    // MARK: Sign-out

    /// Forget every upload: cancel the PUTs, delete the copies and `pending.json`.
    public func reset() {
        transport.cancelAll()
        records = []
        interruptedUploads = []
        progress = [:]
        errorMessage = nil
        try? FileManager.default.removeItem(at: directory)
    }

    // MARK: Bookkeeping

    private func activeRecord(_ jobId: String?) -> PendingUpload? {
        guard let jobId, !interruptedUploads.contains(where: { $0.jobId == jobId }) else { return nil }
        return records.first { $0.jobId == jobId }
    }

    private func markInterrupted(_ jobId: String) {
        guard var r = records.first(where: { $0.jobId == jobId }),
              !interruptedUploads.contains(where: { $0.jobId == jobId }) else { return }
        progress[jobId] = nil
        // Its task is over (or never started): the identifier may be reused by a later task.
        r.taskId = nil
        update(r)
        interruptedUploads.append(r)
    }

    /// Done with this upload: drop the record and the copy.
    private func finish(_ jobId: String) { remove(jobId, deleteFile: true) }

    private func remove(_ jobId: String, deleteFile: Bool) {
        if deleteFile, let r = records.first(where: { $0.jobId == jobId }) {
            try? FileManager.default.removeItem(at: fileURL(r))
        }
        records.removeAll { $0.jobId == jobId }
        interruptedUploads.removeAll { $0.jobId == jobId }
        progress[jobId] = nil
        persist()
    }

    private func update(_ r: PendingUpload) {
        if let i = records.firstIndex(where: { $0.jobId == r.jobId }) { records[i] = r }
        persist()
    }

    private func persist() { store.save(records) }
}
