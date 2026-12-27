import SwiftUI

@main
struct DubStudioApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var env = AppEnvironment()

    var body: some Scene {
        WindowGroup {
            RootView(env: env)
                .tint(.indigo)
        }
    }
}
