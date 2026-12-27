import SwiftUI
import DubStudioKit

/// A sheet to edit one line's translation, then "Save & re-voice".
/// Polls update the model's `serverText` only; the editor keeps what was typed.
struct EditLineView: View {
    @Bindable var model: EditLineModel
    let onSaved: (Segment) -> Void
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section("Original") {
                    Text(verbatim: model.sourceText)
                        .textSelection(.enabled)
                }
                if let message = model.conflictMessage {
                    Section {
                        Label {
                            Text(verbatim: message)
                        } icon: {
                            Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange)
                        }
                        if let yours = model.yourVersion {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("Your version").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                                Text(verbatim: yours)
                                    .foregroundStyle(Color.translation)
                                    .textSelection(.enabled)
                            }
                            Button("Use your version") { model.useYourVersion() }
                        }
                        Button("Reload") { Task { await model.reload() } }
                    }
                    .accessibilityIdentifier("conflictSection")
                }
                Section {
                    TextEditor(text: $model.text)
                        .foregroundStyle(Color.translation)
                        .frame(minHeight: 120)
                        .focused($focused)
                        .accessibilityLabel(Text("Translation"))
                        .accessibilityIdentifier("lineEditor")
                } header: {
                    Text("Translation")
                } footer: {
                    if model.text.utf16.count > EditLineModel.maxLength {
                        Text("Keep it under \(EditLineModel.maxLength) characters.").foregroundStyle(.red)
                    } else if model.changedOnServer, model.conflictMessage == nil {
                        Text("This line has changed since you opened it.")
                    }
                }
                if let error = model.errorMessage {
                    Section { Text(verbatim: error).foregroundStyle(.red).announcing(error) }
                }
            }
            .navigationTitle(Text("Line \(model.lineNumber)"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        Task {
                            if let saved = await model.save() {
                                onSaved(saved)
                                dismiss()
                            }
                        }
                    } label: {
                        if model.isSaving { ProgressView() } else { Text("Save & re-voice") }
                    }
                    .disabled(!model.canSave)
                    .accessibilityIdentifier("saveLineButton")
                }
            }
            .interactiveDismissDisabled(model.isSaving)
            .onAppear { focused = true }
        }
    }
}
