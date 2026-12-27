import SwiftUI

@main
struct DubStudioApp: App {
    @State private var env = AppEnvironment()

    var body: some Scene {
        WindowGroup {
            RootView(env: env)
                .tint(.indigo)
        }
    }
}
