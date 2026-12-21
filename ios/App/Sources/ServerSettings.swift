import SwiftUI

struct ServerSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ServerList().toolbar { Button("完成") { dismiss() } }
        }
    }
}

/// 保留原版单服务器作为当前连接，其余配置只在钥匙串中保存
struct ServerList: View {
    @State private var servers: [Server] = []
    @State private var current: String?
    @State private var editing: Server?
    @State private var deleting: Server?
    @State private var loaded = false
    @State private var error = ""

    var body: some View {
        Form {
            ForEach(servers) { server in
                Section {
                    Label(server.name, systemImage: current == server.id ? "checkmark.circle.fill" : "server.rack")
                    Text(server.type.capitalized + " · " + (URL(string: server.url)?.host ?? ""))
                        .foregroundStyle(.secondary)
                    Button(current == server.id ? "断开连接" : "使用此服务器") {
                        save(servers, active: current == server.id ? nil : server.id)
                    }
                    Button("编辑") { editing = server }
                    Button("删除服务器", role: .destructive) { deleting = server }
                }
            }
            Section {
                Button("添加服务器") { editing = Server() }.disabled(!loaded)
                Text("同一时间使用一个服务器，断开后保留配置。切换服务器后请重新打开流媒体曲库。")
                    .foregroundStyle(.secondary)
                if !error.isEmpty { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle("流媒体服务器")
        .onAppear {
            guard !loaded else { return }
            do {
                let saved = try Accounts.read()
                servers = [saved.server].compactMap { $0 } + (saved.savedServers ?? [])
                current = saved.server?.id
                loaded = true
            } catch { self.error = "暂时无法读取钥匙串，请解锁后重试" }
        }
        .sheet(item: $editing) { original in
            ServerEditor(server: original) { updated in
                var next = servers
                var selection = current
                if let index = next.firstIndex(where: { $0.id == original.id }) {
                    next[index] = updated
                    if current == original.id { selection = updated.id }
                } else {
                    next.append(updated)
                    if current == nil { selection = updated.id }
                }
                return save(next, active: selection)
            }
        }
        .confirmationDialog("删除服务器和保存的凭据？", isPresented: Binding(
            get: { deleting != nil }, set: { if !$0 { deleting = nil } }
        ), presenting: deleting) { server in
            Button("删除", role: .destructive) {
                save(servers.filter { $0.id != server.id }, active: current == server.id ? nil : current)
            }
        }
    }

    /// 先更新钥匙串，写入失败时继续使用原连接
    @discardableResult
    private func save(_ next: [Server], active: String?) -> Bool {
        do {
            var saved = try Accounts.read()
            saved.server = next.first { $0.id == active }
            saved.savedServers = next.filter { $0.id != active }
            try saved.save()
            servers = next
            current = active
            error = ""
            Player.shared.configureAccounts()
            return true
        } catch {
            self.error = "无法保存到钥匙串"
            return false
        }
    }
}

private struct ServerEditor: View {
    @Environment(\.dismiss) private var dismiss
    let server: Server
    let commit: (Server) -> Bool
    @State private var draft: Server
    @State private var error = ""

    /// 编辑副本，取消时不改变当前连接
    init(server: Server, commit: @escaping (Server) -> Bool) {
        self.server = server
        self.commit = commit
        _draft = State(initialValue: server)
    }

    var body: some View {
        NavigationStack {
            Form {
                Picker("类型", selection: $draft.type) {
                    ForEach(["Navidrome", "Subsonic", "Jellyfin", "Emby"], id: \.self) {
                        Text($0).tag($0.lowercased())
                    }
                }
                TextField("名称", text: $draft.name)
                TextField("服务器地址，含协议", text: $draft.url).keyboardType(.URL)
                TextField("用户名", text: $draft.username)
                SecureField("密码", text: $draft.password)
                if draft.url.lowercased().hasPrefix("http://") {
                    Text("HTTP 会明文传输数据，请仅在可信局域网使用").foregroundStyle(.orange)
                }
                if !error.isEmpty { Text(error).foregroundStyle(.red) }
            }
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .navigationTitle("服务器配置")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("保存", action: save) }
            }
        }
    }

    /// 更换媒体身份时隔离旧队列和下载，单独改名或改密码保留原身份
    private func save() {
        var next = draft
        next.url = next.url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: next.url), let scheme = url.scheme?.lowercased(),
              ["https", "http"].contains(scheme), let host = url.host, !host.isEmpty,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              !next.username.isEmpty, !next.password.isEmpty else {
            error = "请检查服务器地址、用户名和密码"
            return
        }
        if next.name.isEmpty { next.name = next.type.capitalized }
        if server.url != next.url || server.type != next.type || server.username != next.username {
            next.id = UUID().uuidString
            next.mediaRevision = server.mediaRevision + 1
        }
        if commit(next) { dismiss() } else { error = "无法保存到钥匙串" }
    }
}
