// estimator.js — 純粋関数のみ。DOM・chrome・時刻・乱数に触らない。
// 推定式の版: e1（仕様書 docs/design-phase2-claude.md 第1章）
(function (g) {
  'use strict';

  const FV = 'e1';
  const MODELS = ['lite', 'flash', 'pro'];
  const THINKS = ['off', 'std', 'high', 'research'];
  // img（生成画像1枚, mWh）: ML.ENERGY Leaderboard v3.0 の画像生成7モデル中央値0.45Wh（GPUのみ, 1024², B200）×
  //   Google論文の補正2.4（チップのみ0.10Wh→全体0.24Wh）≒1.1Wh。幅は最軽/最重モデル×2.4。Gemini自体の実測ではない（docs/SPEC.md）
  const S = {
    rep: {
      c0: 40, aOut: 0.40, ratio: 25,
      k: { lite: 0.5, flash: 1, pro: 3, unk: 0.8 },
      think: { off: 0, std: 1000, high: 4000, research: 20000, unk: 0 },
      jaTok: 1.0, cpt: 4, inDef: 60, outDef: 500, fileTok: 1000, img: 1100, vid: 940000
    },
    lo: {
      c0: 20, aOut: 0.20, ratio: 25,
      k: { lite: 0.3, flash: 1, pro: 2, unk: 0.3 },
      think: { off: 0, std: 300, high: 1000, research: 5000, unk: 0 },
      jaTok: 0.7, cpt: 5, inDef: 20, outDef: 100, fileTok: 258, img: 200, vid: 94000
    },
    hi: {
      c0: 60, aOut: 0.80, ratio: 25,
      k: { lite: 0.8, flash: 1, pro: 6, unk: 6 },
      think: { off: 0, std: 3000, high: 16000, research: 100000, unk: 4000 },
      jaTok: 1.5, cpt: 3, inDef: 500, outDef: 2000, fileTok: 5000, img: 4500, vid: 940000
    }
  };
  const W_MIN = 20;
  const W_MAX = 20000;
  const MANUAL = 240;
  const Q = { MODEL: 1, THINK: 2, IN: 4, OUT: 8, MANUAL: 16 };

  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const int = (x, max) => (Number.isInteger(x) && x >= 0 ? Math.min(x, max) : 0);
  const chars = x => (
    x && Number.isInteger(x.ja) && Number.isInteger(x.other) &&
    x.ja >= 0 && x.other >= 0 && x.ja + x.other <= 2e6
  ) ? x : null;
  const tok = (c, s) => Math.ceil(c.ja * s.jaTok + c.other / s.cpt);

  function text(f, s) {
    const m = MODELS.includes(f.model) ? f.model : 'unk';
    const t = THINKS.includes(f.think) ? f.think : 'unk';
    const ic = chars(f.inChars);
    const oc = chars(f.outChars);
    const inTok = (ic ? tok(ic, s) : s.inDef) + int(f.files, 10) * s.fileTok;
    const outTok = oc ? tok(oc, s) : s.outDef;
    const raw = s.c0 + s.k[m] * ((s.aOut / s.ratio) * inTok + s.aOut * (outTok + s.think[t]));
    return clamp(Math.round(raw), W_MIN, W_MAX);
  }

  function qmask(f) {
    if (f.manual) return Q.MANUAL | Q.MODEL | Q.THINK | Q.IN | Q.OUT;
    return (MODELS.includes(f.model) ? 0 : Q.MODEL) |
           (THINKS.includes(f.think) ? 0 : Q.THINK) |
           (chars(f.inChars) ? 0 : Q.IN) |
           (chars(f.outChars) ? 0 : Q.OUT);
  }

  // f: {model, think, inChars:{ja,other}|null, outChars:{ja,other}|null, files, images, videos, manual}
  function estimate(f) {
    f = f || {};
    if (f.manual) {
      return {
        fv: FV,
        w: MANUAL,
        im: 0,
        lo: text({}, S.lo),
        hi: text({}, S.hi),
        h: 0,
        hLo: 0,
        hHi: 0,
        qm: qmask(f)
      };
    }
    const im = int(f.images, 8);
    const vd = int(f.videos, 2);
    // w は「質問＋画像」の合計、im はそのうち画像の分（2026-12-23 変更。以前は画像も h の別枠だった）。
    // 動画は1本で桁違いに大きいので、これまでどおり別枠 h に入れる
    const w = Math.min(W_MAX, text(f, S.rep) + im * S.rep.img);
    return {
      fv: FV,
      w,
      im: Math.min(w, im * S.rep.img),
      lo: text(f, S.lo) + im * S.lo.img,
      hi: text(f, S.hi) + im * S.hi.img,
      h: vd * S.rep.vid,
      hLo: vd * S.lo.vid,
      hHi: vd * S.hi.vid,
      qm: qmask(f)
    };
  }

  // 日合計（送信用・表示用）。evs は estimate() の戻り値の配列
  function sumDay(evs) {
    const r = { c: 0, w: 0, im: 0, lo: 0, hi: 0, h: 0, man: 0, qm: [0, 0, 0, 0] };
    for (const e of evs || []) {
      r.c++;
      r.w += e.w;
      r.im += e.im || 0;
      r.lo += e.lo;
      r.hi += e.hi;
      r.h += e.h;
      if (e.qm & Q.MANUAL) r.man++;
      [Q.MODEL, Q.THINK, Q.IN, Q.OUT].forEach((b, i) => {
        if (e.qm & b) r.qm[i]++;
      });
    }
    return r;
  }

  // 有効数字2桁の表示文字列（mWh → Wh）
  function sig2(mWh) {
    const wh = mWh / 1000;
    if (!(wh > 0)) return '0';
    return Number(wh.toPrecision(2)).toLocaleString('ja-JP', { maximumFractionDigits: 6 });
  }

  // 文字列から {ja, other} を数える。文字列そのものは返さず、保存もしない
  function countChars(str) {
    let ja = 0;
    let other = 0;
    for (const ch of String(str || '')) {
      if (/\s/.test(ch)) continue;
      if (/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch)) ja++;
      else other++;
    }
    return { ja, other };
  }

  g.GE = { FV, S, Q, W_MIN, W_MAX, MANUAL, estimate, sumDay, sig2, countChars };
  if (typeof module !== 'undefined' && module.exports) module.exports = g.GE;
})(typeof self !== 'undefined' ? self : globalThis);
