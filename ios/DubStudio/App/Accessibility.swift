import SwiftUI
import UIKit

extension View {
    /// VoiceOver reads `text` aloud when it appears or changes (error and session banners,
    /// toasts), so a message that shows up away from the focus isn't missed.
    func announcing(_ text: String?) -> some View {
        onChange(of: text, initial: true) { _, text in
            guard let text, !text.isEmpty else { return }
            UIAccessibility.post(notification: .announcement, argument: text)
        }
    }
}
