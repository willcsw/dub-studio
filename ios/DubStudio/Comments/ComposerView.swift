import SwiftUI
import DubStudioKit

/// A comment box with @mentions (the web's Composer): typing "@" lists members; the box shows
/// "@Name" and sends mention tokens. The typed text survives polls.
struct ComposerView: View {
    @State private var model: ComposerModel
    let members: [Member]
    let placeholder: LocalizedStringKey
    let submitLabel: LocalizedStringKey
    var autoFocus = false
    var onCancel: (() -> Void)?
    let onSubmit: (String) async -> Bool
    @FocusState private var focused: Bool

    /// The web's textarea maxLength (UTF-16 units).
    private static let maxLength = 4000

    init(members: [Member], initial: String = "", placeholder: LocalizedStringKey, submitLabel: LocalizedStringKey,
         autoFocus: Bool = false, onCancel: (() -> Void)? = nil, onSubmit: @escaping (String) async -> Bool) {
        _model = State(initialValue: ComposerModel(members: members, initial: initial))
        self.members = members
        self.placeholder = placeholder
        self.submitLabel = submitLabel
        self.autoFocus = autoFocus
        self.onCancel = onCancel
        self.onSubmit = onSubmit
    }

    var body: some View {
        VStack(alignment: .trailing, spacing: 8) {
            TextField(placeholder, text: $model.text, axis: .vertical)
                .lineLimit(2...8)
                .focused($focused)
                .padding(8)
                .background(.background, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(focused ? Color.indigo : Color.secondary.opacity(0.4),
                                                                  lineWidth: focused ? 2 : 1))
                .accessibilityIdentifier("commentField")
                .onChange(of: model.text) { _, t in
                    if t.utf16.count > Self.maxLength { model.text = t.prefixUTF16(Self.maxLength) }
                }
            if !model.matches.isEmpty {
                MentionPicker(members: model.matches) { model.choose($0) }
            }
            HStack(spacing: 8) {
                if let onCancel {
                    Button("Cancel", action: onCancel).buttonStyle(.bordered)
                }
                Button {
                    Task { await model.submit(onSubmit) }
                } label: {
                    if model.isBusy { Text("Saving…") } else { Text(submitLabel) }
                }
                .buttonStyle(.borderedProminent)
                .tint(.indigo)
                .disabled(!model.canSubmit)
                .accessibilityIdentifier("commentSubmit")
            }
            .font(.subheadline.weight(.semibold))
        }
        .onAppear { if autoFocus { focused = true } }
        .onChange(of: members) { _, list in model.apply(poll: list) }
    }
}

private extension String {
    /// At most `n` UTF-16 units, never splitting a character.
    func prefixUTF16(_ n: Int) -> String {
        var out = ""
        var count = 0
        for ch in self {
            let c = ch.utf16.count
            if count + c > n { break }
            out.append(ch)
            count += c
        }
        return out
    }
}
