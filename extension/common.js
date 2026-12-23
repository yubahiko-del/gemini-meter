// 文章の根拠: Elsworth et al. (Google, 2025) 表2。Geminiアプリのテキスト質問1回あたりの中央値（Google実測）
// 画像の根拠: ML.ENERGY Leaderboard v3.0 の画像生成（1024×1024、B200、7モデル）の中央値 0.45 Wh（GPUのみ）に、
//   Google論文の「チップだけ 0.10 Wh → 全体 0.24 Wh」の比 2.4 をかけた推定値。Gemini自体の実測値ではない。
//   CO2と水は文章と同じ比率（Whあたり）と仮定。詳しくは docs/SPEC.md
var GM = {
  wh: 0.24, co2: 0.03, water: 0.26,
  img: { wh: 1.1, low: 0.2, high: 4.5 },
  api: 'https://script.google.com/macros/s/AKfycbyOkJlWK38_y4-VEzndgFDyyqXlStvHOI5yqixAD5JZ5Vmdc2dKjvI5aW6cAWfCr-4/exec',
  day(n = 0) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); },
  fmt(v, d = 2) { return v.toLocaleString('ja-JP', { minimumFractionDigits: d, maximumFractionDigits: d }); },
  // 質問q回・画像i枚の消費電力(Wh)
  whOf(q, i = 0) { return q * GM.wh + i * GM.img.wh; },
  // 今日の { q: 質問の回数, i: 画像の枚数 }。参加中はサーバーの記録＋未送信分、参加前はこのブラウザの記録
  today(o) {
    const s = o.me && o.state, t = GM.day();
    if (!s) return { q: (o.days || {})[t] || 0, i: (o.imgs || {})[t] || 0 };
    const x = s.days.find(d => d.d === t);
    return { q: (x ? x.c : 0) + (o.pending || 0), i: (x ? x.i || 0 : 0) + (o.pendingImg || 0) };
  }
};
