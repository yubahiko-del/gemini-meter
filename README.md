# Gemini電力メーター

Geminiに質問したり画像を作ったりするたびに、消費電力の推定値を自動で記録し、電気代やエアコンの時間に置きかえて表示します。ランキングでほかの人と比べられます。

## 入れ方

1. [Code → Download ZIP](https://github.com/yubahiko-del/gemini-meter/archive/refs/heads/main.zip) でダウンロードし、展開します。
2. パソコンのChromeで `chrome://extensions` を開き、右上の「デベロッパー モード」をオンにします。
3. 「パッケージ化されていない拡張機能を読み込む」を押し、中の `extension` フォルダを選びます。
4. 拡張機能のアイコンを押し、ニックネームを入れて「ランキングに参加」を押します。

読み込んだフォルダを消すと動かなくなるので、残しておいてください。

## 記録する情報

- ランキングのサーバーに送るのは、ニックネームと、質問した回数・作った画像の枚数だけです。参加するまでは何も送りません。
- 質問や回答の文章、画像そのものは、保存も送信もしません。見るのは、画面にある質問・回答・画像の個数と、入力欄が空かどうかだけです。

## 限界

- 数えられるのは、パソコンのChromeで開いた gemini.google.com だけです。
- 質問1回を0.24 Wh、画像1枚を1.1 Whとした推定値です。長い質問や考える時間の長い回答でも同じ値で数えます。
- **画像の値はGeminiの実測値ではありません。** Googleが画像生成の電力を公開していないため、一般的な画像生成AIの測定値から推定しています。実際は1枚0.2〜4.5 Whほどの幅があります。
- 画像の解像度やモデルの違いは見分けていません。動画の生成は数えません。
- Geminiの画面が変わると、数えられなくなることがあります。気づいたらIssuesで教えてください。

## 計算の根拠

- 質問1回0.24 Wh、CO2 0.03 g、水 0.26 mL：Elsworth et al., [Measuring the environmental impact of delivering AI at Google Scale](https://arxiv.org/abs/2508.15734)（Google、2025年）表2。Geminiアプリのテキスト質問の中央値（2025年5月）です。
- 画像1枚1.1 Wh（推定）：[ML.ENERGY Leaderboard v3.0](https://ml.energy/leaderboard)（NeurIPS 2025）の画像生成7モデルの中央値0.45 Wh（GPUだけ、1024×1024、B200）に、上のGoogleの論文の補正係数2.4（チップだけ0.10 Wh → 全体0.24 Wh）をかけた値です。CO2と水は、質問と同じWhあたりの割合で計算しています。
- 電気代は1 kWh 31円、エアコンは500 W、LED電球は8 W、スマホの電池は15 Whとしています。

計算方法、根拠、仮定、限界のくわしい説明は **[仕様書（docs/SPEC.md）](docs/SPEC.md)** にあります。

## 一緒に作る

[共同開発のしかた](CONTRIBUTING.md)を見てください。不具合や案は[Issues](https://github.com/yubahiko-del/gemini-meter/issues)へどうぞ。

このアプリはGoogleの公式サービスではありません。
