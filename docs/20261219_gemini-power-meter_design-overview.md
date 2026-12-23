# Gemini電力メーター 設計のかんたん説明（班員・発表用）

- 作成日: 2026-12-19
- 対象: SD PBL「AIの省エネ化」
- 詳しい設計: `design-duet-20261216.md`（ランキングや画面の細部はこちら）
- 表記: 【事実】出典で確かめたこと／【推測】根拠からの見立て／【仮】まだ決まっていない値・方針

---

## 結論（30秒で）

1. **Geminiを1回使うたびに「どれくらい電気を使ったか」の目安を画面の右上に出すツール**を作る。
2. **PCはChrome拡張、スマホはiPhoneのSafariで同じ表示**を出す。記録は同じアカウントでサーバーにまとまり、PCの画面にもスマホの分が反映される。
3. 目安の電力は **「通常の質問1回＝0.24Wh」** を基準にし、モデル・思考モード・文章の長さで上下させる。
4. **質問の本文は保存も送信もしない。** 扱うのは文字数と推定Whだけ。
5. いまはスマホが **Safariのタブの中だけ** で動く。資金があれば **専用アプリにして全画面で使える** ようにしたい。

---

## 前提・未確認事項

- この資料は設計の説明で、**実機での動作確認はまだ**。
- 推定Whの「上下させる倍率」は【仮】。実験しながら決める。
- PCとスマホを「同じアカウント」としてつなぐ方法の細部（ログイン方式など）は詳しい設計で詰める。
- 将来の専用アプリは、Appleの審査とGoogleのログイン制限の2点が通るか【未確認】（6章）。

---

## 1. 何を作るか

Geminiは便利だが、1回の質問ごとに見えないところで電気を使っている。その量を**その場で目に見えるようにして、使い方を少し見直すきっかけにする**のが目的。

- gemini.google.com の右上に小さな**バッジ**（例: ⚡ 4.3Wh・18回）を出す。
- 質問を送ったことを検知して、**質問ごとの推定Wh**を足していく。
- 記録は班で用意する集計サーバー（Google Apps Script）に送り、参加者どうしの **「改善率ランキング」** を出す。
  - 改善率 = **自分の過去と比べて、使う電力をどれだけ減らせたか**。使った量そのものの順位ではない。「たくさん使った人」や「まったく使わない人」が上位にならないようにするため。

> 【図1：全体の構成図（PC・スマホ・集計サーバー）をここに貼る】

---

## 2. PCとスマホの役割

| | PC | スマホ（iPhone） |
|---|---|---|
| 仕組み | Chromeの拡張機能 | Safariに「Userscripts」というアプリで小さなプログラムを入れる |
| 表示 | Gemini画面右上のバッジ。クリックで詳しい画面 | PCと同じバッジ |
| 数えるもの | 送信の検知、質問ごとの推定Wh | 同じ |
| 集計 | サーバーに送る。ランキングもここで見る | 同じアカウントで送り、PCの数字に合算される |

- 【事実】Userscriptsは、Safariで動く自作プログラムを管理できるオープンソースのアプリで、iOS／iPadOS版がApp Storeにある（iOS 15.1以上）（[GitHub: quoid/userscripts](https://github.com/quoid/userscripts)、[App Store](https://apps.apple.com/app/id1463298887)）。

> 【図2：PCとスマホのデモ画面をここに貼る】

---

## 3. 推定Whの考え方

**基準は「通常の質問1回＝0.24Wh」。** これを1倍として、重い使い方ほど大きく見積もる。

| 変わる要素 | 見積もりの向き |
|---|---|
| モデル（軽いモデル／重いモデル） | 重いモデルほど増える |
| 思考モード（じっくり考えさせる設定） | オンだと増える |
| 文章の長さ（質問と回答の文字数） | 長いほど増える |

- 倍率はまだ【仮】。表示はあくまで **「目安」** で、実際に測った電力ではない。

**0.24Whの出典と注意点**【事実】

- Googleの論文（Elsworth et al. 2025）で、**2025年5月時点のGeminiアプリのテキストの質問1回あたりの中央値**として示された値（[arXiv:2508.15734](https://arxiv.org/html/2508.15734v1)、[Google Cloud Blog](https://cloud.google.com/blog/products/infrastructure/measuring-the-environmental-impact-of-ai-inference)）。
- 中央値なので、真ん中くらいの質問の値。画像・動画は対象外で、第三者の検証は受けていないと書かれている（同上）。
- 考える処理の多いモデルは電力が増えうる、と指摘されている（[MIT Technology Review, 2025-08-21](https://www.technologyreview.com/2025/08/21/1122288/google.gemini.ai.energy/)）。
- 【推測】そのため、回数×0.24Whだけだと重い使い方の人は少なめに出る。上の「上下させる」仕組みはこの差を縮めるためのもの。

---

## 4. プライバシー（本文は送らない）

- **質問や回答の本文は、保存も送信もしない。**
- 使うのは **文字数と、そこから計算した推定Wh** だけ。
- 他の参加者に見えるのは **ニックネームと改善率**。ほかの人が何Wh使ったかの量は見せない。
- 名前は実名でなくニックネームにする。
- 参加者が少ないと誰の数字か分かってしまうので、人数が少ないときはランキングを出さない【仮：5人未満は非表示】。

---

## 5. いまの制約

- スマホは **Safariのタブの中で開いたGeminiだけ** が対象。
  - GeminiのiPhoneアプリや、Safari以外のブラウザで使った分は自動では数えられない【推測：Userscriptsは Safari 用のため】。
- スマホの画面はSafariのアドレスバーなどがあり、**全画面では使えない**。
- 推定Whは目安で、Googleが画面の仕組みを変えると、送信の検知やモデルの読み取りが止まる可能性がある【推測】。

---

## 6. 将来像（資金があれば）

**専用アプリ（中でGeminiのページを開く入れ物のアプリ）を作り、スマホでも全画面で使えるようにする。**

- 【事実】App Storeで配る場合、Apple Developer Programの登録が必要で、年会費は **99米ドル（または現地通貨の同等額）**（[Apple Developer：メンバーシップの詳細](https://developer.apple.com/programs/whats-included/jp)）。→ ここが資金を求める理由になる。
- 実現前に確かめること【未確認】
  - Appleの審査基準には「ウェブサイトを包み直しただけ以上の機能や画面が必要」という項目がある（[App Review Guidelines 4.2](https://developer.apple.com/support/downloads/terms/app-review-guidelines/App-Review-Guidelines-English-UK.pdf)）。電力表示やランキングがその「以上」と認められるかは分からない。
  - Googleは、アプリの中に埋め込んだブラウザ画面でのGoogleアカウントのログイン（OAuth）を2021年から止めている（[Google Developers Blog, 2021-06-29](https://developers.googleblog.com/2021/06/upcoming-security-changes-to-googles-oauth-2.0-authorization-endpoint.html)）。専用アプリの中でGeminiにログインできるかは、試作で確かめる必要がある。

---

## 7. 採用しなかった案

- **APIキーを使って自分たちでチャット画面を作る案は、班で却下済み。** 本ツールは、いつも使っているGeminiの画面にそのまま表示を足す形にする。

---

## 出典（確認日: 2026-12-19。一部は取得ツールの保存済みコピーで確認）

- Elsworth, C. et al. (2025). Measuring the environmental impact of delivering AI at Google Scale. arXiv:2508.15734. https://arxiv.org/html/2508.15734v1
- Google Cloud Blog. Measuring the environmental impact of AI inference. https://cloud.google.com/blog/products/infrastructure/measuring-the-environmental-impact-of-ai-inference
- MIT Technology Review (2025-08-21). https://www.technologyreview.com/2025/08/21/1122288/google.gemini.ai.energy/
- quoid/userscripts（GitHub）. https://github.com/quoid/userscripts
- Userscripts（App Store）. https://apps.apple.com/app/id1463298887
- Apple Developer：メンバーシップの詳細. https://developer.apple.com/programs/whats-included/jp
- Apple App Review Guidelines（4.2 Minimum Functionality）. https://developer.apple.com/support/downloads/terms/app-review-guidelines/App-Review-Guidelines-English-UK.pdf
- Google Developers Blog (2021-06-29). Upcoming security changes to Google's OAuth 2.0 authorization endpoint in embedded webviews. https://developers.googleblog.com/2021/06/upcoming-security-changes-to-googles-oauth-2.0-authorization-endpoint.html
