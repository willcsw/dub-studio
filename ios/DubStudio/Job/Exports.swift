import SwiftUI
import UIKit
import DubStudioKit

/// One download in the job page's "…" menu.
enum ExportItem: Hashable, Identifiable {
    case transcript(ExportFormat, Side)
    case dub

    var id: String {
        switch self {
        case .transcript(let f, let s): "\(f.rawValue)-\(s.rawValue)"
        case .dub: "dub"
        }
    }
}

/// Downloads transcripts (`api.export`) and the dub (`api.downloadDub`) to temp files and opens the share sheet.
@Observable @MainActor
final class Exports {
    private(set) var inFlight: ExportItem?
    var errorMessage: String?

    @ObservationIgnored private let api: any DubAPI
    @ObservationIgnored private let jobId: String

    init(api: any DubAPI, jobId: String) {
        self.api = api
        self.jobId = jobId
    }

    func run(_ item: ExportItem) async {
        guard inFlight == nil else { return }
        inFlight = item
        defer { inFlight = nil }
        errorMessage = nil
        do {
            let file: URL
            switch item {
            case .transcript(let format, let side): file = try await api.export(jobId: jobId, format: format, lang: side)
            case .dub: file = try await api.downloadDub(jobId: jobId)
            }
            ShareSheet.present(file)
        } catch APIError.unauthorized {
        } catch is CancellationError {
        } catch {
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

/// Presents `UIActivityViewController` from the top view controller (a popover on iPad).
enum ShareSheet {
    @MainActor static func present(_ file: URL) {
        let scene = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .first { $0.activationState == .foregroundActive }
        guard let window = scene?.keyWindow ?? scene?.windows.first, var top = window.rootViewController else { return }
        while let next = top.presentedViewController { top = next }
        let vc = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        if let pop = vc.popoverPresentationController {
            pop.sourceView = window
            pop.sourceRect = CGRect(x: window.bounds.maxX - 60, y: window.safeAreaInsets.top + 20, width: 1, height: 1)
            pop.permittedArrowDirections = [.up]
        }
        top.present(vc, animated: true)
    }
}
