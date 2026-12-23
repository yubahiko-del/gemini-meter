# Gemini電力メーター 設計のかんたん説明 v2（班員・発表用）

- 作成日: 2026-12-19（旧版 `20261219_gemini-power-meter_design-overview.md` の作り直し。旧版は残してある）
- 対象: SD PBL(3)「AIの省エネ化」
- 詳しい設計: `20261216_gemini-power-meter_ui-ranking-design.md`（ランキングや集計の細部。ただし画面デザインは旧版のまま）
- 表記: 【決定】班の方針として決まっていること／【事実】出典で確かめたこと／【推測】根拠からの見立て／【仮】まだ決まっていない値

---

## 結論（30秒で）

1. **Geminiを使うたびに、電気をどれくらい使ったかの目安を画面右上の緑のバッジに出すツール。**
2. **メインはPCのChrome拡張。** iPhoneはSafariに「Userscripts」で小さなプログラムを入れて、同じバッジを出す（iPhoneでのバッジ表示は実機で確認済み）。
3. バッジは2行。上段「軽い質問の **23** 倍」、下段「今日 約37 Wh・6回」（数字は表示例）。
4. **サーバー（Google Apps Script）に送るのは、文字数・推定Wh・回数の3つだけ。質問や回答の本文は保存も送信もしない。**
5. スマホの専用アプリ化（全画面表示）は、**10万円の投票で資金を求める枠**として出す。いまはApple Developer登録ができないので作らない。

---

## 前提・未確認事項

### 決まっていること【決定】
- PCのChrome拡張がメイン。iPhoneはSafari＋Userscriptsで注入し、バッジ表示は実機で確認済み。
- APIキーを使って自分たちでチャット画面を作る案は却下済み。
- Apple Developer登録はできない。専用アプリでの全画面化は資金を求める枠（総額10万円の投票）。
- サーバー集計はGoogle Apps Script。送るのは文字数・推定Wh・回数のみで、本文は保存も送信もしない。
- デザインは「白基調＋バッジだけ緑」。旧デザインの黄色バッジと「モデルを切り替える」ピルは廃止。

### まだ確かめていないこと
- PCのChrome拡張の実機確認の状況は、この資料では確かめていない（iPhoneのバッジ表示だけ確認済みと聞いている）。
- iPhoneでバッジを押したときにパネルまで開けるかは【未確認】。
- バッジ上段の倍率が「直前の質問の倍率」か「いま選んでいるモデル・設定の倍率」かは【未確認】。パネル見出し（「Neon 高：…」）からは後者に見えるが【推測】。
- 「軽い質問」を何Whとするか、モデルごとの倍率（例の23倍を含む）は【仮】。
- サーバーで人ごと・日ごとに集計するには、参加者を区別する印（ニックネームなど）と日付が送る中身に付くはず【推測】。これを「送信項目」に含めて書くかは班で決める。
- 他の資料との食い違いは末尾の「旧資料との違い」にまとめた。

---

## 1. 何を作るか

Geminiは1回ごとに見えないところで電気を使っている。その量を**使っているその場で見えるようにして、使い方を見直すきっかけにする**のが目的。

- gemini.google.com の右上に、緑のバッジを常に出す。
- 質問を送ったことを検知して、質問ごとの推定Whを足していく。
- バッジを押すと、詳しいパネルが開く（PC）。
- 記録はGoogle Apps Scriptの集計サーバーに送る。

> 【図1：全体の構成図（PC・iPhone・集計サーバー）をここに貼る ※別スレッドで作り直し中】

---

## 2. 画面のデザイン（現行）

### 2.1 全体の色
- **白基調。緑で塗るのは右上のバッジだけ**（濃い緑の地に白い文字）。
- 信号のような赤・黄・緑の色分けや、黄色のベタ塗りは使わない。

### 2.2 バッジ（右上）

```
┌────────────────────────────┐
│ 🍃⚡  軽い質問の 23 倍       │ ← 上段。「23」だけ大きい数字
│      今日 約37 Wh・6回      │ ← 下段
└────────────────────────────┘
   濃い緑の地・白い文字（数字は表示例）
```

- 左に**葉と稲妻を組み合わせた線画のロゴ**。
- 動き:

| 状態 | ロゴの動き |
|---|---|
| 待機中 | 葉がふわっと浮く。ときどき右から左へ風が吹いて葉が飛ばされ、右から戻ってくる |
| 計算中（Geminiが回答を作っている間） | 葉が豆電球に変わり、ビリビリと光る |

> 【図2：PCのデモ画面（バッジ）をここに貼る ※別スレッドで作り直し中】
> 【図3：iPhoneのデモ画面（バッジ）をここに貼る ※別スレッドで作り直し中】

### 2.3 パネル（バッジを押すと開く）

```
┌──────────────────────────────────┐
│ Neon 高：軽い質問の約23倍           │ ← 見出し
│                                    │
│ [■■■■■■■■■▒▒▒▒░░░░░]  対数ゲージ   │ ← 左が緑、右へ白にグラデーション
│                                    │
│ ┌ 換算カード ┐                     │
│ │ 今日の量を身近なものに置き換え │   │
│ └────────────┘                     │
│ 資源メモ：冷却水 ○mL・CO2 ○g        │
└──────────────────────────────────┘
```

- 背景は白。見出しはモデル名・設定と倍率（例「Neon 高：軽い質問の約23倍」）。
- **対数ゲージ**: 目盛りを対数にして、軽い質問と重い使い方の差が1本に収まるようにする。色は左の緑から右の白へのグラデーション。
- **換算カード**: 今日の電力量を身近なものに置き換えて見せる。何に換算するかと、その係数の出典は【仮】。
- **資源メモ**: 冷却に使う水とCO2の目安。係数は下の3章の出典の値を使う。
- 「モデルを切り替える」ピルは削除済み。パネルからモデルを切り替える導線は置かない。

> 【図4：パネルのデモ画面をここに貼る ※別スレッドで作り直し中】

---

## 3. 推定Whの考え方

- 「軽い質問」を1倍として、モデル・思考の設定・文章の長さで何倍かを見積もる。倍率は【仮】で、実験しながら決める。
- 表示は**目安**で、実際に測った電力ではない。

**基準にする公式の値**【事実】

| 項目 | 値（Geminiアプリのテキストの質問1回、中央値） |
|---|---|
| 電力 | 0.24 Wh |
| CO2 | 0.03 gCO2e |
| 水 | 0.26 mL |

- 2025年5月時点のデータによる値（[Google Cloud Blog](https://cloud.google.com/blog/products/infrastructure/measuring-the-environmental-impact-of-ai-inference)、[Elsworth et al. 2025, arXiv:2508.15734](https://arxiv.org/html/2508.15734v1)）。
- 中央値なので、真ん中くらいの質問の値。平均でも上限でもない。
- 【推測】「軽い質問」をこの0.24Whに合わせるかどうかは未定。合わせる場合、表示例の「今日 約37 Wh・6回」は1回あたり約6Wh、つまり0.24Whの約26倍の重い使い方が続いた日、という読み方になる。

---

## 4. PCとiPhoneの役割

| | PC（メイン） | iPhone |
|---|---|---|
| 仕組み | Chromeの拡張機能 | Safariに「Userscripts」アプリで自作プログラムを注入 |
| 表示 | 右上のバッジ＋押すとパネル | 右上のバッジ（実機で確認済み）。パネルは【未確認】 |
| 数えるもの | 送信の検知、文字数、質問ごとの推定Wh | 同じ |
| 集計 | Google Apps Scriptのサーバーに送る | 同じ |

- 【事実】Userscriptsは、Safariで動く自作プログラムを管理できるオープンソースのアプリで、iOS／iPadOS版がApp Storeにある（[GitHub: quoid/userscripts](https://github.com/quoid/userscripts)、[App Store](https://apps.apple.com/app/id1463298887)）。

---

## 5. サーバーに送るもの・送らないもの

| 送るもの | 送らないもの |
|---|---|
| **文字数** | 質問の本文 |
| **推定Wh** | 回答の本文 |
| **回数** | |

- **本文は保存も送信もしない。** 文字数は端末の中で数え、数字だけを送る。
- 集計はGoogle Apps Script。送る頻度（1回ごとか、まとめて送るか）は【仮】。詳しい設計書では「端末でまとめて5分ごと」を案にしている。
- 他の参加者に量（Wh・回数）は見せない。名前は実名でなくニックネーム（詳しい設計書5章）。

---

## 6. いまの制約

- iPhoneは**Safariのタブで開いたGeminiだけ**が対象。GeminiのiPhoneアプリやSafari以外のブラウザで使った分は数えられない【推測：UserscriptsはSafari用のため】。
- iPhoneではSafariのアドレスバーなどがあり、**全画面では使えない**。
- Googleが画面の作りを変えると、送信の検知やモデル名の読み取りが止まる可能性がある【推測】。

---

## 7. 資金を求める枠（10万円の投票）

**専用アプリ（中でGeminiのページを開く入れ物のアプリ）を作り、iPhoneでも全画面で使えるようにする。**

- いまはApple Developer登録ができないため、この部分は作らない【決定】。
- 【事実】App Storeで配るにはApple Developer Programへの登録が必要で、年会費は99米ドル（または現地通貨の同等額）（[Apple Developer：メンバーシップの詳細](https://developer.apple.com/programs/whats-included/jp)）。
- 実現前に確かめること【未確認】（旧版6章の内容を引き継ぐ）
  - Appleの審査基準には「ウェブサイトを包み直しただけ以上の機能や画面が必要」という項目がある（[App Review Guidelines 4.2](https://developer.apple.com/support/downloads/terms/app-review-guidelines/App-Review-Guidelines-English-UK.pdf)）。
  - Googleは、アプリに埋め込んだブラウザ画面でのGoogleログインを2021年から止めている（[Google Developers Blog, 2021-06-29](https://developers.googleblog.com/2021/06/upcoming-security-changes-to-googles-oauth-2.0-authorization-endpoint.html)）。専用アプリの中でGeminiにログインできるかは試作で確かめる必要がある。

---

## 8. 採用しなかった案

- **APIキーで自分たちのチャット画面を作る案**: 却下。いつも使っているGeminiの画面に表示を足す形にする。
- **黄色のバッジ**: 廃止。白基調＋緑のバッジに変更。
- **「モデルを切り替える」ピル**: 削除。

---

## 旧資料との違い（直すかどうかは班で判断）

| 資料 | 書かれていること | 現行方針 |
|---|---|---|
| 旧版のかんたん説明（20261219_…design-overview.md） | 旧デザインのバッジ「⚡ 4.3Wh・18回」、送るのは「文字数と推定Whだけ」、実機確認はまだ | 緑のバッジ2行、送るのは文字数・推定Wh・回数、iPhoneのバッジは実機確認済み |
| 詳しい設計書（20261216） | 黄色いバッジ。送る中身は日別の回数・推定Whの合計など | 緑のバッジ。送るのは文字数・推定Wh・回数 |
| 発表原稿・根拠資料・図仕様（今朝 20261219_pbl-*） | 「1クリックで軽いモードに戻せるボタン」を試作品の柱の1つにしている（スライド1・7、根拠資料4章・7章の3群比較）。送る項目は「未確定」 | 切り替えピルは削除済み。送る項目は文字数・推定Wh・回数に決定 |

- 【推測】発表原稿の「1クリック復帰」は、根拠資料の実験計画（3群比較）にも組み込まれているため、消すだけでは筋が通らなくなる。復帰の導線を別の形で残すか、実験の群を組み直すかの判断が要る。

---

## 出典（確認日: 2026-12-19。Google Cloud Blogは今回取得したが保存済みコピー。その他は旧版の確認を引き継ぎ、今回は再取得していない）

- Google Cloud Blog. Measuring the environmental impact of AI inference. https://cloud.google.com/blog/products/infrastructure/measuring-the-environmental-impact-of-ai-inference
- Elsworth, C. et al. (2025). Measuring the environmental impact of delivering AI at Google Scale. arXiv:2508.15734. https://arxiv.org/html/2508.15734v1
- quoid/userscripts（GitHub）. https://github.com/quoid/userscripts
- Userscripts（App Store）. https://apps.apple.com/app/id1463298887
- Apple Developer：メンバーシップの詳細. https://developer.apple.com/programs/whats-included/jp
- Apple App Review Guidelines（4.2 Minimum Functionality）. https://developer.apple.com/support/downloads/terms/app-review-guidelines/App-Review-Guidelines-English-UK.pdf
- Google Developers Blog (2021-06-29). Upcoming security changes to Google's OAuth 2.0 authorization endpoint in embedded webviews. https://developers.googleblog.com/2021/06/upcoming-security-changes-to-googles-oauth-2.0-authorization-endpoint.html
