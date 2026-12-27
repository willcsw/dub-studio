import SwiftUI
import DubStudioKit

/// The job page: header, steps (Retry / Redo… / Continue), the transcript document, the player
/// bar, line editing and downloads. Polls every 4 s while the job runs or a re-voice is pending,
/// else every 60 s, only while visible and in the foreground.
struct JobView: View {
    let api: any DubAPI
    let languageLabel: (String) -> String
    let onDeleted: () -> Void

    @State private var model: JobModel
    /// Owned by `JobsSplitView` (one per selected job) so a detail view that is dropped and
    /// re-attached (split ↔ collapsed) keeps playing; torn down when the selection changes.
    let player: Player
    @State private var exports: Exports
    @State private var editing: EditLineModel?
    @State private var confirmDelete = false
    @Environment(\.scenePhase) private var scenePhase

    private struct PollKey: Equatable { var active: Bool; var interval: Duration }

    init(api: any DubAPI, cache: Cache, jobId: String, player: Player,
         languageLabel: @escaping (String) -> String, onDeleted: @escaping () -> Void) {
        self.api = api
        self.player = player
        self.languageLabel = languageLabel
        self.onDeleted = onDeleted
        _model = State(initialValue: JobModel(jobId: jobId, api: api, cache: cache))
        _exports = State(initialValue: Exports(api: api, jobId: jobId))
    }

    var body: some View {
        content
            .navigationTitle(Text(verbatim: model.job?.title ?? ""))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if let job = model.job {
                    PlayerBar(player: player, hasDub: job.outputPath != nil)
                }
            }
            .task {
                await model.loadCached()
                syncPlayer()
                await model.refresh()
            }
            .task(id: PollKey(active: scenePhase == .active, interval: model.pollInterval)) {
                guard scenePhase == .active else { return }
                await model.poll()
            }
            .onChange(of: scenePhase) { old, phase in
                if phase == .active, old == .background { Task { await model.refresh() } }
            }
            .onChange(of: model.detail) { _, detail in
                syncPlayer()
                if let editing, let line = detail?.segments.first(where: { $0.id == editing.segmentId }) {
                    editing.apply(poll: line)
                }
            }
            // Only pause: the view can disappear and come back with its state (split ↔ collapsed).
            .onDisappear { player.pause() }
            .sheet(item: $editing) { edit in
                EditLineView(model: edit) { saved in model.lineSaved(saved) }
            }
            .confirmationDialog("Delete this job, its transcript and all its audio?",
                                isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) {
                    Task { if await model.delete() { onDeleted() } }
                }
                Button("Cancel", role: .cancel) {}
            }
            .alert("Couldn't download", isPresented: Binding(get: { exports.errorMessage != nil },
                                                               set: { if !$0 { exports.errorMessage = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(verbatim: exports.errorMessage ?? "")
            }
    }

    @ViewBuilder private var content: some View {
        if let job = model.job {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    header(job)
                    if model.isOffline {
                        Banner(systemImage: "wifi.slash", color: .orange,
                               text: model.cachedAt.map { String(localized: "Offline. Showing the copy from \($0.formatted(date: .abbreviated, time: .shortened)).") }
                                   ?? String(localized: "Offline. Showing the last copy."))
                    }
                    if job.status == "running" {
                        Banner(systemImage: "gearshape.2", color: .blue,
                               text: String(localized: "Working… This keeps running on the server, so you can leave the app and come back later."))
                    }
                    if let error = model.actionError {
                        Banner(systemImage: "exclamationmark.triangle", color: .red, text: error)
                            .accessibilityIdentifier("actionError")
                    }
                    StepsView(model: model)
                    if job.outputPath == nil {
                        Text("The dubbed audio appears here when all steps are done.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                    TranscriptView(model: model,
                                   originalLanguage: languageLabel(job.sourceLang),
                                   dubbedLanguage: languageLabel(job.targetLang),
                                   playingLine: playingLine,
                                   actions: lineActions(hasDub: job.outputPath != nil))
                }
                .padding()
                .frame(maxWidth: 1100)
                .frame(maxWidth: .infinity)
            }
            .refreshable { await model.refresh() }
        } else if let error = model.errorMessage {
            ContentUnavailableView {
                Label("Couldn't load this job", systemImage: "exclamationmark.triangle")
            } description: {
                Text(verbatim: error)
            } actions: {
                Button("Retry") { Task { await model.refresh() } }
            }
        } else if model.hasLoaded && model.isOffline {
            ContentUnavailableView("You're offline", systemImage: "wifi.slash",
                                   description: Text("Check your connection and try again."))
        } else {
            ProgressView()
        }
    }

    private func header(_ job: Job) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(verbatim: job.title).font(.title2.weight(.semibold))
                Spacer()
                StatusBadge(status: job.status)
            }
            HStack(spacing: 0) {
                Text(verbatim: headerLine(job))
                if let link = job.sourceUrl.flatMap(URL.init(string:)) {
                    Text(verbatim: " · ")
                    Link("YouTube", destination: link)
                }
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
        }
    }

    private func headerLine(_ job: Job) -> String {
        var s = "\(languageLabel(job.sourceLang)) → \(languageLabel(job.targetLang))"
        if let d = job.durationS, d > 0 { s += " · \(formatTime(d))" }
        if let by = job.createdBy { s += " · " + String(localized: "by \(by)") }
        return s
    }

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .primaryAction) {
            Menu {
                if let job = model.job {
                    let src = languageLabel(job.sourceLang), tgt = languageLabel(job.targetLang)
                    Section("Download transcript") {
                        exportButton(.transcript(.srt, .source), "\(src) SRT")
                        exportButton(.transcript(.srt, .target), "\(tgt) SRT")
                        exportButton(.transcript(.txt, .source), "\(src) TXT")
                        exportButton(.transcript(.txt, .target), "\(tgt) TXT")
                        exportButton(.transcript(.json, .source), String(localized: "JSON (both)"))
                    }
                    if let output = job.outputPath {
                        Section {
                            exportButton(.dub, output.hasSuffix(".wav") ? String(localized: "Download WAV")
                                                                        : String(localized: "Download MP3"))
                        }
                    }
                }
                Section {
                    Button(role: .destructive) { confirmDelete = true } label: {
                        Label("Delete job", systemImage: "trash")
                    }
                    .disabled(model.job == nil || model.isBusy)
                }
            } label: {
                if exports.inFlight != nil {
                    ProgressView()
                } else {
                    Label("More", systemImage: "ellipsis.circle")
                }
            }
            .accessibilityIdentifier("jobMenu")
        }
    }

    private func exportButton(_ item: ExportItem, _ title: String) -> some View {
        Button { Task { await exports.run(item) } } label: { Text(verbatim: title) }
            .disabled(exports.inFlight != nil)
    }

    private var playingLine: Int? {
        if case .line(let idx) = player.mode, player.isPlaying { return idx }
        return nil
    }

    private func lineActions(hasDub: Bool) -> LineActions {
        LineActions(
            playLine: { player.playLine($0.idx) },
            playOriginal: { player.play(.original, from: $0.startS) },
            playDub: hasDub ? { player.play(.dubbed, from: $0.startS) } : nil,
            edit: { seg in editing = EditLineModel(jobId: model.jobId, segment: seg, api: api) },
            comment: nil   // Task 15 supplies "Comment on line".
        )
    }

    private func syncPlayer() {
        guard let job = model.job else { return }
        player.title = job.title
        player.originalLanguage = languageLabel(job.sourceLang)
        player.dubbedLanguage = languageLabel(job.targetLang)
    }
}

private struct Banner: View {
    let systemImage: String
    let color: Color
    let text: String

    var body: some View {
        Label {
            Text(verbatim: text)
        } icon: {
            Image(systemName: systemImage)
        }
        .font(.subheadline)
        .foregroundStyle(color)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(color.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
    }
}

/// The web's job badge: Uploading / Processing / Needs attention / Done.
private struct StatusBadge: View {
    let status: String

    var body: some View {
        Text(verbatim: label)
            .font(.caption.weight(.medium))
            .padding(.horizontal, 10)
            .padding(.vertical, 3)
            .foregroundStyle(color)
            .background(color.opacity(0.15), in: Capsule())
    }

    private var label: String {
        switch status {
        case "running": String(localized: "Processing")
        case "paused": String(localized: "Needs attention")
        case "done": String(localized: "Done")
        default: String(localized: "Uploading")
        }
    }

    private var color: Color {
        switch status {
        case "running": .blue
        case "paused": .orange
        case "done": .green
        default: .gray
        }
    }
}
