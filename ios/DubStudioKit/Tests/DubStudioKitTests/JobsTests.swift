import Foundation
import Testing
@testable import DubStudioKit

func summary(id: String = "j1", status: String, currentStep: String? = nil, failedStep: String? = nil) -> JobSummary {
    JobSummary(id: id, createdAt: "2026-12-27T10:00:00Z", createdBy: "Will", title: "Episode \(id)",
               sourceLang: "zh", targetLang: "ru", status: status, durationS: 600,
               currentStep: currentStep, failedStep: failedStep)
}

func tempDir() -> URL {
    let d = FileManager.default.temporaryDirectory.appendingPathComponent("jobs-tests-\(UUID().uuidString)", isDirectory: true)
    try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
    return d
}

/// Records the uploads the coordinator starts and which tasks the "session" still has.
@MainActor final class FakeTransport: UploadTransport {
    /// Job ids (task descriptions) of tasks the "session" still has.
    var live: Set<String> = []
    var started: [(file: URL, url: URL, contentType: String, taskId: Int, jobId: String)] = []
    var nextId = 100
    /// When set, every task gets this identifier (identifiers repeat across launches).
    var fixedId: Int?
    var startError: Error?
    var cancelAllCalls = 0

    func startUpload(file: URL, to url: URL, contentType: String, jobId: String) throws -> Int {
        if let startError { throw startError }
        nextId += 1
        let id = fixedId ?? nextId
        started.append((file, url, contentType, id, jobId))
        live.insert(jobId)
        return id
    }

    func liveUploadJobIds() async -> Set<String> { live }

    func cancelAll() {
        cancelAllCalls += 1
        live = []
    }
}

// MARK: - Chips

@Suite struct JobChipTests {
    @Test func failedSynthesizeShowsFailedVoice() {
        let chip = JobChip(summary(status: "paused", currentStep: "synthesize", failedStep: "synthesize"))
        #expect(chip.text == "Failed · Voice")
        #expect(chip.kind == .failed)
    }

    @Test func runningShowsCurrentStepLabel() {
        #expect(JobChip(summary(status: "running", currentStep: "review")).text == "Running · AI review")
        #expect(JobChip(summary(status: "running", currentStep: "assemble")).text == "Running · Combine")
        #expect(JobChip(summary(status: "running", currentStep: nil)).text == "Running")
    }

    @Test func pausedWithoutFailureAndDone() {
        #expect(JobChip(summary(status: "paused", currentStep: "translate")).text == "Paused")
        #expect(JobChip(summary(status: "done")).text == "Done")
    }

    @Test func stepLabels() {
        #expect(["transcribe", "translate", "review", "synthesize", "assemble"].map(StepLabel.label)
                == ["Transcribe", "Translate", "AI review", "Voice", "Combine"])
    }
}

// MARK: - Jobs list

@Suite @MainActor struct JobsListModelTests {
    @Test func pollsEveryFiveSecondsOnlyWhileAJobRuns() async {
        let api = FakeAPI()
        api.jobsResult = .success([summary(id: "a", status: "running", currentStep: "translate"), summary(id: "b", status: "done")])
        let m = JobsListModel(api: api, cache: Cache(directory: tempDir()))
        await m.refresh()
        #expect(m.pollInterval == .seconds(5))
        api.jobsResult = .success([summary(id: "a", status: "done"), summary(id: "b", status: "done")])
        await m.refresh()
        #expect(m.pollInterval == nil)
    }

    @Test func offlineKeepsCachedJobsAndShowsBanner() async {
        let cache = Cache(directory: tempDir())
        let api = FakeAPI()
        api.jobsResult = .success([summary(id: "a", status: "done")])
        await JobsListModel(api: api, cache: cache).refresh()

        api.jobsResult = .failure(APIError.offline)
        let m = JobsListModel(api: api, cache: cache)
        await m.loadCached()
        await m.refresh()
        #expect(m.isOffline)
        #expect(m.jobs.map(\.id) == ["a"])
        #expect(m.cachedAt != nil)
    }

    @Test func failedPollShowsABannerNotAnAlert() async {
        let api = FakeAPI()
        api.jobsResult = .success([summary(id: "a", status: "running", currentStep: "translate")])
        let m = JobsListModel(api: api, cache: Cache(directory: tempDir()))
        await m.refresh()
        api.jobsResult = .failure(APIError.server(status: 500, message: "Something broke."))
        await m.refresh()
        await m.refresh()
        #expect(m.errorMessage == nil)
        #expect(m.refreshError == "Something broke.")
        #expect(m.jobs.map(\.id) == ["a"])
        api.jobsResult = .success([summary(id: "a", status: "done")])
        await m.refresh()
        #expect(m.refreshError == nil)
    }

    @Test func deleteRemovesTheRow() async {
        let api = FakeAPI()
        api.jobsResult = .success([summary(id: "a", status: "done"), summary(id: "b", status: "done")])
        let m = JobsListModel(api: api, cache: Cache(directory: tempDir()))
        await m.refresh()
        await m.delete(id: "a")
        #expect(api.state.deleteJobCalls == ["a"])
        #expect(m.jobs.map(\.id) == ["b"])
    }

    @Test func deleteFailureShowsServerMessageAndKeepsRow() async {
        let api = FakeAPI()
        api.jobsResult = .success([summary(id: "a", status: "done")])
        api.deleteJobResult = .failure(APIError.server(status: 403, message: "Only the owner can delete this job."))
        let m = JobsListModel(api: api, cache: Cache(directory: tempDir()))
        await m.refresh()
        await m.delete(id: "a")
        #expect(m.jobs.map(\.id) == ["a"])
        #expect(m.errorMessage == "Only the owner can delete this job.")
    }
}

// MARK: - New job

@Suite @MainActor struct NewJobModelTests {
    func make(_ api: FakeAPI, transport: FakeTransport = FakeTransport(), dir: URL = tempDir()) -> NewJobModel {
        let uploads = UploadCoordinator(api: api, transport: transport, directory: dir)
        let m = NewJobModel(api: api, uploads: uploads)
        m.apply(config: try! api.configResult.get())
        return m
    }

    func picked(size: Int, durationS: Double? = 120, dir: URL = tempDir()) -> PickedFile {
        let url = dir.appendingPathComponent("\(UUID().uuidString).m4a")
        FileManager.default.createFile(atPath: url.path, contents: Data("x".utf8))
        return PickedFile(url: url, name: "talk.m4a", size: size, contentType: "audio/mp4", durationS: durationS)
    }

    @Test func fileOver50MBShowsWebMessageAndMakesNoRequest() async {
        let api = FakeAPI()
        let m = make(api)
        m.mode = .file
        m.setFile(picked(size: 51 * 1024 * 1024))
        #expect(m.errorMessage == "Files must be under 50 MB.")
        #expect(!m.canCreate)
        await m.create()
        #expect(api.state.createUploadCalls.isEmpty)
    }

    @Test func fileOver30MinutesShowsWebMessage() async {
        let api = FakeAPI()
        let m = make(api)
        m.setFile(picked(size: 1_000, durationS: 31 * 60))
        #expect(m.errorMessage == "Files must be under 30 minutes.")
        await m.create()
        #expect(api.state.createUploadCalls.isEmpty)
    }

    @Test func sameLanguagesDisableCreate() {
        let m = make(FakeAPI())
        m.setFile(picked(size: 1_000))
        #expect(m.canCreate)
        m.targetLang = m.sourceLang
        #expect(!m.canCreate)
    }

    @Test func defaultsAndSwap() {
        let m = make(FakeAPI())
        #expect(m.sourceLang == "zh" && m.targetLang == "ru")
        m.swap()
        #expect(m.sourceLang == "ru" && m.targetLang == "zh")
    }

    @Test func validFileCreatesJobAndStartsUpload() async {
        let api = FakeAPI()
        let transport = FakeTransport()
        let m = make(api, transport: transport)
        m.setFile(picked(size: 2_000))
        await m.create()
        #expect(api.state.createUploadCalls.count == 1)
        #expect(api.state.createUploadCalls[0].title == "talk")
        #expect(transport.started.count == 1)
        #expect(transport.started[0].url == URL(string: "https://storage.test/upload/new")!)
        #expect(m.uploads.records.map(\.jobId) == ["new-job"])
        #expect(m.finished)
    }

    @Test func linkFindThenCreate() async {
        let api = FakeAPI()
        api.resolveResult = .success(ResolvedLink(show: "Show", episodes: [
            Episode(title: "Ep 1", audioUrl: "https://a.test/1.mp3", durationS: 600, sizeBytes: 1000, published: nil),
            Episode(title: "Ep 2", audioUrl: "https://a.test/2.mp3", durationS: 900, sizeBytes: 1000, published: nil),
        ]))
        let m = make(api)
        m.mode = .link
        m.link = "https://feed.test/rss"
        #expect(!m.canCreate)
        await m.find()
        #expect(m.resolved?.episodes.count == 2)
        m.episodeIndex = 1
        await m.create()
        #expect(api.state.createLinkCalls.first?.audioUrl == "https://a.test/2.mp3")
        #expect(api.state.createLinkCalls.first?.title == "Ep 2")
        #expect(m.createdJobId == "link-job")
    }

    @Test func linkTimeoutWarnsAboutDuplicates() async {
        let api = FakeAPI()
        api.resolveResult = .success(ResolvedLink(show: nil, episodes: [
            Episode(title: "Ep", audioUrl: "https://a.test/1.mp3", durationS: 60, sizeBytes: nil, published: nil),
        ]))
        api.createLinkResult = .failure(APIError.offline)
        let m = make(api)
        m.mode = .link
        m.link = "https://a.test/1.mp3"
        await m.find()
        await m.create()
        #expect(m.errorMessage == "This is taking longer than expected. Check the job list before trying again.")
    }

    @Test func editingTheLinkClearsEpisodes() async {
        let api = FakeAPI()
        api.resolveResult = .success(ResolvedLink(show: nil, episodes: [
            Episode(title: "Ep", audioUrl: "https://a.test/1.mp3", durationS: 60, sizeBytes: nil, published: nil),
        ]))
        let m = make(api)
        m.mode = .link
        m.link = "https://a.test/1.mp3"
        await m.find()
        m.link = "https://other.test"
        #expect(m.resolved == nil)
    }
}

// MARK: - Interrupted uploads (Review Focus 4)

@Suite @MainActor struct UploadCoordinatorTests {
    func record(jobId: String, taskId: Int?, dir: URL) -> PendingUpload {
        let name = "\(UUID().uuidString).m4a"
        FileManager.default.createFile(atPath: dir.appendingPathComponent(name).path, contents: Data("x".utf8))
        return PendingUpload(jobId: jobId, filePath: name, taskId: taskId, title: "Talk", fileName: "talk.m4a",
                             contentType: "audio/mp4", size: 1, durationS: 60, sourceLang: "zh", targetLang: "ru")
    }

    @Test func taskGoneAndStart409ShowsInterruptedUpload() async {
        let dir = tempDir()
        let api = FakeAPI()
        api.startJobResults["j1"] = .failure(APIError.server(status: 409, message: "The upload didn't arrive. Please try again."))
        PendingUploadStore(directory: dir).save([record(jobId: "j1", taskId: 7, dir: dir)])

        let c = UploadCoordinator(api: api, transport: FakeTransport(), directory: dir)
        await c.reconcile()
        #expect(api.state.startJobCalls == ["j1"])
        #expect(c.interruptedUploads.map(\.jobId) == ["j1"])
    }

    @Test func taskGoneAndStart200ClearsRecordSilently() async {
        let dir = tempDir()
        let api = FakeAPI()
        let r = record(jobId: "j1", taskId: 7, dir: dir)
        PendingUploadStore(directory: dir).save([r])

        let c = UploadCoordinator(api: api, transport: FakeTransport(), directory: dir)
        await c.reconcile()
        #expect(api.state.startJobCalls == ["j1"])
        #expect(c.interruptedUploads.isEmpty)
        #expect(c.records.isEmpty)
        #expect(PendingUploadStore(directory: dir).load().isEmpty)
        #expect(!FileManager.default.fileExists(atPath: dir.appendingPathComponent(r.filePath).path))
    }

    @Test func liveTaskIsLeftAlone() async {
        let dir = tempDir()
        let api = FakeAPI()
        PendingUploadStore(directory: dir).save([record(jobId: "j1", taskId: 7, dir: dir)])
        let t = FakeTransport()
        t.live = ["j1"]
        let c = UploadCoordinator(api: api, transport: t, directory: dir)
        await c.reconcile()
        #expect(api.state.startJobCalls.isEmpty)
        #expect(c.records.map(\.jobId) == ["j1"])
        #expect(c.interruptedUploads.isEmpty)
    }

    @Test func offlineDuringReconcileKeepsRecordWithoutShowingIt() async {
        let dir = tempDir()
        let api = FakeAPI()
        api.startJobResults["j1"] = .failure(APIError.offline)
        PendingUploadStore(directory: dir).save([record(jobId: "j1", taskId: 7, dir: dir)])
        let c = UploadCoordinator(api: api, transport: FakeTransport(), directory: dir)
        await c.reconcile()
        #expect(c.interruptedUploads.isEmpty)
        #expect(c.records.map(\.jobId) == ["j1"])
    }

    @Test func retryCreatesFreshJobReuploadsAndDeletesStaleJob() async {
        let dir = tempDir()
        let api = FakeAPI()
        api.startJobResults["j1"] = .failure(APIError.server(status: 409, message: "The upload didn't arrive. Please try again."))
        api.createUploadResult = .success(("j2", URL(string: "https://storage.test/upload/j2")!))
        PendingUploadStore(directory: dir).save([record(jobId: "j1", taskId: 7, dir: dir)])
        let t = FakeTransport()
        let c = UploadCoordinator(api: api, transport: t, directory: dir)
        await c.reconcile()
        await c.retry(jobId: "j1")
        #expect(api.state.createUploadCalls.count == 1)
        #expect(t.started.map(\.url) == [URL(string: "https://storage.test/upload/j2")!])
        #expect(api.state.deleteJobCalls == ["j1"])
        #expect(c.interruptedUploads.isEmpty)
        #expect(c.records.map(\.jobId) == ["j2"])
        #expect(PendingUploadStore(directory: dir).load().map(\.jobId) == ["j2"])
    }

    @Test func discardDeletesJobAndCopy() async {
        let dir = tempDir()
        let api = FakeAPI()
        api.startJobResults["j1"] = .failure(APIError.server(status: 409, message: "The upload didn't arrive. Please try again."))
        let r = record(jobId: "j1", taskId: 7, dir: dir)
        PendingUploadStore(directory: dir).save([r])
        let c = UploadCoordinator(api: api, transport: FakeTransport(), directory: dir)
        await c.reconcile()
        await c.discard(jobId: "j1")
        #expect(api.state.deleteJobCalls == ["j1"])
        #expect(c.records.isEmpty && c.interruptedUploads.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: dir.appendingPathComponent(r.filePath).path))
    }

    @Test func finishedTaskStartsJobAndCleansUp() async {
        let dir = tempDir()
        let api = FakeAPI()
        let t = FakeTransport()
        let c = UploadCoordinator(api: api, transport: t, directory: dir)
        let file = dir.appendingPathComponent("a.m4a")
        FileManager.default.createFile(atPath: file.path, contents: Data("x".utf8))
        var started = 0
        c.onJobStarted = { _ in started += 1 }
        try? c.enqueue(jobId: "j1", file: file, uploadURL: URL(string: "https://s.test/u")!, title: "T", fileName: "a.m4a",
                       contentType: "audio/mp4", size: 1, durationS: nil, sourceLang: "zh", targetLang: "ru")
        #expect(t.started[0].jobId == "j1")
        c.taskProgressed(jobId: "j1", fraction: 0.5)
        #expect(c.progress["j1"] == 0.5)
        await c.taskFinished(jobId: "j1", statusCode: 200, failed: false)
        #expect(api.state.startJobCalls == ["j1"])
        #expect(c.records.isEmpty)
        #expect(started == 1)
        #expect(!FileManager.default.fileExists(atPath: file.path))
    }

    @Test func failedPutShowsInterruptedUpload() async {
        let dir = tempDir()
        let api = FakeAPI()
        let t = FakeTransport()
        let c = UploadCoordinator(api: api, transport: t, directory: dir)
        let file = dir.appendingPathComponent("a.m4a")
        FileManager.default.createFile(atPath: file.path, contents: Data("x".utf8))
        try? c.enqueue(jobId: "j1", file: file, uploadURL: URL(string: "https://s.test/u")!, title: "T", fileName: "a.m4a",
                       contentType: "audio/mp4", size: 1, durationS: nil, sourceLang: "zh", targetLang: "ru")
        await c.taskFinished(jobId: t.started[0].jobId, statusCode: nil, failed: true)
        #expect(api.state.startJobCalls.isEmpty)
        #expect(c.interruptedUploads.map(\.jobId) == ["j1"])
    }
}

@Suite @MainActor struct NewJobDefaultsTests {
    @Test func linkIsTheDefaultAndFirstSource() {
        let api = FakeAPI()
        let m = NewJobModel(api: api, uploads: UploadCoordinator(api: api, transport: FakeTransport(), directory: tempDir()))
        #expect(m.mode == .link)
        #expect(NewJobModel.Mode.allCases.first == .link)
        m.setFile(PickedFile(url: tempDir().appendingPathComponent("a.m4a"), name: "a.m4a", size: 10, contentType: "audio/mp4", durationS: 5))
        #expect(m.mode == .file)
    }
}
