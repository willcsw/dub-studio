import Foundation

/// Last-known API answers on disk (Caches directory), shown while offline or
/// before the first poll returns. Best effort: write failures are ignored.
public actor Cache {
    public let directory: URL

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

    public func save<T: Encodable>(_ value: T, key: String) {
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

    public func clear() {
        try? FileManager.default.removeItem(at: directory)
    }
}
