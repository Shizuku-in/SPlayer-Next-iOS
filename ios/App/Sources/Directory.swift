import Foundation

/// Rust 按任务申请目录访问。每次成功申请均对应一次释放
final class MusicDirectory {
    static let shared = MusicDirectory()
    private let lock = NSLock()
    private let defaults = UserDefaults.standard
    private var active: [String: (url: URL, count: Int)] = [:]

    private struct Folder: Codable {
        var id: String
        var name: String
        var path: String
        var bookmark: Data
    }
    private var folders: [Folder] = []

    /// 首次升级保留原书签和队列使用的目录标识
    private init() {
        if let data = defaults.data(forKey: "musicFolders") {
            folders = (try? PropertyListDecoder().decode([Folder].self, from: data)) ?? []
        } else if let id = defaults.string(forKey: "folderID"),
                  let data = defaults.data(forKey: "folderBookmark"),
                  let path = defaults.string(forKey: "folderPath") {
            folders = [Folder(id: id, name: defaults.string(forKey: "folderName") ?? "", path: path, bookmark: data)]
            save()
        }
    }

    /// 只公开名称和标识，首项为当前扫描的目录
    var descriptor: [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        return ["id": folders.first?.id ?? "", "name": folders.first?.name ?? "",
                "folders": folders.map { ["id": $0.id, "name": $0.name] }]
    }

    /// 更新书签时一并保存目录顺序
    private func save() {
        guard let data = try? PropertyListEncoder().encode(folders) else { return }
        defaults.set(data, forKey: "musicFolders")
        for key in ["folderName", "folderID", "folderPath", "folderBookmark"] { defaults.removeObject(forKey: key) }
    }

    /// 重选同一目录沿用标识，不把旧歌单关联到另一个同名目录
    func select(_ url: URL) throws {
        guard url.startAccessingSecurityScopedResource() else { throw CocoaError(.fileReadNoPermission) }
        defer { url.stopAccessingSecurityScopedResource() }
        let data = try url.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
        lock.lock()
        defer { lock.unlock() }
        let path = url.standardizedFileURL.path
        let removed = defaults.dictionary(forKey: "removedFolder")?[path] as? String
        let id = folders.first(where: { $0.path == path })?.id ?? removed ?? UUID().uuidString
        folders.removeAll { $0.id == id }
        folders.insert(Folder(id: id, name: url.lastPathComponent, path: path, bookmark: data), at: 0)
        save()
    }

    /// 切换扫描目录不撤销其他目录正在使用的授权
    func activate(_ id: String) {
        lock.lock()
        defer { lock.unlock() }
        guard let index = folders.firstIndex(where: { $0.id == id }) else { return }
        let folder = folders.remove(at: index)
        folders.insert(folder, at: 0)
        save()
    }

    /// 撤销后禁止新请求，仍在解码的旧任务自行归还授权
    func remove() {
        lock.lock()
        defer { lock.unlock() }
        guard !folders.isEmpty else { return }
        let old = folders.removeFirst()
        defaults.set([old.path: old.id], forKey: "removedFolder")
        save()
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
        guard let index = folders.firstIndex(where: { $0.id == id }) else { return false }
        let data = folders[index].bookmark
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
                folders[index].bookmark = updated
                folders[index].path = url.standardizedFileURL.path
                save()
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
