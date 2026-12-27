import SwiftUI
import DubStudioKit

/// Signed-in shell: the jobs list (sidebar on regular width, a stack on compact),
/// New job, and the Settings sheet.
struct JobsSplitView: View {
    let env: AppEnvironment
    let me: Me
    @State private var list: JobsListModel
    @State private var selection: String?
    /// The selected job's player. Replaced (and the old one torn down) only when the selection changes.
    @State private var player: Player?
    @State private var showSettings = false
    /// The New job sheet's model; presenting by item (not a Bool) so the sheet never sees a stale nil.
    @State private var newJob: NewJobModel?

    init(env: AppEnvironment, me: Me) {
        self.env = env
        self.me = me
        _list = State(initialValue: JobsListModel(api: env.api, cache: env.session.cache))
    }

    /// Change the selected job: the old job's player stops for good, the new one gets its own.
    private func select(_ id: String?) {
        guard id != selection else { return }
        player?.tearDown()
        player = id.map { id in
            Player(api: env.api, jobId: id, title: list.jobs.first(where: { $0.id == id })?.title ?? "",
                   originalLanguage: "", dubbedLanguage: "")
        }
        selection = id
    }

    var body: some View {
        NavigationSplitView {
            JobsListView(model: list, uploads: env.uploads,
                         selection: Binding(get: { selection }, set: { select($0) }))
                .navigationTitle("Jobs")
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { showSettings = true } label: { Label("Settings", systemImage: "gearshape") }
                            .accessibilityIdentifier("settingsButton")
                    }
                    ToolbarItem(placement: .primaryAction) {
                        Button {
                            newJob = NewJobModel(api: env.api, uploads: env.uploads)
                        } label: { Label("New job", systemImage: "plus") }
                            .accessibilityIdentifier("newJobButton")
                    }
                }
        } detail: {
            if let id = selection, let player, player.jobId == id {
                JobView(api: env.api, cache: env.session.cache, jobId: id, me: me, player: player,
                        languageLabel: list.languageLabel) {
                    select(nil)
                    Task { await list.refresh() }
                }
                .id(id)
            } else {
                ContentUnavailableView("Select a job", systemImage: "waveform",
                                       description: Text("Choose a job from the list, or tap + to start a new one."))
            }
        }
        // Signed out (the shell goes away): stop audio and clear Now Playing / remote commands.
        // Reversible, so a shell that comes back with its state still plays.
        .onDisappear { player?.tearDown() }
        .task {
            env.uploads.onJobStarted = { [list] _ in Task { await list.refresh() } }
            await env.uploads.reconcile()
        }
        .sheet(item: $newJob) { model in
            NewJobView(model: model) { createdJobId in
                Task {
                    await list.refresh()
                    if let createdJobId { select(createdJobId) }
                }
            }
            // Closed without creating: delete the unused copy of the picked file (no-op once created).
            .onDisappear { model.discardDraft() }
        }
        .sheet(isPresented: $showSettings) {
            SettingsView(model: SettingsModel(me: me, api: env.api) { message in
                await env.session.signOut(message: message)
            }, env: env)
        }
    }
}

/// "m:ss" (or "h:mm:ss").
func formatDuration(_ seconds: Double) -> String {
    let d = Duration.seconds(max(0, seconds.rounded()))
    return seconds >= 3600 ? d.formatted(.time(pattern: .hourMinuteSecond)) : d.formatted(.time(pattern: .minuteSecond))
}
