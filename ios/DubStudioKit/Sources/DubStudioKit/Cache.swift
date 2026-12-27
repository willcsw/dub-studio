import Foundation

/// Last-known API answers on disk (Caches directory), shown while offline or
/// before the first poll returns. Best effort: write failures are ignored.
public actor Cache {
    public let directory: URL
    /// Bumped by `clear()`. A caller that read it before a network request passes it to
    /// `save(_:key:generation:)`, so an answer that arrives after a sign-out is dropped.
    public private(set) var generation = 0

    public init(directory: URL? = nil) {
        self.directory = directory
            ?? FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("DubStudioCache", isDirectory: true)
    }

    private struct Saved<T: Encodable>: Encodable {
        var savedAt: Date
        var value: T
    }

    private struct Loaded<T: Decodable>: Decodable {
        var savedAt: Date
        var value: T
    }

    private func file(_ key: String) -> URL {
        let name = key.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? key
        return directory.appendingPathComponent(name + ".json")
    }

    /// Write `value`. With `generation`, only if `clear()` hasn't run since it was read.
    public func save<T: Encodable>(_ value: T, key: String, generation: Int? = nil) {
        if let generation, generation != self.generation { return }
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let data = try JSONEncoder().encode(Saved(savedAt: Date(), value: value))
            try data.write(to: file(key), options: .atomic)
        } catch {
            // Best effort.
        }
    }

    public func load<T: Decodable>(_ type: T.Type, key: String) -> (T, savedAt: Date)? {
        guard let data = try? Data(contentsOf: file(key)),
              let saved = try? JSONDecoder().decode(Loaded<T>.self, from: data) else { return nil }
        return (saved.value, saved.savedAt)
    }

    /// Forget one answer (a deleted job's page or comments).
    public func remove(key: String) {
        try? FileManager.default.removeItem(at: file(key))
    }

    public func clear() {
        generation += 1
        try? FileManager.default.removeItem(at: directory)
    }
}
