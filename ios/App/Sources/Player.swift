import AVFoundation
import Combine
import Network
import UniformTypeIdentifiers
import MediaPlayer
import SwiftUI

/// 核心回调的字符串只在当前调用内有效，复制后切回主线程
private func receiveEvent(_ pointer: UnsafePointer<CChar>?) {
    guard let pointer else { return }
    let json = String(cString: pointer)
    DispatchQueue.main.async { Player.shared.receive(json) }
}

/// App 持有唯一播放宿主，页面销毁不影响音频和锁屏控制
@MainActor
final class Player: ObservableObject {
    static let shared = Player()
    @Published var showFolder = false
    private let network = NWPathMonitor()
    @Published var showAccounts = false
    @Published var showPlugins = false
    @Published var showServers = false
    private(set) var haptics = true
    @Published var message = ""
    weak var bridge: WebBridge?
    let artwork = Artwork()
    private(set) var currentID: String?
    private var playing = false
    private var loading = false
    private(set) var active = true
    private var wantsSpectrum = false
    private var needsUnlock = false
    private var ready = false
    private var lastPosition = 0.0
    private var lockInfo: [String: Any] = [:]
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
            let cache = try fs.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil,
                                   create: true).appendingPathComponent("SPlayerAudio")
            runtime = splayer_start(script, support.appendingPathComponent("library.db").path,
                                    documents.path, cache.path, folderAccess, receiveEvent)
            if runtime == nil { message = "无法启动核心" } else { installCommands() }
        } catch {
            message = "初始化失败"
        }
    }

    /// 只在主动播放或允许恢复时激活会话
    func send(_ type: String, _ fields: [String: Any] = [:]) {
        guard let runtime else { return }
        if ["pause", "select", "next", "previous", "recommend", "fmExit", "fmDislike"].contains(type) { canReactivate = false }
        let startsQueue = currentID == nil && ["append", "appendAll", "playNext"].contains(type)
        if ["play", "next", "previous", "select", "recommend", "fmDislike"].contains(type) || startsQueue || (fields["allowed"] as? Bool == true && canReactivate) {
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

    /// 耳机断开优先暂停，同格式路由切换只刷新设备名称
    func routeChanged(_ notification: Notification) {
        guard let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt else { return }
        if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
            send("pause")
        }
        guard currentID != nil, session.outputNumberOfChannels > 0 else { return }
        guard sampleRate != session.sampleRate || channels != session.outputNumberOfChannels else {
            if active { send("snapshot") }
            return
        }
        sampleRate = session.sampleRate
        channels = session.outputNumberOfChannels
        send("route")
    }

    /// 读取失败保留当前会话，解锁后再试
    func configureAccounts() {
        do {
            var current = try Accounts.read()
            // 只有正在使用的服务器可以进入播放核心
            current.savedServers = nil
            let data = try JSONEncoder().encode(current)
            let accounts = try JSONSerialization.jsonObject(with: data)
            send("configure", ["accounts": accounts])
            needsUnlock = false
        } catch {
            needsUnlock = true
            message = "钥匙串暂不可用，请解锁后重试"
        }
    }

    func unlocked() {
        if needsUnlock { configureAccounts() }
    }

    /// 前台页面按需订阅，切后台后即使页面来不及卸载也要停采
    func spectrum(_ enabled: Bool) {
        wantsSpectrum = enabled
        send("fft", ["enabled": active && enabled])
    }

    /// 进入后台停止向页面推送，系统播放信息仍由核心事件更新
    func visibility(_ visible: Bool) {
        active = visible
        if wantsSpectrum { send("fft", ["enabled": visible]) }
        bridge?.deliver(["type": "visibility", "active": visible])
        if ready { send(visible ? "snapshot" : "checkpoint") }
    }

    /// 取链或等待跳曲时，耳机单击与页面一样取消待播
    private func installCommands() {
        let center = MPRemoteCommandCenter.shared()
        for (command, type) in [(center.playCommand, "play"), (center.pauseCommand, "pause"),
                                (center.nextTrackCommand, "next"), (center.previousTrackCommand, "previous"),
                                (center.togglePlayPauseCommand, "toggle")] {
            command.isEnabled = true
            command.addTarget { [weak self] _ in
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.send(type == "toggle" ? (self.playing || self.loading ? "pause" : "play") : type)
                }
                return .success
            }
        }
        center.changePlaybackPositionCommand.isEnabled = true
        center.changePlaybackPositionCommand.addTarget { [weak self] event in
            guard let change = event as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            let ms = change.positionTime * 1000
            DispatchQueue.main.async { self?.send("seek", ["position": ms]) }
            return .success
        }
    }

    /// 只根据核心确认的状态设置系统播放时间，系统按速率自行插值
    private func updateLockScreen(_ event: [String: Any]) {
        let track = event["current"] as? [String: Any]
        let id = track?["entryId"] as? String
        if currentID != id {
            artwork.url = nil
            artwork.data = nil
            lockInfo = [:]
            currentID = id
        }
        playing = event["playing"] as? Bool ?? false
        loading = event["loading"] as? Bool ?? false
        let radio = event["fm"] != nil
        MPRemoteCommandCenter.shared().previousTrackCommand.isEnabled = !radio
        guard let track else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            return
        }
        lockInfo[MPMediaItemPropertyTitle] = track["title"] as? String
        lockInfo[MPMediaItemPropertyArtist] = track["artist"] as? String
        lockInfo[MPMediaItemPropertyAlbumTitle] = track["album"] as? String
        lockInfo[MPMediaItemPropertyPlaybackDuration] = (event["duration"] as? Double ?? 0) / 1000
        lockInfo[MPNowPlayingInfoPropertyElapsedPlaybackTime] = (event["position"] as? Double ?? 0) / 1000
        lockInfo[MPNowPlayingInfoPropertyPlaybackRate] = playing ? (event["speed"] as? Double ?? 1) : 0
        lockInfo[MPNowPlayingInfoPropertyPlaybackQueueIndex] = radio ? nil : event["index"]
        lockInfo[MPNowPlayingInfoPropertyPlaybackQueueCount] = radio ? nil : event["count"]
        MPNowPlayingInfoCenter.default().nowPlayingInfo = lockInfo
    }

    /// 封面数据留在原生端，每次切歌作废旧 URL
    func receive(_ json: String) {
        guard var event = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any],
              let type = event["type"] as? String else { return }
        switch type {
        case "ready":
            ready = true
            configureAccounts()
            send("directory", MusicDirectory.shared.descriptor)
            send("plugin", ["id": UserDefaults.standard.string(forKey: "pluginID") ?? ""])
            network.pathUpdateHandler = { [weak self] path in
                let cellular = path.usesInterfaceType(.cellular)
                DispatchQueue.main.async { self?.send("network", ["cellular": cellular]) }
            }
            network.start(queue: DispatchQueue(label: "ios.network"))
            send("snapshot")
            return
        case "credentials":
            do { try Accounts.renew(event) } catch { message = "会话续期后未能更新钥匙串" }
            return
        case "reportSkipped":
            NSLog("NCM 网页会话不可用或上报失败，已跳过本次记录")
            return
        case "fftData":
            guard active, playing, wantsSpectrum else { return }
        case "state":
            if var audio = event["audio"] as? [String: Any], let port = session.currentRoute.outputs.first {
                audio["deviceName"] = port.portName
                event["audio"] = audio
            }
            haptics = (event["preferences"] as? [String: Any])?["haptics"] as? Bool ?? true
            updateLockScreen(event)
        case "thumbnail":
            if let request = event["request"] as? String {
                artwork.receive(request, event["data"] as? String)
            }
            return
        case "position":
            let position = event["position"] as? Double ?? 0
            if playing && abs(position - lastPosition) > 15000 {
                lastPosition = position
                lockInfo[MPNowPlayingInfoPropertyElapsedPlaybackTime] = position / 1000
                MPNowPlayingInfoCenter.default().nowPlayingInfo = lockInfo
            }
        case "artwork":
            guard let id = event["entryId"] as? String, id == currentID,
                  let payload = event["data"] as? String, let data = Data(base64Encoded: payload),
                  let image = UIImage(data: data) else { return }
            let scheme = event["streaming"] as? Bool == true ? "streaming-cover" : "cache"
            artwork.url = URL(string: "\(scheme)://cover/\(UUID().uuidString)")
            artwork.data = data
            lockInfo[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
            MPNowPlayingInfoCenter.default().nowPlayingInfo = lockInfo
        case "error":
            if !ready { message = event["message"] as? String ?? "核心初始化失败" }
        case "suggestions", "comments", "cloudStage", "transferProgress", "page", "lyricChoice", "lyric", "notice", "managed": break
        default: return
        }
        guard active || ["suggestions", "comments", "cloudStage", "page", "lyricChoice", "managed", "error"].contains(type) else { return }
        if type != "artwork" { bridge?.deliver(event) }
        if (type == "artwork" || type == "state"), let currentID {
            bridge?.deliverCover(artwork, entryID: currentID)
        }
    }

    deinit { splayer_free(runtime) }
}

@main
struct SPlayerApp: App {
    @StateObject private var player = Player.shared
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            MobileView()
                .ignoresSafeArea(.container)
                .fileImporter(isPresented: $player.showFolder, allowedContentTypes: [.folder]) { result in
                    do {
                        try MusicDirectory.shared.select(result.get())
                        player.send("directory", MusicDirectory.shared.descriptor)
                    } catch { player.message = "无法访问此目录，请重新选择" }
                }
                .sheet(isPresented: $player.showAccounts) { AccountSheet() }
                .sheet(isPresented: $player.showPlugins) { PluginSheet() }
                .sheet(isPresented: $player.showServers) { ServerSheet() }
                .alert("SPlayer", isPresented: Binding(get: { !player.message.isEmpty }, set: { if !$0 { player.message = "" } })) {
                    Button("好") { player.message = "" }
                } message: { Text(player.message) }
                .onAppear { player.start() }
                .onChange(of: phase) { player.visibility($0 == .active) }
                .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification)) { _ in
                    player.unlocked()
                }
                .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)
                    .receive(on: DispatchQueue.main)) { player.interrupted($0) }
                .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)
                    .receive(on: DispatchQueue.main)) { player.routeChanged($0) }
        }
    }
}
