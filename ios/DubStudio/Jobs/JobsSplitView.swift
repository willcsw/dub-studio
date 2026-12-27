import SwiftUI
import DubStudioKit

/// Signed-in shell: the jobs list (sidebar on regular width, a stack on compact),
/// New job, and the Settings sheet.
struct JobsSplitView: View {
    let env: AppEnvironment
    let me: Me
    @State private var list: JobsListModel
    @State private var selection: String?
    @State private var showSettings = false
    @State private var showNewJob = false
    @State private var newJob: NewJobModel?

    init(env: AppEnvironment, me: Me) {
        self.env = env
        self.me = me
        _list = State(initialValue: JobsListModel(api: env.api, cache: env.session.cache))
    }

    var body: some View {
        NavigationSplitView {
            JobsListView(model: list, uploads: env.uploads, selection: $selection)
                .navigationTitle("Jobs")
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { showSettings = true } label: { Label("Settings", systemImage: "gearshape") }
                            .accessibilityIdentifier("settingsButton")
                    }
                    ToolbarItem(placement: .primaryAction) {
                        Button {
                            newJob = NewJobModel(api: env.api, uploads: env.uploads)
                            showNewJob = true
                        } label: { Label("New job", systemImage: "plus") }
                            .accessibilityIdentifier("newJobButton")
                    }
                }
        } detail: {
            if let id = selection, let job = list.jobs.first(where: { $0.id == id }) {
                JobSummaryDetail(job: job, languageLabel: list.languageLabel)
            } else {
                ContentUnavailableView("Select a job", systemImage: "waveform",
                                       description: Text("Choose a job from the list, or tap + to start a new one."))
            }
        }
        .task {
            env.uploads.onJobStarted = { [list] _ in Task { await list.refresh() } }
            await env.uploads.reconcile()
        }
        .sheet(isPresented: $showNewJob, onDismiss: {
            // Closed without creating: delete the unused copy of the picked file.
            newJob?.discardDraft()
            newJob = nil
        }) {
            if let newJob {
                NewJobView(model: newJob) { createdJobId in
                    Task {
                        await list.refresh()
                        if let createdJobId { selection = createdJobId }
                    }
                }
            }
        }
        .sheet(isPresented: $showSettings) {
            SettingsView(model: SettingsModel(me: me, api: env.api) { message in
                await env.session.signOut(message: message)
            }, env: env)
        }
    }
}

/// Stand-in detail until the job page (Task 14): what the list row knows.
private struct JobSummaryDetail: View {
    let job: JobSummary
    let languageLabel: (String) -> String

    var body: some View {
        List {
            Section {
                Text(verbatim: job.title).font(.title2.weight(.semibold))
                JobChipView(chip: JobChip(job))
            }
            Section {
                LabeledContent("From") { Text(verbatim: languageLabel(job.sourceLang)) }
                LabeledContent("To") { Text(verbatim: languageLabel(job.targetLang)) }
                if let d = job.durationS {
                    LabeledContent("Length") { Text(verbatim: formatDuration(d)) }
                }
                if let by = job.createdBy {
                    LabeledContent("Created by") { Text(verbatim: by) }
                }
            }
        }
        .navigationTitle(job.title)
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// "m:ss" (or "h:mm:ss").
func formatDuration(_ seconds: Double) -> String {
    let d = Duration.seconds(max(0, seconds.rounded()))
    return seconds >= 3600 ? d.formatted(.time(pattern: .hourMinuteSecond)) : d.formatted(.time(pattern: .minuteSecond))
}
