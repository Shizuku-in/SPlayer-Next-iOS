import SwiftUI
import UniformTypeIdentifiers

/// 只安装用户在系统文件选择器中确认的本地脚本
private struct PluginFile: Codable {
    var id = UUID().uuidString
    let name: String
    let script: String
    let domains: [String]

    static var location: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("SPlayer/plugin.json")
    }
}

struct PluginSettings: View {
    @State private var selecting = false
    @State private var name = ""
    @State private var script = ""
    @State private var domains = ""
    @State private var error = ""
    @AppStorage("pluginID") private var active = ""

    var body: some View {
        Section("LX 音源插件") {
            Button("选取本地脚本") { selecting = true }
            if !name.isEmpty {
                Text(name)
                TextField("允许的域名，用逗号分隔", text: $domains)
                Text("启用后优先使用该脚本，歌曲信息会发送给插件。请仅授权可信的 HTTPS 域名，播放地址须为已授权的内置媒体域名。")
                    .foregroundStyle(.secondary)
                Button("授权并启用", action: enable)
            }
            if !active.isEmpty {
                Button("停用并删除插件", role: .destructive) {
                    do {
                        if FileManager.default.fileExists(atPath: PluginFile.location.path) {
                            try FileManager.default.removeItem(at: PluginFile.location)
                        }
                        active = ""
                        name = ""
                        script = ""
                        domains = ""
                        Player.shared.send("plugin", ["id": ""])
                    } catch { self.error = "无法移除插件" }
                }
            }
            if !error.isEmpty { Text(error).foregroundStyle(.red) }
        }
        .onAppear {
            guard name.isEmpty, !active.isEmpty, let data = try? Data(contentsOf: PluginFile.location),
                  let plugin = try? JSONDecoder().decode(PluginFile.self, from: data) else { return }
            name = plugin.name
            script = plugin.script
            domains = plugin.domains.joined(separator: ", ")
        }
        .fileImporter(isPresented: $selecting, allowedContentTypes: [.javaScript]) { result in
            do {
                let url = try result.get()
                guard url.startAccessingSecurityScopedResource() else { throw CocoaError(.fileReadNoPermission) }
                defer { url.stopAccessingSecurityScopedResource() }
                let file = try FileHandle(forReadingFrom: url)
                defer { try? file.close() }
                guard let data = try file.read(upToCount: 524289), data.count <= 524288,
                      let text = String(data: data, encoding: .utf8), !text.isEmpty else {
                    error = "请选择不超过 512 KB 的 UTF-8 脚本"
                    return
                }
                name = url.lastPathComponent
                script = text
                domains = ""
                error = ""
            } catch { self.error = "无法读取脚本" }
        }
    }

    /// 不继承上一个脚本的权限，切换后旧预载立即失效
    private func enable() {
        let allowed = domains.lowercased().split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }
        guard !allowed.isEmpty, allowed.count <= 16,
              allowed.allSatisfy({ $0.range(of: "^[a-z0-9-]+([.][a-z0-9-]+)+$", options: .regularExpression) != nil })
        else { error = "请填写完整域名，不含协议或路径"; return }
        let plugin = PluginFile(name: name, script: script, domains: allowed)
        do {
            try JSONEncoder().encode(plugin).write(to: PluginFile.location, options: .atomic)
            active = plugin.id
            Player.shared.send("plugin", ["id": active])
            error = ""
        } catch { self.error = "无法保存插件" }
    }
}
