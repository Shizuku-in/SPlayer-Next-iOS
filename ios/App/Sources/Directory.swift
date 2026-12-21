import Foundation

/// Rust 按任务申请目录访问。每次成功申请均对应一次释放
final class MusicDirectory {
    static let shared = MusicDirectory()
    private let lock = NSLock()
    private let defaults = UserDefaults.standard
    private var active: [String: (url: URL, count: Int)] = [:]

    var descriptor: [String: String] {
        ["id": defaults.data(forKey: "folderBookmark") == nil ? "" : (defaults.string(forKey: "folderID") ?? ""), "name": defaults.string(forKey: "folderName") ?? ""]
    }

    /// 重选同一目录沿用标识，不把旧歌单关联到另一个同名目录
    func select(_ url: URL) throws {
        guard url.startAccessingSecurityScopedResource() else { throw CocoaError(.fileReadNoPermission) }
        defer { url.stopAccessingSecurityScopedResource() }
        let data = try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
        lock.lock()
        defer { lock.unlock() }
        let path = url.standardizedFileURL.path
        if path != defaults.string(forKey: "folderPath") {
            defaults.set(UUID().uuidString, forKey: "folderID")
        }
        defaults.set(data, forKey: "folderBookmark")
        defaults.set(path, forKey: "folderPath")
        defaults.set(url.lastPathComponent, forKey: "folderName")
    }

    /// 撤销后禁止新请求，仍在解码的旧任务自行归还授权
    func remove() {
        lock.lock()
        defer { lock.unlock() }
        for key in ["folderName", "folderBookmark"] { defaults.removeObject(forKey: key) }
    }

    /// 书签失效时保留原 ID，等待用户重新选择
    func access(_ id: String, _ path: UnsafeMutablePointer<CChar>?, _ size: Int) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard let path else {
            guard let lease = active[id] else { return false }
            if lease.count == 1 {
                lease.url.stopAccessingSecurityScopedResource()
                active[id] = nil
            } else { active[id] = (lease.url, lease.count - 1) }
            return true
        }
        guard id == descriptor["id"], let data = defaults.data(forKey: "folderBookmark") else { return false }
        var stale = false
        guard let url = active[id]?.url ?? (try? URL(resolvingBookmarkData: data, options: .withoutUI,
                  relativeTo: nil, bookmarkDataIsStale: &stale)) else { return false }
        let bytes = url.path.utf8CString
        guard bytes.count <= size else { return false }
        for (offset, byte) in bytes.enumerated() { path[offset] = byte }
        if let lease = active[id] {
            active[id] = (url, lease.count + 1)
        } else {
            guard url.startAccessingSecurityScopedResource() else { return false }
            active[id] = (url, 1)
            if stale, let updated = try? url.bookmarkData(options: .minimalBookmark,
                    includingResourceValuesForKeys: nil, relativeTo: nil) {
                defaults.set(updated, forKey: "folderBookmark")
                defaults.set(url.standardizedFileURL.path, forKey: "folderPath")
            }
        }
        return true
    }
}

/// 路径缓冲区由调用方提供，空指针表示释放
func folderAccess(_ id: UnsafePointer<CChar>?, _ path: UnsafeMutablePointer<CChar>?, _ size: Int) -> Bool {
    guard let id else { return false }
    return MusicDirectory.shared.access(String(cString: id), path, size)
}
