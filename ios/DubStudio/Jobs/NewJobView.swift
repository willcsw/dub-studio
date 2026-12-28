import SwiftUI
import PhotosUI
import UniformTypeIdentifiers
import DubStudioKit

/// New job: File (background upload) or Link (Find → episode), languages, optional title.
struct NewJobView: View {
    @State var model: NewJobModel
    /// Called after the sheet's work is handed off; the link job's id when there is one.
    let onCreated: (String?) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var showImporter = false
    @State private var photoItem: PhotosPickerItem?
    @State private var preparingFile = false

    init(model: NewJobModel, onCreated: @escaping (String?) -> Void) {
        _model = State(initialValue: model)
        self.onCreated = onCreated
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Source", selection: $model.mode) {
                        Text("Link").tag(NewJobModel.Mode.link)
                        Text("File").tag(NewJobModel.Mode.file)
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }

                switch model.mode {
                case .file: fileSection
                case .link: linkSections
                }

                Section {
                    TextField("Title (optional)", text: $model.title)
                        .onChange(of: model.title) { _, t in if t.count > 200 { model.title = String(t.prefix(200)) } }
                }

                languageSection

                if let error = model.errorMessage {
                    Section {
                        Label { Text(verbatim: error) } icon: { Image(systemName: "exclamationmark.circle.fill") }
                            .foregroundStyle(.red)
                            .accessibilityIdentifier("newJobError")
                            .announcing(error)
                    }
                }
                if let busy = model.busyMessage {
                    Section {
                        HStack(spacing: 10) {
                            ProgressView()
                            Text(verbatim: busy).foregroundStyle(.secondary)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
            .navigationTitle("New job")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }.disabled(model.isBusy)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.mode == .file ? "Upload" : "Create") { Task { await model.create() } }
                        .disabled(!model.canCreate)
                        .accessibilityIdentifier("createJobButton")
                }
            }
            .interactiveDismissDisabled(model.isBusy)
            .task { await model.loadConfig() }
            .onChange(of: model.finished) { _, done in
                guard done else { return }
                onCreated(model.createdJobId)
                dismiss()
            }
            .fileImporter(isPresented: $showImporter, allowedContentTypes: [.audio, .movie]) { result in
                if case .success(let url) = result { prepare(url: url) }
            }
            .onChange(of: photoItem) { _, item in
                guard let item else { return }
                preparingFile = true
                Task {
                    defer { preparingFile = false; photoItem = nil }
                    do {
                        guard let movie = try await item.loadTransferable(type: PickedMovie.self) else { return }
                        model.setFile(await PickedFile.inspect(copy: movie.url, name: movie.name))
                    } catch {
                        model.errorMessage = String(localized: "Couldn't read that video. Try another file.")
                    }
                }
            }
        }
    }

    // MARK: File

    private var fileSection: some View {
        Section {
            if let file = model.file {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: file.name).font(.body.weight(.medium)).lineLimit(2)
                    Text(verbatim: fileDetails(file)).font(.subheadline).foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            }
            Button { showImporter = true } label: {
                Label(model.file == nil ? "Choose a file" : "Choose another file", systemImage: "folder")
            }
            .disabled(model.isBusy || preparingFile)
            PhotosPicker(selection: $photoItem, matching: .videos) {
                Label("Choose a video from Photos", systemImage: "photo.on.rectangle")
            }
            .disabled(model.isBusy || preparingFile)
            if preparingFile {
                HStack(spacing: 10) { ProgressView(); Text("Preparing the file…").foregroundStyle(.secondary) }
            }
        } header: {
            Text("Audio or video file")
        } footer: {
            Text("Up to \(NewJobView.number(model.maxUploadMb)) MB and \(NewJobView.number(model.maxDurationMin)) minutes. The upload continues if you leave the app.")
        }
    }

    private func fileDetails(_ f: PickedFile) -> String {
        var parts = [ByteCountFormatter.string(fromByteCount: Int64(f.size), countStyle: .file)]
        if let d = f.durationS { parts.append(formatDuration(d)) }
        return parts.joined(separator: " · ")
    }

    private func prepare(url: URL) {
        preparingFile = true
        Task {
            defer { preparingFile = false }
            do {
                let copy = try await Task.detached { try UploadCoordinator.importCopy(of: url) }.value
                model.setFile(await PickedFile.inspect(copy: copy, name: url.lastPathComponent))
            } catch {
                model.errorMessage = String(localized: "Couldn't read that file. Try another one.")
            }
        }
    }

    // MARK: Link

    @ViewBuilder private var linkSections: some View {
        Section {
            TextField("https://…", text: $model.link)
                .keyboardType(.URL)
                .textContentType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .onSubmit { Task { await model.find() } }
                .accessibilityLabel(Text("Link"))
                .accessibilityIdentifier("linkField")
            Button("Find") { Task { await model.find() } }
                .disabled(model.isBusy || model.link.trimmingCharacters(in: .whitespaces).isEmpty)
                .accessibilityIdentifier("findButton")
        } header: {
            Text("YouTube, RSS feed, Apple Podcasts or audio link")
        } footer: {
            Text("YouTube videos are downloaded when the job starts. Xiaoyuzhou and Spotify links can't be downloaded here; upload the audio file instead.")
        }

        if let resolved = model.resolved {
            Section {
                if resolved.episodes.isEmpty {
                    Text("No episodes found at that link.").foregroundStyle(.secondary)
                } else {
                    Picker("Episode", selection: $model.episodeIndex) {
                        ForEach(resolved.episodes.indices, id: \.self) { i in
                            let ep = resolved.episodes[i]
                            Text(verbatim: ep.durationS.map { "\(ep.title) (\(formatDuration($0)))" } ?? ep.title).tag(i)
                        }
                    }
                    .pickerStyle(.navigationLink)
                    .accessibilityIdentifier("episodePicker")
                }
            } header: {
                if let show = resolved.show { Text("Episode · \(show)") } else { Text("Episode") }
            } footer: {
                Text("Up to \(NewJobView.number(model.maxUploadMb)) MB and \(NewJobView.number(model.maxDurationMin)) minutes.")
            }
        }
    }

    // MARK: Languages

    private var languageSection: some View {
        Section {
            Picker("From", selection: $model.sourceLang) {
                ForEach(model.languages, id: \.code) { Text(verbatim: $0.label).tag($0.code) }
            }
            Button { model.swap() } label: {
                Label("Swap languages", systemImage: "arrow.up.arrow.down")
            }
            Picker("To", selection: $model.targetLang) {
                ForEach(model.languages, id: \.code) { Text(verbatim: $0.label).tag($0.code) }
            }
        } header: {
            Text("Languages")
        } footer: {
            if model.hasConfig && !model.languagesDiffer {
                Text("Choose two different languages.").foregroundStyle(.red)
            }
        }
        .disabled(!model.hasConfig || model.isBusy)
    }

    static func number(_ v: Double) -> String { v == v.rounded() ? String(Int(v)) : String(v) }
}

/// A video from Photos, copied into the uploads folder while the picker's file is still there.
struct PickedMovie: Transferable {
    let url: URL
    let name: String

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { received in
            let copy = try UploadCoordinator.importCopy(of: received.file)
            return PickedMovie(url: copy, name: received.file.lastPathComponent)
        }
    }
}
