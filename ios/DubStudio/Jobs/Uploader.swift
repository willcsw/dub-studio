import Foundation
import UIKit
import DubStudioKit

/// PUTs picked files from disk on the background session `com.willcsw.podbridge.upload`.
///
/// Delegate-based on purpose: background sessions don't support async/await or completion
/// handlers. Callbacks arrive on the main queue and are forwarded to `UploadCoordinator`,
/// which keeps the pending records, starts the job and handles interrupted uploads.
@MainActor
final class Uploader: NSObject, UploadTransport {
    static let identifier = "com.willcsw.podbridge.upload"
    static let shared = Uploader()

    weak var coordinator: UploadCoordinator?
    /// Given by `AppDelegate` when the system relaunches the app for this session's events.
    var backgroundCompletion: (() -> Void)?

    private var session: URLSession?
    /// `taskFinished` work still running (startJob after a PUT), awaited before telling the
    /// system the background events are handled.
    private var finishing: [UUID: Task<Void, Never>] = [:]

    private override init() { super.init() }

    /// Create (or reconnect to) the background session. Safe to call more than once.
    func activate() {
        guard session == nil else { return }
        let c = URLSessionConfiguration.background(withIdentifier: Self.identifier)
        // Bearer only: never store or send cookies (Global Constraints). The PUT goes to a
        // signed storage URL and carries no Authorization header either.
        c.httpCookieStorage = nil
        c.httpShouldSetCookies = false
        c.httpCookieAcceptPolicy = .never
        c.urlCache = nil
        c.isDiscretionary = false
        c.sessionSendsLaunchEvents = true
        session = URLSession(configuration: c, delegate: self, delegateQueue: .main)
    }

    // MARK: UploadTransport

    func startUpload(file: URL, to url: URL, contentType: String, jobId: String) throws -> Int {
        activate()
        guard let session else { throw URLError(.unknown) }
        var req = URLRequest(url: url)
        req.httpMethod = "PUT"
        req.httpShouldHandleCookies = false
        req.setValue(contentType.isEmpty ? "application/octet-stream" : contentType, forHTTPHeaderField: "Content-Type")
        let task = session.uploadTask(with: req, fromFile: file)
        // Callbacks are routed by job id: task identifiers repeat across launches.
        task.taskDescription = jobId
        task.resume()
        return task.taskIdentifier
    }

    func liveUploadJobIds() async -> Set<String> {
        activate()
        guard let session else { return [] }
        let tasks = await session.allTasks
        return Set(tasks.filter { $0.state != .completed }.compactMap(\.taskDescription))
    }

    func cancelAll() {
        session?.getAllTasks { tasks in tasks.forEach { $0.cancel() } }
    }
}

// The session's delegate queue is `.main`, so every callback runs on the main thread.
extension Uploader: URLSessionTaskDelegate {
    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64,
                                totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
        let id = task.taskDescription
        let fraction = totalBytesExpectedToSend > 0 ? Double(totalBytesSent) / Double(totalBytesExpectedToSend) : 0
        MainActor.assumeIsolated {
            coordinator?.taskProgressed(jobId: id, fraction: fraction)
        }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let id = task.taskDescription
        let status = (task.response as? HTTPURLResponse)?.statusCode
        let failed = error != nil
        MainActor.assumeIsolated {
            guard let coordinator else { return }
            let key = UUID()
            finishing[key] = Task {
                await coordinator.taskFinished(jobId: id, statusCode: status, failed: failed)
                self.finishing[key] = nil
            }
        }
    }

    nonisolated func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        MainActor.assumeIsolated {
            let pending = Array(finishing.values)
            Task {
                for t in pending { await t.value }
                backgroundCompletion?()
                backgroundCompletion = nil
            }
        }
    }
}

/// Hands background-session wake-ups to the `Uploader`.
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        guard identifier == Uploader.identifier else { return completionHandler() }
        Uploader.shared.backgroundCompletion = completionHandler
        Uploader.shared.activate()
    }
}
