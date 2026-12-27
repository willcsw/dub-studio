import Foundation
import Testing
@testable import DubStudioKit

/// Against a running `npm run dev:test` only. Enabled by
/// `TEST_RUNNER_DUB_IT_BASE=http://localhost:3200 TEST_RUNNER_DUB_IT_TOKEN=<token> xcodebuild test …`.
@Suite(.enabled(if: ProcessInfo.processInfo.environment["DUB_IT_BASE"] != nil))
@MainActor struct LinkJobIntegrationTests {
    @Test func linkJobReachesDone() async throws {
        let env = ProcessInfo.processInfo.environment
        let base = try #require(env["DUB_IT_BASE"].flatMap(URL.init(string:)))
        let token = try #require(env["DUB_IT_TOKEN"])
        let api = APIClient(base: base, session: APIClient.makeSession(), token: { token }, onUnauthorized: { _ in })

        let uploads = UploadCoordinator(api: api, transport: FakeTransport(), directory: tempDir())
        let model = NewJobModel(api: api, uploads: uploads)
        await model.loadConfig()
        model.mode = .link
        model.link = "https://youtu.be/tvSoT0YkIWE"
        await model.find()
        #expect(model.errorMessage == nil)
        #expect(model.selectedEpisode != nil)
        model.title = "iOS integration \(Int(Date().timeIntervalSince1970))"
        await model.create()
        let id = try #require(model.createdJobId, "error: \(model.errorMessage ?? "-")")

        let list = JobsListModel(api: api, cache: Cache(directory: tempDir()))
        var chips: [String] = []
        for _ in 0..<60 {
            await list.refresh()
            if let job = list.jobs.first(where: { $0.id == id }) {
                let chip = JobChip(job).text
                if chips.last != chip { chips.append(chip) }
                if job.status == "done" || job.status == "paused" { break }
            }
            try await Task.sleep(for: .seconds(2))
        }
        print("IT job \(id) chips: \(chips)")
        #expect(chips.last == "Done")
    }
}
