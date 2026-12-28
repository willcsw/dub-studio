import Foundation
import os
import Security

/// Where the session token lives. The app uses `KeychainTokenStore`; tests use
/// `MemoryTokenStore` and never touch a real Keychain.
public enum TokenLookup: Equatable, Sendable {
    case found(String)
    /// Nothing stored (signed out).
    case none
    /// The read failed for a reason that may pass (e.g. Keychain locked before first unlock).
    /// The token may still exist: do not delete it, try again later.
    case unavailable
}

public protocol TokenStore: Sendable {
    func get() -> String?
    func lookup() -> TokenLookup
    func set(_ token: String) throws
    func delete()
}

extension TokenStore {
    public func lookup() -> TokenLookup { get().map(TokenLookup.found) ?? .none }
}

public struct KeychainError: Error, Equatable, Sendable {
    public let status: OSStatus
}

/// The token in the Keychain, readable after first unlock, never synced or backed up
/// to another device (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`).
public struct KeychainTokenStore: TokenStore {
    public let service: String
    public let account: String
    /// Set to share the token with an app extension (e.g. the share extension).
    public let accessGroup: String?

    public init(service: String = "com.willcsw.podbridge.session", account: String = "token", accessGroup: String? = nil) {
        self.service = service
        self.account = account
        self.accessGroup = accessGroup
    }

    private var query: [String: Any] {
        var q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let accessGroup { q[kSecAttrAccessGroup as String] = accessGroup }
        return q
    }

    public func get() -> String? {
        if case .found(let token) = lookup() { return token }
        return nil
    }

    public func lookup() -> TokenLookup {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        switch status {
        case errSecSuccess:
            guard let data = out as? Data, let token = String(data: data, encoding: .utf8) else { return .none }
            return .found(token)
        case errSecItemNotFound:
            return .none
        case errSecInteractionNotAllowed, errSecNotAvailable, errSecAuthFailed:
            // Locked before first unlock / Keychain not ready: the token may exist, try again later.
            return .unavailable
        default:
            return .none
        }
    }

    public func set(_ token: String) throws {
        SecItemDelete(query as CFDictionary)
        var q = query
        q[kSecValueData as String] = Data(token.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(q as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    public func delete() {
        SecItemDelete(query as CFDictionary)
    }
}

/// In-memory token store for tests and previews.
public final class MemoryTokenStore: TokenStore {
    private let value: OSAllocatedUnfairLock<String?>

    public init(_ token: String? = nil) { value = OSAllocatedUnfairLock(initialState: token) }

    public func get() -> String? { value.withLock { $0 } }
    public func set(_ token: String) throws { value.withLock { $0 = token } }
    public func delete() { value.withLock { $0 = nil } }
}
