import Foundation
import Testing
@testable import DubStudioKit

@Suite struct ModelsTests {
    @Test func segmentDecodesNumericStrings() throws {
        let s = try json(Segment.self, """
        {"id":"a","job_id":"j","idx":1,"start_s":"0.100","end_s":2,"speaker":null,"source_text":"x",
         "draft_text":null,"final_text":null,"review_status":null,"review_note":null,"human_edited":false,
         "tts_status":"done","tts_path":null,"tts_duration_s":"1.25","tts_speed":null,"updated_at":"t"}
        """)
        #expect(s.startS == 0.1)
        #expect(s.endS == 2)
        #expect(s.ttsDurationS == 1.25)
        #expect(s.ttsSpeed == nil)
    }

    @Test func stepMetaKeysArePreserved() throws {
        let st = try json(Step.self, """
        {"job_id":"j","step":"transcribe","position":0,"status":"done","attempts":1,"error":null,
         "next_attempt_at":null,"started_at":null,"finished_at":null,
         "meta":{"duration_s":12.5,"models":["a","b"],"nested":{"k_x":null,"ok":true}}}
        """)
        #expect(st.meta["duration_s"] == .number(12.5))
        #expect(st.meta["durationS"] == nil)
        #expect(st.meta["models"] == .array([.string("a"), .string("b")]))
        #expect(st.meta["nested"] == .object(["k_x": .null, "ok": .bool(true)]))
    }

    @Test func jobDecodesWithSourceUrlAndStringDuration() throws {
        let j = try json(Job.self, """
        {"id":"1","created_at":"c","updated_at":"u","created_by":null,"title":"T","source_lang":"zh","target_lang":"ru",
         "voice_id":null,"status":"running","original_path":null,"original_name":null,"original_mime":null,
         "original_bytes":"1024","duration_s":"61.5","output_path":null,"lease_until":null,"run_token":null,
         "source_url":"https://x"}
        """)
        #expect(j.durationS == 61.5)
        #expect(j.originalBytes == 1024)
        #expect(j.sourceUrl == "https://x")
    }

    @Test func jobSummaryDecodes() throws {
        let j = try json(JobSummary.self, """
        {"id":"1","created_at":"c","created_by":"Will","title":"T","source_lang":"zh","target_lang":"ru",
         "status":"running","duration_s":null,"current_step":"translate","failed_step":null}
        """)
        #expect(j.currentStep == "translate")
        #expect(j.failedStep == nil)
    }

    @Test func threadAndCommentDecodeCamelCase() throws {
        let t = try json(ThreadDTO.self, """
        {"id":"t","side":"target","anchor":{"startSeg":"a","startOffset":1,"endSeg":"b","endOffset":2},
         "quote":"q","originalQuote":"q","anchorLost":false,"status":"open","resolvedBy":null,"resolvedAt":null,
         "createdBy":"m","createdAt":"c","updatedAt":"u","unread":true,
         "comments":[{"id":"c1","authorId":"m","authorName":"N","body":"b","mentions":["x"],"createdAt":"c","editedAt":null}]}
        """)
        #expect(t.side == .target)
        #expect(t.anchor == Anchor(startSeg: "a", startOffset: 1, endSeg: "b", endOffset: 2))
        #expect(t.comments[0].mentions == ["x"])
        #expect(t.unread)
    }

    @Test func askAiThreadsStillDecode() throws {
        let t = try json(ThreadDTO.self, """
        {"id":"t","side":"target","anchor":null,"quote":"q","originalQuote":"q","anchorLost":false,"status":"open",
         "resolvedBy":null,"resolvedAt":null,"createdBy":"m","createdAt":"c","updatedAt":"u","unread":false,
         "aiStatus":"pending","aiRequestedAt":"2026-12-29T00:00:00Z",
         "comments":[{"id":"c1","authorId":"ai","authorName":"PodBridge AI","body":"**Hi**","mentions":[],
                      "createdAt":"c","editedAt":null,"isAi":true,"aiModel":"deepseek-flash"}]}
        """)
        #expect(t.comments[0].authorName == "PodBridge AI")
        #expect(t.comments[0].authorId == "ai")
    }

    @Test func meMemberAndConfigDecode() throws {
        let me = try json(Me.self, #"{"memberId":null,"email":null,"name":"Old","role":"member"}"#)
        #expect(me.memberId == nil && me.role == "member")
        let m = try json(Member.self, #"{"id":"1","email":"a@b.c","name":"A","role":"admin","created_at":"t"}"#)
        #expect(m.createdAt == "t")
        let c = try json(AppConfig.self, #"{"languages":[{"code":"zh","label":"Chinese"}],"maxUploadMb":50,"maxDurationMin":30,"minAppVersion":"1.0.0"}"#)
        #expect(c.languages == [LanguageOption(code: "zh", label: "Chinese")])
        #expect(c.maxUploadMb == 50 && c.minAppVersion == "1.0.0")
    }

    @Test func roundTripsThroughEncoder() throws {
        let s = seg(ttsStatus: "done", ttsDurationS: 2.5)
        let data = try JSONEncoder().encode(s)
        #expect(try JSONDecoder().decode(Segment.self, from: data) == s)
    }
}
