import SwiftUI
import DubStudioKit

/// Placeholder shell until the jobs list lands; hosts the Settings sheet.
struct JobsSplitView: View {
    let env: AppEnvironment
    let me: Me
    @State private var showSettings = false

    var body: some View {
        NavigationStack {
            ContentUnavailableView("Jobs", systemImage: "waveform", description: Text("Your dubbing jobs will appear here."))
                .navigationTitle("Dub Studio")
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { showSettings = true } label: { Label("Settings", systemImage: "gearshape") }
                            .accessibilityIdentifier("settingsButton")
                    }
                }
        }
        .sheet(isPresented: $showSettings) {
            if let api = env.session.api {
                SettingsView(model: SettingsModel(me: me, api: api) { message in
                    await env.session.signOut(message: message)
                }, env: env)
            }
        }
    }
}
