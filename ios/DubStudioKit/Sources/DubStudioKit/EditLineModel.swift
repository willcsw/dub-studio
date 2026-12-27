import Foundation
import Observation

/// Editing one line's translation ("Save & re-voice").
///
/// `text` is seeded once from the line and never touched by polls (Review Focus 3);
/// polls only update `serverText`. A 409 keeps what was typed in `yourVersion`,
/// reloads the line, and shows the app's own message.
@Observable @MainActor
public final class EditLineModel: Identifiable {
    /// The server allows at most 2000 characters.
    public static let maxLength = 2000
    public static let conflictText = String(localized: "This line changed while you were editing.")

    public let jobId: String
    public let segmentId: String
    public nonisolated var id: String { segmentId }
    public let lineNumber: Int
    public let sourceText: String
    public var text: String
    /// The translation as the server last reported it.
    public private(set) var serverText: String?
    /// A poll showed the line changed on the server after the editor opened (or last reloaded).
    public private(set) var changedOnServer = false
    @ObservationIgnored private var baseline: String?
    /// What was typed when a save hit a conflict.
    public private(set) var yourVersion: String?
    public private(set) var conflictMessage: String?
    public var errorMessage: String?
    public private(set) var isSaving = false

    @ObservationIgnored private let api: any DubAPI

    public init(jobId: String, segment: Segment, api: any DubAPI) {
        self.jobId = jobId
        self.segmentId = segment.id
        self.lineNumber = segment.idx + 1
        self.sourceText = segment.sourceText
        self.api = api
        let current = displayedTarget(segment)
        text = current ?? ""
        serverText = current
        baseline = current
    }

    public var canSave: Bool { !isSaving && text.utf16.count <= Self.maxLength }

    /// A poll brought a newer copy of the line. The typed text stays as it is.
    public func apply(poll segment: Segment) {
        guard segment.id == segmentId else { return }
        serverText = displayedTarget(segment)
        changedOnServer = serverText != baseline
    }

    /// Put the conflicting typed text back in the editor.
    public func useYourVersion() {
        guard let yourVersion else { return }
        text = yourVersion
    }

    /// Save the exact text. Returns the saved line, or nil on failure.
    public func save() async -> Segment? {
        guard canSave else { return nil }
        isSaving = true
        defer { isSaving = false }
        errorMessage = nil
        let typed = text
        do {
            let saved = try await api.saveLine(jobId: jobId, segmentId: segmentId, text: typed)
            conflictMessage = nil
            yourVersion = nil
            return saved
        } catch APIError.server(status: 409, _) {
            yourVersion = typed
            conflictMessage = Self.conflictText
            await reload()
            return nil
        } catch APIError.unauthorized {
            return nil
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
            return nil
        }
    }

    /// Fetch the line again; the editor then holds the server's current text.
    public func reload() async {
        do {
            let d = try await api.job(id: jobId)
            guard let s = d.segments.first(where: { $0.id == segmentId }) else { return }
            serverText = displayedTarget(s)
            baseline = serverText
            changedOnServer = false
            text = serverText ?? ""
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}
