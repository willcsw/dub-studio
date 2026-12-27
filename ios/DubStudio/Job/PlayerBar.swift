import SwiftUI
import DubStudioKit

/// The player pinned to the bottom of the job page: Original / Dubbed, play/pause, scrubber, ±15 s, speed.
struct PlayerBar: View {
    @Bindable var player: Player
    let hasDub: Bool
    @State private var scrubbing: Double?

    @Environment(\.verticalSizeClass) private var vSize

    var body: some View {
        Group {
            if vSize == .compact {
                // Landscape iPhone: one row, so the transcript keeps the height.
                HStack(spacing: 14) {
                    trackPicker.frame(maxWidth: 200)
                    transport(spacing: 14)
                    scrubber
                    speedMenu
                }
            } else {
                VStack(spacing: 8) {
                    HStack {
                        trackPicker
                        speedMenu
                    }
                    lineLabel
                    scrubber
                    transport(spacing: 36)
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 4) {
            if let message = player.errorMessage {
                Text(verbatim: message).font(.footnote).foregroundStyle(.red)
            }
        }
        .padding(.horizontal)
        .padding(.vertical, vSize == .compact ? 6 : 10)
        .background(.bar)
        .overlay(alignment: .top) { Divider() }
    }

    private var trackPicker: some View {
        Picker("Track", selection: Binding(get: { player.source }, set: { player.select($0) })) {
            Text("Original").tag(Player.Source.original)
            Text("Dubbed").tag(Player.Source.dubbed)
        }
        .pickerStyle(.segmented)
        .disabled(!hasDub)
        .accessibilityIdentifier("trackPicker")
    }

    private var speedMenu: some View {
        Menu {
            Picker("Speed", selection: $player.rate) {
                ForEach(Player.speeds, id: \.self) { s in
                    Text(verbatim: Self.speedText(s)).tag(s)
                }
            }
        } label: {
            Text(verbatim: Self.speedText(player.rate))
                .font(.subheadline.monospacedDigit())
                .frame(minWidth: 44, minHeight: 32)
        }
        .accessibilityLabel(Text("Speed \(Self.speedText(player.rate))"))
    }

    @ViewBuilder private var lineLabel: some View {
        if case .line(let idx) = player.mode {
            Text("Playing line \(idx + 1)")
                .font(.caption).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var scrubber: some View {
        HStack(spacing: 8) {
            Text(verbatim: clock(scrubbing ?? player.currentTime))
            Slider(value: Binding(get: { scrubbing ?? player.currentTime },
                                  set: { scrubbing = $0 }),
                   in: 0...max(player.duration, 1)) { editing in
                if !editing, let s = scrubbing {
                    player.seek(to: s)
                    scrubbing = nil
                }
            }
            .disabled(player.duration <= 0)
            .accessibilityLabel(Text("Position"))
            .accessibilityValue(Text(verbatim: "\(clock(player.currentTime)) / \(clock(player.duration))"))
            Text(verbatim: clock(player.duration))
        }
        .font(.caption.monospacedDigit())
        .foregroundStyle(.secondary)
    }

    private func transport(spacing: CGFloat) -> some View {
        HStack(spacing: spacing) {
            Button { player.skip(by: -Player.skip) } label: {
                Image(systemName: "gobackward.15").font(.title2)
            }
            .accessibilityLabel(Text("Back 15 seconds"))
            Button { player.togglePlay() } label: {
                ZStack {
                    if player.isLoading && player.isPlaying {
                        ProgressView()
                    } else {
                        Image(systemName: player.isPlaying ? "pause.fill" : "play.fill").font(.title)
                    }
                }
                .frame(width: 44, height: 44)
            }
            .accessibilityLabel(player.isPlaying ? Text("Pause") : Text("Play"))
            .accessibilityIdentifier("playButton")
            Button { player.skip(by: Player.skip) } label: {
                Image(systemName: "goforward.15").font(.title2)
            }
            .accessibilityLabel(Text("Forward 15 seconds"))
        }
    }

    private func clock(_ s: Double) -> String { formatDuration(s.isFinite ? s : 0) }

    static func speedText(_ s: Float) -> String {
        s.formatted(.number.precision(.fractionLength(0...2))) + "×"
    }
}
