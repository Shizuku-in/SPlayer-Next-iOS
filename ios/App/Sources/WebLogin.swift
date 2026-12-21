import SwiftUI
import WebKit

/// 登录使用独立的临时网页环境，不安装播放器脚本和消息处理器
struct WebLogin: UIViewRepresentable {
    let completed: (String) -> Void

    func makeCoordinator() -> Observer { Observer(completed) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        config.websiteDataStore.httpCookieStore.add(context.coordinator)
        view.load(URLRequest(url: URL(string: "https://music.163.com/#/login")!))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    static func dismantleUIView(_ view: WKWebView, coordinator: Observer) {
        coordinator.completed = nil
        view.configuration.websiteDataStore.httpCookieStore.remove(coordinator)
        view.stopLoading()
    }

    @MainActor
    final class Observer: NSObject, WKHTTPCookieStoreObserver, WKNavigationDelegate {
        var completed: ((String) -> Void)?
        init(_ completed: @escaping (String) -> Void) { self.completed = completed }

        /// 只读取官方站点的登录字段，不复制其他页面的 Cookie
        func cookiesDidChange(in cookieStore: WKHTTPCookieStore) {
            cookieStore.getAllCookies { [weak self] cookies in
                let session = cookies.filter {
                    ["music.163.com", ".music.163.com"].contains($0.domain.lowercased()) &&
                    ["MUSIC_U", "__csrf"].contains($0.name) && !$0.value.isEmpty
                }
                guard Set(session.map(\.name)).count == 2 else { return }
                self?.completed?(session.map { "\($0.name)=\($0.value)" }.joined(separator: "; "))
                self?.completed = nil
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = action.request.url, url.scheme == "https", let host = url.host,
                  host == "163.com" || host.hasSuffix(".163.com") || host.hasSuffix(".126.net") else {
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }
    }
}
