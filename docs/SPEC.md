# Gemini電力メーター 仕様書

対象バージョン: 拡張機能 2.3.0 ／ サーバー（Apps Script）2026年12月版
最終更新: 2026年12月23日

> **注意**
> このアプリが表示する消費電力・CO2・水・電気代は、すべて**推定値**です。実際にGeminiが使った電力を測っているわけではありません。
> とくに**画像生成の値は、Geminiの実測値ではありません**。Googleは画像生成の電力をまだ公開していないので、一般的な画像生成AIの測定値から推定しています（[4. 画像の電力](#4-画像1枚の電力推定)）。
> 自分の使い方を振り返る目安として使ってください。正確な環境負荷の報告や比較の根拠には使えません。

---

## 1. 何をするアプリか

- パソコンのChromeで gemini.google.com を使ったときに、**質問の回数**と**作った画像の枚数**を自動で数えます。
- 数えた回数・枚数から消費電力（Wh）を推定し、電気代・エアコン・スマホの充電・照明に置きかえて表示します。
- 参加した人どうしで、消費電力のランキングを比べられます。

## 2. 数えるもの・数えないもの

| 操作 | 数え方 |
|---|---|
| 質問を送る（Enter・送信ボタン） | 質問1回 |
| 再試行・回答の作り直し・質問の編集 | 質問1回 |
| 回答の下に出る候補を押す | 質問1回 |
| 回答の中に画像が出てくる | 画像の枚数ぶん（その質問の1回とは別に足す） |
| 過去の会話を開く | 数えない（中に画像があっても数えない） |
| スマホのアプリなど、パソコンのChrome以外での利用 | 数えない（設定から手動で＋1できる） |

### 2.1 質問の見分け方
画面の変化だけで見分けます（`extension/detect.js`）。送信の操作のあと、画面上の質問（`user-query`）の数が増えたら1回と数えます。くわしい条件はソースのコメントを見てください。

### 2.2 画像の見分け方
- 2026年12月の実際のGeminiで確かめたところ、生成した画像は回答（`model-response`）の中に `single-image` 要素として1枚ずつ表示されます。1枚頼むと1個、2枚頼むと2個でした。
- **質問を数えた直後から3分以内に新しく出てきた** `single-image` だけを数えます。画像が出るたびに、待つ時間はまた3分にのびます。
- 画面の描き直しで同じ画像が二重に数えられないように、要素の数が2秒変わらなくなってから、回答ごとの枚数で数えます。
- 過去の会話を開いて出てくる画像や、サイドバーで別の会話に移ったあとの画像は数えません。
- ユーザーが自分で添付した画像（質問側）は数えません。

### 2.3 読み取らないもの
- 質問・回答の文章や、画像そのものは、読み取りも保存も送信もしません。見るのは要素の**個数**と、入力欄が空かどうかだけです。

## 3. 質問1回の電力（Googleの実測値）

| 項目 | 値 | 根拠 |
|---|---|---|
| 電力 | **0.24 Wh** | Elsworth et al. (Google, 2025) 表2 |
| CO2 | 0.03 g | 同上（マーケット基準） |
| 水 | 0.26 mL | 同上 |

- Geminiアプリのテキスト質問の**中央値**です（2025年5月時点）。Google自身が本番のサーバーで測った値です。
- AIのチップだけでなく、CPU・メモリ、待機中のサーバー、データセンターの冷却などまで含めた値です。
- 長い質問や、考える時間の長い回答でも、同じ0.24 Whで数えます（実際はもっと大きいことがあります）。

## 4. 画像1枚の電力（推定）

### 4.1 使う値

| 項目 | 値 |
|---|---|
| 電力（標準） | **1.1 Wh／枚** |
| 幅（参考表示） | 0.2〜4.5 Wh／枚 |
| CO2 | 1.1 Wh × (0.03 g ÷ 0.24 Wh) ＝ 約0.14 g |
| 水 | 1.1 Wh × (0.26 mL ÷ 0.24 Wh) ＝ 約1.2 mL |

画像を作った質問は、**質問の0.24 Wh ＋ 画像1.1 Wh×枚数** で数えます。

### 4.2 計算のしかた

```
画像1枚 ＝ ML.ENERGYの画像生成の中央値（GPUだけ） × Googleの論文の補正係数
        ＝ 0.45 Wh × 2.4
        ≒ 1.1 Wh
```

1. **ML.ENERGYの測定値（GPUだけ）**
   ML.ENERGY Leaderboard v3.0（ミシガン大学ほか、NeurIPS 2025 Datasets & Benchmarks採択）の公開データです。実際のサービスに近い設定のデータセンター用GPUで、1024×1024の画像を作ったときの1枚あたりの電力です。それぞれのモデルについて、いちばん省電力な設定の値を使います。

   | モデル | ステップ数 | B200 | H100 |
   |---|---|---|---|
   | SANA 1.5 1.6B | 20 | 0.094 Wh | 0.114 Wh |
   | PixArt-Σ | 20 | 0.168 Wh | 0.192 Wh |
   | SANA 1.5 4.8B | 20 | 0.262 Wh | 0.323 Wh |
   | Stable Diffusion 3.5 Medium | 28 | **0.450 Wh** | 0.433 Wh |
   | Stable Diffusion 3.5 Large | 28 | 0.978 Wh | 1.143 Wh |
   | Hunyuan-DiT 1.2 | 50 | 1.225 Wh | 1.401 Wh |
   | FLUX.1 Dev | 50 | 1.855 Wh | 2.098 Wh |
   | **中央値** | | **0.45 Wh** | 0.43 Wh |

   新しいほうのGPU（B200）の中央値0.45 Whを使います。

2. **補正係数 2.4（Googleの論文から）**
   ベンチマークの値はGPUの電力だけなので、そのままでは質問の0.24 Whと比べられません。Googleの論文は、同じ質問の電力を2通りの範囲で出しています。
   - チップだけを数える狭い範囲（論文の「Existing Approach」）: 0.10 Wh
   - 冷却まで含めた範囲: 0.24 Wh

   この比 0.24 ÷ 0.10 ＝ **2.4倍** をかけて、質問と同じ範囲にそろえます。論文自身も、狭い範囲の値はベンチマーク研究と比べられる値だと書いています。

3. **幅 0.2〜4.5 Wh**
   いちばん軽いモデル（0.094 Wh）と、いちばん重いモデル（1.855 Wh）に2.4をかけた値です。

### 4.3 ほかの研究との比べ合わせ（参考）

| 研究 | 1枚あたり | 条件 |
|---|---|---|
| Luccioni et al. (FAccT 2024) | 平均 約2.9 Wh | A100、2023年ごろのモデル |
| Iyengar et al.「Energy Scaling Laws for Diffusion Models」(FAccT 2026) | 0.051〜3.58 Wh | A100など、解像度・ステップ数で変わる。GPUだけ |
| 「The hidden cost of an image」（Elsevierの論文誌） | 0.086〜4.08 Wh | RTX 4090、17モデル |

1.1 Whは、これらの研究の幅の中ほどに入ります。

### 4.4 この推定の弱点（必ず読んでください）

- **Gemini（Nano Banana）の画像生成の電力は、どこにも公開されていません。** Googleの2026年の環境報告書も、テキストの0.24 Whを繰り返しただけです。
- 測定に使ったモデルは、どれも拡散モデルです。Geminiの画像生成は、トークンを順番に作る方式なので、仕組みが違います。
- 測定した機械はNVIDIAのGPUです。GoogleのTPUではありません。
- 補正係数2.4は、テキストの質問で出た比率です。画像でも同じ比率になるかは確かめられていません（**仮定**）。
- 解像度（1K・2K・4K）や、モデル（Flash・Pro）の違いは見分けていません。すべて1枚1.1 Whとして数えます。
- 画像の編集、動画の生成、Deep Researchなどは、それぞれ別の値を持っていません（質問1回として数えます）。

**Googleが画像生成の公式の値を公開したら、その値に差し替えます。**

## 5. 家の電気への置きかえ

| 項目 | 前提 | 根拠 |
|---|---|---|
| 電気代 | 1 kWh 31円（設定で変更可） | 公益社団法人 全国家庭電気製品公正取引協議会の目安単価 |
| エアコン | 500 W | 6〜8畳の暖房の目安 |
| 照明 | 8 W | LED電球1個 |
| スマホの充電 | 15 Wh | スマホの電池1回分の目安 |

## 6. ランキング

- 順位は、**質問と画像を合わせた消費電力（Wh）** で決めます。期間は7日・30日・累計から選べます。
- サーバーに送るのは、ニックネーム、質問の回数、画像の枚数だけです。
- 1人が1日に記録できるのは、質問500回・画像200枚までです。

### 6.1 サーバーのAPI（`apps-script/Code.gs`）

| 関数 | 内容 |
|---|---|
| `register(nick, code)` | 参加。合言葉は任意 |
| `getState(id, token)` | 自分の記録とランキングを返す |
| `record(id, token, kind)` | `kind` が `'img'` なら画像1枚、それ以外は質問1回を記録 |
| `rename(id, token, nick)` | ニックネームの変更 |
| `leave(id, token)` | 記録を消して抜ける |

`getState` の `rank` の各行: `w`/`m`/`t` ＝ 7日・30日・累計の質問の回数、`wi`/`mi`/`ti` ＝ 同じ期間の画像の枚数。Whへの換算は拡張機能が行います（値を変えるときにサーバーを直さなくてよいように）。

2.2.1以前の拡張機能は `kind` を送らないので、質問として記録されます。

## 7. 値を変えるとき

- 値は `extension/common.js` の `GM` にまとめてあります（`wh`、`co2`、`water`、`img.wh`、`img.low`、`img.high`）。
- 変えるときは、この仕様書の表と根拠、`popup.html` の「計算のしかたと注意」、`README.md` も同じように直してください。
- 根拠のない値は入れないでください。出典（論文・公式発表）をPull Requestに書いてください。

## 8. 出典

- Elsworth, C. et al. (2025). *Measuring the environmental impact of delivering AI at Google Scale.* Google. https://arxiv.org/abs/2508.15734
- Chung, J.-W. et al. (2025). *The ML.ENERGY Benchmark: Toward Automated Inference Energy Measurement and Optimization.* NeurIPS 2025 Datasets and Benchmarks. https://arxiv.org/abs/2505.06371
- ML.ENERGY Leaderboard v3.0 のデータ（`public/data/tasks/text-to-image.json`、2026年9月時点）. https://github.com/ml-energy/leaderboard ／ https://ml.energy/leaderboard
- Chung, J.-W. et al. (2026). *Where Do the Joules Go? Diagnosing Inference Energy Consumption.* https://arxiv.org/abs/2601.22076
- Luccioni, A. S., Jernite, Y., Strubell, E. (2024). *Power Hungry Processing: Watts Driving the Cost of AI Deployment?* ACM FAccT 2024. https://arxiv.org/abs/2311.16863
- Iyengar, A. et al. (2026). *Energy Scaling Laws for Diffusion Models: Quantifying Compute in Image Generation.* https://arxiv.org/abs/2511.17031
- *The hidden cost of an image: Quantifying the energy consumption of Artificial Intelligence image generation.* https://www.sciencedirect.com/science/article/pii/S0952197626026242
