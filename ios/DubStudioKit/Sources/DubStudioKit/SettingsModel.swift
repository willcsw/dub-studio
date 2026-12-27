import Foundation
import Observation

/// Settings: who you are, sign out, delete account.
@Observable @MainActor
public final class SettingsModel {
    public static let deleteWord = "DELETE"

    public let name: String
    public let email: String?
    public var deleteConfirmation = "" {
        didSet { if deleteConfirmation != oldValue { deleteError = nil } }
    }
    public private(set) var isDeleting = false
    public private(set) var deleteError: String?

    @ObservationIgnored private let api: any DubAPI
    @ObservationIgnored private let signOutAction: (String?) async -> Void

    public init(me: Me, api: any DubAPI, signOut: @escaping (String?) async -> Void) {
        self.name = me.name
        self.email = me.email
        self.api = api
        self.signOutAction = signOut
    }

    public var canDelete: Bool { deleteConfirmation == Self.deleteWord && !isDeleting }

    public func signOut() async { await signOutAction(nil) }

    public func resetDeleteSheet() {
        deleteConfirmation = ""
        deleteError = nil
    }

    /// Erases the account (server), then signs out locally. A 409 message is shown verbatim.
    public func deleteAccount() async {
        guard canDelete else { return }
        isDeleting = true
        deleteError = nil
        defer { isDeleting = false }
        do {
            try await api.deleteAccount()
            await signOutAction(nil)
        } catch {
            deleteError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}
