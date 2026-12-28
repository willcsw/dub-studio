import AVFoundation
import MediaPlayer
import UIKit
import Observation
import DubStudioKit

/// The job page's audio: the original or the dubbed track, or one line's dub.
///
/// Plays in the background (`AVAudioSession` `.playback`), shows Now Playing info and answers
/// lock-screen play/pause/±15 s. Signed URLs expire, so a fresh one is fetched a minute before
/// `expiresAt` and whenever the item fails (AVPlayer exposes no HTTP status), resuming at the
/// same position.
@Observable @MainActor
final class Player {
    enum Source: Equatable { case original, dubbed }
    enum Mode: Equatable { case track(Source), line(idx: Int) }

    static let skip: Double = 15
    static let speeds: [Float] = [0.75, 1, 1.25, 1.5, 2]

    /// Which track the toggle shows (a line plays the dub of one line, but the toggle keeps its value).
    var source: Source = .original
    private(set) var mode: Mode?
    private(set) var isPlaying = false
    private(set) var isLoading = false
    private(set) var currentTime: Double = 0
    private(set) var duration: Double = 0
    var rate: Float = 1 {
        didSet {
            if isPlaying { player.rate = rate }
            updateNowPlaying()
        }
    }
    var errorMessage: String?

    @ObservationIgnored private let api: any DubAPI
    @ObservationIgnored let jobId: String
    @ObservationIgnored var title: String
    @ObservationIgnored var originalLanguage: String
    @ObservationIgnored var dubbedLanguage: String

    @ObservationIgnored private let player = AVPlayer()
    /// Time updates, installed on first load/resume and again after `tearDown()` (reversible),
    /// because the view's state — and this player — can outlive a disappear (split ↔ collapsed).
    @ObservationIgnored private lazy var timeObservation = Registration<Any>(
        make: { [weak self, player] in
            player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.5, preferredTimescale: 600),
                                           queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.tick() }
            }
        },
        release: { [player] token in player.removeTimeObserver(token) })
    /// Audio-session interruptions (calls, alarms, Siri): same lifecycle as `timeObservation`.
    @ObservationIgnored private lazy var interruptionObservation = Registration<NSObjectProtocol>(
        make: { [weak self] in
            NotificationCenter.default.addObserver(
                forName: AVAudioSession.interruptionNotification, object: AVAudioSession.sharedInstance(), queue: .main
            ) { @Sendable [weak self] note in
                let type = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt)
                    .flatMap(AVAudioSession.InterruptionType.init(rawValue:))
                let options = AVAudioSession.InterruptionOptions(
                    rawValue: note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
                let began = type == .began
                let shouldResume = type == .ended && options.contains(.shouldResume)
                MainActor.assumeIsolated { self?.interrupted(began: began, shouldResume: shouldResume) }
            }
        },
        release: { NotificationCenter.default.removeObserver($0) })
    @ObservationIgnored private var statusObservation: NSKeyValueObservation?
    @ObservationIgnored private var notificationTokens: [NSObjectProtocol] = []
    @ObservationIgnored private var refreshTask: Task<Void, Never>?
    @ObservationIgnored private var loadTask: Task<Void, Never>?
    /// Consecutive failures recovered by a fresh URL; reset once playback moves on.
    @ObservationIgnored private var recoveries = 0
    /// A fresh URL is being fetched after a failure (status and notification both report it).
    @ObservationIgnored private var recovering = false
    @ObservationIgnored private var remoteTargets: [(MPRemoteCommand, Any)] = []
    @ObservationIgnored private lazy var artwork = NowPlayingArtwork.make()

    init(api: any DubAPI, jobId: String, title: String, originalLanguage: String, dubbedLanguage: String) {
        self.api = api
        self.jobId = jobId
        self.title = title
        self.originalLanguage = originalLanguage
        self.dubbedLanguage = dubbedLanguage
        player.automaticallyWaitsToMinimizeStalling = true
    }

    private func installObserversIfNeeded() {
        timeObservation.ensure()
        interruptionObservation.ensure()
    }

    /// The flag set when an interruption paused us, so only that pause is undone.
    @ObservationIgnored private var pausedByInterruption = false

    private func interrupted(began: Bool, shouldResume: Bool) {
        if began {
            pausedByInterruption = isPlaying
            if isPlaying { pause() }
        } else {
            if shouldResume, pausedByInterruption, player.currentItem != nil { resume() }
            pausedByInterruption = false
        }
    }

    /// Stop and release everything. Reversible: the next play reinstalls the observers.
    /// Call when the job page really goes away (selection change, delete), not on every disappear.
    func tearDown() {
        loadTask?.cancel()
        refreshTask?.cancel()
        player.pause()
        player.replaceCurrentItem(with: nil)
        timeObservation.cancel()
        statusObservation = nil
        notificationTokens.forEach(NotificationCenter.default.removeObserver)
        notificationTokens = []
        interruptionObservation.cancel()
        pausedByInterruption = false
        for (command, target) in remoteTargets { command.removeTarget(target) }
        remoteTargets = []
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        isPlaying = false
        mode = nil
    }

    // MARK: Controls

    var subtitle: String {
        switch mode {
        case .line(let idx): String(localized: "Line \(idx + 1) · \(dubbedLanguage)")
        case .track(.dubbed): String(localized: "Dubbed · \(dubbedLanguage)")
        case .track(.original), nil:
            source == .dubbed ? String(localized: "Dubbed · \(dubbedLanguage)") : String(localized: "Original · \(originalLanguage)")
        }
    }

    func togglePlay() {
        if isPlaying { pause() } else { play() }
    }

    func play() {
        if mode == .track(source), player.currentItem != nil {
            // Finished: start again from the top.
            if duration > 0, currentTime >= duration - 0.25 { seek(to: 0) }
            resume()
        } else {
            load(.track(source), at: 0)
        }
    }

    func pause() {
        player.pause()
        isPlaying = false
        updateNowPlaying()
    }

    /// Switch the toggle; a playing track carries on from the same time in the other track.
    func select(_ new: Source) {
        guard new != source else { return }
        source = new
        if case .track = mode {
            let wasPlaying = isPlaying
            let at = currentTime
            load(.track(new), at: at, autoplay: wasPlaying)
        }
    }

    /// Play a track from a line's start ("Play original/dub from here").
    func play(_ src: Source, from seconds: Double) {
        source = src
        load(.track(src), at: seconds)
    }

    /// Play one line's dubbed audio (`?line=idx`). Tapping the playing line again stops it.
    func playLine(_ idx: Int) {
        if mode == .line(idx: idx), isPlaying {
            pause()
            return
        }
        load(.line(idx: idx), at: 0)
    }

    func skip(by delta: Double) {
        seek(to: currentTime + delta)
    }

    func seek(to seconds: Double) {
        let upper = duration > 0 ? duration : .greatestFiniteMagnitude
        let t = min(max(0, seconds), upper)
        currentTime = t
        player.seek(to: CMTime(seconds: t, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        updateNowPlaying()
    }

    // MARK: Loading

    private func audioSource(_ mode: Mode) -> AudioSource {
        switch mode {
        case .track(.original): .original
        case .track(.dubbed): .output
        case .line(let idx): .line(idx)
        }
    }

    private func load(_ newMode: Mode, at seconds: Double, autoplay: Bool = true) {
        loadTask?.cancel()
        refreshTask?.cancel()
        let changed = newMode != mode
        mode = newMode
        if changed { duration = 0 }
        currentTime = seconds
        errorMessage = nil
        isLoading = true
        recoveries = 0
        installObserversIfNeeded()
        activateSession()
        setUpRemoteCommands()
        loadTask = Task { [weak self] in
            await self?.fetchAndPlay(newMode, at: seconds, autoplay: autoplay)
        }
    }

    private func fetchAndPlay(_ forMode: Mode, at seconds: Double, autoplay: Bool) async {
        do {
            let signed = try await api.audioURL(jobId: jobId, source: audioSource(forMode), download: false)
            guard !Task.isCancelled, mode == forMode else { return }
            // Apple's player can't read WebM (older YouTube originals); say so instead of retrying.
            if signed.url.pathExtension.lowercased() == "webm" {
                isLoading = false
                isPlaying = false
                errorMessage = String(localized: "This original can't play on iPhone. Switch to Dubbed, or listen on the website.")
                return
            }
            replaceItem(url: signed.url, at: seconds, autoplay: autoplay)
            scheduleRefresh(expiresAt: signed.expiresAt)
        } catch is CancellationError {
        } catch {
            guard mode == forMode else { return }
            recovering = false
            isLoading = false
            isPlaying = false
            errorMessage = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }

    private func replaceItem(url: URL, at seconds: Double, autoplay: Bool) {
        recovering = false
        let item = AVPlayerItem(url: url)
        statusObservation = item.observe(\.status, options: [.new]) { @Sendable [weak self] _, _ in
            Task { @MainActor in self?.itemStatusChanged() }
        }
        notificationTokens.forEach(NotificationCenter.default.removeObserver)
        notificationTokens = [
            NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item,
                                                   queue: .main) { @Sendable [weak self] _ in
                MainActor.assumeIsolated { self?.didFinish() }
            },
            NotificationCenter.default.addObserver(forName: AVPlayerItem.failedToPlayToEndTimeNotification, object: item,
                                                   queue: .main) { @Sendable [weak self] _ in
                MainActor.assumeIsolated { self?.recover() }
            },
        ]
        player.replaceCurrentItem(with: item)
        if seconds > 0 {
            player.seek(to: CMTime(seconds: seconds, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
        }
        if autoplay {
            player.playImmediately(atRate: rate)
            isPlaying = true
        } else {
            isLoading = false
        }
        updateNowPlaying()
    }

    private func resume() {
        installObserversIfNeeded()
        setUpRemoteCommands()
        activateSession()
        player.playImmediately(atRate: rate)
        isPlaying = true
        updateNowPlaying()
    }

    /// Fetch a new signed URL a minute before this one expires, and swap it in at the same position.
    private func scheduleRefresh(expiresAt: Date) {
        refreshTask?.cancel()
        let delay = SignedURL.refreshDelay(expiresAt: expiresAt)
        refreshTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled else { return }
            await self?.refetch()
        }
    }

    private func refetch() async {
        guard let mode else { return }
        let wasPlaying = isPlaying
        let at = currentTime
        loadTask?.cancel()
        loadTask = Task { [weak self] in
            await self?.fetchAndPlay(mode, at: at, autoplay: wasPlaying)
        }
    }

    private func itemStatusChanged() {
        guard let item = player.currentItem else { return }
        switch item.status {
        case .readyToPlay:
            isLoading = false
            let d = item.duration.seconds
            if d.isFinite, d > 0 { duration = d }
            updateNowPlaying()
        case .failed:
            recover()
        default:
            break
        }
    }

    /// The item failed (often an expired URL: AVPlayer exposes no HTTP status). Try a fresh URL,
    /// at most twice in a row, resuming where it stopped.
    private func recover() {
        guard mode != nil, !recovering else { return }
        guard recoveries < 2 else {
            isLoading = false
            isPlaying = false
            player.pause()
            errorMessage = String(localized: "Couldn't play this audio. Try again.")
            updateNowPlaying()
            return
        }
        recoveries += 1
        recovering = true
        Task { await refetch() }
    }

    private func didFinish() {
        isPlaying = false
        if case .line = mode {
            mode = nil
            currentTime = 0
            duration = 0
        }
        updateNowPlaying()
    }

    private func tick() {
        guard let item = player.currentItem else { return }
        let t = player.currentTime().seconds
        if t.isFinite { currentTime = t }
        let d = item.duration.seconds
        if d.isFinite, d > 0 { duration = d }
        if player.timeControlStatus == .playing {
            isLoading = false
            if t > 1 { recoveries = 0 }
        }
        if item.status == .failed { recover() }
    }

    // MARK: System integration

    private func activateSession() {
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playback, mode: .spokenAudio)
        try? s.setActive(true)
    }

    private func setUpRemoteCommands() {
        guard remoteTargets.isEmpty else { return }
        let c = MPRemoteCommandCenter.shared()
        func add(_ command: MPRemoteCommand, _ action: @escaping @MainActor (Player) -> Void) {
            command.isEnabled = true
            let target = command.addTarget { [weak self] _ in
                MainActor.assumeIsolated {
                    guard let self else { return .commandFailed }
                    action(self)
                    return .success
                }
            }
            remoteTargets.append((command, target))
        }
        add(c.playCommand) { $0.player.currentItem == nil ? $0.play() : $0.resume() }
        add(c.pauseCommand) { $0.pause() }
        add(c.togglePlayPauseCommand) { $0.togglePlay() }
        c.skipForwardCommand.preferredIntervals = [NSNumber(value: Self.skip)]
        c.skipBackwardCommand.preferredIntervals = [NSNumber(value: Self.skip)]
        add(c.skipForwardCommand) { $0.skip(by: Self.skip) }
        add(c.skipBackwardCommand) { $0.skip(by: -Self.skip) }
        let seek = c.changePlaybackPositionCommand
        seek.isEnabled = true
        let target = seek.addTarget { [weak self] event in
            MainActor.assumeIsolated {
                guard let self, let e = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
                self.seek(to: e.positionTime)
                return .success
            }
        }
        remoteTargets.append((seek, target))
    }

    private func updateNowPlaying() {
        guard mode != nil else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: subtitle,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: currentTime,
            MPNowPlayingInfoPropertyPlaybackRate: isPlaying ? Double(rate) : 0,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
        ]
        if duration > 0 { info[MPMediaItemPropertyPlaybackDuration] = duration }
        if let artwork { info[MPMediaItemPropertyArtwork] = artwork }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().playbackState = isPlaying ? .playing : .paused
    }
}

/// The app icon as Now Playing artwork. Built outside the main actor: MediaPlayer calls the
/// request handler on a background queue.
enum NowPlayingArtwork {
    nonisolated static func make() -> MPMediaItemArtwork? {
        guard let image = UIImage(named: "NowPlayingArtwork") else { return nil }
        return MPMediaItemArtwork(boundsSize: image.size) { @Sendable _ in image }
    }
}
