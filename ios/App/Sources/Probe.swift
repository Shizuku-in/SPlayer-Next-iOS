import AVFoundation
import AVKit
import Combine
import SwiftUI

/// 核心回调的字符串只在当前调用内有效，复制后切回主线程
private func receiveEvent(_ pointer: UnsafePointer<CChar>?) {
    guard let pointer else { return }
    let json = String(cString: pointer)
    DispatchQueue.main.async { Player.shared.receive(json) }
}

/// 验证音频会话和系统通知，仅展示核心确认的状态
@MainActor
final class Player: ObservableObject {
    static let shared = Player()
    @Published var titles: [String] = []
    @Published var index = -1
    @Published var playing = false
    @Published var position = 0.0
    @Published var duration = 0.0
    @Published var format = ""
    @Published var message = "正在初始化"
    private var runtime: OpaquePointer?
    private let session = AVAudioSession.sharedInstance()
    private var canReactivate = false
    private var sampleRate = 0.0
    private var channels = 0

    /// 初始化应用私有数据库和随包分发的核心脚本
    func start() {
        guard runtime == nil else { return }
        do {
            let fs = FileManager.default
            let documents = try fs.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            let support = try fs.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                     appropriateFor: nil, create: true).appendingPathComponent("SPlayer")
            try fs.createDirectory(at: support, withIntermediateDirectories: true)
            guard let url = Bundle.main.url(forResource: "ios-core.bundle", withExtension: "js") else {
                message = "缺少业务包"
                return
            }
            let script = try String(contentsOf: url, encoding: .utf8)
            try session.setCategory(.playback, mode: .default)
            runtime = splayer_start(script, support.appendingPathComponent("library.db").path,
                                    documents.path, receiveEvent)
            if runtime == nil { message = "无法启动核心" }
        } catch {
            message = "初始化失败"
        }
    }

    /// 只在主动播放或允许恢复时激活会话
    func send(_ type: String, _ fields: [String: Any] = [:]) {
        guard let runtime else { return }
        if ["pause", "select", "next"].contains(type) { canReactivate = false }
        if ["play", "next", "select"].contains(type) || (fields["allowed"] as? Bool == true && canReactivate) {
            do {
                try session.setActive(true)
                sampleRate = session.sampleRate
                channels = session.outputNumberOfChannels
            } catch {
                message = "音频会话激活失败"
                if type == "resume" { send("resume", ["allowed": false]) }
                return
            }
        }
        var command = fields
        command["type"] = type
        guard let data = try? JSONSerialization.data(withJSONObject: command),
              let json = String(data: data, encoding: .utf8), splayer_send(runtime, json) else {
            message = "命令发送失败"
            return
        }
    }

    /// 打断期间的手动暂停与切歌由核心撤销恢复意图
    func interrupted(_ notification: Notification) {
        guard let raw = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        if type == .began {
            canReactivate = playing
            send("interrupt")
        } else {
            let raw = notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            let allowed = AVAudioSession.InterruptionOptions(rawValue: raw).contains(.shouldResume)
            send("resume", ["allowed": allowed && canReactivate])
            canReactivate = false
        }
    }

    /// 耳机断开优先暂停，仅在路由实际输出格式变化时重建
    func routeChanged(_ notification: Notification) {
        guard let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt else { return }
        if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
            send("pause")
        }
        guard index >= 0, session.outputNumberOfChannels > 0,
              sampleRate != session.sampleRate || channels != session.outputNumberOfChannels else { return }
        sampleRate = session.sampleRate
        channels = session.outputNumberOfChannels
        send("route")
    }

    /// 从宿主事件更新曲目和真实输出格式
    func receive(_ json: String) {
        guard let event = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
              let type = event["type"] as? String else { return }
        switch type {
        case "ready":
            send("scan")
        case "library":
            titles = event["titles"] as? [String] ?? []
            message = titles.isEmpty ? "请用「文件」将音乐拷入本应用目录后重新扫描" : ""
        case "status":
            index = event["index"] as? Int ?? -1
            playing = event["playing"] as? Bool ?? false
            duration = event["duration"] as? Double ?? 0
            position = event["position"] as? Double ?? 0
            format = "\(event["rate"] as? Int ?? 0) Hz · \(event["channels"] as? Int ?? 0) 声道"
            message = ""
        case "paused":
            playing = false
        case "position":
            position = event["position"] as? Double ?? position
        case "error":
            message = event["message"] as? String ?? "操作失败"
        default:
            break
        }
    }

    deinit { splayer_free(runtime) }
}

/// 系统输出路由选择器
private struct RoutePicker: UIViewRepresentable {
    func makeUIView(context: Context) -> AVRoutePickerView { AVRoutePickerView() }
    func updateUIView(_ view: AVRoutePickerView, context: Context) {}
}

@main
struct SPlayerProbe: App {
    @StateObject private var player = Player.shared

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                List {
                    Section {
                        if !player.message.isEmpty { Text(player.message) }
                        if player.titles.indices.contains(player.index) {
                            Text(player.titles[player.index]).font(.headline)
                            Text(player.format)
                            ProgressView(value: min(player.position, player.duration), total: max(1, player.duration))
                            Text("\(Int(player.position / 1000)) / \(Int(player.duration / 1000)) 秒").monospacedDigit()
                        }
                        HStack {
                            Button("播放") { player.send("play") }
                            Button("暂停") { player.send("pause") }
                            Button("下一首") { player.send("next") }
                            RoutePicker().frame(width: 44, height: 44)
                        }.buttonStyle(.bordered)
                    }
                    Section("本地音乐") {
                        ForEach(player.titles.indices, id: \.self) { index in
                            Button(player.titles[index]) { player.send("select", ["index": index]) }
                        }
                    }
                }
                .navigationTitle("音频验证")
                .toolbar {
                    Button("扫描") { player.send("scan") }.disabled(player.index >= 0)
                }
            }
            .onAppear { player.start() }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)
                .receive(on: DispatchQueue.main)) {
                player.interrupted($0)
            }
            .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)
                .receive(on: DispatchQueue.main)) {
                player.routeChanged($0)
            }
        }
    }
}
