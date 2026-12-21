import Foundation
import Security
import SwiftUI

struct Server: Codable {
    var id = UUID().uuidString
    var mediaRevision = 1
    var name = ""
    var type = "navidrome"
    var url = ""
    var username = ""
    var password = ""
    var hasPassword: Bool { !password.isEmpty }
}

/// 仅原生表单和可信核心接触凭据，锁定或解码失败时禁止用空值覆盖
struct Accounts: Codable {
    var cookie: String?
    var server: Server?

    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: Bundle.main.bundleIdentifier ?? "SPlayer",
         kSecAttrAccount as String: "media-accounts"]
    }

    /// 区分首次使用和当前无法读取
    static func read() throws -> Accounts {
        var key = query
        key[kSecReturnData as String] = true
        var item: CFTypeRef?
        let status = SecItemCopyMatching(key as CFDictionary, &item)
        if status == errSecItemNotFound { return Accounts() }
        guard status == errSecSuccess, let bytes = item as? Data else { throw CocoaError(.fileReadNoPermission) }
        return try JSONDecoder().decode(Self.self, from: bytes)
    }

    /// 原地更新，避免删除后写入失败丢失原凭据
    func save() throws {
        let values: [String: Any] = [
            kSecValueData as String: try JSONEncoder().encode(self),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        var result = SecItemUpdate(Self.query as CFDictionary, values as CFDictionary)
        if result == errSecItemNotFound {
            result = SecItemAdd(Self.query.merging(values) { _, value in value } as CFDictionary, nil)
        }
        if result != errSecSuccess { throw CocoaError(.fileWriteNoPermission) }
    }
}

struct AccountSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var original: Accounts?
    @State private var server = Server()
    @State private var enabled = false
    @State private var cookie = ""
    @State private var error = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("NCM") {
                    SecureField("MUSIC_U 或 Cookie（可选）", text: $cookie)
                }
                Section("流媒体") {
                    Toggle("连接服务器", isOn: $enabled)
                    if enabled {
                        Picker("类型", selection: $server.type) {
                            ForEach(["Navidrome", "Subsonic", "Jellyfin", "Emby"], id: \.self) {
                                Text($0).tag($0.lowercased())
                            }
                        }
                        TextField("名称", text: $server.name)
                        TextField("服务器地址，含协议", text: $server.url).keyboardType(.URL)
                        TextField("用户名", text: $server.username)
                        SecureField("密码", text: $server.password)
                        if server.url.lowercased().hasPrefix("http://") {
                            Text("HTTP 会明文传输数据，请仅在可信局域网使用").foregroundStyle(.orange)
                        }
                    }
                }
                Section {
                    if !error.isEmpty { Text(error).foregroundStyle(.red) }
                    Text("凭据保存在本机钥匙串。清空 NCM 或关闭服务器后保存，将移除对应凭据。")
                        .foregroundStyle(.secondary)
                }
            }
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .navigationTitle("音乐账号")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("保存", action: save).disabled(original == nil) }
            }
            .onAppear {
                do {
                    let saved = try Accounts.read()
                    original = saved
                    cookie = saved.cookie ?? ""
                    if let existing = saved.server { server = existing; enabled = true }
                } catch { self.error = "暂时无法读取钥匙串，请解锁后重试" }
            }
        }
    }

    /// 更换地址或账号时生成新的媒体身份，仅改名称时保留
    private func save() {
        guard let original else { return }
        if enabled {
            server.url = server.url.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let url = URL(string: server.url), let scheme = url.scheme?.lowercased(),
                  ["https", "http"].contains(scheme), url.host != nil, url.user == nil,
                  url.password == nil, url.query == nil, url.fragment == nil,
                  !server.username.isEmpty, !server.password.isEmpty else {
                error = "请检查服务器地址、用户名和密码"
                return
            }
            if server.name.isEmpty { server.name = server.type.capitalized }
            if let old = original.server,
               old.url != server.url || old.type != server.type || old.username != server.username {
                server.id = UUID().uuidString
                server.mediaRevision = old.mediaRevision + 1
            }
        }
        let value = cookie.trimmingCharacters(in: .whitespacesAndNewlines)
        let saved = Accounts(cookie: value.isEmpty ? nil : (value.contains("MUSIC_U=") ? value : "MUSIC_U=" + value),
                             server: enabled ? server : nil)
        do {
            try saved.save()
            Player.shared.configureAccounts()
            dismiss()
        } catch { self.error = "无法保存到钥匙串" }
    }
}
