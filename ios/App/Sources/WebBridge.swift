import AVKit
import SwiftUI
import UIKit
import WebKit

/// 只接受当前曲目的内存封面或已发布列表的版本和行号
@MainActor
final class Artwork: NSObject, WKURLSchemeHandler {
    var url: URL?
    var data: Data?
    private var waiting: [(WKURLSchemeTask, [String: Any])] = []
    private var running: [String: WKURLSchemeTask] = [:]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let target = task.request.url else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        if target == url {
            finish(task, data)
            return
        }
        let parts = target.pathComponents
        guard target.host == "list", parts.count == 4,
              let revision = Int(parts[2]), let index = Int(parts[3]), index >= 0,
              waiting.count < 80 else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        waiting.append((task, ["view": parts[1], "revision": revision, "index": index]))
        startNext()
    }

    /// 限制封面解码并发，避免滚动时挤占播放任务
    private func startNext() {
        while running.count < 3 && !waiting.isEmpty {
            var (task, args) = waiting.removeFirst()
            let request = UUID().uuidString
            running[request] = task
            args["request"] = request
            Player.shared.send("thumbnail", args)
        }
    }

    private func finish(_ task: WKURLSchemeTask, _ data: Data?) {
        guard let url = task.request.url, let data else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        task.didReceive(URLResponse(url: url, mimeType: "image/jpeg", expectedContentLength: data.count, textEncodingName: nil))
        task.didReceive(data)
        task.didFinish()
    }

    /// 已取消的 scheme task 不得再收到 WebKit 回调
    func receive(_ request: String, _ base64: String?) {
        guard let task = running.removeValue(forKey: request) else { return }
        finish(task, base64.flatMap { Data(base64Encoded: $0) })
        startNext()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        waiting.removeAll { $0.0 === task }
        if let request = running.first(where: { $0.value === task })?.key {
            running.removeValue(forKey: request)
            Player.shared.send("cancelThumbnail", ["request": request])
            startNext()
        }
    }
}

@MainActor
final class WebBridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    weak var web: WKWebView?
    private var page: String?
    private var sentCover: URL?
    private var sendingSpectrum = false
    private let routePicker = AVRoutePickerView()
    private let selectionFeedback = UISelectionFeedbackGenerator()
    private let root = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
    private var index: URL { root.appendingPathComponent("index.html") }

    /// 页面重载不重建播放器
    func mount(_ view: WKWebView) {
        web = view
        Player.shared.bridge = self
        view.navigationDelegate = self
        view.loadFileURL(index, allowingReadAccessTo: root)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.targetFrame?.isMainFrame == true && action.request.url == index ? .allow : .cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        detach()
        mount(webView)
    }

    /// 校验页面身份和命令参数，不转发页面提交的可选私有字段
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let web, message.webView === web, message.frameInfo.isMainFrame,
              message.frameInfo.request.url == index, web.url == index,
              let body = message.body as? [String: Any],
              let session = body["page"] as? String, UUID(uuidString: session) != nil,
              let type = body["type"] as? String else { return }
        if type == "snapshot" && page == nil { page = session }
        guard page == session else { return }
        let player = Player.shared
        let views = ["home", "daily", "detail", "local", "personal", "stats", "external", "downloads", "streaming", "netease", "qqmusic", "kugou", "favorites", "history", "playlist", "queue"]
        var args: [String: Any] = [:]
        switch type {
        case "snapshot":
            deliver(["type": "visibility", "active": player.active])
        case "fft":
            guard let enabled = body["enabled"] as? Bool else { return }
            player.spectrum(enabled)
            return
        case "abLoop":
            guard let id = body["entryId"] as? String, id == player.currentID,
                  let action = body["action"] as? String,
                  ["setA", "setB", "nudgeA", "nudgeB", "clearA", "clearB", "enable", "disable"].contains(action) else { return }
            args = ["entryId": id, "action": action]
            if action == "setA" || action == "setB" {
                guard let value = body["value"] as? Double, value.isFinite, value >= 0 else { return }
                args["value"] = value
            } else if action == "nudgeA" || action == "nudgeB" {
                guard let delta = body["value"] as? Int, delta == 100 || delta == -100 else { return }
                args["value"] = delta
            }
        case "storage", "play", "pause", "previous", "next", "favorite", "cancelDownload", "clearCache": break
        case "folder": player.showFolder = true; return
        case "download", "cache", "deleteDownload":
            guard let id = body["entryId"] as? String, !id.isEmpty, id.count <= 64 else { return }
            args["entryId"] = id
        case "accounts": player.showAccounts = true; return
        case "plugins": player.showPlugins = true; return
        case "servers": player.showServers = true; return
        case "recommend":
            guard let kind = body["kind"] as? String, ["fm", "heart", "luck"].contains(kind),
                  let account = body["accountRevision"] as? Int, account >= 0 else { return }
            args = ["kind": kind, "accountRevision": account]
            if kind == "fm" {
                guard let options = body["options"] as? [String: String], let mode = options["mode"],
                      ["DEFAULT", "FAMILIAR", "EXPLORE", "SCENE_RCMD"].contains(mode) else { return }
                var parsed = ["mode": mode]
                if mode == "SCENE_RCMD" {
                    guard let scene = options["submode"], !scene.isEmpty, scene.count <= 32 else { return }
                    parsed["submode"] = scene
                }
                args["options"] = parsed
            }
        case "fmExit", "fmDislike", "heartExit":
            guard let id = body["entryId"] as? String, id == player.currentID,
                  let account = body["accountRevision"] as? Int, account >= 0 else { return }
            args = ["entryId": id, "accountRevision": account]
        case "comments":
            guard let request = body["request"] as? String, request.hasPrefix(session + ":"), request.count < 80,
                  let account = body["accountRevision"] as? Int, account >= 0,
                  let source = body["source"] as? String, ["netease", "qqmusic", "kugou"].contains(source),
                  let tab = body["tab"] as? String, ["hot", "new"].contains(tab),
                  let number = body["pageNumber"] as? Int, (1...1000000).contains(number) else { return }
            args = ["request": request, "source": source, "tab": tab, "pageNumber": number, "accountRevision": account]
            if let cursor = body["cursor"] as? String, cursor.count <= 512 { args["cursor"] = cursor }
            if let id = body["entryId"] as? String, id == player.currentID {
                args["entryId"] = id
            } else {
                guard let view = body["view"] as? String, views.contains(view),
                      let revision = body["revision"] as? Int, revision >= 0,
                      let row = body["row"] as? Int, row >= 0 else { return }
                args["view"] = view
                args["revision"] = revision
                args["row"] = row
            }
        case "cancelCloud", "cancelComments":
            guard let request = body["request"] as? String, request.hasPrefix(session + ":"), request.count < 80 else { return }
            args["request"] = request
        case "copyLyrics":
            guard let id = body["entryId"] as? String, id == player.currentID else { return }
            let text = body["text"] as? String ?? ""
            let ok = UIApplication.shared.applicationState == .active && !text.isEmpty && text.utf8.count <= 512 * 1024
            if ok { UIPasteboard.general.string = text }
            deliver(["type": "lyricCopied", "entryId": id, "ok": ok])
            return
        case "preference":
            guard let key = body["key"] as? String, let value = body["value"],
                  ["themeMode", "lyricSize", "haptics", "showLyricInBar", "wifiOnly", "cacheLimit", "downloadQuality",
                   "playerBgType", "playerBgRenderer", "playerBgFps", "playerBgFlowSpeed", "playerBgRenderScale",
                   "playerBgFreezeOnPause", "playerBgBeat", "enableSpectrum", "spectrumBarWidth", "reverseSpectrum",
                   "lyricEngine", "enableOnlineTTMLLyric", "showTranslation", "showRomanization", "showWordRomanization",
                   "showRuby", "enableBlur", "hidePassedLines", "lyricAlignment", "barLyricMode",
                   "preloadNextTrack", "allowTrialPlay", "skipUnavailable"].contains(key),
                  value is NSNumber || (value as? String).map({ $0.count < 20 }) == true else { return }
            args = ["key": key, "value": value]
        case "transfer":
            guard let id = body["id"] as? String, !id.isEmpty, id.count <= 64,
                  let action = body["action"] as? String, ["cancel", "pause", "resume"].contains(action) else { return }
            args = ["id": id, "action": action]
        case "seek", "speed":
            let key = type == "seek" ? "position" : "speed"
            guard let n = body[key] as? Double, n.isFinite, n >= 0 else { return }
            args[key] = n
        case "layout":
            guard let layout = body["layout"] as? String,
                  ["classic", "fullCover", "fullLyric", "apple"].contains(layout) else { return }
            args["layout"] = layout
        case "effects":
            guard let effect = body["effects"] as? [String: Any],
                  let bands = effect["bands"] as? [Double], bands.count == 10,
                  bands.allSatisfy({ $0.isFinite && abs($0) <= 15 }),
                  let preamp = effect["preamp"] as? Double, preamp.isFinite, abs(preamp) <= 12,
                  let pitch = effect["pitch"] as? Int, (-12...12).contains(pitch),
                  let enabled = effect["enabled"] as? Bool,
                  let normalization = effect["normalization"] as? Bool,
                  let pitchSync = effect["pitchSync"] as? Bool else { return }
            args["effects"] = ["enabled": enabled, "bands": bands, "preamp": preamp,
                               "pitch": pitch, "pitchSync": pitchSync, "normalization": normalization] as [String: Any]
        case "sleep":
            guard let minutes = body["minutes"] as? Int, (0...1440).contains(minutes),
                  let wait = body["waitEnd"] as? Bool else { return }
            args = ["minutes": minutes, "waitEnd": wait]
        case "quality", "offset", "lyricSearch", "lyricPreview", "lyricApply", "lyricRestore", "lyricCancel":
            guard let id = body["entryId"] as? String, !id.isEmpty, id.count <= 64 else { return }
            args["entryId"] = id
            if type == "quality" {
                guard let quality = body["quality"] as? String, ["sq", "hq", "lossless", "hi-res"].contains(quality) else { return }
                args["quality"] = quality
            } else if type == "offset" {
                guard let ms = body["offsetMs"] as? Int, (-60000...60000).contains(ms) else { return }
                args["offsetMs"] = ms
            } else if type != "lyricRestore" && type != "lyricCancel" {
                guard let request = body["request"] as? String, request.hasPrefix(session + ":"), request.count < 80 else { return }
                args["request"] = request
                if type == "lyricSearch" {
                    guard let source = body["source"] as? String, ["netease", "qqmusic", "kugou", "ttml"].contains(source),
                          let query = body["query"] as? String, !query.isEmpty, query.count <= 120 else { return }
                    args["source"] = source
                    args["query"] = query
                } else {
                    guard let search = body["search"] as? String, search.hasPrefix(session + ":"), search.count < 80,
                          let index = body["index"] as? Int, index >= 0 else { return }
                    args["search"] = search
                    args["index"] = index
                }
            }
        case "mode":
            guard let mode = body["mode"] as? String, ["list", "one", "shuffle"].contains(mode) else { return }
            args["mode"] = mode
        case "collect":
            guard let name = body["name"] as? String, !name.isEmpty, name.count <= 50 else { return }
            args["name"] = name
        case "activateFolder":
            guard let id = body["id"] as? String, UUID(uuidString: id) != nil else { return }
            MusicDirectory.shared.activate(id)
            player.send("directory", MusicDirectory.shared.descriptor)
            return
        case "routePicker":
            // 跟随播放页底栏预留的触控区，页面切换与弹层期间移除
            guard let x = body["x"] as? Double, let y = body["y"] as? Double,
                  x >= 22, x <= web.bounds.width - 22, y >= 22, y <= web.bounds.height - 22 else {
                routePicker.removeFromSuperview()
                return
            }
            routePicker.frame = CGRect(x: x - 22, y: y - 22, width: 44, height: 44)
            routePicker.tintColor = UIColor.white.withAlphaComponent(0.6)
            if routePicker.superview == nil { web.addSubview(routePicker) }
            return
        case "clearQueue":
            guard let revision = body["revision"] as? Int, revision >= 0 else { return }
            args["revision"] = revision
        case "suggest":
            guard let source = body["source"] as? String, ["netease", "qqmusic", "kugou"].contains(source),
                  let request = body["request"] as? String, request.hasPrefix(session + ":"), request.count < 80,
                  let query = body["query"] as? String, query.count <= 120 else { return }
            args = ["source": source, "request": request, "query": query]
        case "searchHistory":
            guard let action = body["action"] as? String, ["add", "remove", "clear"].contains(action),
                  let word = body["word"] as? String, word.count <= 120 else { return }
            args = ["action": action, "word": word]
        case "batch":
            guard let view = body["view"] as? String, views.contains(view),
                  let revision = body["revision"] as? Int, revision >= 0,
                  let request = body["request"] as? String, request.hasPrefix(session + ":"), request.count < 80,
                  let action = body["action"] as? String, ["favorite", "append", "download", "playlist"].contains(action),
                  let all = body["all"] as? Bool, let indices = body["indices"] as? [Int],
                  indices.allSatisfy({ $0 >= 0 }) else { return }
            args = ["action": action, "view": view, "revision": revision, "request": request, "all": all, "indices": indices]
            if action == "playlist" {
                guard let name = body["name"] as? String, !name.isEmpty, name.count <= 50 else { return }
                args["name"] = name
            }
        case "manage":
            guard let view = body["view"] as? String, views.contains(view),
                  let request = body["request"] as? String, request.hasPrefix(session + ":"), request.count < 80,
                  let revision = body["revision"] as? Int, revision >= 0,
                  let account = body["accountRevision"] as? Int, account >= 0,
                  let action = body["action"] as? String,
                  ["inspect", "create", "rename", "delete", "add", "removeSong", "likeSong",
                   "unlikeSong", "subscribe", "unsubscribe", "clearHistory", "deleteCloud",
                   "cloudUpload", "cloudSearch", "cloudMatch", "cloudReset"].contains(action) else { return }
            args = ["view": view, "revision": revision, "accountRevision": account, "action": action, "request": request]
            if action == "cloudMatch" {
                guard let search = body["search"] as? String, search.hasPrefix(session + ":"), search.count < 80,
                      let candidate = body["candidate"] as? Int, (0..<20).contains(candidate) else { return }
                args["search"] = search
                args["candidate"] = candidate
            }
            if let value = body["value"] as? String, value.count <= (action == "cloudSearch" ? 120 : 50) { args["value"] = value }
            if let row = body["row"] as? Int, row >= 0 { args["row"] = row }
        case "browse":
            guard let view = body["view"] as? String, views.contains(view),
                  let request = body["request"] as? String, request.hasPrefix(session + ":"), request.count < 80,
                  let offset = body["offset"] as? Int, offset >= 0,
                  let query = body["query"] as? String, query.count <= 160 else { return }
            args = ["view": view, "request": request, "offset": offset, "query": query]
            if let revision = body["revision"] as? Int { args["revision"] = revision }
            if let filter = body["filter"] as? String, filter.count <= 120 { args["filter"] = filter }
            if let order = body["order"] as? [String: Any] {
                guard let field = order["field"] as? String, ["none", "title", "artist", "album", "duration"].contains(field),
                      let desc = order["desc"] as? Bool, let word = order["word"] as? String, word.count <= 120 else { return }
                args["order"] = ["field": field, "desc": desc, "word": word]
            }
            if let restore = body["restore"] as? Int { args["restore"] = restore }
            if let category = body["category"] as? String,
               ["song", "album", "artist", "playlist"].contains(category) {
                args["category"] = category
            }
            if view == "detail" {
                guard let target = body["target"] as? [String: Any],
                      let source = target["source"] as? String, ["netease", "qqmusic", "kugou", "local", "streaming"].contains(source),
                      let kind = target["kind"] as? String, ["artist", "album", "playlist"].contains(kind),
                      let id = target["id"] as? String, !id.isEmpty, id.count <= 100,
                      let title = target["title"] as? String else { return }
                args["target"] = ["source": source, "kind": kind, "id": id, "title": String(title.prefix(200))]
            }
        case "downloadRow", "deleteRow", "select", "append", "playNext", "appendAll", "like", "addTo", "remove", "move":
            guard let view = body["view"] as? String, views.contains(view),
                  let index = body["index"] as? Int, index >= 0,
                  let revision = body["revision"] as? Int, revision >= 0 else { return }
            args = ["view": view, "index": index, "revision": revision]
            if type == "addTo" {
                guard let name = body["name"] as? String, !name.isEmpty, name.count <= 50 else { return }
                args["name"] = name
            }
            if let to = body["to"] as? Int { args["to"] = to }
        default: return
        }
        // 只响应前台的明确操作，自动连播和进度更新不触发触感
        if player.haptics, ["previous", "next", "favorite", "mode", "fmDislike"].contains(type), web.window?.windowScene?.activationState == .foregroundActive {
            selectionFeedback.selectionChanged()
        }
        player.send(type, args)
    }

    /// 自定义协议的图片不能直接读回像素，每个页面只发送一次当前封面的取色小样
    func deliverCover(_ artwork: Artwork, entryID: String) {
        guard page != nil, web?.url == index, let url = artwork.url, url != sentCover,
              let data = artwork.data, let image = UIImage(data: data) else { return }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let size = CGSize(width: 64, height: 64)
        let sample = UIGraphicsImageRenderer(size: size, format: format).pngData { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        sentCover = url
        deliver(["type": "cover", "entryId": entryID, "url": url.absoluteString,
                 "sample": "data:image/png;base64," + sample.base64EncodedString()])
    }

    /// 结构化传入页面事件，频谱仅允许一帧等待回执
    func deliver(_ event: [String: Any]) {
        guard let page, let web, web.url == index else { return }
        if let request = event["request"] as? String, !request.hasPrefix(page + ":") { return }
        let script = "window.splayerReceive?.(page, event)"
        let arguments: [String: Any] = ["page": page, "event": event]
        guard event["type"] as? String == "fftData" else {
            web.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page, completionHandler: nil)
            return
        }
        guard !sendingSpectrum else { return }
        sendingSpectrum = true
        web.callAsyncJavaScript(script, arguments: arguments, in: nil, in: .page,
            completionHandler: { [weak self] _ in
                guard let self, self.page == page else { return }
                self.sendingSpectrum = false
            })
    }

    /// 页面销毁后释放高频订阅，保留播放队列和本曲循环
    func detach() {
        sendingSpectrum = false
        Player.shared.spectrum(false)
        routePicker.removeFromSuperview()
        page = nil
        sentCover = nil
        Player.shared.send("detach")
    }
}

struct MobileView: UIViewRepresentable {
    func makeCoordinator() -> WebBridge { WebBridge() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        // 只有播放器使用固定视口，保持网页控件与原生音频输出按钮对齐
        config.ignoresViewportScaleLimits = false
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(context.coordinator, name: "player")
        for scheme in ["cache", "streaming-cover"] {
            config.setURLSchemeHandler(Player.shared.artwork, forURLScheme: scheme)
        }
        let web = WKWebView(frame: .zero, configuration: config)
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.isScrollEnabled = false
        web.scrollView.pinchGestureRecognizer?.isEnabled = false
        web.scrollView.bouncesZoom = false
        web.isOpaque = false
        context.coordinator.mount(web)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {}

    static func dismantleUIView(_ web: WKWebView, coordinator: WebBridge) {
        coordinator.detach()
        web.configuration.userContentController.removeScriptMessageHandler(forName: "player")
    }
}
