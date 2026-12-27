import Foundation
import Testing
@testable import DubStudioKit

/// Fixes from the final whole-branch review.

// MARK: 1. Upload callbacks go by job id, not task identifier

@Suite @MainActor struct UploadRoutingTests {
    func record(jobId: String, taskId: Int?, dir: URL) -> PendingUpload {
        let name = "\(UUID().uuidString).m4a"
        FileManager.default.createFile(atPath: dir.appendingPathComponent(name).path, contents: Data("x".utf8))
        return PendingUpload(jobId: jobId, filePath: name, taskId: taskId, title: "Talk", fileName: "talk.m4a",
                             contentType: "audio/mp4", size: 1, durationS: 60, sourceLang: "zh", targetLang: "ru")
    }

    @Test func collidingTaskIdDoesNotTouchTheInterruptedRecord() async throws {
        let dir = tempDir()
        let api = FakeAPI()
        api.startJobResults["j1"] = .failure(APIError.server(status: 409, message: "The upload didn't arrive. Please try again."))
        let old = record(jobId: "j1", taskId: 7, dir: dir)
        PendingUploadStore(directory: dir).save([old])
        let t = FakeTransport()
        let c = UploadCoordinator(api: api, transport: t, directory: dir)
        await c.reconcile()
        #expect(c.interruptedUploads.map(\.jobId) == ["j1"])
        // The given-up record no longer claims a task identifier.
        #expect(c.records.first { $0.jobId == "j1" }?.taskId == nil)

        // This launch's new upload gets the same identifier the old record had.
        t.fixedId = 7
        let file = dir.appendingPathComponent("b.m4a")
        FileManager.default.createFile(atPath: file.path, contents: Data("x".utf8))
        try c.enqueue(jobId: "j2", file: file, uploadURL: URL(string: "https://s.test/u2")!, title: "T", fileName: "b.m4a",
                      contentType: "audio/mp4", size: 1, durationS: nil, sourceLang: "zh", targetLang: "ru")
        #expect(t.started.last?.taskId == 7)
        #expect(t.started.last?.jobId == "j2")

        c.taskProgressed(jobId: "j2", fraction: 0.4)
        c.taskProgressed(jobId: nil, fraction: 0.9)       // a task without a description is ignored
        #expect(c.progress == ["j2": 0.4])
        await c.taskFinished(jobId: "j2", statusCode: 200, failed: false)
        #expect(api.state.startJobCalls == ["j1", "j2"])
        #expect(c.records.map(\.jobId) == ["j1"])
        #expect(c.interruptedUploads.map(\.jobId) == ["j1"])
        #expect(FileManager.default.fileExists(atPath: dir.appendingPathComponent(old.filePath).path))
    }

    @Test func reconcileIgnoresARecycledTaskIdentifier() async {
        let dir = tempDir()
        let api = FakeAPI()
        api.startJobResults["j1"] = .failure(APIError.server(status: 409, message: "The upload didn't arrive. Please try again."))
        PendingUploadStore(directory: dir).save([record(jobId: "j1", taskId: 7, dir: dir)])
        let t = FakeTransport()
        t.live = ["someone-else"]   // a live task that may now carry identifier 7
        let c = UploadCoordinator(api: api, transport: t, directory: dir)
        await c.reconcile()
        #expect(api.state.startJobCalls == ["j1"])
        #expect(c.interruptedUploads.map(\.jobId) == ["j1"])
    }
}

// MARK: 2. Sign-out forgets per-user state

@Suite(.serialized) @MainActor struct SignOutCleanupTests {
    @Test func resetCancelsTasksAndDeletesCopiesAndRecords() async throws {
        let dir = tempDir()
        let api = FakeAPI()
        let t = FakeTransport()
        let c = UploadCoordinator(api: api, transport: t, directory: dir)
        let file = dir.appendingPathComponent("a.m4a")
        FileManager.default.createFile(atPath: file.path, contents: Data("x".utf8))
        try c.enqueue(jobId: "j1", file: file, uploadURL: URL(string: "https://s.test/u")!, title: "T", fileName: "a.m4a",
                      contentType: "audio/mp4", size: 1, durationS: nil, sourceLang: "zh", targetLang: "ru")
        c.reset()
        #expect(t.cancelAllCalls == 1)
        #expect(c.records.isEmpty && c.interruptedUploads.isEmpty && c.progress.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: dir.path))
        #expect(PendingUploadStore(directory: dir).load().isEmpty)
        // A cancelled task's late callback finds nothing.
        await c.taskFinished(jobId: "j1", statusCode: nil, failed: true)
        #expect(c.interruptedUploads.isEmpty)
    }

    @Test func signOutResetsUploadsAndDeletesTempFiles() async throws {
        let store = SessionStore(tokens: MemoryTokenStore("tok"), cache: tempCache())
        let dir = tempDir()
        let t = FakeTransport()
        let uploads = UploadCoordinator(api: FakeAPI(), transport: t, directory: dir)
        let file = dir.appendingPathComponent("a.m4a")
        FileManager.default.createFile(atPath: file.path, contents: Data("x".utf8))
        try uploads.enqueue(jobId: "j1", file: file, uploadURL: URL(string: "https://s.test/u")!, title: "T", fileName: "a.m4a",
                            contentType: "audio/mp4", size: 1, durationS: nil, sourceLang: "zh", targetLang: "ru")
        store.uploads = uploads
        let temp = tempDir()
        let export = temp.appendingPathComponent("x/Episode.srt")
        try FileManager.default.createDirectory(at: export.deletingLastPathComponent(), withIntermediateDirectories: true)
        FileManager.default.createFile(atPath: export.path, contents: Data("1".utf8))
        store.tempFilesDirectory = temp

        await store.signOut()
        #expect(t.cancelAllCalls == 1)
        #expect(uploads.records.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: dir.path))
        #expect(!FileManager.default.fileExists(atPath: temp.path))
    }

    @Test func exportsGoInTheSweptFolder() throws {
        let f = try APIClient.tempFile(named: "a.srt")
        #expect(f.path.hasPrefix(APIClient.tempFilesDirectory.path))
    }

    @Test func saveStartedBeforeClearIsDropped() async {
        let cache = tempCache()
        let generation = await cache.generation
        await cache.clear()
        await cache.save("stale", key: "k", generation: generation)
        #expect(await cache.load(String.self, key: "k") == nil)
        await cache.save("fresh", key: "k", generation: await cache.generation)
        #expect(await cache.load(String.self, key: "k")?.0 == "fresh")
    }

    @Test func refreshFinishingAfterSignOutDoesNotRecache() async {
        let cache = tempCache()
        let api = FakeAPI()
        api.jobResult = .success(detail(status: "done", steps: allSteps(["done", "done", "done", "done", "done"])))
        api.duringJob = { await cache.clear() }     // sign-out while the request is in flight
        let m = JobModel(jobId: "j1", api: api, cache: cache)
        await m.refresh()
        #expect(await cache.load(JobDetail.self, key: "job-j1") == nil)
    }
}

// MARK: 3. Comment threads are cached and shown offline (read-only)

@Suite @MainActor struct CommentsCacheTests {
    let me = Me(memberId: "m1", email: "a@x.test", name: "Ann", role: "member")

    @Test func threadsAreCachedAndShownReadOnlyOffline() async {
        let cache = tempCache()
        let api = FakeAPI()
        api.commentsResult = .success([makeThread("t1")])
        let online = CommentsModel(jobId: "j1", api: api, me: me, cache: cache)
        await online.refresh()
        #expect(online.canComment)

        api.commentsResult = .failure(APIError.offline)
        let offline = CommentsModel(jobId: "j1", api: api, me: me, cache: cache)
        await offline.refresh()
        #expect(offline.threads.map(\.id) == ["t1"])
        #expect(offline.hasLoaded)
        #expect(offline.isOffline)
        #expect(!offline.canComment)
        offline.startDraft(side: .target, anchor: Anchor(startSeg: "s1", startOffset: 0, endSeg: "s1", endOffset: 1), quote: "a")
        #expect(offline.draft == nil)

        // Back online: commenting works again.
        api.commentsResult = .success([makeThread("t1")])
        await offline.refresh()
        #expect(!offline.isOffline && offline.canComment)
    }

    @Test func otherJobsThreadsAreNotShown() async {
        let cache = tempCache()
        let api = FakeAPI()
        api.commentsResult = .success([makeThread("t1")])
        await CommentsModel(jobId: "j1", api: api, me: me, cache: cache).refresh()
        api.commentsResult = .failure(APIError.offline)
        let other = CommentsModel(jobId: "j2", api: api, me: me, cache: cache)
        await other.refresh()
        #expect(other.threads.isEmpty)
    }
}

// MARK: 6. Upload copies are excluded from backup

@Suite struct UploadBackupTests {
    @Test func uploadsFolderIsExcludedFromBackup() throws {
        let dir = tempDir().appendingPathComponent("uploads", isDirectory: true)
        let source = tempDir().appendingPathComponent("talk.m4a")
        FileManager.default.createFile(atPath: source.path, contents: Data("x".utf8))
        _ = try UploadCoordinator.importCopy(of: source, into: dir)
        #expect(try dir.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)

        let other = tempDir().appendingPathComponent("uploads2", isDirectory: true)
        PendingUploadStore(directory: other).save([])
        #expect(try other.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true)
    }
}

// MARK: 7. A kept record's copy is never deleted by the sheet

@Suite @MainActor struct NewJobHandOffTests {
    @Test func startUploadFailureKeepsTheCopyForRetry() async {
        let dir = tempDir()
        let api = FakeAPI()
        let t = FakeTransport()
        t.startError = URLError(.unknown)
        let uploads = UploadCoordinator(api: api, transport: t, directory: dir)
        let m = NewJobModel(api: api, uploads: uploads)
        m.apply(config: try! api.configResult.get())
        let url = dir.appendingPathComponent("\(UUID().uuidString).m4a")
        FileManager.default.createFile(atPath: url.path, contents: Data("x".utf8))
        m.setFile(PickedFile(url: url, name: "talk.m4a", size: 1_000, contentType: "audio/mp4", durationS: 60))
        await m.create()
        #expect(uploads.interruptedUploads.map(\.jobId) == ["new-job"])
        #expect(m.finished)
        m.discardDraft()   // the sheet's onDisappear
        #expect(FileManager.default.fileExists(atPath: url.path))
    }
}

// MARK: 11. Deleting a job drops its cache files

@Suite @MainActor struct DeleteForgetsCacheTests {
    @Test func listDeleteRemovesJobAndThreadsCache() async {
        let cache = tempCache()
        await cache.save(detail(status: "done", steps: []), key: "job-a")
        await cache.save([makeThread("t1")], key: "threads-a")
        await cache.save(detail(status: "done", steps: []), key: "job-b")
        let api = FakeAPI()
        api.jobsResult = .success([summary(id: "a", status: "done"), summary(id: "b", status: "done")])
        let m = JobsListModel(api: api, cache: cache)
        await m.refresh()
        await m.delete(id: "a")
        #expect(await cache.load(JobDetail.self, key: "job-a") == nil)
        #expect(await cache.load([ThreadDTO].self, key: "threads-a") == nil)
        #expect(await cache.load(JobDetail.self, key: "job-b") != nil)
    }

    @Test func jobPageDeleteRemovesItsCache() async {
        let cache = tempCache()
        await cache.save(detail(status: "done", steps: []), key: "job-j1")
        await cache.save([makeThread("t1")], key: "threads-j1")
        let m = JobModel(jobId: "j1", api: FakeAPI(), cache: cache)
        #expect(await m.delete())
        #expect(await cache.load(JobDetail.self, key: "job-j1") == nil)
        #expect(await cache.load([ThreadDTO].self, key: "threads-j1") == nil)
    }

    @Test func failedDeleteKeepsCache() async {
        let cache = tempCache()
        await cache.save(detail(status: "done", steps: []), key: "job-j1")
        let api = FakeAPI()
        api.deleteJobResult = .failure(APIError.server(status: 403, message: "Only the owner can delete this job."))
        let m = JobModel(jobId: "j1", api: api, cache: cache)
        #expect(!(await m.delete()))
        #expect(await cache.load(JobDetail.self, key: "job-j1") != nil)
    }
}
