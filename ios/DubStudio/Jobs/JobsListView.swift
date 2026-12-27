import SwiftUI
import DubStudioKit

/// The jobs list: uploads in flight or interrupted, then every job with its status chip.
/// Pull to refresh; polls every 5 s while a job runs and the app is in front.
struct JobsListView: View {
    @Bindable var model: JobsListModel
    let uploads: UploadCoordinator
    @Binding var selection: String?
    @Environment(\.scenePhase) private var scenePhase
    @State private var pendingDelete: JobSummary?

    private struct PollKey: Equatable { var running: Bool; var active: Bool }

    var body: some View {
        List(selection: $selection) {
            if !uploads.records.isEmpty {
                Section("Uploads") {
                    ForEach(uploads.interruptedUploads) { upload in
                        InterruptedUploadRow(upload: upload, uploads: uploads)
                    }
                    ForEach(uploads.activeUploads) { upload in
                        UploadingRow(title: upload.title, fraction: uploads.progress[upload.jobId])
                    }
                    if let message = uploads.errorMessage {
                        Text(verbatim: message).font(.footnote).foregroundStyle(.red)
                    }
                }
            }
            if !model.jobs.isEmpty {
                Section {
                    ForEach(model.jobs, id: \.id) { job in
                        JobRow(job: job, languageLabel: model.languageLabel)
                            .tag(job.id)
                            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                Button(role: .destructive) { pendingDelete = job } label: {
                                    Label("Delete", systemImage: "trash")
                                }
                            }
                            .contextMenu {
                                Button(role: .destructive) { pendingDelete = job } label: {
                                    Label("Delete", systemImage: "trash")
                                }
                            }
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .overlay {
            if !model.hasLoaded {
                ProgressView()
            } else if model.jobs.isEmpty && uploads.records.isEmpty {
                ContentUnavailableView {
                    Label("No jobs yet", systemImage: "waveform")
                } description: {
                    Text("Tap + to dub an audio or video file, or a podcast or YouTube link.")
                }
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) {
            if model.isOffline {
                OfflineBanner(cachedAt: model.cachedAt)
            } else if let error = model.refreshError {
                RefreshErrorBanner(text: error)
            }
        }
        .refreshable { await model.refresh() }
        .task {
            await model.loadCached()
            await model.refresh()
        }
        .task(id: PollKey(running: model.anyRunning, active: scenePhase == .active)) {
            guard scenePhase == .active, model.anyRunning else { return }
            await model.poll()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await model.refresh() } }
        }
        .confirmationDialog(
            pendingDelete.map { String(localized: "Delete “\($0.title)”?") } ?? "",
            isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }),
            titleVisibility: .visible,
            presenting: pendingDelete
        ) { job in
            Button("Delete", role: .destructive) {
                if selection == job.id { selection = nil }
                Task { await model.delete(id: job.id) }
            }
        } message: { _ in
            Text("This deletes the job, its transcript and all its audio.")
        }
        .alert("Something went wrong",
               isPresented: Binding(get: { model.errorMessage != nil }, set: { if !$0 { model.errorMessage = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(verbatim: model.errorMessage ?? "")
        }
    }
}

private struct JobRow: View {
    let job: JobSummary
    let languageLabel: (String) -> String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: job.title)
                .font(.headline)
                .lineLimit(2)
            Text(verbatim: subtitle)
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .lineLimit(2)
            JobChipView(chip: JobChip(job))
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    private var subtitle: String {
        var parts = ["\(languageLabel(job.sourceLang)) → \(languageLabel(job.targetLang))"]
        if let d = job.durationS { parts.append(formatDuration(d)) }
        if let by = job.createdBy, !by.isEmpty { parts.append(by) }
        if let date = job.createdDate { parts.append(date.formatted(.relative(presentation: .named))) }
        return parts.joined(separator: " · ")
    }
}

/// "Running · Translate", "Failed · Voice", "Paused", "Done".
struct JobChipView: View {
    let chip: JobChip

    var body: some View {
        Text(verbatim: chip.text)
            .font(.caption.weight(.semibold))
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .foregroundStyle(color)
            .background(color.opacity(0.15), in: Capsule())
            .accessibilityLabel(Text("Status: \(chip.text)"))
    }

    private var color: Color {
        switch chip.kind {
        case .running: .blue
        case .paused: .orange
        case .failed: .red
        case .done: .green
        case .uploading: .gray
        }
    }
}

private struct UploadingRow: View {
    let title: String
    let fraction: Double?

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: title).font(.headline).lineLimit(2)
            if let fraction {
                ProgressView(value: fraction) {
                    Text("Uploading… \(Int((fraction * 100).rounded()))%")
                        .font(.subheadline).foregroundStyle(.secondary)
                }
            } else {
                Label("Waiting to upload…", systemImage: "arrow.up.circle")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

private struct InterruptedUploadRow: View {
    let upload: PendingUpload
    let uploads: UploadCoordinator
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(verbatim: upload.title).font(.headline).lineLimit(2)
            Label("Upload didn't finish", systemImage: "exclamationmark.triangle.fill")
                .font(.subheadline)
                .foregroundStyle(.orange)
            HStack {
                Button("Retry") { run { await uploads.retry(jobId: upload.jobId) } }
                    .buttonStyle(.borderedProminent)
                Button("Discard", role: .destructive) { run { await uploads.discard(jobId: upload.jobId) } }
                    .buttonStyle(.bordered)
                if busy { ProgressView().padding(.leading, 4) }
            }
            .disabled(busy)
        }
        .padding(.vertical, 2)
    }

    private func run(_ action: @escaping () async -> Void) {
        busy = true
        Task { await action(); busy = false }
    }
}

private struct OfflineBanner: View {
    let cachedAt: Date?

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "wifi.slash").accessibilityHidden(true)
            if let cachedAt {
                Text("You're offline. Showing jobs from \(cachedAt.formatted(.relative(presentation: .named))).")
            } else {
                Text("You're offline. Showing the last jobs loaded.")
            }
        }
        .font(.footnote)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(.bar)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isStaticText)
        .announcing(String(localized: "You're offline."))
    }
}

/// The last refresh failed: shown until a refresh works (polls keep trying), never as a repeated alert.
private struct RefreshErrorBanner: View {
    let text: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle").accessibilityHidden(true)
            Text("Couldn't refresh: \(text)")
        }
        .font(.footnote)
        .foregroundStyle(.red)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(.bar)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("refreshError")
        .announcing(String(localized: "Couldn't refresh: \(text)"))
    }
}
