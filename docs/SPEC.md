# Gemini電力メーター 仕様書（電力の値の根拠と注意）

対象: 拡張機能 2.11.0 ／ iPhone用 userscript 2.10.7 ／ 推定式 e1
最終更新: 2026年12月23日

> **注意**
> このアプリが表示する消費電力・倍率・電気代は、すべて**推定値**です。実際にGeminiが使った電力を測っているわけではありません。
> とくに**画像生成の値は、Geminiの実測値ではありません**。Googleは画像生成の電力をまだ公開していないので、一般的な画像生成AIの測定値から推定しています（[3. 画像1枚の電力](#3-画像1枚の電力推定)）。
> モデル同士の大小を比べたり、自分の使い方を振り返ったりする目安として使ってください。正確な環境負荷の報告には使えません。

この文書は「電力の値をどう決めたか」と「何に気をつけるか」をまとめたものです。推定式の細部（係数・テスト）は [design-phase2-claude.md](design-phase2-claude.md)、根拠の一覧は [evidence-visualization.md](evidence-visualization.md) にあります。

---

## 1. 推定のしかた（全体）

- 質問1回ごとに、モデル（Lite／Flash／Pro）、思考レベル、質問と回答の文字数から、消費電力を推定します（推定式 `e1`、`extension/estimator.js`）。
- 値は「代表値」と「幅（少なめ〜多め）」で持ちます。
- **合計 ＝ 質問の電力 ＋ 画像の電力**です。いちばん大きく出す数字、平均の倍率、ランキングは、この合計を使います。
- 画面には「質問 ○ Wh ＋ 画像 ○ Wh ＝ 合計 ○ Wh」の内訳も出します。参加者全員の直近7日の一覧でも、同じ内訳が全員に見えます。
- 動画は1本の推定値が約940 Whと桁違いに大きいので、合計に入れず別枠（`h`）で出します。
- 最初から「くわしい推定」がオンで、端末の中で文字数を数えます（2026年12月23日に、同意画面を出さない形に変更）。設定でオフにすると、モデルと回数だけの粗い推定になります。どちらの場合も、本文は保存も送信もしません。

## 2. 基準になる値（Googleの実測）

| 項目 | 値 | 根拠 |
|---|---|---|
| 軽い質問1回 | **0.24 Wh** | Elsworth et al. (Google, 2025) 表2 |
| CO2 | 0.03 g | 同上（マーケット基準） |
| 水 | 0.26 mL | 同上 |

- Geminiアプリのテキスト質問の**中央値**です（2025年5月時点）。Google自身が本番のサーバーで測った値です。
- AIのチップだけでなく、CPU・メモリ、待機中のサーバー、データセンターの冷却などまで含めた値です。
- バッジの倍率（「軽い質問の何倍か」）は、この0.24 Whを1倍としています。

## 3. 画像1枚の電力（推定）

### 3.1 使う値（2026年12月23日に変更）

| | 代表値 | 少なめ | 多め |
|---|---|---|---|
| 画像1枚 | **1.1 Wh**（1,100 mWh） | 0.2 Wh | 4.5 Wh |
| 変更前 | 2.9 Wh | 1.0 Wh | 6.0 Wh |

`extension/estimator.js` と `userscript/gemini-meter.user.js` の `img` の値です。

### 3.2 計算のしかた

```
画像1枚 ＝ ML.ENERGYの画像生成の中央値（GPUだけ） × Googleの論文の補正係数
        ＝ 0.45 Wh × 2.4
        ≒ 1.1 Wh
```

1. **ML.ENERGYの測定値（GPUだけ）**
   ML.ENERGY Leaderboard v3.0（ミシガン大学ほか。ベンチマーク論文は NeurIPS 2025 Datasets & Benchmarks 採択）の公開データです。実際のサービスに近い設定のデータセンター用GPUで、1024×1024の画像を作ったときの1枚あたりの電力です。それぞれのモデルについて、いちばん省電力な設定の値を使います。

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
   ベンチマークの値はGPUの電力だけなので、そのままでは0.24 Whと比べられません。Googleの論文は、同じ質問の電力を2通りの範囲で出しています。
   - チップだけを数える狭い範囲（論文の「Existing Approach」）: 0.10 Wh
   - 冷却まで含めた範囲: 0.24 Wh

   この比 0.24 ÷ 0.10 ＝ **2.4倍** をかけて、同じ範囲にそろえます。論文自身も、狭い範囲の値はベンチマーク研究と比べられる値だと書いています。

3. **幅 0.2〜4.5 Wh**
   いちばん軽いモデル（0.094 Wh）と、いちばん重いモデル（1.855 Wh）に2.4をかけた値です。

### 3.3 変更前の値（2.9 Wh）から変えた理由

- 2.9 Wh は Luccioni et al.（FAccT 2024）の平均です。古いGPU（A100）と2023年ごろのモデルで測った値で、補正もかけていません。
- ML.ENERGY は、新しいデータセンター用GPU（H100・B200）と、実際のサービスに近い設定で測っています。今のサービスに近いと考えました。

### 3.4 ほかの研究との比べ合わせ（参考）

| 研究 | 1枚あたり | 条件 |
|---|---|---|
| Luccioni et al. (FAccT 2024) | 平均 約2.9 Wh | A100、2023年ごろのモデル |
| Iyengar et al.「Energy Scaling Laws for Diffusion Models」(FAccT 2026) | 0.051〜3.58 Wh | A100など、解像度・ステップ数で変わる。GPUだけ |
| 「The hidden cost of an image」（Elsevierの論文誌） | 0.086〜4.08 Wh | RTX 4090、17モデル |

1.1 Whは、これらの研究の幅の中ほどに入ります。

### 3.5 この推定の弱点（必ず読んでください）

- **Gemini（Nano Banana）の画像生成の電力は、どこにも公開されていません。** Googleの2026年の環境報告書も、テキストの0.24 Whを繰り返しただけです。
- 測定に使ったモデルは、どれも拡散モデルです。Geminiの画像生成は、トークンを順番に作る方式なので、仕組みが違います。
- 測定した機械はNVIDIAのGPUです。GoogleのTPUではありません。
- 補正係数2.4は、テキストの質問で出た比率です。画像でも同じ比率になるかは確かめられていません（**仮定**）。
- 解像度（1K・2K・4K）やモデルの違いは、電力に反映していません。すべて1枚1.1 Whとして数えます。
- 推定式の版は `e1` のままです。2.9.6までに別枠へ入れた画像の記録は、2.10.0への更新時に端末の中で合計へ移します。

**Googleが画像生成の公式の値を公開したら、その値に差し替えます。**

## 4. 画像の見分け方

- 回答の中の生成画像（`generated-image` の中の `img`）を数えます。
- 2026年12月23日に本物のGeminiで確かめたところ、生成画像は拡大表示用のボタン `button.image-button` の中にありました。そのため、このボタンの中の画像は数え、それ以外のボタン・アイコン・アバターの中の画像は数えません（`extension/detect.js`）。
- 自分で添付した画像（質問側）は数えません。

## 5. 家の電気への置きかえ

| 項目 | 前提 | 根拠 |
|---|---|---|
| 電気代 | 1 kWh 31円 | 公益社団法人 全国家庭電気製品公正取引協議会の目安単価 |
| スマホの充電 | 15 Wh | スマホの電池1回分の目安。端末の電池が減るわけではなく、データセンター側の電力の換算 |

## 6. サーバーとの互換

- 2.3.0（12月23日に出した画像対応の版）は、画像1枚ごとに `record(id, token, 'img')` を送ります。サーバーは1枚1.1 Whとして数え、全員の一覧に出します。
- それより古い版の `record(id, token)` は、これまでどおり質問1回として数えます（一覧では1回0.24 Wh）。
- `record2` の `im` は `w` のうち画像の分（mWh）で、省略できます。`getState2` の `week` は、参加者全員のニックネームと直近7日の質問・画像の電力です。IDは返しません。

## 7. 値を変えるとき

- 画像の値は `extension/estimator.js` と `userscript/gemini-meter.user.js` の `img` にあります（単位はmWh）。2か所とも同じ値にしてください。
- テスト（`tests/estimator.test.js` の T9・T15）と、この仕様書、[design-phase2-claude.md](design-phase2-claude.md) の表も直してください。
- 根拠のない値は入れないでください。出典（論文・公式発表）をPull Requestに書いてください。

## 8. 出典

- Elsworth, C. et al. (2025). *Measuring the environmental impact of delivering AI at Google Scale.* Google. https://arxiv.org/abs/2508.15734
- Chung, J.-W. et al. (2025). *The ML.ENERGY Benchmark: Toward Automated Inference Energy Measurement and Optimization.* NeurIPS 2025 Datasets and Benchmarks. https://arxiv.org/abs/2505.06371
- ML.ENERGY Leaderboard v3.0 のデータ（`public/data/tasks/text-to-image.json`、2026年9月時点）. https://github.com/ml-energy/leaderboard ／ https://ml.energy/leaderboard
- Chung, J.-W. et al. (2026). *Where Do the Joules Go? Diagnosing Inference Energy Consumption.* https://arxiv.org/abs/2601.22076
- Luccioni, A. S., Jernite, Y., Strubell, E. (2024). *Power Hungry Processing: Watts Driving the Cost of AI Deployment?* ACM FAccT 2024. https://arxiv.org/abs/2311.16863
- Iyengar, A. et al. (2026). *Energy Scaling Laws for Diffusion Models: Quantifying Compute in Image Generation.* https://arxiv.org/abs/2511.17031
- *The hidden cost of an image: Quantifying the energy consumption of Artificial Intelligence image generation.* https://www.sciencedirect.com/science/article/pii/S0952197626026242
