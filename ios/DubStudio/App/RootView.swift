import SwiftUI
import DubStudioKit

/// Signed out → sign-in; signed in → the jobs UI; a too-old app → the update gate.
struct RootView: View {
    let env: AppEnvironment
    @State private var launched = false
    @State private var needsUpdate = false
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        let session = env.session
        Group {
            if needsUpdate {
                UpdateRequiredView()
            } else {
                switch session.state {
                case .signedIn(let me):
                    JobsSplitView(env: env, me: me)
                case .signedOut:
                    if !launched {
                        ProgressView().controlSize(.large)
                    } else if session.needsRetry {
                        RetryView { await env.session.restore() }
                    } else if let api = session.api {
                        SignInView(model: SignInModel(api: api) { token in
                            try await env.session.signIn(token: token)
                        }, endedMessage: session.sessionEndedMessage)
                    }
                }
            }
        }
        .task {
            await env.start()
            launched = true
            await checkVersion()
        }
        // Renew the token whenever the app comes back, not only at launch (restore() covers launch).
        .onChange(of: scenePhase) { old, phase in
            guard launched, phase == .active, old != .active else { return }
            Task { await env.session.refreshIfNeeded() }
        }
    }

    private func checkVersion() async {
        guard let api = env.session.api, let config = try? await api.config() else { return }
        needsUpdate = AppVersion.isOlder(env.appVersion, than: config.minAppVersion)
    }
}

private struct UpdateRequiredView: View {
    var body: some View {
        ContentUnavailableView {
            Label("Please update Dub Studio", systemImage: "arrow.down.app")
        } description: {
            Text("This version is no longer supported. Update from the App Store to keep going.")
        }
    }
}

/// Shown when a saved sign-in couldn't be confirmed (offline, or the device is still locked).
private struct RetryView: View {
    let retry: () async -> Void
    @State private var busy = false

    var body: some View {
        ContentUnavailableView {
            Label("Can't reach Dub Studio", systemImage: "wifi.slash")
        } description: {
            Text("You're still signed in. Check your connection and try again.")
        } actions: {
            Button {
                busy = true
                Task { await retry(); busy = false }
            } label: {
                if busy { ProgressView() } else { Text("Retry") }
            }
            .buttonStyle(.borderedProminent)
            .disabled(busy)
        }
    }
}
