import SwiftUI
import WebKit

/// gemini.google.com を全画面表示し、バッジ用 JS を注入する WebView。
///
/// 注入は2段:
///   1. gm-shim.js（documentStart）— GM API のシム定義
///   2. gemini-meter.user.js（documentEnd）— userscript 本体そのまま。
///      Safari 版の @match https://gemini.google.com/* に相当する
///      ホスト名ガードで包み、ログイン画面等では実行しない。
///
/// どちらも forMainFrameOnly: true。userscript の @noframes と同じで、
/// iframe 内にバッジが二重に出るのを防ぐ。
struct GeminiWebView: UIViewRepresentable {

    static let homeURL = URL(string: "https://gemini.google.com/")!

    /// Google ログインの WebView ブロック（disallowed_useragent）回避のため
    /// Safari 相当の UA を名乗る。既定の WKWebView UA には Safari トークンが
    /// なく、埋め込み WebView と判定されやすい。
    /// ※ これで必ずログインできる保証はない（README の未検証事項参照）。
    static let safariUserAgent =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) " +
        "AppleWebKit/605.1.15 (KHTML, like Gecko) " +
        "Version/18.0 Mobile/15E148 Safari/604.1"

    func makeCoordinator() -> Coordinator {
        Coordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // Cookie 永続化: 一度ログインすれば次回起動でも保持される
        configuration.websiteDataStore = .default()
        configuration.allowsInlineMediaPlayback = true

        let contentController = WKUserContentController()
        contentController.add(context.coordinator.bridge, name: GMBridge.handlerName)
        if let shim = Self.resourceScript(named: "gm-shim") {
            contentController.addUserScript(WKUserScript(
                source: shim,
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true))
        }
        if let userscript = Self.resourceScript(named: "gemini-meter.user") {
            // @match 相当のガード。メタデータコメントは JS として無害。
            let guarded = """
            if (location.hostname === 'gemini.google.com') {
            \(userscript)
            }
            """
            contentController.addUserScript(WKUserScript(
                source: guarded,
                injectionTime: .atDocumentEnd,
                forMainFrameOnly: true))
        }
        configuration.userContentController = contentController

        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.customUserAgent = Self.safariUserAgent
        webView.allowsBackForwardNavigationGestures = true
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.load(URLRequest(url: Self.homeURL))
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
        // 状態は WebView 側が保持する。再描画でリロードしない。
    }

    private static func resourceScript(named name: String) -> String? {
        guard let url = Bundle.main.url(forResource: name, withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8) else {
            // gemini-meter.user.js は CI / 手元で userscript/ からコピーする。
            // 無ければバッジなしで Web 版だけ表示される（README 参照）。
            NSLog("[AI電力メーター] resource missing: %@.js", name)
            return nil
        }
        return source
    }

    // MARK: - Coordinator（遷移ポリシー）

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let bridge = GMBridge()

        /// アプリ内で開いてよいホスト。ログイン遷移（accounts.google.com）を
        /// 含め、Google の認証まわりはアプリ内に留める。
        private static let inAppHosts: Set<String> = [
            "gemini.google.com",
            "accounts.google.com",
            "myaccount.google.com"
        ]

        func webView(_ webView: WKWebView,
                     decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = navigationAction.request.url,
                  let scheme = url.scheme?.lowercased() else {
                decisionHandler(.cancel)
                return
            }

            // about:blank 等の内部遷移は許可
            if scheme == "about" || scheme == "data" || scheme == "blob" {
                decisionHandler(.allow)
                return
            }
            guard scheme == "http" || scheme == "https" else {
                // tel: / mailto: 等は OS に任せる
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
                return
            }

            let host = url.host?.lowercased() ?? ""
            let isLinkTap = navigationAction.navigationType == .linkActivated
            if isLinkTap && !Self.inAppHosts.contains(host) {
                // 回答中の外部リンクは Safari で開き、アプリ内は Gemini に留める
                UIApplication.shared.open(url)
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        /// target=_blank / window.open。Google 系は同じ WebView で開き、
        /// 外部サイトは Safari へ。
        func webView(_ webView: WKWebView,
                     createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction,
                     windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = navigationAction.request.url {
                let host = url.host?.lowercased() ?? ""
                if Self.inAppHosts.contains(host) {
                    webView.load(URLRequest(url: url))
                } else {
                    UIApplication.shared.open(url)
                }
            }
            return nil
        }
    }
}
