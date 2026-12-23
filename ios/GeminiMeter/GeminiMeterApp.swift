import SwiftUI

/// AI電力メーター（WKWebView ラッパー）
///
/// ホーム画面アイコンから全画面で gemini.google.com を開き、
/// userscript と同じバッジ（送信検知・推定Wh・同意・移行コード・
/// サーバー送信）を常時表示する。表示名・アイコンに Gemini / Google の
/// 名称・ロゴは使わない（商標回避）。
@main
struct GeminiMeterApp: App {
    var body: some Scene {
        WindowGroup {
            GeminiWebView()
                // 下端はホームインジケータ領域まで Web ページに使わせる。
                // 上端はステータスバーと Gemini のヘッダーが重ならないよう
                // セーフエリアを残す。
                .ignoresSafeArea(.container, edges: .bottom)
        }
    }
}
