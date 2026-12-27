import SwiftUI
import DubStudioKit

struct SettingsView: View {
    @State var model: SettingsModel
    let env: AppEnvironment
    @Environment(\.dismiss) private var dismiss
    @State private var page: Page?
    @State private var confirmingSignOut = false
    @State private var showDelete = false

    private enum Page: String, Identifiable {
        case privacy, support
        var id: String { rawValue }
    }

    init(model: SettingsModel, env: AppEnvironment) {
        _model = State(initialValue: model)
        self.env = env
    }

    var body: some View {
        NavigationStack {
            List {
                Section("Account") {
                    LabeledContent("Name") { Text(verbatim: model.name) }
                    if let email = model.email {
                        LabeledContent("Email") { Text(verbatim: email) }
                    }
                }
                Section {
                    Button("Sign out", role: .destructive) { confirmingSignOut = true }
                    Button("Delete account", role: .destructive) { showDelete = true }
                        .accessibilityIdentifier("deleteAccountRow")
                }
                Section {
                    Button { page = .privacy } label: { Label("Privacy", systemImage: "hand.raised") }
                    Button { page = .support } label: { Label("Support", systemImage: "questionmark.circle") }
                    LabeledContent {
                        Text("Coming soon").foregroundStyle(.secondary)
                    } label: {
                        Label("Notifications", systemImage: "bell")
                    }
                }
                Section {
                    LabeledContent("Version") { Text(verbatim: "\(env.appVersion) (\(env.buildNumber))") }
                }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .confirmationDialog("Sign out of Dub Studio?", isPresented: $confirmingSignOut, titleVisibility: .visible) {
                Button("Sign out", role: .destructive) { Task { await model.signOut() } }
            }
            .sheet(item: $page) { page in
                SafariView(url: env.base.appendingPathComponent(page.rawValue)).ignoresSafeArea()
            }
            .sheet(isPresented: $showDelete, onDismiss: { model.resetDeleteSheet() }) {
                DeleteAccountSheet(model: model)
            }
        }
    }
}

private struct DeleteAccountSheet: View {
    @Bindable var model: SettingsModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Your name and email are erased; your comments stay as 'Former member'.")
                }
                Section {
                    TextField("Type DELETE to confirm", text: $model.deleteConfirmation)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .accessibilityIdentifier("deleteConfirmField")
                }
                if let error = model.deleteError {
                    Section { Text(verbatim: error).foregroundStyle(.red) }
                }
                Section {
                    Button(role: .destructive) {
                        Task { await model.deleteAccount() }
                    } label: {
                        HStack {
                            if model.isDeleting { ProgressView() }
                            Text("Delete account")
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .disabled(!model.canDelete)
                    .accessibilityIdentifier("confirmDeleteButton")
                }
            }
            .navigationTitle("Delete account")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}
