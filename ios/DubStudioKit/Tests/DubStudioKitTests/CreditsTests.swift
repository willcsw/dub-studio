import Testing
@testable import DubStudioKit

private func step(_ name: String, _ meta: [String: JSONValue]) -> Step {
    Step(jobId: "j", step: name, position: 0, status: "done", attempts: 1, error: nil,
         nextAttemptAt: nil, startedAt: nil, finishedAt: nil, meta: meta)
}

@Suite struct CreditsTests {
    // models.test.ts: "modelLabel turns model ids into readable names"
    @Test func modelLabelTurnsIdsIntoReadableNames() {
        #expect(modelLabel("claude-opus-5-5") == "Claude Opus 5.5")
        #expect(modelLabel("claude-sonnet-5-5-20261001") == "Claude Sonnet 5.5")
        #expect(modelLabel("deepseek-flash") == "DeepSeek Flash")
        #expect(modelLabel("scribe_v2") == "ElevenLabs Scribe v2")
        #expect(modelLabel("eleven_multilingual_v2") == "ElevenLabs Multilingual v2")
        #expect(modelLabel("some-new-model") == "some-new-model")
        #expect(modelLabel("tokendock/deepseek-flash") == "DeepSeek Flash via TokenDock")
        #expect(modelLabel("tokendock/kimi-k2") == "Kimi K2 via TokenDock")
        #expect(modelLabel("kimi-k2.5") == "Kimi K2.5")
    }

    // "modelsLabel joins several models and says when none were recorded"
    @Test func modelsLabelJoinsAndHandlesNone() {
        #expect(modelsLabel(["deepseek-flash"]) == "DeepSeek Flash")
        #expect(modelsLabel(["claude-opus-5-5", "deepseek-flash"]) == "Claude Opus 5.5 + DeepSeek Flash")
        #expect(modelsLabel(nil as [String]?) == "model not recorded")
        #expect(modelsLabel([String]()) == "model not recorded")
        #expect(modelsLabel("scribe_v2") == "ElevenLabs Scribe v2")
    }

    // "jobCredits reads the models each step recorded"
    @Test func jobCreditsReadsModelsEachStepRecorded() {
        let credits = jobCredits(steps: [
            step("transcribe", ["model": .string("scribe_v2")]),
            step("translate", ["models": .array([.string("claude-opus-5-5"), .string("deepseek-flash")])]),
            step("review", ["models": .array([.string("deepseek-flash")])]),
            step("synthesize", ["model": .string("eleven_multilingual_v2")]),
        ])
        #expect(credits == Credits(
            transcription: "ElevenLabs Scribe v2",
            translation: "Claude Opus 5.5 + DeepSeek Flash",
            review: "DeepSeek Flash",
            voice: "ElevenLabs Multilingual v2"))
        #expect(creditText(credits, side: .target)
            == "Transcribed by ElevenLabs Scribe v2 · Translated by Claude Opus 5.5 + DeepSeek Flash · AI review by DeepSeek Flash")
        #expect(creditText(credits, side: .source) == "Transcribed by ElevenLabs Scribe v2")
    }

    // "jobCredits on an older job without records"
    @Test func jobCreditsOnOlderJobWithoutRecords() {
        #expect(creditText(jobCredits(steps: []), side: .target)
            == "Transcribed by model not recorded · Translated by model not recorded · AI review by model not recorded")
    }
}
