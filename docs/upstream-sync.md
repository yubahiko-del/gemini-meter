# 共有リポジトリ（upstream）との付き合い方

- upstream = yubahiko-del/gemini-meter（共有作業場。直接pushしない。push先は無効化済み）
- origin = hann451/gemini-meter-private（自分の実験場。ここが正本）

## 原則
1. 自分の変更はすべて origin の main に積む。upstream の変更で上書きされることはない（別リポジトリのため）。
2. upstream に提案したい変更だけを、Issue合意→ブランチ→PRで切り出す。PRがマージされても origin 側は変わらない。次回同期で同じ変更が upstream から戻ってくるだけ。
3. upstream の更新は定期的に取り込む。取り込みはマージで行い、競合したら自分の変更を優先して解消する。

## 同期手順
```
git fetch upstream
git log --oneline main..upstream/main   # 向こうの新着確認
git merge upstream/main                  # 取り込み（競合は手で解消）
node --check extension/*.js              # 構文確認
git push origin main
```

## 競合を減らす工夫
- 新機能はなるべく新規ファイル（例: estimator.js）に分け、既存ファイルへの変更は呼び出し1行程度に留める。
- 既存ファイルを変更するときは、向こうも触りそうな箇所（検知ロジック、サーバー）を避け、表示まわりに寄せる。
- upstream へ提案する変更と、自分の実験だけの変更をコミット単位で分ける。提案分は cherry-pick で切り出せる。
- 大きな改修の前に upstream の直近コミットを確認し、同じファイルを触っていないか見る。

## 現在の差分（2026-12-16）
- origin が upstream より2コミット先行、upstream 側の新着なし。
- 変更ファイル: extension/common.js, content.js, detect.js(1行), manifest.json, popup.html, popup.js, docs/
