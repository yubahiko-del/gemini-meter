#!/usr/bin/env bash
# AI電力メーター（GeminiMeter）未署名IPAを Linux から iPhone へサイドロードする。
# Sideloadly には Linux 版がないため、AltServer-Linux を使う。
# 前提: iPhone を USB 接続し、iPhone 側で「このコンピュータを信頼」済みであること。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IPA_PATH="${1:-$SCRIPT_DIR/../dist/GeminiMeter-unsigned.ipa}"
ALTSERVER_BIN="$SCRIPT_DIR/AltServer"

# AltServer-Linux 最新リリース（2026-12-19 に GitHub API で確認）
# https://github.com/NyaMisty/AltServer-Linux/releases/tag/v0.0.5 （2022-04-17 公開）
ALTSERVER_TAG="v0.0.5"
case "$(uname -m)" in
  x86_64)        ASSET="AltServer-x86_64";  ASSET_SIZE=52415952 ;;
  aarch64|arm64) ASSET="AltServer-aarch64"; ASSET_SIZE=54173504 ;;
  armv7l)        ASSET="AltServer-armv7";   ASSET_SIZE=49648480 ;;
  i586|i686)     ASSET="AltServer-i586";    ASSET_SIZE=47900796 ;;
  *) echo "未対応のアーキテクチャです: $(uname -m)" >&2; exit 1 ;;
esac
ASSET_URL="https://github.com/NyaMisty/AltServer-Linux/releases/download/$ALTSERVER_TAG/$ASSET"

echo "== 1/5 依存コマンドの確認 =="
missing=0
for cmd in idevice_id ideviceinfo; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "  見つかりません: $cmd"
    missing=1
  fi
done
if [ "$missing" -ne 0 ]; then
  cat <<'EOF'
libimobiledevice 系ツールが不足しています。次を実行してから再試行してください
（このスクリプトは sudo を実行しません）:

  sudo apt update
  sudo apt install -y libimobiledevice-utils usbmuxd

usbmuxd が動いていない場合は次も確認してください:
  systemctl status usbmuxd
EOF
  exit 1
fi
echo "  OK"

echo "== 2/5 AltServer-Linux の用意 =="
if [ -x "$ALTSERVER_BIN" ]; then
  echo "  既存のバイナリを使います: $ALTSERVER_BIN"
else
  echo "  ダウンロード元: $ASSET_URL"
  echo "  サイズ: $ASSET_SIZE バイト（約 $((ASSET_SIZE / 1024 / 1024)) MB）"
  if command -v curl >/dev/null 2>&1; then
    curl -fL --progress-bar -o "$ALTSERVER_BIN.tmp" "$ASSET_URL" || DL_FAILED=1
  elif command -v wget >/dev/null 2>&1; then
    wget -O "$ALTSERVER_BIN.tmp" "$ASSET_URL" || DL_FAILED=1
  else
    DL_FAILED=1
  fi
  if [ "${DL_FAILED:-0}" -ne 0 ] || [ ! -s "$ALTSERVER_BIN.tmp" ]; then
    rm -f "$ALTSERVER_BIN.tmp"
    cat <<EOF
ダウンロードに失敗しました。手動で配置してください:
  1. $ASSET_URL をブラウザ等でダウンロード
  2. $ALTSERVER_BIN として保存し、chmod +x する
  3. このスクリプトを再実行
EOF
    exit 1
  fi
  actual_size="$(stat -c%s "$ALTSERVER_BIN.tmp")"
  if [ "$actual_size" -ne "$ASSET_SIZE" ]; then
    echo "  警告: サイズが想定と違います（取得 $actual_size / 想定 $ASSET_SIZE）。破損の可能性があります。" >&2
  fi
  mv "$ALTSERVER_BIN.tmp" "$ALTSERVER_BIN"
  chmod +x "$ALTSERVER_BIN"
  echo "  配置しました: $ALTSERVER_BIN"
fi

echo "== 3/5 IPA の確認 =="
if [ ! -f "$IPA_PATH" ]; then
  cat <<EOF
IPA が見つかりません: $IPA_PATH
GitHub Actions の artifact（GeminiMeter-unsigned-ipa.zip）を解凍して
ios/dist/GeminiMeter-unsigned.ipa に置くか、パスを引数で渡してください:
  $0 /path/to/GeminiMeter-unsigned.ipa
EOF
  exit 1
fi
echo "  $IPA_PATH ($(stat -c%s "$IPA_PATH") バイト)"

echo "== 4/5 iPhone の検出 =="
UDID="$(idevice_id -l 2>/dev/null | head -n 1 || true)"
if [ -z "$UDID" ]; then
  cat <<'EOF'
接続中の iPhone が見つかりません。次を確認してください:
  - USB ケーブルで接続しているか（充電専用ケーブルでないか）
  - iPhone のロックを解除し、「このコンピュータを信頼しますか？」で「信頼」を押したか
  - usbmuxd が動いているか（systemctl status usbmuxd）
EOF
  exit 1
fi
DEVICE_NAME="$(ideviceinfo -u "$UDID" -k DeviceName 2>/dev/null || echo '不明')"
echo "  検出: $DEVICE_NAME (UDID: $UDID)"

echo "== 5/5 Apple ID で署名してインストール =="
cat <<'EOF'
注意:
  - パスワードは AltServer のコマンドライン引数として渡るため、実行中に
    他プロセスから ps 等で見える可能性があります（自分のPCでの短時間実行を想定）。
  - シェル履歴には残りません（read -s で受け取り、実行後に unset します）。
  - 2要素認証が有効な Apple ID では、途中で確認コードの入力を求められる
    場合があります。その場合は iPhone 等に表示された6桁コードを入力してください。
  - 無料 Apple ID の署名は7日で失効します。更新はこのスクリプトの再実行です。
EOF
read -r -p "Apple ID（メールアドレス）: " APPLE_ID
read -r -s -p "Apple ID パスワード: " APPLE_PASSWORD
echo

set +e
"$ALTSERVER_BIN" -u "$UDID" -a "$APPLE_ID" -p "$APPLE_PASSWORD" "$IPA_PATH"
status=$?
set -e
unset APPLE_PASSWORD

if [ "$status" -ne 0 ]; then
  cat <<EOF

AltServer がエラーで終了しました（exit $status）。よくある原因:
  - Apple ID / パスワードの誤り、2要素認証コードの未入力・期限切れ
  - 無料 Apple ID の同時サイドロード上限（3アプリ）に達している
  - anisette サーバーへの接続失敗（AltServer-Linux は anisette データの
    取得に外部サーバーを使う。時間をおいて再試行するか、README の注記参照）
  - iPhone 側の信頼・デベロッパモード未設定
EOF
  exit "$status"
fi

cat <<'EOF'

インストール完了。iPhone 側で次を行ってください:
  1. 設定 → 一般 → VPNとデバイス管理 → 自分の Apple ID のプロファイルを「信頼」
  2. 設定 → プライバシーとセキュリティ → デベロッパモードをオン（再起動あり）
  3. ホーム画面の「AI電力メーター」を開き、Google ログインが通るか確認
EOF
