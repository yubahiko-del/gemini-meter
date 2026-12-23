# Linux から iPhone へサイドロード（朝の手順）

Sideloadly には Linux 版がないため、[AltServer-Linux](https://github.com/NyaMisty/AltServer-Linux)（v0.0.5、2022-04-17 公開。2026-12-19 に GitHub API で資産名・サイズを確認済み）を使う。対象 IPA は `../dist/GeminiMeter-unsigned.ipa`（GitHub Actions artifact 由来。`ios/.gitignore` の `*.ipa` により未コミット）。

## 手順（5ステップ）

1. **iPhone を USB 接続**し、ロックを解除して「このコンピュータを信頼しますか？」で「信頼」を押す。
2. **スクリプトを実行**する（不足ツールがあれば apt の案内が出るので、それを先に実行）。

   ```bash
   cd ~/gemini-meter-private/ios/linux   # リポジトリの場所に合わせる
   ./install.sh
   ```

   初回は AltServer-Linux バイナリ（x86_64 で約 50MB）を GitHub から自動ダウンロードする。
3. **Apple ID とパスワードを入力**する。2要素認証の確認コードを求められたら、iPhone 等に表示された6桁を入力する。
4. **iPhone 側で信頼設定**: 設定 → 一般 → VPNとデバイス管理 → 自分の Apple ID のプロファイルを「信頼」。
5. **デベロッパモードを有効化**: 設定 → プライバシーとセキュリティ → デベロッパモードをオン（再起動あり）。ホーム画面の「AI電力メーター」を開く。

## 注意

- **7日で失効**する（無料 Apple ID 署名）。更新は `./install.sh` の再実行。データは保持される想定だが未検証。
- **同時3アプリまで**（無料 Apple ID のサイドロード上限）。他にサイドロード済みアプリがあると失敗することがある。
- **Google ログイン可否は未検証**。WKWebView での Google ログインは `disallowed_useragent` で弾かれる可能性があり、UA を Safari 相当にして回避を試みているが、実機確認が最初の関門。弾かれた場合はその画面のスクショを撮っておくこと。
- パスワードは AltServer のコマンドライン引数として渡るため、実行中は `ps` 等で見える可能性がある。シェル履歴には残らない（`read -s`＋実行後 `unset`）。
- AltServer-Linux は anisette データ取得に外部サーバーを使う。接続失敗で止まる場合は時間をおいて再試行する。v0.0.5 は2022年のリリースで、現在の Apple 側仕様で通るかは未検証（これが最大の不確実要素）。
- IPA が無い場合は GitHub Actions の artifact（`GeminiMeter-unsigned-ipa.zip`）を解凍して `ios/dist/` に置くか、`./install.sh /path/to/xxx.ipa` とパスを渡す。
- AltServer バイナリの自動ダウンロードに失敗した場合は、スクリプトが表示する URL から手動で取得し、`ios/linux/AltServer` として置いて `chmod +x` してから再実行する。
