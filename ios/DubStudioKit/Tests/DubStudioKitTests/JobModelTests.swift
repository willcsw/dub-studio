import Foundation
import Testing
@testable import DubStudioKit

// MARK: - Fixtures

func makeJob(id: String = "j1", status: String, outputPath: String? = nil) -> Job {
    let output = outputPath.map { "\"\($0)\"" } ?? "null"
    return try! json(Job.self, """
    {"id":"\(id)","created_at":"2026-12-27T10:00:00Z","updated_at":"2026-12-27T10:05:00Z","created_by":"Will",
     "title":"Sample","source_lang":"zh","target_lang":"ru","status":"\(status)","output_path":\(output),
     "duration_s":"12.5"}
    """)
}

func step(_ name: String, _ status: String, error: String? = nil, meta: [String: JSONValue] = [:]) -> Step {
    let order = ["transcribe", "translate", "review", "synthesize", "assemble"]
    return Step(jobId: "j1", step: name, position: order.firstIndex(of: name) ?? 9, status: status, attempts: 0,
                error: error, nextAttemptAt: nil, startedAt: nil, finishedAt: nil, meta: meta)
}

func allSteps(_ statuses: [String]) -> [Step] {
    zip(["transcribe", "translate", "review", "synthesize", "assemble"], statuses).map { step($0, $1) }
}

func detail(status: String, steps: [Step], segments: [Segment] = [], outputPath: String? = nil) -> JobDetail {
    JobDetail(job: makeJob(status: status, outputPath: outputPath), steps: steps, segments: segments)
}

// MARK: - Job model

@Suite @MainActor struct JobModelTests {
    func make(_ api: FakeAPI, cache: Cache = Cache(directory: tempDir())) -> JobModel {
        JobModel(jobId: "j1", api: api, cache: cache)
    }

    /// Review Focus 5: a job still transcribing renders steps and placeholders without errors.
    @Test func transcribingJobWithNoLinesShowsPlaceholder() async {
        let api = FakeAPI()
        api.jobResult = .success(detail(status: "running", steps: [step("transcribe", "running")]))
        let m = make(api)
        await m.refresh()
        #expect(m.errorMessage == nil)
        #expect(m.lines == [])
        #expect(m.emptyText == "Transcribing…")
        #expect(m.steps.map(\.step) == ["transcribe"])
    }

    @Test func untranslatedLinesHaveNoDisplayedTarget() async {
        let api = FakeAPI()
        let lines = [seg(reviewStatus: nil, draftText: nil), seg(reviewStatus: nil, draftText: nil)]
        api.jobResult = .success(detail(status: "running", steps: allSteps(["done", "running", "pending", "pending", "pending"]),
                                        segments: lines))
        let m = make(api)
        await m.refresh()
        #expect(m.lines.count == 2)
        #expect(m.lines.allSatisfy { displayedTarget($0) == nil })
        #expect(m.emptyText == nil)
    }

    @Test func filterWithNoMatchesSaysSo() async {
        let api = FakeAPI()
        api.jobResult = .success(detail(status: "done", steps: allSteps(Array(repeating: "done", count: 5)), segments: [seg()]))
        let m = make(api)
        await m.refresh()
        m.filter = .flagged
        #expect(m.lines == [])
        #expect(m.emptyText == "No lines match this filter.")
    }

    @Test func pausedWithNoFailedStepCanContinue() async {
        let api = FakeAPI()
        api.jobResult = .success(detail(status: "paused", steps: allSteps(["done", "done", "pending", "pending", "pending"])))
        let m = make(api)
        await m.refresh()
        #expect(m.canContinue)
        await m.continueJob()
        #expect(api.state.continueCalls == ["review"])
    }

    @Test func pausedWithFailedStepOffersRetryNotContinue() async {
        let api = FakeAPI()
        api.jobResult = .success(detail(status: "paused", steps: [
            step("transcribe", "done"), step("translate", "failed", error: "Model timed out"),
            step("review", "pending"), step("synthesize", "pending"), step("assemble", "pending"),
        ]))
        let m = make(api)
        await m.refresh()
        #expect(!m.canContinue)
        #expect(m.canRetry(m.steps[1]))
        #expect(!m.canRetry(m.steps[0]))
        #expect(m.canRedo(m.steps[0]) && m.canRedo(m.steps[1]))
        #expect(!m.canRedo(m.steps[2]))
        await m.retry(m.steps[1])
        #expect(api.state.retryCalls == ["translate"])
    }

    @Test func runningJobOffersNoRedo() async {
        let api = FakeAPI()
        api.jobResult = .success(detail(status: "running", steps: allSteps(["done", "done", "running", "pending", "pending"])))
        let m = make(api)
        await m.refresh()
        #expect(m.steps.allSatisfy { !m.canRedo($0) })
        #expect(!m.canContinue)
    }

    @Test func redoConfirmationMatchesWeb() {
        #expect(JobModel.redoConfirmation(step("translate", "done"))
                == "Redo \"Translate\" and every step after it? Your manual edits will be lost.")
        #expect(JobModel.redoConfirmation(step("synthesize", "done")) == "Redo \"Voice\" and every step after it?")
    }

    @Test func redoSendsRedoAndReloads() async {
        let api = FakeAPI()
        api.jobResult = .success(detail(status: "done", steps: allSteps(Array(repeating: "done", count: 5))))
        let m = make(api)
        await m.refresh()
        await m.redo(m.steps[3])
        #expect(api.state.redoCalls == ["synthesize"])
        #expect(api.state.jobCalls == 2)
    }

    @Test func actionConflictIsShownVerbatim() async {
        let api = FakeAPI()
        api.jobResult = .success(detail(status: "done", steps: allSteps(Array(repeating: "done", count: 5))))
        api.actionResult = .failure(APIError.server(status: 409, message: "A step is running right now. Try again in a moment."))
        let m = make(api)
        await m.refresh()
        await m.redo(m.steps[0])
        #expect(m.actionError == "A step is running right now. Try again in a moment.")
    }

    @Test func pollsEvery60sWhenDoneAnd4sWhileRunning() async {
        let api = FakeAPI()
        api.jobResult = .success(detail(status: "done", steps: allSteps(Array(repeating: "done", count: 5))))
        let m = make(api)
        await m.refresh()
        #expect(m.pollInterval == .seconds(60))
        api.jobResult = .success(detail(status: "running", steps: allSteps(["done", "done", "done", "running", "pending"])))
        await m.refresh()
        #expect(m.pollInterval == .seconds(4))
    }

    @Test func savedLinePollsFastUntilItIsVoiced() async {
        let api = FakeAPI()
        let line = seg(draftText: "старый")
        api.jobResult = .success(detail(status: "done", steps: allSteps(Array(repeating: "done", count: 5)), segments: [line]))
        let m = make(api)
        await m.refresh()
        var saved = line
        saved.finalText = "новый"; saved.humanEdited = true; saved.ttsStatus = nil
        m.lineSaved(saved)
        #expect(m.segments.first?.finalText == "новый")
        #expect(m.pollInterval == .seconds(4))

        // The server is re-voicing it.
        api.jobResult = .success(detail(status: "running", steps: allSteps(["done", "done", "done", "pending", "pending"]), segments: [saved]))
        await m.refresh()
        #expect(m.pollInterval == .seconds(4))

        var voiced = saved
        voiced.ttsStatus = "done"
        api.jobResult = .success(detail(status: "done", steps: allSteps(Array(repeating: "done", count: 5)), segments: [voiced]))
        await m.refresh()
        #expect(m.pollInterval == .seconds(60))
    }

    @Test func offlineShowsCachedCopy() async {
        let cache = Cache(directory: tempDir())
        let api = FakeAPI()
        api.jobResult = .success(detail(status: "done", steps: allSteps(Array(repeating: "done", count: 5)), segments: [seg()]))
        await make(api, cache: cache).refresh()

        api.jobResult = .failure(APIError.offline)
        let m = make(api, cache: cache)
        await m.loadCached()
        await m.refresh()
        #expect(m.isOffline)
        #expect(m.segments.count == 1)
        #expect(m.cachedAt != nil)
        #expect(m.errorMessage == nil)
    }

    @Test func deleteReportsSuccess() async {
        let api = FakeAPI()
        api.jobResult = .success(detail(status: "done", steps: []))
        let m = make(api)
        await m.refresh()
        #expect(await m.delete())
        #expect(api.state.deleteJobCalls == ["j1"])
    }

    @Test func stepSummariesMatchWeb() {
        #expect(stepSummary(step("transcribe", "done", meta: ["lines": .number(4), "duration_s": .number(12), "model": .string("scribe_v1")]))
                == "4 lines · 0:12.0 · by ElevenLabs Scribe v1")
        #expect(stepSummary(step("review", "done", meta: ["ok": .number(3), "fixed": .number(1)])) == "3 ok · 1 fixed · 0 flagged")
        #expect(stepSummary(step("synthesize", "pending", meta: ["remaining": .number(7)])) == "7 lines left")
        #expect(stepSummary(step("assemble", "done", meta: ["length_s": .number(12.4), "max_delay_s": .number(0.6)]))
                == "12.4s track · up to 0.6s behind")
        // A count the step didn't record is left out (the web prints "undefined lines").
        #expect(stepSummary(step("transcribe", "done", meta: ["models": .array([.string("scribe_v2")])])) == "by ElevenLabs Scribe v2")
        #expect(stepSummary(step("assemble", "done")) == "")
        #expect(stepStatusText(step("translate", "running")) == "Running…")
        #expect(stepStatusText(step("translate", "pending")) == "Waiting")
    }

    @Test func stepAccessibilityLabelReadsAsASentence() {
        #expect(stepAccessibilityLabel(step("translate", "done", meta: ["lines": .number(19), "models": .array([.string("deepseek-flash")])]))
                == "Translate, done, 19 lines, by DeepSeek Flash")
        #expect(stepAccessibilityLabel(step("synthesize", "pending")) == "Voice, waiting")
        #expect(stepAccessibilityLabel(step("assemble", "running")) == "Combine, running")
    }

    @Test func formatTimeMatchesWeb() {
        #expect(formatTime(0) == "0:00.0")
        #expect(formatTime(65.25) == "1:05.3")
        #expect(formatTime(3.04) == "0:03.0")
    }
}

// MARK: - Edit line

@Suite @MainActor struct EditLineModelTests {
    /// Review Focus 3: a poll never overwrites what the user typed.
    @Test func typedTextSurvivesPoll() {
        let line = seg(draftText: "старый")
        let m = EditLineModel(jobId: "j1", segment: line, api: FakeAPI())
        #expect(m.text == "старый")
        m.text = "abc"
        var polled = line
        polled.finalText = "с сервера"
        m.apply(poll: polled)
        #expect(m.text == "abc")
        #expect(m.serverText == "с сервера")
    }

    @Test func conflictKeepsYourVersionAndReloads() async {
        let api = FakeAPI()
        let line = seg(draftText: "старый")
        var changed = line
        changed.finalText = "чужая правка"
        api.saveLineResult = .failure(APIError.server(status: 409,
            message: "This line changed while you were editing. Reload the page and try again."))
        api.jobResult = .success(detail(status: "done", steps: [], segments: [changed]))
        let m = EditLineModel(jobId: "j1", segment: line, api: api)
        m.text = "abc"
        let saved = await m.save()
        #expect(saved == nil)
        #expect(m.conflictMessage == "This line changed while you were editing.")
        #expect(m.yourVersion == "abc")
        #expect(m.serverText == "чужая правка")
        #expect(api.state.jobCalls == 1)
    }

    @Test func saveSendsExactTextAndReturnsSegment() async {
        let api = FakeAPI()
        let line = seg(draftText: "старый")
        var saved = line
        saved.finalText = "  новый "
        api.saveLineResult = .success(saved)
        let m = EditLineModel(jobId: "j1", segment: line, api: api)
        m.text = "  новый "
        let out = await m.save()
        #expect(out?.finalText == "  новый ")
        #expect(api.state.saveLineCalls.map(\.text) == ["  новый "])
        #expect(m.errorMessage == nil)
    }

    @Test func otherErrorsAreShownVerbatim() async {
        let api = FakeAPI()
        api.saveLineResult = .failure(APIError.server(status: 400, message: "Invalid text"))
        let m = EditLineModel(jobId: "j1", segment: seg(), api: api)
        _ = await m.save()
        #expect(m.errorMessage == "Invalid text")
        #expect(m.conflictMessage == nil)
    }
}

// MARK: - Signed URL timing

@Suite struct SignedURLTimingTests {
    @Test func refreshesAMinuteBeforeExpiry() {
        let now = Date(timeIntervalSince1970: 1_000)
        #expect(SignedURL.refreshDelay(expiresAt: now.addingTimeInterval(3600), now: now) == 3540)
    }

    @Test func refreshDelayIsFlooredAtFiveSeconds() {
        let now = Date(timeIntervalSince1970: 1_000)
        #expect(SignedURL.refreshDelay(expiresAt: now.addingTimeInterval(30), now: now) == 5)
        #expect(SignedURL.refreshDelay(expiresAt: now.addingTimeInterval(-100), now: now) == 5)
    }
}
