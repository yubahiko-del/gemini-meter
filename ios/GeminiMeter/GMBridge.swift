import Foundation
import WebKit

/// JS シム（Resources/gm-shim.js）からの委譲を受けるネイティブブリッジ。
///
/// - getValue / setValue / deleteValue: UserDefaults に JSON として保存する。
///   userscript 側では認証情報（me）と同意（cv / cvPrompted）の保存に使う。
///   ページの JS からは読めず、ITP の7日削除も受けない点は
///   Safari + Userscripts の GM 保存領域と同じ狙い。
/// - xmlHttpRequest: URLSession で送信する。ページの CSP / CORS を受けない。
///   送信先は GAS（script.google.com）に限定し、汎用プロキシ化を防ぐ。
///
/// セキュリティ: gemini.google.com のメインフレームからのメッセージだけを受ける。
/// ログイン画面（accounts.google.com 等）や外部ページからは使えない。
final class GMBridge: NSObject, WKScriptMessageHandler {

    static let handlerName = "gmBridge"
    private static let allowedPageHost = "gemini.google.com"
    private static let allowedRequestHost = "script.google.com"
    private static let defaultsPrefix = "gm."

    private let defaults: UserDefaults
    private let session: URLSession

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        self.session = URLSession(configuration: config)
        super.init()
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard message.name == Self.handlerName,
              message.frameInfo.isMainFrame,
              message.frameInfo.request.url?.host == Self.allowedPageHost,
              let body = message.body as? [String: Any],
              let id = body["id"] as? Int,
              let op = body["op"] as? String,
              let webView = message.webView else {
            return
        }

        switch op {
        case "getValue":
            guard let key = body["key"] as? String else {
                reply(webView, id: id, payload: ["ok": false, "error": "bad key"])
                return
            }
            reply(webView, id: id, payload: ["ok": true, "value": storedValue(forKey: key) ?? NSNull()])

        case "setValue":
            guard let key = body["key"] as? String else {
                reply(webView, id: id, payload: ["ok": false, "error": "bad key"])
                return
            }
            store(body["value"], forKey: key)
            reply(webView, id: id, payload: ["ok": true, "value": NSNull()])

        case "deleteValue":
            guard let key = body["key"] as? String else {
                reply(webView, id: id, payload: ["ok": false, "error": "bad key"])
                return
            }
            defaults.removeObject(forKey: Self.defaultsPrefix + key)
            reply(webView, id: id, payload: ["ok": true, "value": NSNull()])

        case "xmlHttpRequest":
            performRequest(body: body) { [weak self] payload in
                self?.reply(webView, id: id, payload: payload)
            }

        default:
            reply(webView, id: id, payload: ["ok": false, "error": "unknown op"])
        }
    }

    // MARK: - 保存（UserDefaults / JSON）

    private func storedValue(forKey key: String) -> Any? {
        guard let data = defaults.data(forKey: Self.defaultsPrefix + key) else { return nil }
        // 数値・文字列単体も JSON として保存しているので fragmentsAllowed で読む
        return try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
    }

    private func store(_ value: Any?, forKey key: String) {
        let defaultsKey = Self.defaultsPrefix + key
        guard let value, !(value is NSNull) else {
            defaults.removeObject(forKey: defaultsKey)
            return
        }
        // JSONSerialization は単体の数値・文字列も扱える（fragments）
        if let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]) {
            defaults.set(data, forKey: defaultsKey)
        }
    }

    // MARK: - xmlHttpRequest（URLSession）

    private func performRequest(body: [String: Any],
                                completion: @escaping ([String: Any]) -> Void) {
        guard let urlString = body["url"] as? String,
              let url = URL(string: urlString),
              url.scheme == "https",
              url.host == Self.allowedRequestHost else {
            completion(["ok": false, "error": "url not allowed"])
            return
        }

        var request = URLRequest(url: url)
        request.httpMethod = (body["method"] as? String) ?? "GET"
        if let headers = body["headers"] as? [String: String] {
            for (field, value) in headers {
                request.setValue(value, forHTTPHeaderField: field)
            }
        }
        if let data = body["data"] as? String {
            request.httpBody = data.data(using: .utf8)
        }
        if let timeoutMs = body["timeout"] as? Double, timeoutMs > 0 {
            request.timeoutInterval = timeoutMs / 1000.0
        } else {
            request.timeoutInterval = 30
        }

        // GAS は script.googleusercontent.com へ 302 で転送する。
        // URLSession は既定でリダイレクトを追うので、そのまま最終応答が返る。
        let task = session.dataTask(with: request) { data, response, error in
            if let error = error as? URLError, error.code == .timedOut {
                completion(["ok": false, "error": "timeout", "timeout": true])
                return
            }
            if let error {
                completion(["ok": false, "error": error.localizedDescription])
                return
            }
            let http = response as? HTTPURLResponse
            let text = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            completion([
                "ok": true,
                "value": [
                    "status": http?.statusCode ?? 0,
                    "responseText": text,
                    "finalUrl": http?.url?.absoluteString ?? urlString
                ]
            ])
        }
        task.resume()
    }

    // MARK: - JS への応答

    /// window.__gmBridgeResolve(id, "<JSON文字列>") を呼ぶ。
    /// payload 全体を JSON 文字列化し、さらに文字列リテラルとして
    /// JSON エンコードして埋め込むことで、引用符や改行のエスケープ漏れを防ぐ。
    private func reply(_ webView: WKWebView, id: Int, payload: [String: Any]) {
        guard let payloadData = try? JSONSerialization.data(withJSONObject: payload),
              let payloadJson = String(data: payloadData, encoding: .utf8),
              let literalData = try? JSONSerialization.data(
                withJSONObject: payloadJson, options: [.fragmentsAllowed]),
              let literal = String(data: literalData, encoding: .utf8) else {
            return
        }
        let js = "window.__gmBridgeResolve && window.__gmBridgeResolve(\(id), \(literal));"
        DispatchQueue.main.async {
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}
