import SwiftUI
import DubStudioKit

/// The pipeline's steps: status, summary, error, and Retry / Redo… / Continue as the web offers them.
struct StepsView: View {
    let model: JobModel
    @State private var pendingRedo: Step?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(model.steps.enumerated()), id: \.element.step) { i, step in
                StepRow(step: step, number: i + 1,
                        canRetry: model.canRetry(step), canRedo: model.canRedo(step), busy: model.isBusy,
                        retry: { Task { await model.retry(step) } },
                        redo: { pendingRedo = step })
                if i < model.steps.count - 1 { Divider() }
            }
            if model.canContinue {
                Button {
                    Task { await model.continueJob() }
                } label: {
                    Text("Continue").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(model.isBusy)
                .accessibilityIdentifier("continueButton")
            }
        }
        .padding()
        .background(.background.secondary, in: RoundedRectangle(cornerRadius: 14))
        .confirmationDialog(
            pendingRedo.map(JobModel.redoConfirmation) ?? "",
            isPresented: Binding(get: { pendingRedo != nil }, set: { if !$0 { pendingRedo = nil } }),
            titleVisibility: .visible,
            presenting: pendingRedo
        ) { step in
            Button("Redo", role: .destructive) { Task { await model.redo(step) } }
            Button("Cancel", role: .cancel) {}
        }
    }
}

private struct StepRow: View {
    let step: Step
    let number: Int
    let canRetry: Bool
    let canRedo: Bool
    let busy: Bool
    let retry: () -> Void
    let redo: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            StepDot(status: step.status, number: number)
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: StepLabel.label(step.step)).font(.headline)
                let status = stepStatusText(step)
                if !status.isEmpty {
                    Text(verbatim: status).font(.subheadline).foregroundStyle(.secondary)
                }
                if let error = step.error {
                    Text(verbatim: error)
                        .font(.subheadline)
                        .foregroundStyle(step.status == "failed" ? Color.red : Color.orange)
                        .textSelection(.enabled)
                }
                if canRetry || canRedo {
                    HStack(spacing: 8) {
                        if canRetry {
                            Button("Retry", action: retry)
                                .accessibilityLabel(Text("Retry \(StepLabel.label(step.step))"))
                        }
                        if canRedo {
                            Button("Redo…", action: redo)
                                .accessibilityLabel(Text("Redo \(StepLabel.label(step.step))"))
                        }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                    .disabled(busy)
                    .padding(.top, 2)
                }
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .contain)
    }
}

private struct StepDot: View {
    let status: String
    let number: Int

    var body: some View {
        ZStack {
            Circle().fill(fill)
            switch status {
            case "done": Image(systemName: "checkmark").font(.caption.weight(.bold)).foregroundStyle(.white)
            case "failed": Image(systemName: "exclamationmark").font(.caption.weight(.bold)).foregroundStyle(.white)
            case "running": ProgressView().controlSize(.mini).tint(.white)
            default: Text(verbatim: "\(number)").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            }
        }
        .frame(width: 28, height: 28)
        .accessibilityLabel(Text(statusLabel))
    }

    private var fill: Color {
        switch status {
        case "done": .green
        case "failed": .red
        case "running": .blue
        default: Color(.systemGray5)
        }
    }

    private var statusLabel: String {
        switch status {
        case "done": String(localized: "done")
        case "failed": String(localized: "failed")
        case "running": String(localized: "running")
        default: String(localized: "waiting")
        }
    }
}
