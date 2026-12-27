import SwiftUI
import DubStudioKit

struct SignInView: View {
    @State var model: SignInModel
    let endedMessage: String?
    @FocusState private var focus: Field?
    private enum Field { case email, code }

    init(model: SignInModel, endedMessage: String?) {
        _model = State(initialValue: model)
        self.endedMessage = endedMessage
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                Image(systemName: "waveform.circle.fill")
                    .font(.system(size: 64))
                    .foregroundStyle(.tint)
                    .accessibilityHidden(true)
                VStack(spacing: 6) {
                    Text("Dub Studio").font(.largeTitle.bold())
                    Text("Sign in with your email").foregroundStyle(.secondary)
                }

                if let endedMessage, model.step == .email, model.errorMessage == nil {
                    banner(Text(verbatim: endedMessage), color: .orange)
                }

                switch model.step {
                case .email: emailStep
                case .code: codeStep
                }

                if let error = model.errorMessage {
                    banner(Text(verbatim: error), color: .red)
                }
            }
            .padding(24)
            .frame(maxWidth: 440)
            .frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
        .onAppear { focus = .email }
        .announcing(endedMessage)
        .announcing(model.errorMessage)
    }

    private var emailStep: some View {
        VStack(spacing: 14) {
            TextField("Email", text: $model.email)
                .textContentType(.emailAddress)
                .keyboardType(.emailAddress)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.send)
                .focused($focus, equals: .email)
                .onSubmit { Task { await model.sendCode() } }
                .padding(12)
                .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 10))
                .accessibilityIdentifier("emailField")
            Button {
                Task { await model.sendCode(); if model.step == .code { focus = .code } }
            } label: {
                HStack {
                    if model.isBusy { ProgressView() }
                    Text("Send code").bold()
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(!model.canSendCode)
            .accessibilityIdentifier("sendCodeButton")
        }
    }

    private var codeStep: some View {
        VStack(spacing: 14) {
            if let notice = model.notice {
                Text(notice).multilineTextAlignment(.center)
            }
            Text(verbatim: model.email).font(.footnote).foregroundStyle(.secondary)
            TextField("6-digit code", text: $model.code)
                .textContentType(.oneTimeCode)
                .keyboardType(.numberPad)
                .multilineTextAlignment(.center)
                .font(.title2.monospacedDigit())
                .focused($focus, equals: .code)
                .padding(12)
                .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 10))
                .disabled(model.isBusy)
                .onChange(of: model.code) { _, _ in
                    Task {
                        await model.submitIfComplete()
                        if model.errorMessage != nil { focus = .code }
                    }
                }
                .accessibilityIdentifier("codeField")
            if model.isBusy { ProgressView() }
            Button("Use a different email") { model.changeEmail(); focus = .email }
                .font(.footnote)
                .disabled(model.isBusy)
        }
    }

    private func banner(_ text: Text, color: Color) -> some View {
        text
            .font(.footnote)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(12)
            .background(color.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
    }
}
