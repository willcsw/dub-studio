import AVFoundation
import Foundation
import Observation
import UniformTypeIdentifiers

/// A picked file, already copied into the uploads folder.
public struct PickedFile: Sendable, Equatable {
    public var url: URL
    /// The name the user knows it by (sent as `fileName`).
    public var name: String
    public var size: Int
    public var contentType: String
    public var durationS: Double?

    public init(url: URL, name: String, size: Int, contentType: String, durationS: Double?) {
        self.url = url; self.name = name; self.size = size; self.contentType = contentType; self.durationS = durationS
    }

    /// Read size, type and duration from a local copy. `name` is the original file name.
    public static func inspect(copy url: URL, name: String) async -> PickedFile {
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        let ext = (name as NSString).pathExtension.isEmpty ? url.pathExtension : (name as NSString).pathExtension
        let type = UTType(filenameExtension: ext)
        var mime = type?.preferredMIMEType ?? ""
        if !(mime.hasPrefix("audio/") || mime.hasPrefix("video/")) {
            mime = type?.conforms(to: .movie) == true ? "video/mp4" : type?.conforms(to: .audio) == true ? "audio/mpeg" : mime
        }
        var duration: Double?
        if let d = try? await AVURLAsset(url: url).load(.duration), d.isNumeric, d.seconds.isFinite, d.seconds > 0 {
            duration = d.seconds
        }
        return PickedFile(url: url, name: name, size: size, contentType: mime, durationS: duration)
    }
}

/// New job: a file (background upload) or a podcast / YouTube link.
@Observable @MainActor
public final class NewJobModel: Identifiable {
    public enum Mode: String, Sendable, CaseIterable { case link, file }

    public var mode: Mode = .link { didSet { if mode != oldValue { errorMessage = nil } } }
    public var title = ""
    public private(set) var languages: [LanguageOption] = []
    public var sourceLang = ""
    public var targetLang = ""
    public private(set) var maxUploadMb: Double = 50
    public private(set) var maxDurationMin: Double = 60

    public private(set) var file: PickedFile?
    public var link = "" {
        didSet { if link != oldValue { resolved = nil; episodeIndex = 0 } }
    }
    public private(set) var resolved: ResolvedLink?
    public var episodeIndex = 0

    public private(set) var isBusy = false
    /// What's happening while busy ("Looking up the link…").
    public private(set) var busyMessage: String?
    public var errorMessage: String?
    /// A link job was created: the app opens it.
    public private(set) var createdJobId: String?
    /// The sheet can close (a link job was created, or an upload was handed to the uploader).
    public private(set) var finished = false

    @ObservationIgnored private let api: any DubAPI
    @ObservationIgnored public let uploads: UploadCoordinator

    public init(api: any DubAPI, uploads: UploadCoordinator) {
        self.api = api
        self.uploads = uploads
    }

    public var hasConfig: Bool { !languages.isEmpty }

    // MARK: Config and languages

    public func loadConfig() async {
        guard !hasConfig else { return }
        do {
            apply(config: try await api.config())
        } catch {
            errorMessage = Self.message(for: error)
        }
    }

    public func apply(config: AppConfig) {
        languages = config.languages
        maxUploadMb = config.maxUploadMb
        maxDurationMin = config.maxDurationMin
        let codes = config.languages.map(\.code)
        // The web starts with Chinese → Russian (defaultDirection).
        if !codes.contains(sourceLang) { sourceLang = codes.contains("zh") ? "zh" : codes.first ?? "" }
        if !codes.contains(targetLang) {
            targetLang = codes.contains("ru") && sourceLang != "ru" ? "ru" : codes.first { $0 != sourceLang } ?? ""
        }
        if let file { validate(file) }
    }

    public func swap() { (sourceLang, targetLang) = (targetLang, sourceLang) }

    public var languagesDiffer: Bool { !sourceLang.isEmpty && !targetLang.isEmpty && sourceLang != targetLang }

    public var selectedEpisode: Episode? {
        guard let eps = resolved?.episodes, eps.indices.contains(episodeIndex) else { return nil }
        return eps[episodeIndex]
    }

    public var canCreate: Bool {
        guard languagesDiffer, !isBusy, hasConfig else { return false }
        switch mode {
        case .file: return file != nil && fileProblem == nil
        case .link: return selectedEpisode != nil
        }
    }

    // MARK: File

    /// The web's limits, with its messages. nil when the file is fine.
    public var fileProblem: String? { file.flatMap(problem) }

    private func problem(_ f: PickedFile) -> String? {
        if Double(f.size) > maxUploadMb * 1024 * 1024 {
            return String(localized: "Files must be under \(Self.number(maxUploadMb)) MB.")
        }
        if let d = f.durationS, d > maxDurationMin * 60 {
            return String(localized: "Files must be under \(Self.number(maxDurationMin)) minutes.")
        }
        return nil
    }

    private func validate(_ f: PickedFile) { errorMessage = problem(f) }

    /// Use a picked (already copied) file. The previous pick's copy is deleted.
    /// Picking a file also switches to the File source.
    public func setFile(_ picked: PickedFile) {
        if let old = file, old.url != picked.url { try? FileManager.default.removeItem(at: old.url) }
        mode = .file
        file = picked
        validate(picked)
    }

    /// The sheet closed without creating: delete the unused copy.
    public func discardDraft() {
        guard !finished, let f = file else { return }
        try? FileManager.default.removeItem(at: f.url)
        file = nil
    }

    // MARK: Link

    public func find() async {
        let url = link.trimmingCharacters(in: .whitespacesAndNewlines)
        errorMessage = nil
        resolved = nil
        guard !url.isEmpty else {
            errorMessage = String(localized: "Paste a podcast link first.")
            return
        }
        isBusy = true
        busyMessage = String(localized: "Looking up the link…")
        defer { isBusy = false; busyMessage = nil }
        do {
            let r = try await api.resolveLink(url: url)
            resolved = r
            episodeIndex = 0
        } catch {
            errorMessage = Self.message(for: error)
        }
    }

    // MARK: Create

    public func create() async {
        guard !isBusy else { return }
        errorMessage = nil
        guard languagesDiffer else {
            errorMessage = String(localized: "Choose two different languages.")
            return
        }
        switch mode {
        case .file: await createFromFile()
        case .link: await createFromLink()
        }
    }

    private func createFromFile() async {
        guard let f = file else {
            errorMessage = String(localized: "Choose an audio or video file.")
            return
        }
        if let p = problem(f) {
            errorMessage = p
            return
        }
        let name = trimmedTitle ?? ((f.name as NSString).deletingPathExtension.isEmpty ? f.name : (f.name as NSString).deletingPathExtension)
        isBusy = true
        busyMessage = String(localized: "Creating the job…")
        defer { isBusy = false; busyMessage = nil }
        do {
            let job = try await api.createUploadJob(title: name, fileName: f.name, contentType: f.contentType, size: f.size,
                                                    durationS: f.durationS, sourceLang: sourceLang, targetLang: targetLang)
            do {
                try uploads.enqueue(jobId: job.id, file: f.url, uploadURL: job.uploadURL, title: name, fileName: f.name,
                                    contentType: f.contentType, size: f.size, durationS: f.durationS,
                                    sourceLang: sourceLang, targetLang: targetLang)
            } catch where uploads.records.contains(where: { $0.jobId == job.id }) {
                // The PUT didn't start, but the record (and the copy it needs) is kept and the
                // jobs list shows it as "Upload didn't finish" with Retry. The copy is no longer
                // the draft's: close the sheet without deleting it.
            }
            finished = true
        } catch {
            errorMessage = Self.message(for: error)
        }
    }

    private func createFromLink() async {
        guard let ep = selectedEpisode else {
            errorMessage = String(localized: "Find and choose an episode first.")
            return
        }
        if let size = ep.sizeBytes, Double(size) > maxUploadMb * 1024 * 1024 {
            errorMessage = String(localized: "This episode's audio is \(Int((Double(size) / 1024 / 1024).rounded())) MB; the limit is \(Self.number(maxUploadMb)) MB.")
            return
        }
        if let d = ep.durationS, d > maxDurationMin * 60 {
            errorMessage = String(localized: "This episode is \(Int((d / 60).rounded())) minutes; the limit is \(Self.number(maxDurationMin)).")
            return
        }
        isBusy = true
        busyMessage = String(localized: "Downloading the episode… this can take a minute.")
        defer { isBusy = false; busyMessage = nil }
        do {
            createdJobId = try await api.createLinkJob(audioUrl: ep.audioUrl, title: trimmedTitle ?? ep.title,
                                                       durationS: ep.durationS, sourceLang: sourceLang, targetLang: targetLang)
            finished = true
        } catch APIError.offline {
            // A timeout maps to offline, but the server may still have created the job.
            errorMessage = String(localized: "This is taking longer than expected. Check the job list before trying again.")
        } catch {
            errorMessage = Self.message(for: error)
        }
    }

    private var trimmedTitle: String? {
        let t = String(title.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
        return t.isEmpty ? nil : t
    }

    static func number(_ v: Double) -> String {
        v == v.rounded() ? String(Int(v)) : String(v)
    }

    static func message(for error: Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}
