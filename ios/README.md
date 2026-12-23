# AI電力メーター（iPhone ラッパーアプリ）

ホーム画面アイコンから全画面で gemini.google.com を開き、
`userscript/gemini-meter.user.js` と同じバッジ（送信検知・推定Wh・
同意・移行コード・サーバー送信）を常時表示する WKWebView ラッパー。

Safari + Userscripts 版との違いは表示形態だけ。ホーム画面Webアプリでは
Safari 拡張が動かないため、バッジ付き全画面はこの形でしか成立しない。
Apple Developer 登録はせず、未署名 IPA を SideStore で署名して
自分の iPhone 1台に入れる前提。

## 構成

```
ios/
  project.yml                 XcodeGen 定義（プロジェクトの正本）
  GeminiMeter/
    GeminiMeterApp.swift      SwiftUI エントリ
    GeminiWebView.swift       WKWebView 全画面・JS 注入・遷移ポリシー
    GMBridge.swift            GM API のネイティブ実装（UserDefaults / URLSession）
    Resources/
      gm-shim.js              GM API シム（documentStart で注入）
      gemini-meter.user.js    ビルド時に userscript/ からコピー（gitignore 済み）
    Assets.xcassets/          アイコン（黄色ピル＋稲妻）
.github/workflows/ios-build.yml   未署名 IPA ビルド（手動実行）
```

### 判断メモ

- **XcodeGen 採用**: 手書き `.xcodeproj` は pbxproj の UUID 管理が重く
  ファイル追加で壊れやすい。YAML が正本なら CI でも再現できる。
- **userscript は無変更で同梱**: 本体は末尾で
  `typeof GM !== 'undefined' ? GM : null` とグローバル GM を拾う作りなので、
  注入前にシムで `window.GM` を定義すればそのまま動く。
  メタデータコメントは JS として無害。
- **注入タイミング**: シムは documentStart、本体は documentEnd。
  どちらも `forMainFrameOnly: true`（userscript の `@noframes` と同じ）。
  本体は `location.hostname === 'gemini.google.com'` ガードで包み、
  Safari 版の `@match` 相当にする（ログイン画面でバッジを出さない）。
- **GM 保存先は UserDefaults**: 認証情報（me）と同意（cv）はページ JS から
  読めない場所に置く。作業データは従来どおりページの localStorage。
  WKWebView の localStorage はアプリのデータストアに残る。
- **xmlHttpRequest は URLSession**: ページの CSP / CORS を受けない。
  送信先は `script.google.com` のみに制限（汎用プロキシ化防止）。
  GAS の 302 転送は URLSession が既定で追う。
- **ブリッジの受付制限**: `gemini.google.com` のメインフレームからの
  メッセージだけを受ける。ログイン画面や外部ページからは使えない。
- **UA は Safari 相当**: Google ログインの WebView ブロック回避のため。
  ただし保証はない（未検証事項参照）。
- **外部リンクは Safari で開く**: 回答中のリンクをタップしてもアプリ内は
  Gemini に留まる。ログイン遷移（accounts.google.com 等）はアプリ内。
- **表示名は「AI電力メーター」**: Gemini / Google の名称・ロゴは使わない。

## ビルド（未署名 IPA）

GitHub Actions の `iOS build (unsigned IPA)` を手動実行（workflow_dispatch）
すると、macos ランナーで XcodeGen → 署名なしビルド → `Payload/*.app` を
zip した `GeminiMeter-unsigned.ipa` が artifact に上がる。

手元に Mac がある場合:

```sh
cp userscript/gemini-meter.user.js ios/GeminiMeter/Resources/
cd ios && brew install xcodegen && xcodegen generate
xcodebuild -project GeminiMeter.xcodeproj -scheme GeminiMeter \
  -configuration Release -sdk iphoneos -derivedDataPath build \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build
mkdir Payload && cp -R build/Build/Products/Release-iphoneos/GeminiMeter.app Payload/
zip -qry GeminiMeter-unsigned.ipa Payload
```

## SideStore での導入

SideStore 自体の導入は公式ドキュメントに従うこと:
https://sidestore.io/ ／ https://docs.sidestore.io/docs/intro

概要（2026-12 時点の一般的な手順。公式が正）:

1. iPhone に LocalDevVPN（App Store）を入れて VPN 構成を許可する。
2. PC（Windows / macOS / Linux）に iloader を入れ、iPhone をケーブル接続。
3. iloader で自分の Apple ID にサインインし、SideStore (Stable) を
   iPhone にインストールする。
4. iPhone の設定で開発者モード等、公式手順の初期設定を済ませる。
   SideStore 内でも同じ Apple ID でサインインする。
5. IPA を iPhone の「ファイル」に保存し、SideStore の My Apps → + から
   `GeminiMeter-unsigned.ipa` を選んでインストールする。
6. ホーム画面の「AI電力メーター」を開き、Google アカウントでログイン、
   バッジの同意と移行コード（PC 拡張の id.token）を設定する。

### 無料 Apple ID の制限と署名更新

- 署名の有効期間は **7日間**。期限切れでアプリが開けなくなる。
- SideStore は Wi-Fi + LocalDevVPN 接続時に端末だけで再署名（Refresh）
  できる。期限前に My Apps → Refresh All を実行するか、
  ショートカットで自動化する。更新を怠ると PC + iloader での
  入れ直しが必要になることがある。
- 無料アカウントで同時に入れられるサイドロードアプリは **3個まで**
  （SideStore 自体も1個に数える）。入れ替えも週あたりの上限がある。
- Apple ID のパスワードや確認コードは iloader / SideStore の
  公式手順以外に入力しない。第三者に渡さない。

## 未検証事項

- **Google ログイン可否（最大リスク）**: Safari 相当 UA でも
  `disallowed_useragent` で弾かれる可能性がある。実機で最初に確認すること。
  弾かれる場合の代替は未定（Safari + Userscripts 版に戻る等）。
- 実機ビルド未実施（Linux 環境で作成）。Swift / YAML の構文確認のみ。
  GitHub Actions の初回実行でビルドが通るか要確認。
- WKWebView 内での Gemini モバイル Web 版 DOM に対する送信検知・
  モデル判定の精度（Safari 版と DOM が同じとは限らない）。
- キーボード表示時のバッジ位置、セーフエリア、戻るジェスチャとの干渉。
- localStorage（作業データ・送信キュー）の保持期間。アプリ削除で消える。
  認証情報・同意は UserDefaults 側なので、再インストール時は消える前提で
  移行コードの再入力が要る。
- SideStore の導入手順は公式ドキュメントが正。iOS バージョンや
  App Store 地域によって LocalDevVPN の入手可否が変わる場合がある。
