import SwiftUI
import DubStudioKit

/// The members matching the "@…" being typed (name and email); choosing one inserts "@Name".
struct MentionPicker: View {
    let members: [Member]
    let onChoose: (Member) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(members, id: \.id) { m in
                Button { onChoose(m) } label: {
                    HStack(spacing: 6) {
                        Text(verbatim: m.name).fontWeight(.medium).foregroundStyle(.primary)
                        Text(verbatim: m.email).foregroundStyle(.secondary).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .font(.subheadline)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text("Mention \(m.name)"))
                .accessibilityIdentifier("mention-\(m.id)")
                if m.id != members.last?.id { Divider() }
            }
        }
        .background(.background, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(.separator))
    }
}
