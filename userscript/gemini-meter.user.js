// ==UserScript==
// @name         Gemini電力メーター
// @namespace    https://gemini.google.com/
// @version      2.10.7
// @description  Geminiに質問するたびに消費電力の推定値を自動で記録します。質問の本文は保存も送信もしません。
// @match        https://gemini.google.com/*
// @run-at       document-idle
// @inject-into  content
// @noframes
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @grant        GM.xmlHttpRequest
// ==/UserScript==

(function (US) {
  'use strict';

  const CLIENT_VERSION = '2.10.7-ios';
  const STORAGE_KEY = 'gemini_power_meter_v2';
  const BASE_MWH = 241; // Flash・思考なし・入力60字・出力500字の e1 代表値（0.24Wh 基準）

  /* ========================================================================
   * 1. estimator (extension/estimator.js と同一ロジック・純粋関数)
   * ======================================================================== */
  const GE = (function () {
    const FV = 'e1';
    const MODELS = ['lite', 'flash', 'pro'];
    const THINKS = ['off', 'std', 'high', 'research'];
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

    function sig2(mWh) {
      const wh = mWh / 1000;
      if (!(wh > 0)) return '0';
      return Number(wh.toPrecision(2)).toLocaleString('ja-JP', { maximumFractionDigits: 6 });
    }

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

    return { FV, S, Q, W_MIN, W_MAX, MANUAL, estimate, sumDay, sig2, countChars };
  })();

  /* ========================================================================
   * 2. common & home (extension/common.js, extension/home.js から移植)
   * ======================================================================== */
  const GM = {
    wh: 0.24, co2: 0.03, water: 0.26,
    CV: 1,
    api: 'https://script.google.com/macros/s/AKfycbyOkJlWK38_y4-VEzndgFDyyqXlStvHOI5yqixAD5JZ5Vmdc2dKjvI5aW6cAWfCr-4/exec',
    day(n = 0) {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() - n);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    },
    jstDay(n = 0) {
      const d = new Date(Date.now() + 9 * 36e5 - n * 864e5);
      return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
    },
    fmt(v, d = 2) { return v.toLocaleString('ja-JP', { minimumFractionDigits: d, maximumFractionDigits: d }); },
    sig2Val(v) {
      if (!(v > 0)) return '0';
      return Number(v.toPrecision(2)).toLocaleString('ja-JP', { maximumFractionDigits: 6 });
    },
    // 「質問＋画像＝合計」の表示用。小数2桁にそろえ、足し算が画面の上でも必ず合うようにする
    parts(w, im) {
      const c = x => Math.round((x || 0) / 10), t = c(w), i = Math.min(t, c(im));
      const s = x => (x / 100).toLocaleString('ja-JP', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return { total: s(t), q: s(t - i), img: s(i) };
    },
    partsText(w, im) { const p = GM.parts(w, im); return `質問 ${p.q} Wh ＋ 画像 ${p.img} Wh ＝ 合計 ${p.total} Wh`; },
    // 参加者全員の直近7日。自分の行は未送信の分も入れる。合計の多い順
    everyone(o) {
      const rows = o?.state2?.week;
      if (!o?.me || !Array.isArray(rows)) return null;
      const mine = GM.weekE1(o);
      return rows.map(r => {
        let w = (r.q || 0) + (r.im || 0), im = r.im || 0;
        if (r.me && mine.w > w) { w = mine.w; im = Math.max(im, mine.im); }
        return { n: String(r.n ?? ''), me: !!r.me, w, im };
      }).sort((a, b) => b.w - a.w);
    },
    // 2.9.6 までに別枠 h へ入れた画像を合計 w に移す（動画は1本 940000 mWh なので余りが画像）。何度呼んでも同じ結果
    foldImages(map) {
      let changed = false;
      for (const k in (map || {})) {
        const d = map[k], i = d && d.h > 0 ? d.h % 940000 : 0;
        if (!i) continue;
        d.h -= i; d.w = (d.w || 0) + i; d.im = (d.im || 0) + i;
        if ('lo' in d) { d.lo += Math.round(i * 200 / 1100); d.hi += Math.round(i * 4500 / 1100); }
        changed = true;
      }
      return changed;
    },
    co2FromWh(wh) { return wh * (GM.co2 / GM.wh); },
    waterFromWh(wh) { return wh * (GM.water / GM.wh); },
    optedIn(o) { return !!(o && Number(o.cv) >= 1); },
    e1Enabled(o) { return GM.optedIn(o) && o?.state2?.cfg?.e1 !== false; },
    todayE1(o) {
      const t = GM.jstDay(0);
      const local = (o && o.ed && o.ed[t]) || { c: 0, w: 0, lo: 0, hi: 0, h: 0, man: 0, qm: [0, 0, 0, 0] };
      const sDays = o?.state2?.me?.days;
      const srv = Array.isArray(sDays) ? sDays.find(d => d.d === t) : null;
      if (!srv) {
        return {
          c: local.c || 0,
          w: local.w || 0,
          im: local.im || 0,
          lo: local.lo || 0,
          hi: local.hi || 0,
          h: local.h || 0,
          man: local.man || 0,
          qm: Array.isArray(local.qm) ? local.qm : [0, 0, 0, 0]
        };
      }
      const accToday = o?.acc?.[t];
      const outToday = o?.out?.days?.find(d => d.d === t);
      const unsentC = (accToday?.c || 0) + (outToday?.c || 0);
      const unsentW = (accToday?.w || 0) + (outToday?.w || 0);
      const unsentH = (accToday?.h || 0) + (outToday?.h || 0);
      const c = Math.max(local.c || 0, (srv.c || 0) + unsentC);
      const w = Math.max(local.w || 0, (srv.w || 0) + unsentW);
      const h = Math.max(local.h || 0, (srv.h || 0) + unsentH);
      const im = Math.min(w, Math.max(local.im || 0, (srv.im || 0) + (accToday?.im || 0) + (outToday?.im || 0)));
      return {
        c,
        w,
        im,
        lo: local.lo || 0,
        hi: local.hi || 0,
        h,
        man: local.man || 0,
        qm: Array.isArray(local.qm) ? local.qm : [0, 0, 0, 0]
      };
    },
    weekE1(o) {
      const ed = (o && o.ed) || {};
      const sDays = o?.state2?.me?.days;
      const srvMap = {};
      if (Array.isArray(sDays)) {
        for (const d of sDays) if (d && d.d) srvMap[d.d] = d;
      }
      let c = 0, w = 0, im = 0, lo = 0, hi = 0, h = 0, modelUnk = 0;
      for (let i = 0; i < 7; i++) {
        const dayKey = GM.jstDay(i);
        const d = ed[dayKey];
        const srv = srvMap[dayKey];
        const accD = o?.acc?.[dayKey];
        const outD = o?.out?.days?.find(x => x.d === dayKey);
        const unsentC = (accD?.c || 0) + (outD?.c || 0);
        const unsentW = (accD?.w || 0) + (outD?.w || 0);
        const unsentH = (accD?.h || 0) + (outD?.h || 0);
        c += Math.max(d?.c || 0, (srv?.c || 0) + unsentC);
        w += Math.max(d?.w || 0, (srv?.w || 0) + unsentW);
        im += Math.max(d?.im || 0, (srv?.im || 0) + (accD?.im || 0) + (outD?.im || 0));
        h += Math.max(d?.h || 0, (srv?.h || 0) + unsentH);
        if (d) {
          lo += d.lo || 0;
          hi += d.hi || 0;
          modelUnk += Math.max(0, (Array.isArray(d.qm) ? (d.qm[0] || 0) : 0) - (d.man || 0)); // 手動記録はモデル不明に数えない
        }
      }
      return { c, w, im, lo, hi, h, modelUnk, modelUnkRate: c > 0 ? modelUnk / c : 0 };
    },
    pendingCount(o) {
      if (!o) return 0;
      let total = o.pending || 0;
      if (o.acc && typeof o.acc === 'object') {
        for (const k in o.acc) total += (o.acc[k]?.c || 0);
      }
      if (o.out && Array.isArray(o.out.days)) {
        for (const d of o.out.days) total += (d?.c || 0);
      }
      return total;
    },
    tierFromR(r) {
      if (typeof r !== 'number' || !Number.isFinite(r)) return { tier: '-', label: '計測中' };
      if (r >= 20) return { tier: 'S', label: 'とてもスリム' };
      if (r >= 5) return { tier: 'A', label: 'スリム' };
      if (r >= -10) return { tier: 'B', label: '安定ペース' };
      return { tier: 'C', label: '基準より多め' };
    },
    today(o) {
      if (GM.e1Enabled(o)) return GM.todayE1(o).c; // v1Fallback は送信形式のみ
      const s = o?.me && o?.state, t = GM.day();
      if (!s) return (o?.days || {})[t] || 0;
      const x = Array.isArray(s.days) ? s.days.find(d => d.d === t) : null;
      return Math.max((o?.days || {})[t] || 0, (x ? x.c : 0) + (o?.pending || 0));
    },
    MIN_WEEK: 5,
    MIN_PREV: 5,
    MIN_DAYS: 30,
    MAX_RATIO: 2.5,
    localCounts(o) {
      const days = (o && o.days) || {};
      let w = 0, m = 0;
      for (let i = 0; i < 30; i++) {
        const c = days[GM.day(i)] || 0;
        if (i < 7) w += c;
        m += c;
      }
      return { w, m };
    },
    obsDays(o) {
      const days = o && o.days;
      if (!days || typeof days !== 'object') return null;
      const toDay = s => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
        return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5 : NaN;
      };
      let min = Infinity;
      for (const k in days) {
        if (!(days[k] > 0)) continue;
        const v = toDay(k);
        if (v < min) min = v;
      }
      if (!Number.isFinite(min)) return null;
      return toDay(GM.day(0)) - min + 1;
    },
    pace(w, m, obsDays) {
      const prev23 = Math.max(0, m - w);
      const base = prev23 / 23 * 7;
      const pending = reason => ({ ready: false, reason, w, m, prev23, base, improve: null, delta: null, improvePct: null, tier: '-', label: '計測中' });
      if (w < GM.MIN_WEEK) return pending('week');
      if (obsDays != null && obsDays < GM.MIN_DAYS) return pending('days');
      if (prev23 < GM.MIN_PREV || base < 1) return pending('base');
      if (w / base > GM.MAX_RATIO) return pending('ratio');
      const delta = (w - base) / base;
      const improve = (base - w) / base;
      const pct = Math.round(Math.abs(improve) * 100);
      const improvePct = pct === 0 ? 0 : (improve > 0 ? pct : -pct);
      let tier = 'C', label = '活用おおめ';
      if (improvePct >= 20) { tier = 'S'; label = 'とてもスリム'; }
      else if (improvePct >= 5) { tier = 'A'; label = 'スリム'; }
      else if (improvePct >= -10) { tier = 'B'; label = '安定ペース'; }
      return { ready: true, reason: '', w, m, prev23, base, improve, delta, improvePct, tier, label };
    },
    paceText(p) {
      if (!p.ready) return '計測中';
      const pct = p.improvePct ?? (Math.round(Math.abs(p.improve) * 100) * (p.improve < 0 ? -1 : 1));
      if (pct === 0) return '前のペース並み（±0%）';
      if (pct > 0) return `前より ${pct}% スリム`;
      return `前より +${-pct}% 多め`;
    }
  };

  const HOME = { led: 8, aircon: 500, phone: 15, yen: 31 };
  function homeOf(wh, rate) {
    const n = v => v >= 100 ? Math.round(v).toLocaleString('ja-JP') : v >= 10 ? String(Math.round(v)) : String(+v.toFixed(1));
    const time = s => s < 60 ? n(s) + '秒' : s < 3600 ? n(s / 60) + '分' : n(s / 3600) + '時間';
    const yen = wh / 1000 * (rate > 0 ? rate : HOME.yen);
    const c = wh / HOME.phone;
    return {
      yen: (yen <= 0 ? '0' : yen < 1 ? String(+yen.toPrecision(2)) : yen < 100 ? yen.toFixed(1) : Math.round(yen).toLocaleString('ja-JP')) + '円',
      led: time(wh / HOME.led * 3600),
      aircon: time(wh / HOME.aircon * 3600),
      phone: c < 1 ? n(c * 100) + '%' : n(c) + '回分'
    };
  }

  // スマホ換算を言葉で丸める（設計書§3）。ratio = Wh / 15Wh
  function phoneWords(ratio) {
    if (!(ratio > 0) || ratio < 0.1) return '1割未満';
    if (ratio < 0.35) return '4分の1ほど';
    if (ratio < 0.65) return '半分ほど';
    if (ratio < 1.3) return '1回分ほど';
    return '約' + Math.round(ratio) + '回分';
  }

  // 幅（loWh〜hiWh）で換算する。代表値は呼び出し側が別に表示する
  function homeRange(loWh, hiWh, rate) {
    const lo = Math.max(0, loWh || 0);
    const hi = Math.max(lo, hiWh || 0);
    return {
      phoneLo: phoneWords(lo / HOME.phone),
      phoneHi: phoneWords(hi / HOME.phone),
      yenLo: homeOf(lo, rate).yen,
      yenHi: homeOf(hi, rate).yen,
      wide: lo > 0 && hi / lo >= 10
    };
  }

  function multFromMwh(mWh) {
    return mWh > 0 ? mWh / BASE_MWH : 0;
  }

  function multNum(m) {
    return m >= 10 ? String(Math.round(m)) : m.toFixed(1);
  }

  // 倍率の文章表示（設計書§1）。kind: 'mode'（既定）|'unknown'（今日の平均）|'unconsented'
  function multWords(m, kind) {
    if (kind === 'unconsented') return 'タップして計測を開始';
    if (!(m > 0)) return kind === 'unknown' ? '今日の平均 —倍' : '軽い質問なみ';
    if (kind === 'unknown') return '今日の平均 ' + multNum(m) + '倍';
    if (m < 1.5) return '軽い質問なみ';
    return '軽い質問の' + multNum(m) + '倍';
  }

  function fmtMult(m) {
    if (!(m > 0)) return '—';
    return m >= 9.95 ? '×' + Math.round(m) : '×' + m.toFixed(1);
  }

  // 表示名（label）があればそのまま出す。「Deep Think」はツール選択時（via==='tool'）だけ。
  // 思考レベル表記（高・中）は「思考レベル 高」と言い、Deep Think とは呼ばない（設計書§6）
  function modeLabel(mt) {
    if (!mt) return '';
    if (mt.label) return mt.label;
    const mNames = { lite: 'Lite', flash: 'Flash', pro: 'Pro' };
    const parts = [];
    if (mNames[mt.model]) parts.push(mNames[mt.model]);
    if (mt.think === 'research') parts.push('Deep Research');
    else if (mt.think === 'high') parts.push(mt.via === 'tool' ? 'Deep Think' : '思考レベル 高');
    else if (mt.think === 'std') parts.push(mt.via === 'level' ? '思考レベル 中' : '思考');
    else if (mt.think === 'off') parts.push('高速');
    return parts.join('・');
  }

  // feat は明示的に組み立てる。表示名（label）・via を記録・送信データに混ぜない（設計書§6-3）
  function buildFeat(mt, inChars, files) {
    return { model: mt ? mt.model : 'unk', think: mt ? mt.think : 'unk', inChars: inChars ?? null, files: files || 0 };
  }

  // 生成中表示の次の値（mWh）。表示値は出力文字数からの推定 center だけから作る
  // （経過時間・乱数の項は入れない。レビュー§3.2）。center/lo が3倍未満のうちは
  // 根拠が薄いので数字を出さず null を返す。shown は center へ 0.35 ずつ追従し、減らさない。
  function nextGenValue(shown, center, lo) {
    if (!(center > 0) || !(lo > 0) || center / lo < 3) return null;
    const base = shown > 0 ? shown : lo;
    return Math.max(base, base + (center - base) * 0.35);
  }
  // 進み具合バーの位置（対数スケール）。値=lo で0、値=hi で1。
  function genBarScale(value, lo, hi) {
    if (!(value > 0) || !(lo > 0) || !(hi > lo)) return 0;
    return Math.max(0, Math.min(1, Math.log(value / lo) / Math.log(hi / lo)));
  }

  /* ========================================================================
   * 3. detect (extension/detect.js から移植)
   * ======================================================================== */
  const GM_DETECT = {
    // 現行モデル名の写像（e1係数: lite=軽量, flash=Hydrogen相当, pro=Neon/Carbon相当）
    MODEL_RULES: [
      ['lite', /lite|ライト|軽量/i],
      ['pro', /\bpro\b|プロ|neon|ネオン|carbon|カーボン|argon/i],
      ['flash', /flash|fast|高速|hydrogen|ハイドロゲン/i]
    ],
    // 周辺テキスト（extra）で使ってよいのはツール名だけ。一般ボタンの「思考」等に引っ張られない
    THINK_RULES: [
      ['research', /deep\s*research|リサーチ/i],
      ['high', /deep\s*think/i]
    ],
    // ラベル内だけの思考キーワード
    LABEL_THINK_RULES: [
      ['high', /じっくり/],
      ['std', /thinking|思考|標準/i]
    ],
    // 思考レベル表記。ラベル内のみ。「Neon高」「Neon（高）」も読むが、
    // 直後が日本語文字なら単独トークンでない（「高速」の高・「中文」の中）とみなす。
    // 「低 / Low」は思考なし(off)ではなく unk（代表0・上限に思考分を含む。監査20261219 指摘3）
    LEVEL_RULES: [
      ['high', /(^|[^\u3040-\u9fff])高($|[^\u3040-\u9fff])|extra\s*high|xhigh|\bhigh\b/i],
      ['std', /(^|[^\u3040-\u9fff])中($|[^\u3040-\u9fff])|\bmedium\b/i],
      ['unk', /(^|[^\u3040-\u9fff])低($|[^\u3040-\u9fff])|\blow\b/i]
    ],
    MODEL_SELECTORS: [
      '[data-test-id="bard-mode-menu-button"]',
      'bard-mode-switcher button',
      '.logo-pill-btn',
      '[data-test-id="model-selector"]',
      '.model-picker-button',
      'button[aria-label*="モデル"]',
      'button[aria-label*="Model"]'
    ],
    TOOL_SELECTORS: [
      '[data-test-id="toolbox-drawer-button"][aria-pressed="true"]',
      '.selected-tool-chip',
      '.tool-chip[aria-pressed="true"]',
    ],
    STOP_SELECTORS: [
      'button[aria-label*="停止"]',
      'button[aria-label*="Stop"]',
      '[data-test-id="stop-button"]',
      '.stop-icon',
      'mat-icon[data-mat-icon-name="stop"]'
    ],
    THOUGHT_SELECTORS: [
      'model-thoughts',
      '.model-thoughts',
      '[data-test-id*="thought"]',
      '[aria-label*="思考"]',
      '[aria-label*="Thinking"]'
    ],
    RESPONSE_TEXT_SELECTORS: [
      'message-content',
      '.model-response-text',
      '.markdown'
    ],
    FILE_SELECTORS: 'uploader-file-preview, .file-preview-container, [data-test-id="file-preview"], .attachment-preview',
    IMAGE_SELECTORS: 'generated-image img, .generated-image img, [data-test-id*="generated-image"] img',
    VIDEO_SELECTORS: 'generated-video video, .generated-video video, [data-test-id*="generated-video"] video',

    parseModelAndThink(labelText, extraText) {
      const label = String(labelText || '');
      const extra = String(extraText || '');
      let model = 'unk';
      for (const [m, re] of GM_DETECT.MODEL_RULES) {
        if (re.test(label)) { model = m; break; }
      }
      // 1) ツール名（Deep Research / Deep Think）は周辺テキストからも拾う
      let think = 'unk';
      let via = 'default';
      for (const [t, re] of GM_DETECT.THINK_RULES) {
        if (re.test(label + ' ' + extra)) { think = t; via = 'tool'; break; }
      }
      // 2) ラベルのレベル表記（高・中・低 / High・Medium・Low）を周辺テキストより優先
      let explicitLevel = false;
      if (think === 'unk') {
        for (const [t, re] of GM_DETECT.LEVEL_RULES) {
          if (re.test(label)) { think = t; explicitLevel = true; via = 'level'; break; }
        }
      }
      // 3) ラベル内の思考キーワード
      if (think === 'unk' && !explicitLevel) {
        for (const [t, re] of GM_DETECT.LABEL_THINK_RULES) {
          if (re.test(label)) { think = t; via = 'keyword'; break; }
        }
      }
      // 明示レベル（低/Low=unk）にはフォールバックを適用しない
      if (!explicitLevel && think === 'unk') {
        if (model === 'flash') think = 'off';
        else if (model === 'pro') think = 'std';
      }
      // label は表示専用（空白整理して20文字まで）。記録・送信には混ぜない（buildFeat 参照）
      return { model, think, label: label.trim().replace(/\s+/g, ' ').slice(0, 20), via };
    },

    readModelAndThink(doc) {
      const d = doc || (typeof document !== 'undefined' ? document : null);
      if (!d) return { model: 'unk', think: 'unk', label: '', via: 'default' };
      let label = '';
      for (const sel of GM_DETECT.MODEL_SELECTORS) {
        const el = d.querySelector(sel);
        if (el && el.textContent && el.textContent.trim()) {
          label = el.textContent.trim().slice(0, 80);
          break;
        }
      }
      // スマホ画面フォールバック: 既知セレクタで拾えない場合、画面上部の
      // 短いボタン表示（例:「Neon 高」）からモデル名を含むものを探す
      if (GM_DETECT.parseModelAndThink(label, '').model === 'unk') {
        for (const el of d.querySelectorAll('button, [role="button"]')) {
          if (el.closest && el.closest('#gemini-power-meter')) continue;
          const t = el.textContent && el.textContent.trim();
          if (!t || t.length > 30) continue;
          const r = el.getBoundingClientRect && el.getBoundingClientRect();
          if (r && (r.top < 0 || r.top > 240)) continue;
          if (GM_DETECT.parseModelAndThink(t, '').model !== 'unk') { label = t; break; }
        }
      }
      let extra = '';
      for (const sel of GM_DETECT.TOOL_SELECTORS) {
        for (const el of d.querySelectorAll(sel)) {
          if (el.closest && el.closest('#gemini-power-meter')) continue;
          const t = el.textContent && el.textContent.trim();
          if (t && t.length <= 40) extra += ' ' + t;
        }
      }
      return GM_DETECT.parseModelAndThink(label, extra);
    },

    // 画像を作っている途中か（2026-12-23 実機確認: 生成中は image-gen-wait-time-starter や、
    // 読み込み前の generated-image / single-image、luma-veil-active が回答の中にある）。
    // 文字だけ先に出て止まって見えても、画像が出るまでは「回答が終わった」としない。
    imageGenPending(respEl) {
      if (!respEl || !respEl.querySelector) return false;
      if (respEl.querySelector('image-gen-wait-time-starter, .luma-veil-active')) return true;
      for (const el of respEl.querySelectorAll('generated-image, single-image')) {
        const imgs = el.querySelectorAll ? el.querySelectorAll('img') : [];
        if (!imgs.length) return true;
        for (const im of imgs) { if (!(im.complete && im.naturalWidth > 0)) return true; }
      }
      return false;
    },
    inspectResponse(respEl, ge) {
      const est = ge || GE;
      if (!respEl || !est) return { outChars: null, images: 0, imageDims: [], videos: 0, videoSec: null, hasThought: false };
      const hasThought = GM_DETECT.THOUGHT_SELECTORS.some(sel => !!respEl.querySelector(sel));

      let ja = 0, other = 0, foundContent = false;
      const thoughtEls = new Set(respEl.querySelectorAll(GM_DETECT.THOUGHT_SELECTORS.join(',')));
      for (const sel of GM_DETECT.RESPONSE_TEXT_SELECTORS) {
        const nodes = respEl.querySelectorAll(sel);
        if (nodes.length > 0) {
          foundContent = true;
          for (const node of nodes) {
            let insideThought = false;
            for (const th of thoughtEls) { if (th.contains && th.contains(node)) { insideThought = true; break; } }
            if (insideThought) continue;
            const c = est.countChars(node.textContent || '');
            ja += c.ja;
            other += c.other;
          }
          break;
        }
      }
      if (!foundContent) {
        const c = est.countChars(respEl.textContent || '');
        ja = c.ja;
        other = c.other;
      }

      const imgSet = new Set();
      for (const img of respEl.querySelectorAll(GM_DETECT.IMAGE_SELECTORS)) {
        // 実際のGeminiでは生成画像が button.image-button（拡大表示用）の中にあるので、それ以外のボタンだけ除く（2026-12-23 実機確認）
        if (img.closest && img.closest('button:not(.image-button), .avatar, [class*="icon"]')) continue;
        imgSet.add(img);
      }
      const imageDims = [];
      for (const img of imgSet) {
        imageDims.push({ w: img.naturalWidth || img.clientWidth || 0, h: img.naturalHeight || img.clientHeight || 0 });
      }

      const vidSet = new Set(respEl.querySelectorAll(GM_DETECT.VIDEO_SELECTORS));
      let totalSec = 0, hasSec = false;
      for (const v of vidSet) {
        if (typeof v.duration === 'number' && Number.isFinite(v.duration) && v.duration > 0) {
          totalSec += v.duration;
          hasSec = true;
        }
      }

      return {
        outChars: (ja + other > 0 || imgSet.size > 0 || vidSet.size > 0) ? { ja, other } : null,
        images: imgSet.size,
        imageDims,
        videos: vidSet.size,
        videoSec: hasSec ? Math.round(totalSec * 10) / 10 : null,
        hasThought
      };
    }
  };

  /* ========================================================================
   * 4. バッチ生成・UUID ヘルパー（Code.gs validateBatch_ 準拠）
   * ======================================================================== */
  const BACKOFF_MINS = [1, 2, 4, 8, 16, 30];
  const EV_EXPIRE_MS = 12 * 60 * 1000; // research打ち切り(600秒)より長くし done2 確定を先に受け取る（監査20261219 指摘6）
  const ACC_AGE_MS = 60 * 1000;        // モバイルではタブ寿命が短いため1分で封印可能
  const DONE_FLUSH_DELAY_MS = 10000;   // 回答完了後10秒で同期（連続送信をまとめつつ離脱前に送る）
  const ACC_COUNT_FLUSH = 20;
  const MAX_BATCH_DAYS = 3;
  const MAX_DAY_C = 100;
  const MAX_DAY_H = 2000000;

  function makeUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().toLowerCase();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  function emptyEd() { return { c: 0, w: 0, im: 0, lo: 0, hi: 0, h: 0, man: 0, qm: [0, 0, 0, 0] }; }
  function emptyAcc(now) { return { c: 0, w: 0, im: 0, h: 0, man: 0, qm: [0, 0, 0, 0], firstAt: now }; }

  function addEstToBucket(b, est) {
    b.c += 1;
    b.w += est.w;
    b.im = (b.im || 0) + (est.im || 0);
    if ('lo' in b) { b.lo += est.lo; b.hi += est.hi; }
    b.h += est.h;
    if (est.qm & GE.Q.MANUAL) b.man += 1;
    if (!Array.isArray(b.qm) || b.qm.length !== 4) b.qm = [0, 0, 0, 0];
    [GE.Q.MODEL, GE.Q.THINK, GE.Q.IN, GE.Q.OUT].forEach((bit, i) => {
      if (est.qm & bit) b.qm[i] += 1;
    });
  }

  function applyDeltaToBucket(b, oldEst, newEst) {
    b.w = Math.max(0, (b.w || 0) + (newEst.w - oldEst.w));
    b.im = Math.max(0, (b.im || 0) + ((newEst.im || 0) - (oldEst.im || 0)));
    if ('lo' in b) {
      b.lo = Math.max(0, (b.lo || 0) + (newEst.lo - oldEst.lo));
      b.hi = Math.max(0, (b.hi || 0) + (newEst.hi - oldEst.hi));
    }
    b.h = Math.max(0, (b.h || 0) + (newEst.h - oldEst.h));
    if (!Array.isArray(b.qm) || b.qm.length !== 4) b.qm = [0, 0, 0, 0];
    [GE.Q.MODEL, GE.Q.THINK, GE.Q.IN, GE.Q.OUT].forEach((bit, i) => {
      const dBit = ((newEst.qm & bit) ? 1 : 0) - ((oldEst.qm & bit) ? 1 : 0);
      b.qm[i] = Math.max(0, b.qm[i] + dBit);
    });
  }

  function backupEst() {
    const base = GE.estimate({});
    return { ...base, w: GE.MANUAL, qm: GE.Q.MODEL | GE.Q.THINK | GE.Q.IN | GE.Q.OUT };
  }

  function accReadyToSeal(acc, ev, now, force) {
    const openDays = new Set();
    for (const eid in (ev || {})) {
      if (ev[eid]?.d) openDays.add(ev[eid].d);
    }
    let count = 0;
    let oldest = Infinity;
    let sealableDays = 0;
    for (const d in (acc || {})) {
      if (openDays.has(d)) continue;
      const x = acc[d];
      if (!x || !(x.c > 0 || x.h > 0)) continue;
      sealableDays++;
      count += x.c;
      if ((x.firstAt || 0) < oldest) oldest = x.firstAt || 0;
    }
    if (sealableDays === 0) return false;
    if (force) return true;
    if (count >= ACC_COUNT_FLUSH) return true;
    if (now - oldest >= ACC_AGE_MS) return true;
    return false;
  }

  function buildSealedBatch(accIn, ev, cv, now, force) {
    const acc = {};
    for (const k in (accIn || {})) {
      if (accIn[k]) acc[k] = { ...accIn[k], qm: Array.isArray(accIn[k].qm) ? [...accIn[k].qm] : [0, 0, 0, 0] };
    }
    if (!accReadyToSeal(acc, ev, now, force)) return null;

    const openDays = new Set();
    for (const eid in (ev || {})) if (ev[eid]?.d) openDays.add(ev[eid].d);

    const dates = Object.keys(acc).sort();
    const batchDays = [];
    for (const d of dates) {
      if (batchDays.length >= MAX_BATCH_DAYS) break;
      if (openDays.has(d)) continue;
      const cur = acc[d];
      if (!cur || !(cur.c > 0 || cur.h > 0)) { delete acc[d]; continue; }
      const takeC = Math.min(MAX_DAY_C, Math.floor(cur.c));
      const takeW = Math.min(takeC * GE.W_MAX, Math.max(0, Math.round(cur.w || 0)));
      const takeIm = Math.min(takeW, Math.max(0, Math.round(cur.im || 0)));
      const takeH = Math.min(MAX_DAY_H, Math.max(0, Math.round(cur.h || 0)));
      const takeMan = Math.min(takeC, Math.max(0, Math.floor(cur.man || 0)));
      const qArr = Array.isArray(cur.qm) ? cur.qm : [0, 0, 0, 0];
      const takeQm = [0, 1, 2, 3].map(i => Math.min(takeC, Math.max(0, Math.floor(qArr[i] || 0))));

      batchDays.push({ d, c: takeC, w: takeW, im: takeIm, h: takeH, man: takeMan, qm: takeQm });

      const remC = cur.c - takeC;
      const remH = Math.max(0, (cur.h || 0) - takeH);
      if (remC <= 0 && remH <= 0) {
        delete acc[d];
      } else {
        acc[d] = {
          c: Math.max(0, remC),
          w: remC > 0 ? Math.max(0, (cur.w || 0) - takeW) : 0, // c=0 の繰り越しは h のみ（w は c 上限に収まらない）
          im: remC > 0 ? Math.max(0, (cur.im || 0) - takeIm) : 0,
          h: Math.max(0, (cur.h || 0) - takeH),
          man: Math.max(0, (cur.man || 0) - takeMan),
          qm: [0, 1, 2, 3].map(i => Math.max(0, (qArr[i] || 0) - takeQm[i])),
          firstAt: cur.firstAt || now
        };
      }
    }
    if (batchDays.length === 0) return null;

    const out = {
      bid: makeUuid(),
      fv: GE.FV,
      cv: Number.isInteger(cv) && cv >= 1 ? cv : GM.CV,
      client: CLIENT_VERSION,
      days: batchDays
    };
    return { out, acc };
  }

  // 同意ゲート: 同意（cv>=1）か明示的な辞退（cvPrompted>=1）の判断までは
  // 検知・文字数カウント・記録・送信を行わない（バッジと同意画面の表示のみ可）。
  function consentDecided(o) {
    return !!(o && (Number(o.cv) >= 1 || Number(o.cvPrompted) >= 1));
  }

  // 送信手段の選択: GM.xmlHttpRequest が使える環境ではそれを第一選択とし、
  // 使えない場合のみ fetch にフォールバックする（失敗時の再送はしない）。
  function pickTransport(us) {
    return (us && typeof us.xmlHttpRequest === 'function') ? 'gm-xhr' : 'fetch';
  }

  // Node テスト環境用エクスポート（DOMがない場合はここで終了）
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    globalThis.__GM_USERSCRIPT__ = {
      GE, GM, HOME, homeOf, phoneWords, homeRange, GM_DETECT,
      BASE_MWH, multFromMwh, fmtMult, multWords, multNum, modeLabel, buildFeat, nextGenValue, genBarScale,
      makeUuid, addEstToBucket, applyDeltaToBucket, backupEst,
      accReadyToSeal, buildSealedBatch, consentDecided, pickTransport
    };
    return;
  }

  /* ========================================================================
   * 5. ブラウザ実行部（重複起動防止）
   * ======================================================================== */
  if (window.__gemMeter) return;
  window.__gemMeter = true;

  /* ---- 永続化層 ----
   * 認証情報（me）と同意（cv / cvPrompted）は Userscripts の GM 保存領域
   * （ページのスクリプトから読めず、ITP の7日削除も受けにくい）に置く。
   * 作業データ（集計・キュー等）のみ localStorage に置く。
   * GM API が使えない環境では localStorage にフォールバックして動作を止めない。
   * GM API は非同期のため、起動時に secureCache へ読み込んでから同期的に使う。 */
  const SECURE_KEYS = ['me', 'cv', 'cvPrompted'];
  const gmStore = (US && typeof US.getValue === 'function' && typeof US.setValue === 'function') ? US : null;
  let secureCache = {};
  let secureLoaded = !gmStore; // GM がなければ最初から LS フォールバックで確定
  let memStore = {};
  const listeners = new Set();

  function readLS() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...memStore };
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        memStore = parsed;
        return { ...parsed };
      }
      return {};
    } catch {
      return { ...memStore };
    }
  }

  function readAll() {
    const ls = readLS();
    if (gmStore) {
      // GM モードでは認証情報・同意は secureCache が正本。LS 側の残骸は無視する
      for (const k of SECURE_KEYS) delete ls[k];
      return { ...ls, ...secureCache };
    }
    return ls;
  }

  function writeLS(next) {
    const lsPart = { ...next };
    if (gmStore) for (const k of SECURE_KEYS) delete lsPart[k];
    memStore = lsPart;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lsPart));
    } catch {
      // プライベートブラウズや容量上限時はメモリ上で継続
    }
  }

  function persistSecure(key, value) {
    if (!gmStore) return;
    try {
      const r = value === undefined
        ? (typeof US.deleteValue === 'function' ? US.deleteValue(key) : US.setValue(key, null))
        : US.setValue(key, value);
      if (r && typeof r.catch === 'function') r.catch(e => console.error('[Gemini電力メーター] GM保存失敗', e));
    } catch (e) {
      console.error('[Gemini電力メーター] GM保存失敗', e);
    }
  }

  function writeAll(next) {
    if (gmStore) {
      for (const k of SECURE_KEYS) {
        if (k in next && JSON.stringify(next[k] ?? null) !== JSON.stringify(secureCache[k] ?? null)) {
          if (next[k] === undefined || next[k] === null) delete secureCache[k];
          else secureCache[k] = next[k];
          persistSecure(k, secureCache[k]);
        }
      }
    }
    writeLS(next);
    const merged = readAll();
    for (const fn of listeners) {
      try { fn(merged); } catch {}
    }
  }

  const db = {
    get(keys) {
      const all = readAll();
      if (keys == null) return all;
      if (typeof keys === 'string') return { [keys]: all[keys] };
      const res = {};
      for (const k of keys) res[k] = all[k];
      return res;
    },
    set(patch) {
      const all = readAll();
      const next = { ...all, ...patch };
      writeAll(next);
      return next;
    },
    remove(keys) {
      const all = readAll();
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) delete all[k];
      if (gmStore) {
        for (const k of list) {
          if (SECURE_KEYS.includes(k)) {
            delete secureCache[k];
            persistSecure(k, undefined);
          }
        }
      }
      writeAll(all);
      return all;
    }
  };

  // 起動時: GM から認証情報・同意を読み込み、旧版が localStorage に残した
  // me / cv / cvPrompted があれば GM へ移行して LS 側を消す。
  async function loadSecure() {
    if (!gmStore) return;
    try {
      const ls = readLS();
      let lsDirty = false;
      for (const k of SECURE_KEYS) {
        let v;
        try { v = await US.getValue(k, undefined); } catch { v = undefined; }
        if (v !== undefined && v !== null) {
          secureCache[k] = v;
        } else if (ls[k] !== undefined && ls[k] !== null) {
          secureCache[k] = ls[k];
          persistSecure(k, ls[k]);
        }
        if (k in ls) { delete ls[k]; lsDirty = true; }
      }
      if (lsDirty) writeLS(ls);
    } catch (e) {
      console.error('[Gemini電力メーター] GM読み込み失敗', e);
    } finally {
      secureLoaded = true;
    }
  }

  let qChain = Promise.resolve();
  const lock = fn => {
    const r = qChain.then(fn);
    qChain = r.catch(e => console.error('[Gemini電力メーター]', e));
    return r;
  };

  /* ---- GAS サーバー通信 ----
   * 第一選択は GM.xmlHttpRequest（ページの CSP / CORS を受けない）。
   * 使えない環境でのみ fetch にフォールバックする。no-cors は使わない
   * （応答が読めず冪等確認ができないため）。失敗時に別手段で再送はしない
   * （v1 record は冪等でないため二重計上を避ける）。
   * Content-Type は text/plain でプリフライトを回避する。 */
  function gmXhrPost(body) {
    return new Promise((resolve, reject) => {
      try {
        US.xmlHttpRequest({
          method: 'POST',
          url: GM.api,
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          data: body,
          timeout: 30000,
          onload: r => {
            try { resolve(JSON.parse(r.responseText)); }
            catch { reject(Error('サーバーにつながりませんでした。通信を確認してください。')); }
          },
          onerror: () => reject(Error('サーバーにつながりませんでした。通信を確認してください。')),
          ontimeout: () => reject(Error('サーバーにつながりませんでした。通信を確認してください。'))
        });
      } catch {
        reject(Error('サーバーにつながりませんでした。通信を確認してください。'));
      }
    });
  }

  async function api(f, ...a) {
    const body = JSON.stringify({ f, a });
    let j;
    if (pickTransport(US) === 'gm-xhr') {
      j = await gmXhrPost(body);
    } else {
      const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const tid = ac ? setTimeout(() => ac.abort(), 30000) : 0;
      try {
        const r = await fetch(GM.api, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body,
          credentials: 'omit',
          signal: ac ? ac.signal : undefined
        });
        j = await r.json();
      } catch {
        throw Error('サーバーにつながりませんでした。通信を確認してください。');
      } finally {
        if (tid) clearTimeout(tid);
      }
    }
    if (j.error) throw Error(String(j.error).replace(/^Error:\s*/, ''));
    return j.ok;
  }

  /* ---- v1 記録・送信 ---- */
  const addV1 = (n, how) => lock(() => {
    const { days = {}, pending = 0, me } = db.get(['days', 'pending', 'me']);
    const t = GM.day();
    const old = GM.day(40);
    days[t] = (days[t] || 0) + n;
    for (const k in days) if (k < old) delete days[k];
    db.set({ days, pending: me ? pending + n : 0, last: Date.now(), how });
  });

  let sendingV1 = false;
  async function flushV1() {
    if (!consentDecided(db.get(['cv', 'cvPrompted']))) return; // 同意判断前は送信しない
    if (sendingV1) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    sendingV1 = true;
    try {
      for (;;) {
        const { me, pending = 0 } = db.get(['me', 'pending']);
        if (!me || pending < 1) break;
        const state = await api('record', me.id, me.token);
        await lock(() => {
          const x = db.get(['me', 'pending']);
          if (x.me?.id === me.id) {
            db.set({ state, pending: Math.max(0, (x.pending || 0) - 1), error: '', synced: Date.now() });
          }
        });
      }
    } catch (e) {
      await handleFail(e);
    } finally {
      sendingV1 = false;
    }
  }

  async function handleFail(e) {
    const m = e.message;
    if (m === 'AUTH') {
      await lock(() => {
        db.remove(['me', 'state', 'state2', 'pending', 'acc', 'out', 'badOut', 'backoff']);
        db.set({ error: '連携コードが無効になりました。PC拡張から引き継ぎコードを再入力してください。' });
      });
    } else if (/上限/.test(m)) {
      await lock(() => db.set({ pending: 0, error: m }));
    } else {
      await lock(() => db.set({ error: m }));
    }
  }

  /* ---- v2 (e1) 記録・冪等バッチ送信・v1フォールバック ---- */
  let doneFlushTimer = 0;
  function schedulePromptFlush(delayMs = DONE_FLUSH_DELAY_MS) {
    clearTimeout(doneFlushTimer);
    doneFlushTimer = setTimeout(() => {
      doneFlushTimer = 0;
      const o = db.get(['me', 'cv', 'state2', 'v1Fallback', 'ev']);
      if (!o.me || !GM.e1Enabled(o) || o.v1Fallback) return;
      if (o.ev && Object.keys(o.ev).length > 0) return;
      flush2(true);
    }, delayMs);
  }

  async function handleAsk2(m) {
    let shouldTrigger = false;
    let scheduleQuick = false;
    let fallbackV1 = false;
    let sendV1 = false;
    await lock(() => {
      const o = db.get(['cv', 'state2', 'me', 'ev', 'ed', 'acc', 'v1Fallback', 'days', 'pending']);
      if (!GM.e1Enabled(o)) {
        fallbackV1 = true;
        return;
      }
      // v1Fallback でもローカル e1 集計（ed/ev）は続け、送信だけ回数（pending）に回す
      sendV1 = !!(o.me && o.v1Fallback);
      const now = Date.now();
      const d = GM.jstDay(0);
      const old = GM.jstDay(40);
      const ev = o.ev || {};
      const ed = o.ed || {};
      const acc = o.acc || {};
      const f = m.f || {};
      const isManual = !!(f.manual || m.how === 'manual');
      const isBackup = !!(f.backup || m.how === 'backup');

      let est;
      if (isManual) {
        est = GE.estimate({ manual: true });
      } else if (isBackup) {
        est = backupEst();
      } else {
        const provF = {
          model: f.model,
          think: f.think,
          inChars: f.inChars ?? null,
          outChars: null,
          files: f.files || 0,
          images: 0,
          videos: 0
        };
        est = GE.estimate(provF);
        const eid = m.eid || makeUuid();
        ev[eid] = { d, f: provF, est, t: now };
      }

      if (!ed[d]) ed[d] = emptyEd();
      addEstToBucket(ed[d], est);
      for (const k in ed) if (k < old) delete ed[k];

      const days = o.days || {};
      let pending = o.pending || 0;
      if (o.me && !sendV1) {
        if (!acc[d]) acc[d] = emptyAcc(now);
        addEstToBucket(acc[d], est);
        let accCount = 0;
        for (const k in acc) accCount += (acc[k]?.c || 0);
        if (accCount >= ACC_COUNT_FLUSH || isManual) shouldTrigger = true;
        else if (isBackup) scheduleQuick = true;
      } else if (sendV1) {
        const t = GM.day(), oldDay = GM.day(40);
        days[t] = (days[t] || 0) + 1;
        for (const k in days) if (k < oldDay) delete days[k];
        pending += 1;
      }

      db.set({ ev, ed, acc, days, pending, last: now, how: m.how || (isManual ? 'manual' : 'send') });
    });

    if (fallbackV1) {
      await addV1(1, m.how || 'send');
      await flushV1();
      return;
    }
    if (sendV1) await flushV1();
    else if (shouldTrigger) flush2(true);
    else if (scheduleQuick) schedulePromptFlush(5000);
  }

  async function handleDone2(m) {
    let shouldSchedule = false;
    await lock(() => {
      const o = db.get(['cv', 'state2', 'v1Fallback', 'ev', 'ed', 'acc', 'me']);
      if (!GM.e1Enabled(o)) return; // v1Fallback 中もローカル確定（ed/lastDone）は続ける
      const ev = o.ev || {};
      const entry = m.eid && ev[m.eid];
      if (!entry) return;

      const ed = o.ed || {};
      const acc = o.acc || {};
      const fin = m.f || {};
      const finalF = {
        ...entry.f,
        think: (fin.think && (entry.f.think === 'unk' || entry.f.think === 'off')) ? fin.think : entry.f.think,
        outChars: fin.outChars ?? null,
        images: fin.images || 0,
        videos: fin.videos || 0
      };
      const finalEst = GE.estimate(finalF);
      if (fin.partial) finalEst.qm |= GE.Q.OUT;

      if (!ed[entry.d]) ed[entry.d] = emptyEd();
      applyDeltaToBucket(ed[entry.d], entry.est, finalEst);
      if (o.me && acc[entry.d] && acc[entry.d].c > 0) {
        applyDeltaToBucket(acc[entry.d], entry.est, finalEst);
      }

      delete ev[m.eid];
      // UI の確定ポップ・増分チップ用。合計差分の逆算は同時生成で混ざるため個別に保存する
      db.set({ ev, ed, acc, last: Date.now(), lastDone: { eid: m.eid, w: finalEst.w, partial: !!fin.partial, t: Date.now() } });
      if (o.me && Object.keys(ev).length === 0) shouldSchedule = true;
    });
    if (shouldSchedule) schedulePromptFlush(DONE_FLUSH_DELAY_MS);
  }

  async function expireEv(now = Date.now()) {
    await lock(() => {
      const { ev } = db.get('ev');
      if (!ev || typeof ev !== 'object') return;
      let changed = false;
      for (const eid in ev) {
        if (now - (ev[eid]?.t || 0) >= EV_EXPIRE_MS) {
          delete ev[eid];
          changed = true;
        }
      }
      if (changed) db.set({ ev });
    });
  }

  async function seal(force = false, now = Date.now()) {
    let sealed = false;
    await lock(() => {
      const o = db.get(['me', 'cv', 'state2', 'ev', 'acc', 'out', 'v1Fallback']);
      if (!o.me || !GM.e1Enabled(o) || o.v1Fallback) return;
      if (o.out) { sealed = true; return; }
      const res = buildSealedBatch(o.acc || {}, o.ev || {}, o.cv || GM.CV, now, force);
      if (!res) return;
      db.set({ out: res.out, acc: res.acc });
      sealed = true;
    });
    return sealed;
  }

  // v1 へ戻す前に out を同じ bid で1回だけ再送して確認する（監査20261219 指摘7）。
  // 成功/dup なら記録済みとして消す。確認できない場合は二重計上を避け badOut に隔離し v1 に回さない。
  async function reconcileOut() {
    const snap = db.get(['me', 'out']);
    if (!snap.me || !snap.out) return;
    const batch = snap.out;
    try {
      const state2 = await api('record2', snap.me.id, snap.me.token, batch);
      await lock(() => {
        const x = db.get(['me', 'out']);
        if (x.me?.id === snap.me.id && x.out?.bid === batch.bid) {
          db.set({ state2, out: null, synced: Date.now() });
        }
      });
    } catch (e) {
      await lock(() => {
        const x = db.get(['me', 'out']);
        if (x.me?.id === snap.me.id && x.out?.bid === batch.bid) {
          db.set({
            out: null,
            badOut: { at: Date.now(), error: 'v1移行前に記録済みか確認できず隔離: ' + e.message, batch }
          });
        }
      });
    }
  }

  async function moveE1ToPending(extra = {}, opts = {}) {
    if (!opts.outUnrecorded) await reconcileOut();
    await lock(() => {
      const o = db.get(['pending', 'acc', 'out', 'state2']);
      let moved = 0;
      if (opts.outUnrecorded && o.out && Array.isArray(o.out.days)) {
        for (const d of o.out.days) moved += Math.max(0, Math.floor(d.c || 0));
      }
      if (o.acc && typeof o.acc === 'object') {
        for (const k in o.acc) moved += Math.max(0, Math.floor(o.acc[k]?.c || 0));
      }
      const patch = typeof extra === 'function' ? extra(o, moved) : extra;
      db.set({
        pending: (o.pending || 0) + moved,
        // ev は残す: 生成中のローカル確定（done2）を v1 移行で捨てない
        acc: {},
        out: null,
        backoff: { tries: 0, nextAt: 0 },
        ...patch
      });
    });
  }

  async function fallbackToV1Server() {
    const { state2 } = db.get('state2');
    await moveE1ToPending({ v1Fallback: true, error: '' }, { outUnrecorded: state2?.srv !== 'v2' });
    await flushV1();
  }

  let sending2 = false;
  async function flush2(force = false) {
    if (!consentDecided(db.get(['cv', 'cvPrompted']))) return; // 同意判断前は送信しない
    if (sending2) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    sending2 = true;
    try {
      await expireEv();
      const o0 = db.get(['me', 'cv', 'state2', 'pending', 'out', 'acc', 'backoff', 'v1Fallback']);
      if (!o0.me) return;
      if (!GM.e1Enabled(o0) || o0.v1Fallback) {
        await flushV1();
        return;
      }
      if (o0.pending > 0) {
        await flushV1();
      }

      for (let rounds = 0; rounds < 5; rounds++) {
        const cur = db.get(['me', 'cv', 'state2', 'out', 'acc', 'backoff', 'v1Fallback']);
        if (!cur.me || !GM.e1Enabled(cur) || cur.v1Fallback) break;
        if (cur.out && !force && (cur.backoff?.nextAt || 0) > Date.now()) break;
        if (!cur.out) {
          const didSeal = await seal(force);
          if (!didSeal) break;
        }
        const snap = db.get(['me', 'out']);
        if (!snap.me || !snap.out) break;
        const batch = snap.out;

        try {
          const state2 = await api('record2', snap.me.id, snap.me.token, batch);
          await lock(() => {
            const x = db.get(['me', 'out']);
            if (x.me?.id === snap.me.id && x.out?.bid === batch.bid) {
              db.set({
                state2,
                out: null,
                backoff: { tries: 0, nextAt: 0 },
                v1Fallback: false,
                error: state2?.late > 0 ? `日付が範囲外のため ${state2.late} 件分は記録されませんでした。端末の時計を確認してください。` : '',
                synced: Date.now()
              });
            }
          });
          if (state2?.cfg?.e1 === false) {
            await moveE1ToPending({ v1Fallback: true, error: '' });
            await flushV1();
            break;
          }
          if (!force) break;
        } catch (e) {
          const msg = e.message;
          if (msg === 'AUTH') {
            await handleFail(e);
            break;
          }
          if (msg === 'E1_OFF') {
            let st2 = null;
            try { st2 = await api('getState2', snap.me.id, snap.me.token); } catch {}
            await moveE1ToPending(o => ({
              state2: (st2 && st2.cfg && st2.cfg.e1 === false)
                ? st2
                : { ...(st2 || o.state2 || { srv: 'v2' }), cfg: { ...(st2?.cfg || o.state2?.cfg || {}), e1: false } },
              v1Fallback: true,
              error: ''
            }));
            await flushV1();
            break;
          }
          if (/不正なリクエスト/.test(msg)) {
            let probe = 'unknown';
            let st2 = null;
            try {
              st2 = await api('getState2', snap.me.id, snap.me.token);
              probe = 'v2';
            } catch (e2) {
              if (e2.message === 'AUTH') {
                await handleFail(e2);
                break;
              }
              if (/不正なリクエスト/.test(e2.message)) probe = 'v1';
            }
            if (probe === 'v1') {
              await fallbackToV1Server();
              break;
            }
            if (probe === 'v2') {
              if (st2?.cfg?.e1 === false) {
                await moveE1ToPending({ state2: st2, v1Fallback: true, error: '' });
                await flushV1();
                break;
              }
              await lock(() => {
                const x = db.get(['me', 'out']);
                if (x.me?.id === snap.me.id && x.out?.bid === batch.bid) {
                  db.set({
                    ...(st2 ? { state2: st2 } : {}),
                    out: null,
                    badOut: { at: Date.now(), error: msg, batch },
                    backoff: { tries: 0, nextAt: 0 },
                    error: msg
                  });
                }
              });
              break;
            }
          }
          // 通信エラー等: out（同じ bid）を保持したまま指数バックオフ
          await lock(() => {
            const x = db.get('backoff');
            const tries = x.backoff?.tries || 0;
            const mins = BACKOFF_MINS[Math.min(tries, BACKOFF_MINS.length - 1)];
            db.set({
              backoff: { tries: tries + 1, nextAt: Date.now() + mins * 60000 },
              error: msg
            });
          });
          break;
        }
      }
    } finally {
      sending2 = false;
    }
  }

  async function refresh(manual = false) {
    if (!consentDecided(db.get(['cv', 'cvPrompted']))) return; // 同意判断前は送信しない
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const o = db.get(['me', 'pending', 'cv', 'state2', 'acc', 'out', 'v1Fallback']);
    if (!o.me) return;
    if (GM.optedIn(o)) {
      await expireEv();
      if (o.pending > 0) await flushV1();
      if (o.state2?.cfg?.e1 !== false && !o.v1Fallback && (o.out || Object.keys(o.acc || {}).length > 0)) {
        await flush2(true);
        const after = db.get(['out', 'state2']);
        if (after.state2 && !after.out && after.state2?.cfg?.e1 !== false) return;
      }
      if (!o.v1Fallback || manual) {
        try {
          const state2 = await api('getState2', o.me.id, o.me.token);
          await lock(() => {
            const x = db.get('me');
            if (x.me?.id === o.me.id) {
              db.set({ state2, v1Fallback: false, error: '', synced: Date.now() });
            }
          });
          if (state2?.cfg?.e1 !== false) return;
          await moveE1ToPending({ v1Fallback: true, error: '' });
        } catch (e) {
          if (e.message === 'AUTH') { await handleFail(e); return; }
          if (/不正なリクエスト/.test(e.message)) {
            await fallbackToV1Server();
          } else {
            await handleFail(e);
            return;
          }
        }
      }
    }
    const o1 = db.get(['me', 'pending']);
    if (!o1.me) return;
    if (o1.pending) return flushV1();
    try {
      const state = await api('getState', o1.me.id, o1.me.token);
      await lock(() => {
        const x = db.get(['me', 'pending']);
        if (x.me?.id === o1.me.id && !x.pending) db.set({ state, error: '', synced: Date.now() });
      });
    } catch (e) {
      await handleFail(e);
    }
  }

  async function linkAccount(rawCode) {
    const trimmed = String(rawCode || '').trim();
    const dotIdx = trimmed.indexOf('.');
    if (dotIdx <= 0 || dotIdx === trimmed.length - 1) {
      throw Error('引き継ぎコードは「id.token」形式で入力してください。');
    }
    const id = trimmed.slice(0, dotIdx).trim();
    const token = trimmed.slice(dotIdx + 1).trim();
    if (!/^[\w-]{36}$/.test(id) || !token) {
      throw Error('引き継ぎコードの形式が正しくありません。');
    }

    const o = db.get(['cv', 'me', 'days', 'ed', 'pending', 'acc', 'out', 'backoff', 'state2', 'v1Fallback']);
    const sameAccount = o.me?.id === id;
    const firstLink = !o.me;
    if (GM.optedIn(o)) {
      let state2 = null, state = null, isV1 = false;
      try {
        state2 = await api('getState2', id, token);
      } catch (e) {
        if (e.message === 'AUTH') throw Error('引き継ぎコードが正しくありません。');
        if (/不正なリクエスト/.test(e.message)) {
          isV1 = true;
          try { state = await api('getState', id, token); }
          catch (e2) { throw Error(e2.message === 'AUTH' ? '引き継ぎコードが正しくありません。' : e2.message); }
        } else {
          throw e;
        }
      }
      // 連携でローカル集計（ed）・同意（cv）は消さない。初回連携は今日分を送信キューへ引き継ぐ。
      const curEd = (o.ed || {})[GM.jstDay(0)];
      const acc = sameAccount ? (o.acc || {}) : {};
      if (firstLink && !isV1 && curEd && curEd.c > 0 && curEd.c <= 50) {
        acc[GM.jstDay(0)] = {
          c: curEd.c, w: curEd.w, im: curEd.im || 0, h: curEd.h || 0, man: curEd.man || 0,
          qm: Array.isArray(curEd.qm) ? [...curEd.qm] : [0, 0, 0, 0], firstAt: Date.now()
        };
      }
      await lock(() => db.set({
        me: { id, token },
        state: state || null,
        state2: state2 || null,
        v1Fallback: isV1,
        error: '',
        synced: Date.now(),
        pending: sameAccount ? (o.pending || 0)
          : firstLink && isV1 ? Math.min(50, Math.max((o.days || {})[GM.day()] || 0, curEd?.c || 0)) : 0,
        acc,
        out: sameAccount ? (o.out || null) : null,
        backoff: sameAccount ? (o.backoff || { tries: 0, nextAt: 0 }) : { tries: 0, nextAt: 0 }
      }));
      if (isV1) await flushV1(); else await flush2(true);
      return;
    }

    let state;
    try {
      state = await api('getState', id, token);
    } catch (e) {
      throw Error(e.message === 'AUTH' ? '引き継ぎコードが正しくありません。' : e.message);
    }
    await lock(() => db.set({
      me: { id, token },
      state,
      state2: sameAccount ? (o.state2 || null) : null,
      v1Fallback: sameAccount ? !!o.v1Fallback : false,
      error: '',
      synced: Date.now(),
      pending: sameAccount ? (o.pending || 0) : firstLink ? Math.min(50, (o.days || {})[GM.day()] || 0) : 0,
      acc: sameAccount ? (o.acc || {}) : {},
      out: sameAccount ? (o.out || null) : null
    }));
    await flushV1();
  }

  async function unlinkLocalAccount() {
    await lock(() => {
      db.remove(['me', 'state', 'state2', 'pending', 'synced', 'acc', 'out', 'badOut', 'backoff', 'v1Fallback']);
      db.set({ error: '' });
    });
  }

  async function setConsent(on) {
    const enable = !!on;
    if (enable) {
      const { me, pending = 0 } = db.get(['me', 'pending']);
      if (me && pending > 0) await flushV1();
      await lock(() => db.set({ cv: GM.CV, cvPrompted: GM.CV, error: '' }));
      await refresh(true);
    } else {
      await moveE1ToPending({ cv: 0, cvPrompted: GM.CV });
      await refresh(false);
    }
  }

  async function dismissConsent() {
    await lock(() => db.set({ cvPrompted: GM.CV }));
  }

  /* ========================================================================
   * 6. watchGemini (extension/detect.js の DOM 検知ロジックを移植)
   * ======================================================================== */
  function watchGemini(onAsk, opts) {
    opts = opts || {};
    const isOptedIn = typeof opts.isOptedIn === 'function' ? opts.isOptedIn : () => false;
    const onAsk2 = typeof opts.onAsk2 === 'function' ? opts.onAsk2 : null;
    const onDone2 = typeof opts.onDone2 === 'function' ? opts.onDone2 : null;
    const onDomChange = typeof opts.onDomChange === 'function' ? opts.onDomChange : null;
    const onGenStart = typeof opts.onGenStart === 'function' ? opts.onGenStart : null;
    const onGenEnd = typeof opts.onGenEnd === 'function' ? opts.onGenEnd : null;
    const onGenTick = typeof opts.onGenTick === 'function' ? opts.onGenTick : null;

    const count = s => document.querySelectorAll(s).length;
    const now = () => ({ u: count('user-query'), m: count('model-response'), path: location.pathname });
    const editor = () => document.querySelector('rich-textarea .ql-editor[contenteditable="true"], .ql-editor[contenteditable="true"]');
    const filled = () => { const e = editor(); return !!e && e.textContent.trim() !== ''; };
    const makeEid = () => makeUuid();

    function readFiles() {
      const els = [...document.querySelectorAll(GM_DETECT.FILE_SELECTORS)];
      return Math.min(10, els.filter(el => !els.some(other => other !== el && other.contains && other.contains(el))).length);
    }

    function isStopVisible() {
      for (const sel of GM_DETECT.STOP_SELECTORS) {
        for (const el of document.querySelectorAll(sel)) {
          if (el.closest && el.closest('#gemini-power-meter')) continue;
          if (el.offsetParent !== null) return true;
        }
      }
      return false;
    }

    const activeWatchers = new Set();
    const stopOutputWatchers = () => {
      for (const stopW of activeWatchers) stopW();
      activeWatchers.clear();
    };

    function startOutputWatch(eid, preM, basePath, initThink, modeFeat) {
      if (!onDone2 || !isOptedIn()) return;
      const startMs = Date.now();
      const maxMs = initThink === 'research' ? 600000 : 180000;
      const baseConvMatch = /\/(app|gem\/[^/]+)\/(\w+)/.exec(basePath);
      const baseConvId = baseConvMatch ? baseConvMatch[2] : null;
      let lastSig = '';
      let stableSec = 0;
      let lastInfo = null;
      let sawResponse = false;
      // 画像が出たことを、回答の部品や「作成中」の飾りに頼らずに見つける（2026-12-23: 画像が出ても「考え中」のまま終わらない人がいた）
      const seenImgs = new Set(document.querySelectorAll(GM_DETECT.IMAGE_SELECTORS));
      let imgCount = 0, imgStill = 0, errors = 0;
      const freshImages = () => {
        const q = document.querySelectorAll('user-query');
        const lastQ = q[q.length - 1];
        return [...document.querySelectorAll(GM_DETECT.IMAGE_SELECTORS)].filter(im => !seenImgs.has(im) &&
          (!lastQ || !lastQ.compareDocumentPosition || (lastQ.compareDocumentPosition(im) & 4)) &&
          !(im.closest && im.closest('button:not(.image-button), .avatar, [class*="icon"]')));
      };
      let genEnded = false;
      const endGenOnce = (partial, cancelled) => {
        if (genEnded) return;
        genEnded = true;
        if (onGenEnd) { try { onGenEnd(eid, { partial: !!partial, cancelled: !!cancelled }); } catch {} }
      };

      const finish = partial => {
        clearInterval(iv);
        activeWatchers.delete(stopWatch);
        if (!isOptedIn()) { endGenOnce(true, true); return; }
        const genMs = Math.max(0, Date.now() - startMs);
        const info = lastInfo || { outChars: null, images: 0, imageDims: [], videos: 0, videoSec: null, hasThought: false };
        const payload = {
          outChars: info.outChars,
          images: info.images,
          imageDims: info.imageDims,
          videos: info.videos,
          videoSec: info.videoSec,
          genMs,
          partial: !!partial
        };
        if (info.hasThought && (initThink === 'unk' || initThink === 'off')) {
          payload.think = 'std';
        }
        onDone2(eid, payload);
        endGenOnce(partial, false);
      };

      // 同意取消・監視停止の経路でも必ず onGenEnd を呼ぶ（生成中表示を残さない）
      const stopWatch = () => { clearInterval(iv); endGenOnce(true, true); };
      activeWatchers.add(stopWatch);

      const iv = setInterval(() => {
        try {
          if (!isOptedIn()) {
            clearInterval(iv);
            activeWatchers.delete(stopWatch);
            endGenOnce(true, true);
            return;
          }
          const curMatch = /\/(app|gem\/[^/]+)\/(\w+)/.exec(location.pathname);
          if (baseConvId && curMatch && curMatch[2] !== baseConvId) {
            finish(true);
            return;
          }

          const resps = document.querySelectorAll('model-response');
          const stopping = isStopVisible();
          let target = null;
          if (resps.length > preM) {
            target = resps[resps.length - 1];
            sawResponse = true;
          } else if (resps.length > 0 && (stopping || sawResponse)) {
            target = resps[resps.length - 1];
            sawResponse = true;
          }

          // 回答の部品が見つからなくても、質問のあとに新しい画像が出ていれば、それを回答とみなす
          const fresh = freshImages();
          if (!target && fresh.length) target = (fresh[0].closest && fresh[0].closest('model-response, generated-image, .generated-image')) || fresh[0].parentElement;
          if (target) {
            const info = GM_DETECT.inspectResponse(target, GE);
            info.images = Math.max(info.images, fresh.length);
            lastInfo = info;
            // 画像が出て枚数が変わらなければ、停止ボタンや「作成中」の飾りが残っていても終わりとする
            // （前の回答を見ているだけのときは数えない）
            if (info.images > 0 && info.images === imgCount && (resps.length > preM || fresh.length)) imgStill++;
            else { imgCount = info.images; imgStill = 0; }
            const empty = target.querySelectorAll ? [...target.querySelectorAll('generated-image')].some(el => !el.querySelector('img')) : false;
            if (imgCount > 0 && imgStill >= (empty ? 30 : stopping ? 15 : 6)) { finish(false); return; }
            if (onGenTick && info.outChars) {
              try { onGenTick(eid, { ja: info.outChars.ja, other: info.outChars.other }); } catch {}
            }
            const sig = `${info.outChars ? info.outChars.ja : -1}:${info.outChars ? info.outChars.other : -1}:${info.images}:${info.videos}`;
            if (sig === lastSig && (info.outChars !== null || info.images > 0 || info.videos > 0)) {
              if (!stopping) stableSec++;
              else stableSec = 0;
            } else {
              lastSig = sig;
              stableSec = 0;
            }
            if (GM_DETECT.imageGenPending(target)) stableSec = 0;   // 画像がまだ出ていない（2026-12-23）
            if (stableSec >= 3 && !stopping) {
              finish(false);
              return;
            }
          }

          // 画像を作っている途中なら、時間がかかっても最長10分までは待つ
          const limit = target && GM_DETECT.imageGenPending(target) ? Math.max(maxMs, 600000) : maxMs;
          if (Date.now() - startMs >= limit) {
            finish(true);
          }
        } catch (e) {
          // 1回の失敗で監視を止めない。続くときは、それまでに分かった分で終える
          ++errors;
          if (errors >= 5) finish(true);
        }
      }, 1000);
    }

    let g = null, weak = 0;
    let late = null; // 先に数えた質問。遅れて画面に出たとき二重に数えないための控え

    const arm = (strong, captureInput) => {
      if (!strong && g && g.strong && Date.now() - g.t < 5000) return;
      if (!strong && late && Date.now() - late.t < 60000 && count('user-query') <= late.u) return;
      clearTimeout(weak); weak = 0;
      const had = filled();
      let feat = null;
      // 文字数カウントは同意後（isOptedIn()）のみ実行。本文は保存・送信しない
      if (isOptedIn()) {
        const mt = GM_DETECT.readModelAndThink(document);
        const files = readFiles();
        let inChars = null;
        if (captureInput) {
          const e = editor();
          if (e && had) {
            inChars = GE.countChars(e.textContent || '');
          } else if (files > 0) {
            inChars = { ja: 0, other: 0 };
          }
        }
        feat = buildFeat(mt, inChars, files); // label/via を含めない
      }
      const me = g = { ...now(), strong, t: Date.now(), had, feat };
      if (strong) {
        setTimeout(() => {
          if (g === me && me.had && !filled()) hitLate();
        }, 5000);
      }
      check();
    };

    // 質問の表示を待たずに数え、回答の監視も始める（2026-12-23: 以前は0.24 Wh固定で終わり、あとから出る画像を数えもらしていた）
    const hitLate = () => {
      const u = g.u;
      hit(isOptedIn() && g.feat ? 'late' : 'backup');
      late = { u, t: Date.now() };
    };
    const hit = how => {
      const snap = g;
      g = null; clearTimeout(weak); weak = 0;
      if (isOptedIn() && onAsk2) {
        const eid = makeEid();
        const isBackup = how === 'backup';
        const f = isBackup
          ? { model: 'unk', think: 'unk', inChars: null, files: 0, backup: true }
          : (snap && snap.feat ? snap.feat : buildFeat(GM_DETECT.readModelAndThink(document), null, readFiles()));
        onAsk2(eid, how, f);
        if (!isBackup) {
          if (onGenStart) { try { onGenStart(eid, f); } catch {} }
          startOutputWatch(eid, snap ? snap.m : count('model-response'), snap ? snap.path : location.pathname, f.think, f);
        }
        return;
      }
      onAsk(how);
    };

    const waiting = n => n.u - n.m > g.u - g.m;
    function check() {
      if (onDomChange) onDomChange();
      if (!g) return;
      if (Date.now() - g.t > 8000) { g = null; clearTimeout(weak); weak = 0; return; }
      const n = now();
      if (g.strong) { if (n.u > g.u || waiting(n)) hit('send'); return; }
      const home = /\/(app|gem\/[^/]+)\/?$/.test(g.path);
      if (n.u === g.u + 1 && (n.path === g.path && g.u > 0 || home && g.u === 0)) { hit('button'); return; }
      const ok = waiting(n) && (n.path === g.path || !/\/(app|gem\/[^/]+)\/\w+/.test(g.path) && n.u <= 1);
      if (!ok) { clearTimeout(weak); weak = 0; }
      else if (!weak) weak = setTimeout(() => { weak = 0; if (g && !g.strong && waiting(now())) hit('button'); }, 800);
    }

    const key = e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && e.target.closest?.('.ql-editor') && filled()) {
        arm(true, true);
      }
    };
    const click = e => {
      if (e.composedPath?.().some(el => el?.id === 'gemini-power-meter')) return;
      const t = e.target; if (!t || !t.closest) return;
      if (t.closest('.send-button, [data-test-id="send-button-container"], button[aria-label*="送信"], button[aria-label*="Send"]')) {
        if (filled() || count(GM_DETECT.FILE_SELECTORS)) arm(true, true);
        return;
      }
      if (t.closest('[data-test-id="regenerate-option"]')) { arm(true, false); return; }
      if (t.closest('a[href], nav, [data-test-id="conversation"], mat-sidenav, side-navigation-content, .ql-editor')) {
        if (g && !g.strong) g = null;
        return;
      }
      if (t.closest('.follow-up-button, follow-up')) { arm(true, false); return; }
      arm(false, false);
    };

    addEventListener('keydown', key, true);
    addEventListener('click', click, true);
    const mo = new MutationObserver(check);
    mo.observe(document.documentElement, { childList: true, subtree: true });
    const stopAll = () => {
      removeEventListener('keydown', key, true);
      removeEventListener('click', click, true);
      mo.disconnect();
      stopOutputWatchers();
    };
    stopAll.stopOutputWatchers = stopOutputWatchers;
    return stopAll;
  }

  /* ========================================================================
   * 7. 右上ピルバッジ & 展開パネル（初回セットアップ・PC連携UI付き）
   * ======================================================================== */
  document.getElementById('gemini-power-meter')?.remove();
  const host = document.createElement('div');
  host.id = 'gemini-power-meter';
  host.style.cssText = 'position:fixed;right:max(12px,env(safe-area-inset-right));top:calc(56px + env(safe-area-inset-top));z-index:2147483000;pointer-events:none';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
<style>
  /* 白と緑の計器（実機フィードバック反映）。白基調・緑バッジ、ダークでも白基調、赤は使わない */
  :host{all:initial;
    --accent:#1F6E46;--accent-ink:#FFFFFF;--accent-sub:#DCEBE2;--accent-edge:transparent;
    --paper:#FFFFFF;--ink:#1D2A20;--sub:#55665A;
    --line:#D5DFD8;--leaf:#276A42;--leaf-soft:#E3F1E6;
    --card:#F2F7F3;--focus:#2F7D4F;--track:#E3EAE5;--fill:#2F7D4F;
    --shadow:0 4px 20px rgba(38,77,52,.13),0 1px 3px rgba(38,77,52,.07);
    /* 旧名は1リリースだけ別名として残す（レビュー§1） */
    --sun:var(--accent);--sun-edge:var(--accent);--sun-ink:var(--accent-ink);
    --amber:var(--focus);--brass:var(--accent);--gauge:var(--fill)}
  @media(prefers-color-scheme:dark){:host{
    --accent:#237A4C;--accent-sub:#DDEDE3;
    --paper:#F3F6F4;--line:#CBD6CF;
    --shadow:0 6px 24px rgba(0,0,0,.45),0 1px 3px rgba(0,0,0,.3)}}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  [hidden]{display:none!important}
  .wrap{display:flex;flex-direction:column;align-items:flex-end;gap:8px;font:13px/1.5 "Hiragino Sans","Yu Gothic UI",Meiryo,-apple-system,sans-serif;color:var(--ink)}
  .glass{background:var(--paper);-webkit-backdrop-filter:blur(16px) saturate(150%);backdrop-filter:blur(16px) saturate(150%);border:1px solid var(--line);box-shadow:var(--shadow)}
  .sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  /* バッジ2行: 上段「軽い質問の 23 倍」下段「今日 約7.3 Wh・2回」。44px・押せるのはバッジだけ */
  .badge-wrap{position:relative;display:flex}
  .badge{position:relative;overflow:hidden;pointer-events:auto;appearance:none;-webkit-appearance:none;background:var(--accent);color:var(--accent-ink);
    border:1.5px solid var(--accent-edge);border-radius:999px;min-height:44px;padding:5px 14px 5px 10px;
    box-shadow:0 2px 10px rgba(47,125,79,.16);font:inherit;cursor:pointer;touch-action:manipulation;
    display:flex;align-items:center;gap:8px;text-align:left;
    transition:transform 120ms ease-out,box-shadow 120ms ease-out}
  .badge:active{transform:scale(.97) translateY(1px);box-shadow:0 1px 6px rgba(47,125,79,.16)}
  .badge.pop{animation:gm-pop 280ms cubic-bezier(.2,.8,.2,1)}
  @keyframes gm-pop{0%{transform:scale(1);box-shadow:0 0 0 0 rgba(47,125,79,0)}50%{transform:scale(1.04);box-shadow:0 0 0 4px rgba(47,125,79,.18)}100%{transform:scale(1);box-shadow:0 0 0 0 rgba(47,125,79,0)}}
  .badge:focus-visible{outline:2px solid #FFFFFF;outline-offset:0;box-shadow:0 0 0 4px var(--accent)}
  .close:focus-visible,.btn:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .logo{width:18px;height:18px;flex-shrink:0;color:var(--leaf)}
  .badge .logo{color:var(--accent-ink)}
  .logo svg{width:100%;height:100%;display:block}
  /* 葉のアニメーション（設計2026-12-19）: 待機の浮遊・風と葉ロゴの往復・生成中の吸い込み。
     動かすのは transform と opacity だけ。葉の付け根は (5,19) なので 21% 79%。 */
  .lg{display:inline-flex;width:18px;height:18px;flex-shrink:0;position:relative}
  .lg svg{width:100%;height:100%;overflow:visible}
  .lg .lf-all{transform-box:view-box;transform-origin:21% 79%}
  /* アニメーション v3（実機フィードバック2026-12-19）: 枠の外に緑要素は置かない。
     葉は枠内のロゴだけ。風は右→左で、葉ロゴが左へ飛び出して消え、
     少し間をおいて右から風に乗って戻り定位置に収まる。transform/opacityのみ。 */
  .badge-wrap.idle .lg .lf-all{animation:gm-leaf-float 3200ms cubic-bezier(.45,0,.55,1) infinite}
  @keyframes gm-leaf-float{0%,100%{transform:translateY(0) rotate(-6deg)}50%{transform:translateY(-2.5px) rotate(6deg)}}
  .badge-wrap.sleep .lg .lf-all{animation-play-state:paused}
  .wind{position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none}
  .wind i{position:absolute;right:-44px;height:2px;width:38px;border-radius:2px;background:rgba(255,255,255,.75);opacity:0}
  .wind i:nth-child(1){top:9px}
  .wind i:nth-child(2){top:20px;width:28px}
  .wind i:nth-child(3){top:31px;width:44px}
  /* 風の筋と葉の往復はJS駆動（gustFrame、連続関数）。CSSは配置だけ */
  .badge-wrap.gust .lg{z-index:2;will-change:transform,opacity}
  .ring{position:absolute;left:50%;top:50%;width:30px;height:30px;margin:-15px;border-radius:50%;border:2px solid transparent;border-top-color:#FFE58A;border-bottom-color:rgba(255,229,138,.45);opacity:0;transform:scale(.7);transition:opacity 200ms ease-out,transform 260ms cubic-bezier(.34,1.56,.64,1);pointer-events:none}
  .badge.gen .ring{opacity:1;transform:scale(1);animation:gm-ring 900ms linear infinite}
  @keyframes gm-ring{from{transform:rotate(0)}to{transform:rotate(360deg)}}
  .spk{position:absolute;left:50%;top:50%;width:4px;height:4px;margin:-2px;border-radius:50%;background:#FFF3B8;box-shadow:0 0 4px 1px rgba(255,214,90,.8);opacity:0;pointer-events:none}
  .badge.gen .spk{animation:gm-spk 900ms cubic-bezier(.55,0,.85,.35) infinite}
  .badge.gen .spk:nth-of-type(3){animation-delay:225ms}
  .badge.gen .spk:nth-of-type(4){animation-delay:450ms}
  .badge.gen .spk:nth-of-type(5){animation-delay:675ms}
  @keyframes gm-spk{0%{opacity:0;transform:translate(var(--sx),var(--sy)) scale(1)}15%{opacity:1}85%{opacity:.9}100%{opacity:0;transform:translate(0,0) scale(.3)}}
  .lg .lf{transform-box:fill-box;transform-origin:50% 90%}
  /* 計算中は葉→豆電球: ビリビリ震えて発光が明滅し、ときどき強く光る */
  .lg .lf-all{transition:opacity 160ms ease-out}
  .badge.gen .lg .lf-all{opacity:0}
  .lg .bulb{opacity:0;transform-box:view-box;transform-origin:50% 46%;transform:scale(.7);transition:opacity 160ms ease-out,transform 260ms cubic-bezier(.34,1.56,.64,1)}
  .badge.gen .lg .bulb{opacity:1;transform:scale(1)}
  .lg .bulb-glow{fill:#FFE58A;stroke:none;opacity:0}
  .badge.gen .lg .bulb-glow{animation:gm-bulb-glow 1400ms linear infinite}
  @keyframes gm-bulb-glow{0%,100%{opacity:.16}5%{opacity:.55}9%{opacity:.2}13%{opacity:.5}18%{opacity:.22}46%{opacity:.3}50%{opacity:.58}55%{opacity:.24}82%{opacity:.34}86%{opacity:.52}91%{opacity:.2}}
  .lg .bulb-glass{fill:rgba(255,229,138,.28)}
  .lg .fil{stroke:#FFE58A;fill:none}
  .badge.gen .lg .fil{animation:gm-fil 1400ms steps(1,end) infinite}
  @keyframes gm-fil{0%{opacity:.65}5%{opacity:1}9%{opacity:.7}13%{opacity:1}18%{opacity:.72}50%{opacity:1}55%{opacity:.7}86%{opacity:1}91%,100%{opacity:.65}}
  .lg .rays{stroke:#FFE58A;opacity:.85}
  .badge.gen .lg .bulb-buzz{transform-box:view-box;transform-origin:50% 46%;animation:gm-bulb-buzz 110ms linear infinite}
  @keyframes gm-bulb-buzz{0%,100%{transform:translate(0,0) rotate(0)}25%{transform:translate(.6px,-.4px) rotate(1.6deg)}50%{transform:translate(-.5px,.3px) rotate(-1.4deg)}75%{transform:translate(.4px,.5px) rotate(1deg)}}
  .badge-wrap.done .lg{animation:gm-leaf-hop 380ms cubic-bezier(.3,0,.4,1) 1}
  @keyframes gm-leaf-hop{0%,100%{transform:translateY(0) rotate(-6deg)}45%{transform:translateY(-5px) rotate(10deg)}}
  /* 生成中はバッジ下辺の進み具合バー＋葉の吸い込み表現（設計2026-12-19 §4）。
     受付・思考中は幅30%の帯が流れ、出力中は対数位置まで伸びる確定表示になる。 */
  .gen-bar{position:absolute;left:14px;right:14px;bottom:3px;height:3px;overflow:hidden;opacity:0;pointer-events:none;transition:opacity 300ms ease-out}
  .badge.gen .gen-bar{opacity:1}
  .badge.gen-fade .gen-bar{opacity:0}
  .gen-bar i{display:block;height:100%;width:30%;background:#FFE58A;transform:translateX(-100%)}
  .badge.gen .gen-bar i{animation:gm-gen-slide 2.4s linear infinite}
  .badge.gen-slow .gen-bar i{animation-duration:3.6s}
  @keyframes gm-gen-slide{from{transform:translateX(-100%)}to{transform:translateX(333%)}}
  .badge.gen-det .gen-bar i{width:100%;transform-origin:left center;animation:none;transition:transform 250ms linear}
  .badge.gen-finish .gen-bar i{transition:transform 200ms linear}
  .gen-dots span{opacity:0;animation:gm-dots 1.2s steps(1,end) infinite}
  .gen-dots span:nth-child(2){animation-delay:.3s}
  .gen-dots span:nth-child(3){animation-delay:.6s}
  @keyframes gm-dots{0%{opacity:0}25%,100%{opacity:1}}
  .b-texts{display:flex;flex-direction:column;justify-content:center;line-height:1.25}
  .b-text{min-width:9.5em}
  .b-main{font-size:12px;white-space:nowrap}
  .b-main .num{font-size:17px;font-weight:700;color:var(--accent-ink);font-variant-numeric:tabular-nums}
  .b-sub{font-size:11px;color:var(--accent-sub);font-variant-numeric:tabular-nums;white-space:nowrap;transition:opacity 160ms ease-out}
  .gen-num{display:inline-block;min-width:4.5ch;font-variant-numeric:tabular-nums}
  .chev{font-size:10px;line-height:1;color:var(--accent-sub)}
  /* 増分チップ: 入力・タップを妨げない */
  .chip{position:absolute;top:calc(100% + 6px);right:0;z-index:2;pointer-events:none;background:var(--leaf-soft);color:var(--leaf);border:1px solid var(--line);border-radius:999px;
    padding:4px 12px;font-size:12.5px;font-weight:700;font-variant-numeric:tabular-nums;white-space:nowrap;opacity:0}
  .chip.show{animation:gm-chip 2000ms linear forwards}
  @keyframes gm-chip{0%{opacity:0;transform:translateY(4px);animation-timing-function:ease-out}9%{opacity:1;transform:translateY(0)}89%{opacity:1;transform:translateY(0);animation-timing-function:ease-in}100%{opacity:0;transform:translateY(-4px)}}
  .chip.partial{color:var(--sub)}
  /* パネル */
  .panel{pointer-events:auto;width:min(340px,calc(100vw - 24px));max-height:calc(100dvh - 124px);overflow-y:auto;border-radius:20px;transform-origin:top right}
  .panel.opening{animation:gm-in 280ms cubic-bezier(.22,1,.36,1)}
  .panel.closing{animation:gm-out 200ms ease-in forwards}
  @keyframes gm-in{from{opacity:0;transform:scale(.96) translateY(-6px)}to{opacity:1;transform:none}}
  @keyframes gm-out{to{opacity:0;transform:scale(.97) translateY(-4px)}}
  .p-head{position:sticky;top:0;z-index:1;display:flex;align-items:center;justify-content:space-between;padding:14px 16px 0}
  .p-title{font-size:12px;font-weight:700;letter-spacing:.08em;color:var(--sub);margin:0}
  .close{position:relative;appearance:none;-webkit-appearance:none;width:28px;height:28px;border:1px solid var(--line);border-radius:50%;background:var(--card);color:var(--sub);font:400 15px/1 sans-serif;cursor:pointer;display:grid;place-items:center;padding:0;touch-action:manipulation;transition:transform 120ms ease-out}
  .close::before{content:"";position:absolute;inset:-8px}
  .close:active{transform:scale(.94)}
  .p-body{padding:8px 16px 16px;display:grid;gap:14px}
  .sec{display:grid;gap:6px}
  .sec + .sec{border-top:1px solid var(--line);padding-top:12px}
  .sec-h{font-size:11.5px;font-weight:700;letter-spacing:.06em;color:var(--sub);margin:0}
  .today-line{font-size:13px;font-variant-numeric:tabular-nums}
  .today-line b{font-size:20px}
  .muted{color:var(--sub);font-size:12px;line-height:1.5}
  .warn{border:1px solid var(--line);border-radius:12px;padding:7px 10px;font-size:11.5px;line-height:1.5;color:var(--sub)}
  .err{border:1px solid var(--line);border-radius:12px;padding:7px 10px;font-size:12px;line-height:1.5}
  .okmsg{border:1px solid var(--line);border-radius:12px;padding:7px 10px;font-size:12px;line-height:1.5;color:var(--leaf)}
  .parts{font-size:13px;font-weight:600;margin-top:4px}
  .every{display:grid;gap:8px}
  .ev-top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
  .ev-top b{overflow-wrap:anywhere}
  .ev-top strong{font-size:16px;white-space:nowrap}
  .heavy{background:var(--card);border-radius:12px;padding:7px 10px;font-size:12px;font-weight:700;display:flex;justify-content:space-between;align-items:center;font-variant-numeric:tabular-nums}
  /* 今のモード見出し＋対数ゲージ */
  .mode-head{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:700;line-height:1.4}
  .mode-head .logo{color:var(--leaf)}
  .mode-head .num{font-size:19px;font-variant-numeric:tabular-nums}
  .gauge-wrap{padding:2px 2px 0}
  .gauge{position:relative;height:6px;border-radius:3px;background:var(--track);box-shadow:inset 0 0 0 1px #B9C9BE}
  .gauge-fill{position:absolute;left:0;top:0;bottom:0;width:0;border-radius:inherit;background:linear-gradient(90deg,#2F7D4F 0%,#6FB287 55%,#CDEBD6 82%,#FFFFFF 100%);box-shadow:inset 0 0 0 1px rgba(31,92,56,.35)}
  .gauge-dot{position:absolute;z-index:2;top:50%;width:12px;height:12px;border-radius:50%;background:#1F5C38;border:2px solid #FFFFFF;box-shadow:0 0 0 1.5px var(--ink),0 1px 4px rgba(0,0,0,.3);transform:translate(-50%,-50%)}
  .gauge-ticks{display:flex;justify-content:space-between;font-size:10.5px;color:var(--sub);margin-top:3px}
  /* 推定の幅バー（対数スケール） */
  .rangebar{position:relative;height:6px;border-radius:3px;background:var(--track);margin:4px 2px 0}
  .rangebar i{position:absolute;top:0;height:100%;border-radius:3px;background:var(--fill)}
  .rangebar b{position:absolute;top:50%;width:12px;height:12px;border-radius:50%;background:#1F5C38;border:2px solid #FFFFFF;box-shadow:0 0 0 1.5px var(--ink),0 1px 4px rgba(0,0,0,.3);transform:translate(-50%,-50%)}
  /* 換算: 主役はスマホ、2番手は電気代 */
  .conv{display:grid;gap:8px}
  .conv-row{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
  .conv-row .k{font-size:12px;color:var(--sub);flex-shrink:0}
  .conv-row .v{font-size:15px;font-weight:700;text-align:right;font-variant-numeric:tabular-nums}
  .conv-row .v small{display:block;font-size:11px;font-weight:400;color:var(--sub)}
  .conv-note{font-size:10.5px;color:var(--sub);line-height:1.55;margin:0}
  /* 省資源カード */
  .eco{background:var(--leaf-soft);color:var(--leaf);border-radius:14px;padding:10px 12px;font-size:12px;line-height:1.6;display:flex;gap:8px;align-items:flex-start}
  .eco .eco-icons{display:flex;gap:4px;flex-shrink:0;padding-top:2px}
  .eco .eco-icons svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
  .eco .src{opacity:.75;font-size:10.5px}
  .week-bars{display:flex;align-items:flex-end;gap:6px;height:44px;padding-top:4px}
  .wb{flex:1;display:grid;gap:3px;justify-items:center}
  .wb i{display:block;width:100%;max-width:22px;border-radius:4px 4px 2px 2px;background:var(--track);min-height:3px}
  .wb i.max{background:var(--fill)}
  .wb span{font-size:9.5px;color:var(--sub)}
  .kv{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
  .kv strong{font-size:14px;font-variant-numeric:tabular-nums}
  .tier-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .tier{display:inline-flex;align-items:center;gap:4px;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:700;background:var(--card);color:var(--sub)}
  .tier[data-t="S"],.tier[data-t="A"]{color:var(--ink)}
  .tier[data-t="S"]{box-shadow:inset 0 0 0 1px var(--fill)}
  .bar{height:6px;background:var(--card);border-radius:3px;overflow:hidden}
  .bar i{display:block;height:100%;background:linear-gradient(90deg,#2F7D4F 0%,#6FB287 55%,#CDEBD6 82%,#FFFFFF 100%);box-shadow:inset 0 0 0 1px rgba(31,92,56,.35);border-radius:3px;width:0;transition:width 400ms cubic-bezier(.22,1,.36,1)}
  details.more{border-top:1px solid var(--line);padding-top:10px}
  details.more summary{font-size:12px;font-weight:700;color:var(--sub);cursor:pointer;padding:2px 0}
  .more-body{display:grid;gap:6px;padding-top:8px}
  .join-box,.consent-box,.setup-box,.acct-box{background:var(--card);border-radius:14px;padding:12px;font-size:12px;line-height:1.6;display:grid;gap:8px}
  .setup-title{font-size:13px;font-weight:700;margin:0}
  .consent-actions,.actions{display:flex;gap:8px;flex-wrap:wrap}
  .btn{appearance:none;-webkit-appearance:none;min-height:44px;padding:6px 14px;border:1px solid var(--line);border-radius:999px;background:var(--paper);color:var(--ink);font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;touch-action:manipulation;transition:transform 120ms ease-out}
  .btn:active{transform:scale(.98)}
  .btn.pri{background:var(--leaf);color:#FFFFFF;border-color:var(--leaf)}
  .btn.sm{min-height:44px;padding:4px 12px;font-size:12px}
  .btn:disabled{opacity:.5;cursor:default}
  .link-form{display:grid;gap:8px}
  .inp{width:100%;min-height:40px;padding:8px 12px;border:1px solid var(--line);border-radius:12px;background:var(--paper);color:var(--ink);font:16px/1.3 inherit}
  .inp:focus{outline:2px solid var(--focus);outline-offset:1px}
  .opt-link{appearance:none;-webkit-appearance:none;background:none;border:none;padding:10px 0;color:var(--sub);font:inherit;font-size:12px;font-weight:700;text-decoration:underline;text-underline-offset:3px;cursor:pointer;text-align:left}
  .note{border-top:1px solid var(--line);padding-top:10px;font-size:11px;line-height:1.55;color:var(--sub);margin:0}
  @media(prefers-reduced-motion:reduce){
    .badge,.close,.btn,.bar i{transition:none}
    .badge.gen .gen-bar i,.gen-dots span{animation:none}
    .badge.gen:not(.gen-det) .gen-bar{opacity:0}
    .badge.gen-det .gen-bar i{transition:none}
    .gen-dots{display:none}
    .badge.pop{animation:none}
    .chip{transform:none;transition:opacity 120ms ease-out}
    .chip.show{animation:none;opacity:1;transform:none}
    .lg,.lg .lf-all,.lg .lf,.lg .bt,.lg .bulb,.lg .bulb-buzz,.lg .bulb-glow,.lg .fil,.ring,.spk,.wind i{animation:none!important}
    .wind{display:none}
    .lg .lf-all,.lg .bulb{transition:none}
    .spk{opacity:0}
    .ring{transition:none}
    .badge.gen .ring{opacity:1;transform:none}
    .lg .bt path{transition:none}
    .panel.opening,.panel.closing{animation:gm-fade 120ms ease-out}
    @keyframes gm-fade{from{opacity:0}to{opacity:1}}
  }
</style>
<div class="wrap">
  <div class="badge-wrap">
  <button type="button" class="badge" aria-expanded="false" aria-controls="gm-panel" aria-busy="false">
    <span class="logo lg" data-f="bLogo" aria-hidden="true"><span class="ring" aria-hidden="true"></span><span class="spk" aria-hidden="true" style="--sx:24px;--sy:-9px"></span><span class="spk" aria-hidden="true" style="--sx:26px;--sy:3px"></span><span class="spk" aria-hidden="true" style="--sx:22px;--sy:11px"></span><span class="spk" aria-hidden="true" style="--sx:18px;--sy:-13px"></span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><g class="lf-all"><g class="lf"><path d="M5 19C5 10 10 4.5 20 4c.5 10-5 15.5-14 15"/><path d="M5 19c1.5-4 4-7.5 7.5-10.5"/></g><g class="bt"><path d="M13.5 6.5 10 12h3l-1.8 4.5L15 11h-3z" fill="currentColor" stroke="none"/></g></g><g class="bulb"><g class="bulb-buzz"><circle class="bulb-glow" cx="12" cy="10" r="8.5"/><path class="bulb-glass" d="M12 3.5a6.5 6.5 0 0 1 3.9 11.7c-.6.5-.9 1.1-.9 1.8h-6c0-.7-.3-1.3-.9-1.8A6.5 6.5 0 0 1 12 3.5z"/><path class="fil" d="M9.6 14.2 10.8 9.2l1.2 2.6 1.2-2.6 1.2 5"/><path d="M9.8 19.4h4.4M10.6 21.4h2.8"/><path class="rays" d="M12 .6v1.7M4.6 3.4l1.2 1.2M19.4 3.4l-1.2 1.2M2.4 10h1.7M19.9 10h1.7"/></g></g></svg></span>
    <span class="b-texts b-text">
      <span class="b-main" data-f="bMult">軽い質問なみ</span>
      <span class="b-sub" data-f="bSub">今日 0 Wh・0回</span>
    </span>
    <span class="chev" aria-hidden="true">▾</span>
    <span class="wind" aria-hidden="true"><i></i><i></i><i></i></span><span class="gen-bar" aria-hidden="true"><i data-f="genBarFill"></i></span>
  </button>
  <div class="chip" data-f="chip" hidden aria-hidden="true"></div>
  </div>
  <div class="sr-only" data-f="live" aria-live="polite"></div>
  <section id="gm-panel" class="panel glass" aria-label="Gemini電力メーター詳細" hidden>
    <div class="p-head">
      <h2 class="p-title">電力メーター</h2>
      <button type="button" class="close" aria-label="閉じる">×</button>
    </div>
    <div class="p-body">
      <div class="err" data-f="errBox" hidden></div>
      <div class="okmsg" data-f="okBox" hidden></div>

      <div class="setup-box" data-f="consentBox" hidden>
        <p class="setup-title">初回設定：くわしい電力推定への同意</p>
        <div>推定の精度を上げるため、質問と回答の<strong>文字数</strong>（日本語とそれ以外）、モデル・思考モード、生成画像・動画の件数だけを端末内で数えます。</div>
        <div><strong>質問や回答の本文は一切保存も送信もしません。</strong>PC連携時にサーバーへ送るのは、1日ごとの回数・推定Wh合計・不明件数だけです。いつでも元に戻せます。</div>
        <div class="actions">
          <button type="button" class="btn pri" data-f="btnOptIn">同意してくわしい推定を使う</button>
          <button type="button" class="btn" data-f="btnKeepV1">同意せず回数だけで使う</button>
        </div>
      </div>

      <div class="sec">
        <p class="sec-h">今日</p>
        <div class="today-line"><b data-f="tWh">0</b> Wh<span class="muted" data-f="tCnt"></span></div>
        <div class="rangebar" data-f="rangeBar" hidden><i data-f="rangeSeg"></i><b data-f="rangeDot"></b></div>
        <span class="muted" data-f="tRange" hidden></span>
        <div class="parts" data-f="tParts" hidden></div>
        <div class="heavy" data-f="tHeavy" hidden><span>動画（別枠・合計に入れません）</span><span data-f="tHeavyVal"></span></div>
        <div class="actions">
          <button type="button" class="btn sm" data-f="btnPlus">＋1回 手動で記録</button>
        </div>
      </div>

      <div class="sec">
        <p class="sec-h">今のモード</p>
        <div class="mode-head">
          <span class="logo" data-f="pLogo" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19C5 10 10 4.5 20 4c.5 10-5 15.5-14 15"/><path d="M5 19c1.5-4 4-7.5 7.5-10.5"/><path d="M13.5 6.5 10 12h3l-1.8 4.5L15 11h-3z" fill="currentColor" stroke="none"/></svg></span>
          <span data-f="heroHead">軽い質問なみ</span>
        </div>
        <span class="muted">軽い質問 = Flash・思考なし・短い質問1回 ≒ 0.24 Wh</span>
        <div class="gauge-wrap" data-f="gaugeWrap">
          <div class="gauge"><span class="gauge-fill" data-f="gaugeFill"></span><span class="gauge-dot" data-f="gaugeDot" style="left:0%"></span></div>
          <div class="gauge-ticks"><span>軽い</span><span>×10</span><span>×100</span></div>
        </div>
        <div class="warn" data-f="modelWarn" hidden></div>
      </div>

      <div class="sec">
        <p class="sec-h">身近な換算（今日分）</p>
        <span class="muted" data-f="wideNote" hidden>幅が大きい推定です</span>
        <div class="conv">
          <div class="conv-row"><span class="k">スマホの充電</span><span class="v"><span data-f="hp"></span><small data-f="hpRange"></small></span></div>
          <div class="conv-row"><span class="k">電気代</span><span class="v" data-f="hy"></span></div>
        </div>
        <p class="conv-note">スマホ1回分 = 15 Wh（一般的なスマホ電池の容量。充電ロスは含めない）。データセンター側の推定で、端末の電池は減りません。</p>
      </div>

      <div class="eco" data-f="ecoCard">
        <span class="eco-icons" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M12 3.5c3 4.2 5.5 7.6 5.5 11a5.5 5.5 0 1 1-11 0c0-3.4 2.5-6.8 5.5-11z"/></svg>
          <svg viewBox="0 0 24 24"><path d="M5 19C5 10 10 4.5 20 4c.5 10-5 15.5-14 15"/><path d="M5 19c1.5-4 4-7.5 7.5-10.5"/></svg>
        </span>
        <span data-f="resource"></span>
      </div>

      <div class="sec">
        <p class="sec-h" data-f="weekTitle">今週の自分（直近7日）</p>
        <div class="week-bars" data-f="weekBars" aria-hidden="true"></div>
        <div class="kv"><span class="muted">回数・消費電力</span><strong data-f="myWeek"></strong></div>
        <div class="kv"><span class="muted" data-f="myPaceLabel">基準との比較</span><strong data-f="myPace"></strong></div>
        <span class="muted" data-f="myPaceNote"></span>
        <div class="tier-row">
          <span class="muted">効率ティア</span>
          <span class="tier" data-f="tier" data-t="-">計測中</span>
          <span class="muted" data-f="tierNote"></span>
        </div>
      </div>

      <div class="sec" data-f="everySec" hidden>
        <p class="sec-h">みんなの電力（直近7日）</p>
        <div class="every" data-f="everyList"></div>
      </div>
      <div class="sec" data-f="teamGoalSec" hidden>
        <div class="kv"><p class="sec-h" data-f="teamGoalTitle">チーム目標 −10%</p><strong data-f="teamGoalNow"></strong></div>
        <div class="bar"><i data-f="teamGoalBar"></i></div>
        <span class="muted" data-f="teamGoalNote"></span>
      </div>

      <details class="more">
        <summary>くわしく</summary>
        <div class="more-body">
          <span class="muted">推定のしくみ: モデル・思考モード・質問と回答の文字数から、1回ごとの消費電力を幅（少なめ〜多め）で見積もっています。代表値はその真ん中あたりの目安で、実際の消費量とは異なります。画像1枚は約1.1 Wh（幅0.2〜4.5 Wh）としています。Googleが画像生成の電力を公開していないため、一般的な画像生成AIの測定値（ML.ENERGY）からの推定で、Gemini自体の値ではありません。</span>
          <span class="muted" data-f="avgMultNote" hidden></span>
          <div class="kv"><span class="muted">エアコン換算（今日分）</span><strong data-f="ha"></strong></div>
          <div class="kv"><span class="muted">照明（LED）換算（今日分）</span><strong data-f="hl"></strong></div>
          <span class="muted" data-f="modelUnkNote" hidden></span>
        </div>
      </details>

      <div class="sec">
        <p class="sec-h">PC拡張とのアカウント連携（任意）</p>
        <div class="acct-box" data-f="linkOutBox">
          <div class="muted">PC版Chrome拡張のポップアップにある「引き継ぎコードをコピー」から <code>id.token</code> を貼り付けると、スマホ分も同じアカウントに自動合算されます。未設定でもこの端末での計測・表示は動きます。</div>
          <form class="link-form" data-f="linkForm">
            <input class="inp" type="password" data-f="linkInput" placeholder="id.token を貼り付け" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" />
            <div class="actions">
              <button type="submit" class="btn pri sm" data-f="btnLink">連携する</button>
            </div>
          </form>
        </div>
        <div class="acct-box" data-f="linkInBox" hidden>
          <div class="kv"><span class="muted">連携アカウント</span><strong data-f="acctName">連携済み</strong></div>
          <div class="muted">連携コード：••••••••（保存済み・表示しません）</div>
          <div class="muted" data-f="syncStatus"></div>
          <div class="actions">
            <button type="button" class="btn sm" data-f="btnSync">今すぐ同期</button>
            <button type="button" class="btn sm" data-f="btnUnlink">この端末の連携解除</button>
          </div>
        </div>
      </div>

      <div class="sec">
        <button type="button" class="opt-link" data-f="optInLink" hidden>くわしい推定を使う（同意画面を開く）</button>
        <button type="button" class="opt-link" data-f="optOutLink" hidden>同意を取り消して回数だけに戻す</button>
      </div>

      <p class="note" data-f="note">※推定値です。gemini.google.com（Web版）だけを数えます。文字数だけを数え、本文は保存も送信もしません。</p>
    </div>
  </section>
</div>`;
  const badge = root.querySelector('.badge');
  const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // バッジ上段: 数字だけ大きく（17px/700）、他は12px（設計書§1）
  const renderMult = (el, m, kind) => {
    if (!el) return;
    el.textContent = '';
    const add = (txt, cls) => {
      const sp = document.createElement('span');
      if (cls) sp.className = cls;
      sp.textContent = txt;
      el.append(sp);
    };
    if (kind === 'unconsented') { add('タップして計測を開始'); return; }
    if (!(m > 0)) { add(kind === 'unknown' ? '今日の平均 —倍' : '軽い質問なみ'); return; }
    if (kind === 'unknown') { add('今日の平均 '); add(multNum(m), 'num'); add(' 倍'); return; }
    if (m < 1.5) { add('軽い質問なみ'); return; }
    add('軽い質問の '); add(multNum(m), 'num'); add(' 倍');
  };
  /* モード変化時、上段の倍率を前の値から400msでカウントアップ（レビュー§5-1）。
     初回・不明・同意前・reduced-motion は即時。draw の再描画で上書きしない。 */
  let badgeMultShown = null, badgeMultKind = '', badgeMultAnim = 0, badgeMultTarget = null;
  const renderBadgeMult = (m, kind) => {
    const el = f('bMult');
    const animatable = kind === 'mode' && badgeMultKind === 'mode' &&
      badgeMultShown > 0 && m > 0 && Math.abs(m - badgeMultShown) > 0.05 && !reduced() &&
      typeof requestAnimationFrame === 'function';
    if (badgeMultAnim && badgeMultTarget === m && kind === badgeMultKind) return;
    cancelAnimationFrame(badgeMultAnim); badgeMultAnim = 0; badgeMultTarget = null;
    if (!animatable) {
      badgeMultShown = m; badgeMultKind = kind;
      renderMult(el, m, kind);
      updateBadgeLabel();
      return;
    }
    const from = badgeMultShown;
    badgeMultTarget = m;
    const t0 = performance.now();
    const step = t => {
      const pr = Math.min(1, (t - t0) / 400);
      const eased = 1 - Math.pow(1 - pr, 4); // cubic-bezier(.16,1,.3,1) 相当
      const v = from + (m - from) * eased;
      badgeMultShown = v;
      renderMult(el, v, kind);
      if (pr < 1) badgeMultAnim = requestAnimationFrame(step);
      else { badgeMultAnim = 0; badgeMultTarget = null; badgeMultShown = m; renderMult(el, m, kind); updateBadgeLabel(); }
    };
    badgeMultAnim = requestAnimationFrame(step);
  };
  // 対数ゲージ位置: ×1 左端・×10 中央・×100 右端
  const gaugePos = m => Math.max(0, Math.min(1, Math.log10(Math.max(1, m || 1)) / 2));
  // 幅バー位置: 0.1〜100 Wh の対数スケール
  const rangePos = wh => Math.max(0, Math.min(1, (Math.log10(Math.max(0.1, wh || 0.1)) + 1) / 3));
  const drawWeekBars = values => {
    const wrap = f('weekBars');
    if (!wrap || typeof wrap.replaceChildren !== 'function') return;
    const max = Math.max(...values, 0);
    const days = ['日','月','火','水','木','金','土'];
    wrap.replaceChildren(...values.map((v, i) => {
      const d = new Date(); d.setDate(d.getDate() - (6 - i));
      const col = document.createElement('div'); col.className = 'wb';
      const bar = document.createElement('i');
      bar.style.height = (max > 0 ? Math.max(3, Math.round(v / max * 30)) : 3) + 'px';
      if (v === max && max > 0) bar.className = 'max';
      const lab = document.createElement('span'); lab.textContent = days[d.getDay()];
      col.append(bar, lab);
      return col;
    }));
  };
  const drawResource = tWh => {
    const el = f('resource');
    if (!el || typeof el.append !== 'function') return;
    const water = GM.waterFromWh(tWh), co2 = GM.co2FromWh(tWh);
    el.innerHTML = '';
    const span = document.createElement('span');
    span.textContent = `冷却水 約${water < 1 ? water.toFixed(2) : water.toFixed(1)} mL ・ CO2 約${co2 < 1 ? co2.toFixed(2) : co2.toFixed(1)} g `;
    const src = document.createElement('span');
    src.className = 'src';
    src.textContent = '（0.24Whあたり水0.26mL・CO2 0.03g、Elsworth et al. 2025）';
    el.append(span, src);
  };
  const chev = root.querySelector('.chev');
  const panel = root.querySelector('#gm-panel');
  const closeBtn = root.querySelector('.close');
  const f = k => root.querySelector(`[data-f="${k}"]`);

  let o = readAll();
  let open = false;
  let showConsent = false;
  let okMsg = '';
  let okTimer = 0;
  let unlinkArmAt = 0;
  let lastMode = { model: 'unk', think: 'unk', label: '', via: 'default' };

  /* ---- 生成中表示（レビュー§3「目盛りが進むメーター」） ----
     表示値は出力文字数からの推定だけから作る（経過時間・乱数なし）。
     center/lo が3倍未満のうちは数字を出さず「計算中／考え中 N秒」。
     エフェクトはバッジ下辺の進み具合バー1本。更新4Hz、60秒超と
     reduced-motion は1Hz、document.hidden の間は止める。 */
  const gen = {
    active: new Map(), // eid -> {feat, lo, hi, center, hasOut, ending, partial, fallbackTimer}
    timer: 0, startedAt: 0, shown: 0, displayed: false, lo: 0, hi: 0, center: 0, hasOut: false,
    normalSub: '', prevTodayMwh: 0, todayCount: 0,
    seenLastDone: 0, chipSum: 0, chipCount: 0, chipPartial: false,
    chipHideTimer: 0, chipRemoveTimer: 0, countAnim: 0, countDelayTimer: 0, finishTimer: 0,
    consumed: new Set()
  };
  /* ---- 待機の浮遊と風（設計2026-12-19 §2 §3 §5） ----
     .idle は入力が5秒静まったら付け、最後の入力から10分で外して完全に止める。
     ガストは決め打ちの間隔列を回し（乱数なし）、1ページ最大40回。葉ロゴが左へ飛び出し右から戻る。 */
  /* 風アニメーション v4（JS駆動・連続関数）: キーフレーム刻みをやめ、位置・回転・
     不透明度をすべて連続関数で計算する。飛び出しは冪関数の加速、間はエルミート補間
     （両端の速度を一致させる）、戻りは減衰バネ（ω=3.2, ζ=0.8、行き過ぎ約-3.2px）＋
     正弦波の上下揺れ。区間の継ぎ目で速度が跳ばない。全体4.75秒。 */
  const GUST_DUR = 4.75; // 秒: 飛び出し1.25 + 間0.6 + 戻り2.9
  const gustSmooth = u => { u = Math.min(1, Math.max(0, u)); return u * u * u * (u * (u * 6 - 15) + 10); };
  const gustHermite = (u, p0, m0, p1, m1, T) => {
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * T * m0
      + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * T * m1;
  };
  const gustFrame = t => {
    const wind = [0, 0.12, 0.24].map(d => {
      const streak = (start, dur) => {
        const p = (t - start) / dur;
        if (p <= 0 || p >= 1) return null;
        const s = Math.sin(Math.PI * p);
        return { x: 14 - 322 * gustSmooth(p), o: 0.5 * Math.pow(s, 1.5), sx: 0.35 + 0.65 * Math.sqrt(s) };
      };
      return streak(d, 1.5) || streak(1.85 + d, 1.9) || { x: 14, o: 0, sx: 0.35 };
    });
    if (t < 1.25) { // 風で左へ: 速度が連続的に増える加速＋回転の加速
      const u = t / 1.25;
      return {
        x: 3.5 * Math.pow(Math.sin(Math.PI * Math.min(u / 0.4, 1)), 2) * (1 - u) * (1 - u) - 126 * Math.pow(u, 2.7),
        y: -22 * Math.pow(u, 2.2) + 6 * Math.sin(3 * Math.PI * u) * u * u * (1 - u) * (1 - u),
        rot: -135 * Math.pow(u, 1.8),
        o: Math.max(0, 1 - gustSmooth((u - 0.5) / 0.5)), wind
      };
    }
    if (t < 1.85) { // 間: 枠外（不透明度0）で右側へ回り込む。両端の速度を一致させる
      const u = (t - 1.25) / 0.6;
      return {
        x: gustHermite(u, -126, -272, 212, 0, 0.6),
        y: gustHermite(u, -22, -39, -14, 0, 0.6),
        rot: gustHermite(u, -135, -194, 38, 0, 0.6),
        o: 0, wind
      };
    }
    const s = t - 1.85; // 右から戻る: 減衰バネ＋正弦波の揺れ、末尾0.5秒で定位置へ収束
    if (s >= 2.9) return { x: 0, y: 0, rot: 0, o: 1, wind };
    const w = 3.2, z = 0.8, wd = w * Math.sqrt(1 - z * z);
    const tail = 1 - gustSmooth((s - 2.4) / 0.5);
    return {
      x: Math.exp(-z * w * s) * (212 * Math.cos(wd * s) + (z * w * 212 / wd) * Math.sin(wd * s)) * tail,
      y: -14 * Math.exp(-0.85 * s) * (Math.cos(3.4 * s) + 0.25 * Math.sin(3.4 * s)) * tail,
      rot: 38 * Math.exp(-1.5 * s) * (Math.cos(2.4 * s) + 0.625 * Math.sin(2.4 * s)) * tail,
      o: Math.min(1, gustSmooth(s / 0.6)), wind
    };
  };
  const badgeWrap = root.querySelector('.badge-wrap');
  const GUST_GAPS = [45, 70, 55, 90, 60, 75]; // 秒
  const GUST_FIRST = 20e3, GUST_MAX_PER_PAGE = 40;
  let gustTimer = 0, gustIdx = 0, gustCount = 0, gustRaf = 0;
  const lgEl = root.querySelector('.badge .lg');
  const windEls = typeof root.querySelectorAll === 'function' ? [...root.querySelectorAll('.wind i')] : [];
  let idleTimer = 0, lastInputT = Date.now(), lastScrollT = 0, lastActivityT = Date.now();
  const setIdle = () => {
    badgeWrap.classList.toggle('sleep', Date.now() - lastActivityT > 1800e3);
    badgeWrap.classList.toggle('idle',
      gen.active.size === 0 && !badge.classList.contains('gen') &&
      !document.hidden && !reduced());
  };
  const armIdleTimer = () => {
    clearTimeout(idleTimer);
    const remain = lastActivityT + 1800e3 - Date.now();
    if (remain > 0) idleTimer = setTimeout(() => { idleTimer = 0; setIdle(); }, remain);
  };
  const wake = () => {
    lastActivityT = Date.now();
    if (badgeWrap.classList.contains('sleep')) { badgeWrap.classList.remove('sleep'); setIdle(); }
    if (!idleTimer) armIdleTimer();
  };
  const noteActivity = () => { lastInputT = Date.now(); wake(); };
  document.addEventListener('input', noteActivity, { passive: true });
  document.addEventListener('keydown', noteActivity, { passive: true });
  document.addEventListener('pointerdown', noteActivity, { passive: true });
  document.addEventListener('pointermove', wake, { passive: true });
  document.addEventListener('scroll', () => { lastScrollT = Date.now(); wake(); },
    { capture: true, passive: true });
  const canGust = () =>
    !reduced() && !document.hidden && gen.active.size === 0 &&
    !badge.classList.contains('gen') && !badgeWrap.classList.contains('gust') &&
    !open && f('chip').hidden && !badgeWrap.classList.contains('sleep') &&
    !badge.matches(':hover,:focus-within') &&
    Date.now() - lastInputT > 4e3 && Date.now() - lastScrollT > 1.5e3 &&
    gustCount < GUST_MAX_PER_PAGE;
  const scheduleGust = ms => {
    clearTimeout(gustTimer);
    if (document.hidden) return; // 裏に回ったら予約しない（復帰時に再予約）
    gustTimer = setTimeout(runGust, ms);
  };
  const applyGustFrame = fr => {
    if (lgEl) {
      lgEl.style.transform = `translate(${fr.x.toFixed(2)}px,${fr.y.toFixed(2)}px) rotate(${fr.rot.toFixed(2)}deg)`;
      lgEl.style.opacity = fr.o.toFixed(3);
    }
    windEls.forEach((el, i) => {
      const w = fr.wind[i];
      if (!w) return;
      el.style.transform = `translateX(${w.x.toFixed(1)}px) scaleX(${w.sx.toFixed(3)})`;
      el.style.opacity = w.o.toFixed(3);
    });
  };
  const stopGust = () => {
    if (gustRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(gustRaf);
    gustRaf = 0;
    badgeWrap.classList.remove('gust');
    if (lgEl) { lgEl.style.transform = ''; lgEl.style.opacity = ''; }
    windEls.forEach(el => { el.style.transform = ''; el.style.opacity = ''; });
  };
  const runGust = () => {
    if (!canGust()) { scheduleGust(8e3); return; }
    gustCount++;
    badgeWrap.classList.add('gust');
    // アニメーション中だけrAFを回し、終わったら止める（電池配慮）
    if (typeof requestAnimationFrame === 'function' && typeof performance !== 'undefined') {
      const t0 = performance.now();
      const step = now => {
        const t = (now - t0) / 1000;
        if (t >= GUST_DUR || document.hidden) { stopGust(); return; }
        applyGustFrame(gustFrame(t));
        gustRaf = requestAnimationFrame(step);
      };
      gustRaf = requestAnimationFrame(step);
    } else {
      stopGust();
    }
    scheduleGust(GUST_GAPS[gustIdx++ % GUST_GAPS.length] * 1000);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      badgeWrap.classList.remove('idle');
      clearTimeout(gustTimer); clearTimeout(idleTimer); idleTimer = 0;
      stopGust();
    } else {
      wake();
      setIdle();
      scheduleGust(20e3);
    }
  });
  setIdle();
  armIdleTimer();
  scheduleGust(GUST_FIRST);
  const genToday = () => {
    if (GM.e1Enabled(o)) {
      const td = GM.todayE1(o);
      return { w: td.w, c: td.c };
    }
    const n = GM.today(o);
    return { w: n * 240, c: n };
  };
  // バッジの読み上げは表示文言そのもの（aria-label で上書きしない。描画ごとに更新）
  const updateBadgeLabel = () => {
    const main = f('bMult').textContent.trim();
    const sub = f('bSub').textContent.trim();
    badge.setAttribute('aria-label', `電力メーター。${main}。${sub}`);
  };
  const setNormalSub = (wMwh, c) => {
    gen.todayCount = c;
    gen.normalSub = `今日 約${wMwh > 0 ? GE.sig2(wMwh) : '0'} Wh・${c}回`;
    if (gen.active.size === 0 && !gen.finishTimer) {
      f('bSub').dataset.phase = '';
      f('bSub').textContent = gen.normalSub;
    }
    updateBadgeLabel();
  };
  const genRange = () => {
    let lo = 0, hi = 0, center = 0, hasOut = false;
    for (const e of gen.active.values()) {
      lo += e.lo; hi += e.hi; center += e.center || 0; hasOut = hasOut || !!e.hasOut;
    }
    gen.lo = lo; gen.hi = Math.max(hi, lo); gen.center = center; gen.hasOut = hasOut;
  };
  const setGenClass = on => { badge.classList.toggle('gen', !!on); badgeWrap.classList.toggle('gen', !!on); };
  const setGenBar = (det, scale) => {
    badge.classList.toggle('gen-det', !!det);
    if (det) f('genBarFill').style.transform = `scaleX(${scale})`;
    else f('genBarFill').style.transform = '';
  };
  const renderGenSub = () => {
    const el = f('bSub');
    const elapsed = Date.now() - gen.startedAt;
    const sec = Math.floor(elapsed / 1000);
    const showNum = gen.displayed || (gen.hasOut && gen.lo > 0 && gen.center / gen.lo >= 3);
    const phase = showNum ? 'out' : (reduced() ? 'calc' : (elapsed > 3000 ? 'think' : 'wait'));
    badge.classList.toggle('gen-slow', !showNum && elapsed > 12000);
    badge.classList.toggle('gen-warm', phase === 'think'); // 文言のためだけ。演出は gen の間ずっと（v2 §4）
    if (showNum) setGenBar(true, genBarScale(gen.shown, gen.lo, gen.hi));
    else setGenBar(false, 0);
    if (el.dataset.phase !== phase) {
      el.dataset.phase = phase;
      el.textContent = '';
      const add = (txt, cls) => {
        const sp = document.createElement('span');
        if (cls) sp.className = cls;
        sp.textContent = txt;
        el.append(sp);
        return sp;
      };
      if (phase === 'out') {
        add('この質問 約');
        add(GE.sig2(gen.shown), 'gen-num').setAttribute('aria-hidden', 'true');
        add(' Wh');
      } else if (phase === 'think') {
        add('考え中 ');
        add(String(sec), 'gen-sec');
        add('秒');
      } else if (phase === 'calc') {
        add('計算中（');
        add(String(sec), 'gen-sec');
        add('秒）');
      } else {
        add('計算中');
        const dots = add('', 'gen-dots');
        dots.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < 3; i++) {
          const d = document.createElement('span');
          d.textContent = '・';
          dots.append(d);
        }
      }
    } else if (phase === 'out') {
      const num = el.querySelector('.gen-num');
      if (num) num.textContent = GE.sig2(gen.shown);
    } else if (phase === 'think' || phase === 'calc') {
      const secEl = el.querySelector('.gen-sec');
      if (secEl) secEl.textContent = String(sec);
    }
    updateBadgeLabel();
  };
  const scheduleGenTick = () => {
    clearTimeout(gen.timer);
    if (gen.active.size === 0 || document.hidden) return; // hidden 中は止め、復帰時に再開
    const elapsed = Date.now() - gen.startedAt;
    gen.timer = setTimeout(genTick, (elapsed > 60000 || reduced()) ? 1000 : 250);
  };
  function genTick() {
    if (gen.active.size === 0) return;
    if (!document.hidden) {
      genRange();
      const next = nextGenValue(gen.shown, gen.hasOut ? gen.center : 0, gen.lo);
      if (next != null) { gen.shown = next; gen.displayed = true; }
      renderGenSub();
    }
    scheduleGenTick();
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && gen.active.size > 0) { genTick(); }
  });
  const popBadge = () => {
    if (reduced()) return;
    badge.classList.remove('pop');
    badgeWrap.classList.remove('done');
    void badge.offsetWidth;
    badge.classList.add('pop');
    badgeWrap.classList.add('done'); // 葉ロゴの「やった」跳ね380ms
    setTimeout(() => { badge.classList.remove('pop'); badgeWrap.classList.remove('done'); }, 380);
  };
  const hideChip = () => {
    const chip = f('chip');
    clearTimeout(gen.chipHideTimer); clearTimeout(gen.chipRemoveTimer);
    chip.hidden = true; chip.classList.remove('show', 'partial');
    gen.chipSum = 0; gen.chipCount = 0; gen.chipPartial = false;
  };
  // 増分チップ。表示中なら合算して1つにまとめる（キュー禁止）。入場180ms→静止1600ms→退場240ms
  const showChip = (wMwh, partial) => {
    gen.chipSum += wMwh;
    gen.chipCount += 1;
    gen.chipPartial = gen.chipPartial || !!partial;
    const chip = f('chip');
    const multi = gen.chipCount > 1 ? `（${gen.chipCount}件）` : '';
    chip.textContent = gen.chipPartial && gen.chipCount === 1
      ? `+約${GE.sig2(gen.chipSum)} Wh（途中まで）`
      : `+${gen.chipPartial ? '約' : ''}${GE.sig2(gen.chipSum)} Wh${multi}`;
    chip.classList.toggle('partial', gen.chipPartial);
    chip.hidden = false;
    chip.classList.remove('show');
    void chip.offsetWidth; // 合算時も入場アニメーションを再始動
    requestAnimationFrame(() => chip.classList.add('show'));
    clearTimeout(gen.chipHideTimer);
    gen.chipHideTimer = setTimeout(hideChip, 2000);
  };
  const countUpToday = () => {
    const { w, c } = genToday();
    const from = gen.prevTodayMwh;
    gen.todayCount = c;
    gen.normalSub = `今日 約${w > 0 ? GE.sig2(w) : '0'} Wh・${c}回`;
    const el = f('bSub');
    el.dataset.phase = '';
    if (reduced() || typeof requestAnimationFrame !== 'function' || !(w > from)) {
      el.textContent = gen.normalSub;
      updateBadgeLabel();
      return;
    }
    cancelAnimationFrame(gen.countAnim);
    const t0 = performance.now();
    const step = t => {
      const pr = Math.min(1, (t - t0) / 400);
      const eased = 1 - Math.pow(1 - pr, 4); // cubic-bezier(.16,1,.3,1) 相当
      const v = from + (w - from) * eased;
      el.textContent = `今日 約${GE.sig2(v)} Wh・${c}回`;
      if (pr < 1) gen.countAnim = requestAnimationFrame(step);
      else { el.textContent = gen.normalSub; updateBadgeLabel(); }
    };
    gen.countAnim = requestAnimationFrame(step);
  };
  // final: {w, partial, lo, hi}。確定は「この質問 2.5 Wh」を600ms見せてから合計へ
  // （チップ入場180ms＋静止300ms後より遅いので、カウントアップがチップに隠れない）。
  // 打ち切りは「途中まで 約◯Wh」＋バーのフェードアウト（輪なし）。
  const finishGenDisplay = final => {
    clearTimeout(gen.timer);
    gen.shown = 0;
    gen.displayed = false;
    if (!final) {
      setGenClass(false); badge.classList.remove('gen-slow', 'gen-det', 'gen-finish', 'gen-fade', 'gen-warm');
      badge.setAttribute('aria-busy', 'false');
      countUpToday();
      requestAnimationFrame(setIdle);
      return;
    }
    const el = f('bSub');
    el.dataset.phase = 'final';
    el.textContent = final.partial
      ? `途中まで 約${GE.sig2(final.w)} Wh`
      : `この質問 ${GE.sig2(final.w)} Wh`;
    updateBadgeLabel();
    if (final.partial) {
      badge.classList.add('gen-fade');
    } else {
      badge.classList.add('gen-finish');
      setGenBar(true, genBarScale(final.w, final.lo, final.hi));
      setTimeout(() => badge.classList.add('gen-fade'), 200);
    }
    clearTimeout(gen.finishTimer);
    badge.classList.remove('gen-warm');
    gen.finishTimer = setTimeout(() => {
      gen.finishTimer = 0;
      setGenClass(false); badge.classList.remove('gen-slow', 'gen-det', 'gen-finish', 'gen-fade', 'gen-warm');
      badge.setAttribute('aria-busy', 'false');
      countUpToday();
      requestAnimationFrame(setIdle);
    }, 600);
  };
  const onGenStartUI = (eid, feat) => {
    const est = GE.estimate({
      model: feat?.model, think: feat?.think,
      inChars: feat?.inChars ?? null, files: feat?.files || 0
    });
    clearTimeout(gen.finishTimer); gen.finishTimer = 0;
    cancelAnimationFrame(gen.countAnim);
    badge.classList.remove('gen-finish', 'gen-fade', 'gen-warm'); badgeWrap.classList.remove('idle');
    stopGust();
    if (gen.active.size === 0) {
      gen.startedAt = Date.now();
      gen.prevTodayMwh = genToday().w;
      gen.shown = 0;
      gen.displayed = false;
    }
    gen.active.set(eid, {
      feat: feat || {}, lo: est.lo, hi: est.hi, center: 0, hasOut: false,
      ending: false, partial: false, fallbackTimer: 0
    });
    genRange();
    setGenClass(true);
    badge.setAttribute('aria-busy', 'true');
    renderGenSub();
    scheduleGenTick();
  };
  const onGenTickUI = (eid, chars) => {
    const e = gen.active.get(eid);
    if (!e || !chars) return;
    // 出力文字数からの推定だけを中心・幅に使う（lo/hi/center は複数生成で合計）
    const est = GE.estimate({
      model: e.feat.model, think: e.feat.think,
      inChars: e.feat.inChars ?? null, outChars: chars, files: e.feat.files || 0
    });
    e.lo = est.lo; e.hi = est.hi; e.center = est.w; e.hasOut = true;
  };
  const removeGen = eid => {
    const e = gen.active.get(eid);
    if (e) clearTimeout(e.fallbackTimer);
    gen.active.delete(eid);
    if (gen.active.size === 0) finishGenDisplay();
    else { genRange(); renderGenSub(); }
  };
  const onGenEndUI = (eid, info) => {
    const e = gen.active.get(eid);
    if (!e) return;
    if (info?.cancelled) { removeGen(eid); return; }
    e.ending = true;
    e.partial = !!info?.partial;
    // lastDone（handleDone2 の db.set）が来ればそちらで確定表示する。
    // 来なければ控えめに打ち切り表示して生成中表示を残さない。
    e.fallbackTimer = setTimeout(() => {
      if (!gen.active.has(eid)) return;
      genRange();
      const approx = gen.displayed ? gen.shown : (gen.center > 0 ? gen.center : gen.lo);
      const { lo, hi } = gen;
      gen.consumed.add(eid); // 後から lastDone が来ても二重にチップを出さない
      clearTimeout(e.fallbackTimer);
      gen.active.delete(eid);
      showChip(approx, true);
      if (gen.active.size === 0) finishGenDisplay({ w: approx, partial: true, lo, hi });
      else { genRange(); renderGenSub(); }
    }, 1600);
  };
  const processLastDone = ld => {
    if (!ld || !(ld.t > gen.seenLastDone)) return;
    gen.seenLastDone = ld.t;
    if (gen.consumed.has(ld.eid)) { gen.consumed.delete(ld.eid); return; }
    const wasActive = gen.active.has(ld.eid);
    let finalRange = null;
    if (wasActive) {
      const e = gen.active.get(ld.eid);
      clearTimeout(e.fallbackTimer);
      genRange();
      finalRange = { lo: gen.lo, hi: gen.hi };
      gen.active.delete(ld.eid);
      if (gen.active.size > 0) { genRange(); renderGenSub(); }
    }
    if (!ld.partial) popBadge();
    showChip(ld.w || 0, !!ld.partial);
    const t = genToday();
    f('live').textContent = `この質問 約${GE.sig2(ld.w || 0)} Wh。今日 約${t.w > 0 ? GE.sig2(t.w) : '0'} Wh`;
    if (wasActive && gen.active.size === 0) {
      finishGenDisplay({ w: ld.w || 0, partial: !!ld.partial, lo: finalRange.lo, hi: finalRange.hi });
    }
  };
  gen.seenLastDone = o.lastDone?.t || 0; // 起動時に過去の確定を再生しない

  const flashOk = msg => {
    okMsg = msg;
    clearTimeout(okTimer);
    okTimer = setTimeout(() => { okMsg = ''; draw(); }, 4000);
    draw();
  };

  const setOpen = next => {
    const was = open;
    open = !!next;
    if (!open) showConsent = false;
    badge.setAttribute('aria-expanded', String(open));
    chev.textContent = open ? '▴' : '▾';
    if (open) {
      panel.hidden = false;
      panel.classList.remove('closing');
      panel.classList.add('opening');
      setTimeout(() => panel.classList.remove('opening'), 300);
      if (o.me) refresh(false).catch(() => {});
    } else if (was && !panel.hidden) {
      panel.classList.add('closing');
      setTimeout(() => { panel.hidden = true; panel.classList.remove('closing'); }, reduced() ? 0 : 200);
    } else {
      panel.hidden = true;
    }
  };

  badge.addEventListener('click', () => setOpen(!open));
  closeBtn.addEventListener('click', () => { setOpen(false); badge.focus(); });

  f('btnOptIn').addEventListener('click', async () => {
    showConsent = false;
    try {
      await setConsent(true);
      ensureWatcher();
      flashOk('くわしい推定を有効にしました。');
    } catch (e) {
      await lock(() => db.set({ error: e.message }));
    }
  });

  f('btnKeepV1').addEventListener('click', async () => {
    showConsent = false;
    await dismissConsent();
    ensureWatcher();
    draw();
  });

  f('optInLink').addEventListener('click', () => {
    showConsent = true;
    draw();
    panel.scrollTop = 0;
    f('btnOptIn').focus();
  });

  f('optOutLink').addEventListener('click', async () => {
    await setConsent(false);
    stop?.stopOutputWatchers?.();
    flashOk('回数のみの記録に戻しました。');
  });

  f('btnPlus').addEventListener('click', async () => {
    const cur = db.get(['cv', 'cvPrompted', 'state2', 'v1Fallback']);
    if (!consentDecided(cur)) { setOpen(true); return; }
    if (GM.e1Enabled(cur)) {
      await handleAsk2({ how: 'manual', f: { manual: true } });
    } else {
      await addV1(1, 'manual');
      await flushV1();
    }
    popBadge();
    showChip(240, false);
  });

  f('linkForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = f('btnLink');
    const inp = f('linkInput');
    btn.disabled = true;
    btn.textContent = '確認中…';
    try {
      await linkAccount(inp.value);
      inp.value = '';
      flashOk('PCアカウントと連携しました。');
    } catch (err) {
      await lock(() => db.set({ error: err.message }));
    } finally {
      btn.disabled = false;
      btn.textContent = '連携する';
    }
  });

  f('btnSync').addEventListener('click', async () => {
    const btn = f('btnSync');
    btn.disabled = true;
    btn.textContent = '同期中…';
    try {
      await refresh(true);
      if (!db.get('error').error) flashOk('サーバーと同期しました。');
    } finally {
      btn.disabled = false;
      btn.textContent = '今すぐ同期';
    }
  });

  f('btnUnlink').addEventListener('click', async () => {
    const btn = f('btnUnlink');
    if (Date.now() - unlinkArmAt > 5000) {
      unlinkArmAt = Date.now();
      btn.textContent = 'もう一度押すと解除（PCデータは残ります）';
      return;
    }
    unlinkArmAt = 0;
    btn.textContent = 'この端末の連携解除';
    await unlinkLocalAccount();
    flashOk('この端末の連携を解除しました。');
  });

  document.addEventListener('pointerdown', e => {
    if (open && !e.composedPath().includes(host)) setOpen(false);
  }, true);

  document.addEventListener('keydown', e => {
    if (open && e.key === 'Escape') {
      const inMeter = document.activeElement === host || !!root.activeElement;
      setOpen(false);
      if (inMeter) badge.focus();
    }
  }, true);

  const fmtPctDiff = r => r > 0 ? `−${r}%` : r === 0 ? '±0%' : `+${-r}%`;

  function updateCurrentMode() {
    if (!GM.e1Enabled(o)) return;
    lastMode = GM_DETECT.readModelAndThink(document);
  }

  function drawCommonStatus() {
    f('errBox').hidden = !o.error;
    f('errBox').textContent = o.error || '';
    f('okBox').hidden = !okMsg;
    f('okBox').textContent = okMsg;

    const linked = !!o.me;
    f('linkOutBox').hidden = linked;
    f('linkInBox').hidden = !linked;
    if (linked) {
      const name = o.state2?.me?.name || o.state?.name || '連携済み';
      f('acctName').textContent = name;
      const pend = GM.pendingCount(o);
      const parts = [];
      if (o.v1Fallback) parts.push('サーバーv1互換モード（回数のみ送信）');
      if (pend > 0) parts.push(`未送信 ${pend}回（自動再送待ち）`);
      else if (o.synced) parts.push('最終同期 ' + new Date(o.synced).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }));
      else parts.push('同期待ち');
      f('syncStatus').textContent = parts.join('・');
    }
  }

  // パネル見出し「Neon 高：軽い質問の約23倍」＋対数ゲージ（温度計型）
  const drawModeHead = (mult, kind, label) => {
    const el = f('heroHead');
    el.textContent = '';
    const add = (txt, cls) => {
      const sp = document.createElement('span');
      if (cls) sp.className = cls;
      sp.textContent = txt;
      el.append(sp);
    };
    if (kind === 'unconsented') add('タップして計測を開始');
    else if (!(mult > 0)) add(kind === 'unknown' ? '今のモードを読み取れていません' : '軽い質問なみ');
    else if (mult < 1.5 && kind !== 'unknown') add(`${label || '今のモード'}：軽い質問なみ`);
    else {
      add(`${label || (kind === 'unknown' ? '今日の平均' : '今のモード')}：軽い質問の約`);
      add(multNum(mult), 'num');
      add('倍');
    }
    f('gaugeDot').style.left = (gaugePos(mult) * 100) + '%';
    f('gaugeFill').style.width = (gaugePos(mult) * 100) + '%';
  };
  // 換算: スマホ（言葉＋幅）と電気代（幅併記）。エアコン/LED は「くわしく」へ
  const drawConversion = (tWh, loWh, hiWh) => {
    const h = homeOf(tWh, o.rate);
    const hasRange = hiWh > loWh && loWh > 0;
    const hr = homeRange(loWh, hiWh, o.rate);
    f('wideNote').hidden = !(hasRange && hr.wide);
    f('hp').textContent = 'およそ' + phoneWords(tWh / HOME.phone);
    f('hpRange').textContent = hasRange ? `（少なめなら${hr.phoneLo}、多めなら${hr.phoneHi}）` : '';
    f('hy').textContent = hasRange
      ? `約${h.yen}（${hr.yenLo.replace(/円$/, '')}〜${hr.yenHi}）`
      : `約${h.yen}`;
    f('ha').textContent = h.aircon;
    f('hl').textContent = h.led;
  };
  // 今日の幅バー（対数スケール、● が代表値）
  const drawRangeBar = (wMwh, loMwh, hiMwh) => {
    const has = loMwh > 0 && hiMwh > loMwh;
    f('rangeBar').hidden = !has;
    f('tRange').hidden = !has;
    if (!has) return;
    const loP = rangePos(loMwh / 1000) * 100;
    const hiP = rangePos(hiMwh / 1000) * 100;
    const seg = f('rangeSeg');
    seg.style.left = loP + '%';
    seg.style.width = Math.max(1, hiP - loP) + '%';
    f('rangeDot').style.left = (rangePos(wMwh / 1000) * 100) + '%';
    f('tRange').textContent = `${GE.sig2(loMwh)}〜${GE.sig2(hiMwh)} Wh の幅（この端末計測分）`;
  };
  // 幅が10倍を超えたら有効数字1桁（設計書§3）

  function drawE1() {
    updateCurrentMode();
    const td = GM.todayE1(o);
    const wk = GM.weekE1(o);
    const tWh = td.w / 1000;
    const s2 = o.me && o.state2 && o.state2.srv === 'v2' ? o.state2 : null;
    const me2 = s2?.me || null;
    const tierInfo = me2 && me2.status === 'ready' && me2.r != null ? GM.tierFromR(me2.r) : { tier: '-', label: '計測中' };

    const modeKnown = lastMode.model !== 'unk' || lastMode.think !== 'unk';
    const modeEst = modeKnown ? GE.estimate({ model: lastMode.model, think: lastMode.think }) : null;
    const modeMult = modeEst ? multFromMwh(modeEst.w) : 0;
    const avgMult = td.c > 0 ? multFromMwh(td.w / td.c) : 0;
    const badgeMult = modeKnown ? modeMult : avgMult;

    renderBadgeMult(badgeMult, modeKnown ? 'mode' : 'unknown');
    setNormalSub(td.w, td.c);
    drawModeHead(badgeMult, modeKnown ? 'mode' : 'unknown',
      modeKnown ? modeLabel(lastMode) : '今日の平均');

    showConsent = false;
    f('consentBox').hidden = true;
    f('optInLink').hidden = true;
    f('optOutLink').hidden = false;

    f('tWh').textContent = td.c > 0 ? '約' + GM.parts(td.w, td.im).total : '0';
    f('tCnt').textContent = `・${td.c}回`;
    drawRangeBar(td.w, td.lo, td.hi);

    f('avgMultNote').hidden = !(avgMult > 0);
    f('avgMultNote').textContent = avgMult > 0
      ? `今日の平均倍率: 軽い質問の約${multNum(avgMult)}倍（1回あたり）` : '';

    f('tParts').hidden = td.c === 0;
    f('tParts').textContent = GM.partsText(td.w, td.im);
    f('tHeavy').hidden = !(td.h > 0);
    const everyRows = GM.everyone(o);
    f('everySec').hidden = !everyRows;
    if (everyRows) {
      const mk = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
      f('everyList').replaceChildren(...everyRows.map((r, i) => {
        const p = GM.parts(r.w, r.im), row = mk('div'), top = mk('div', 'ev-top');
        top.append(mk('b', '', `${i + 1}. ${r.n}${r.me ? '（あなた）' : ''}`), mk('strong', '', p.total + ' Wh'));
        row.append(top, mk('span', 'muted', `質問 ${p.q} Wh ＋ 画像 ${p.img} Wh`));
        return row;
      }));
    }
    f('tHeavyVal').textContent = td.h > 0 ? `約${GE.sig2(td.h)} Wh` : '';
    // 警告は「今のモードが不明」のときだけ（過去の記録は「くわしく」へ。設計書§5）
    f('modelWarn').hidden = modeKnown;
    f('modelWarn').textContent = modeKnown ? '' : (avgMult > 0
      ? `今のモードを読み取れていません。今日の平均（軽い質問の${multNum(avgMult)}倍）を表示しています`
      : '今のモードを読み取れていません。今日の平均もまだありません。');
    f('modelUnkNote').hidden = !(wk.modelUnk > 0);
    f('modelUnkNote').textContent = wk.modelUnk > 0
      ? `この7日間のうち ${wk.modelUnk}回はモデルが分からず、幅を広めに計算しました` : '';

    drawConversion(tWh, td.lo / 1000, td.hi / 1000);
    drawResource(tWh);
    drawWeekBars(Array.from({ length: 7 }, (_, i) => ((o.ed || {})[GM.jstDay(6 - i)]?.w || 0) / 1000));

    f('weekTitle').textContent = '今週の自分（直近7日）';
    f('myWeek').textContent = `${wk.c}回（${wk.w > 0 ? '約' + GE.sig2(wk.w) : '0'} Wh・推定）`;
    f('myPaceLabel').textContent = '基準との比較';

    const tierEl = f('tier');
    tierEl.dataset.t = tierInfo.tier;
    if (me2) {
      if (me2.status === 'ready' && me2.r != null) {
        const label = me2.r > 0 ? '基準より少なめ' : me2.r === 0 ? '基準とほぼ同じ' : '基準より多め';
        f('myPace').textContent = `${fmtPctDiff(me2.r)} ${label}`;
        f('myPaceNote').textContent = me2.r >= 5
          ? 'いい使い方が続いています'
          : me2.r >= -10
            ? 'この使い方を続けられています'
            : '調べ物が多い週だったかもしれません';
        tierEl.textContent = `ティア ${tierInfo.tier}（${tierInfo.label}）`;
        f('tierNote').textContent = '自分の基準比';
      } else if (me2.status === 'rest') {
        f('myPace').textContent = 'お休み';
        f('myPaceNote').textContent = '今週は記録が少ないので、順位はお休みです';
        tierEl.textContent = '計測中';
        f('tierNote').textContent = '直近7日の利用日3日以上で算出';
      } else {
        const left = me2.base?.left ?? 14;
        f('myPace').textContent = `基準づくり中（あと${left}日）`;
        f('myPaceNote').textContent = `いまは基準をつくっている期間です（あと${left}日）。いつも通り使ってください`;
        tierEl.textContent = '基準づくり中';
        f('tierNote').textContent = '';
      }
    } else {
      f('myPace').textContent = o.me ? '同期中' : 'ローカル計測中';
      f('myPaceNote').textContent = o.me
        ? 'サーバーから基準データを読み込み中です'
        : 'PC拡張の引き継ぎコードを入れると、PC分と合算して基準比を見られます';
      tierEl.textContent = '計測中';
      f('tierNote').textContent = '';
    }

    const team = s2?.team;
    if (team) {
      f('teamGoalSec').hidden = false;
      f('teamGoalTitle').textContent = `チーム目標 −${team.goal}%`;
      f('teamGoalNow').textContent = `いま ${fmtPctDiff(team.pct)}`;
      const barPct = Math.max(0, Math.min(100, Math.round((team.pct / team.goal) * 100)));
      f('teamGoalBar').style.width = barPct + '%';
      f('teamGoalNote').textContent = team.pct >= team.goal
        ? `チームで基準比−${team.goal}%を達成しました`
        : `チームはいま基準比${fmtPctDiff(team.pct)}です`;
    } else {
      f('teamGoalSec').hidden = true;
    }

    f('note').textContent = '※推定値です。gemini.google.com（Web版）だけを数えます。文字数だけを数え、本文は保存も送信もしません。';
  }

  function drawV1() {
    const n = GM.today(o);
    const tWh = n * GM.wh;
    const local = GM.localCounts(o);
    const sRank = o.me && o.state && Array.isArray(o.state.rank) ? o.state.rank.find(x => x.me) : null;
    const myW = sRank ? sRank.w + (o.pending || 0) : local.w;
    const myM = sRank ? sRank.m + (o.pending || 0) : local.m;
    const pace = GM.pace(myW, myM, GM.obsDays(o));

    const unconsented = !o.cvPrompted && !GM.optedIn(o);
    renderBadgeMult(1, unconsented ? 'unconsented' : 'mode');
    setNormalSub(n * 240, n);
    drawModeHead(1, unconsented ? 'unconsented' : 'mode', '1回あたり');

    const showConsentPrompt = !GM.optedIn(o) && (!o.cvPrompted || showConsent);
    f('consentBox').hidden = !showConsentPrompt;
    f('optInLink').hidden = GM.optedIn(o) || showConsentPrompt;
    f('optOutLink').hidden = true;

    f('tWh').textContent = n > 0 ? '約' + GE.sig2(n * 240) : '0';
    f('tCnt').textContent = `・${n}回`;
    drawRangeBar(0, 0, 0);
    f('avgMultNote').hidden = true;
    f('tHeavy').hidden = true;
    f('tParts').hidden = true;
    f('everySec').hidden = true;
    f('modelWarn').hidden = true;
    f('modelUnkNote').hidden = true;
    f('teamGoalSec').hidden = true;

    drawConversion(tWh, tWh, tWh);
    drawResource(tWh);
    drawWeekBars(Array.from({ length: 7 }, (_, i) => ((o.days || {})[GM.day(6 - i)] || 0) * GM.wh));

    f('weekTitle').textContent = '今週の自分（直近7日）';
    f('myWeek').textContent = `${myW}回（${GM.fmt(myW * GM.wh)} Wh・推定）`;
    f('myPaceLabel').textContent = '先週比の目安';
    f('myPace').textContent = GM.paceText(pace);
    f('myPaceNote').textContent = pace.ready
      ? `前の23日平均：週 ${GM.fmt(pace.base, 1)}回との比較`
      : '前の記録がもう少し貯まると表示されます';

    const tierEl = f('tier');
    tierEl.dataset.t = pace.tier;
    tierEl.textContent = pace.ready ? `ティア ${pace.tier}（${pace.label}）` : '計測中';
    f('tierNote').textContent = pace.ready ? '自分の過去ペース比' : `週${GM.MIN_WEEK}回未満または記録蓄積中`;

    f('note').textContent = '※推定値です。gemini.google.com（Web版）だけを数えます。未同意のため文字数は数えず回数のみで推定しています。';
  }

  function draw() {
    drawCommonStatus();
    if (GM.e1Enabled(o)) {
      drawE1();
    } else {
      drawV1();
    }
  }

  function pulse() { popBadge(); }

  listeners.add(next => {
    o = next;
    if (!GM.e1Enabled(o)) stop?.stopOutputWatchers?.();
    draw();
    processLastDone(o.lastDone);
  });

  // 同一オリジンの他タブとの同期
  window.addEventListener('storage', e => {
    if (e.key === STORAGE_KEY) {
      o = readAll();
      if (!GM.e1Enabled(o)) stop?.stopOutputWatchers?.();
      draw();
      processLastDone(o.lastDone);
    }
  });

  let modeThrottle = 0;
  let stop = null;
  function ensureWatcher() {
    if (stop || !secureLoaded || !consentDecided(o)) return;
    stop = startWatcher();
  }
  function startWatcher() {
    return watchGemini(
    how => {
      // v1/backup: 出力監視がないため送信時点で +0.24 Wh を確定表示する
      gen.prevTodayMwh = genToday().w;
      addV1(1, how).then(() => flushV1());
      popBadge();
      showChip(240, false);
      f('live').textContent = 'この質問 約0.24 Wh';
    },
    {
      isOptedIn: () => GM.e1Enabled(o),
      onAsk2: (eid, how, feat) => {
        handleAsk2({ eid, how, f: feat });
      },
      onGenStart: (eid, feat) => onGenStartUI(eid, feat),
      onGenTick: (eid, chars) => onGenTickUI(eid, chars),
      onGenEnd: (eid, info) => onGenEndUI(eid, info),
      onDone2: (eid, feat) => {
        handleDone2({ eid, f: feat });
      },
      onDomChange: () => {
        if (!GM.e1Enabled(o)) return;
        const nowMs = Date.now();
        if (nowMs - modeThrottle < 500) return;
        modeThrottle = nowMs;
        const mt = GM_DETECT.readModelAndThink(document);
        if (mt.model !== lastMode.model || mt.think !== lastMode.think || mt.label !== lastMode.label || mt.via !== lastMode.via) {
          lastMode = mt;
          draw();
        }
      }
    }
    );
  }

  // オンライン復帰・タブ切替・定期再送
  window.addEventListener('online', () => {
    const cur = db.get(['me', 'cv', 'state2', 'v1Fallback']);
    if (!cur.me) return;
    if (GM.e1Enabled(cur) && !cur.v1Fallback) flush2(true);
    else flushV1();
  });

  document.addEventListener('visibilitychange', () => {
    const cur = db.get(['me', 'cv', 'state2', 'v1Fallback', 'synced', 'out', 'acc', 'pending']);
    if (!cur.me) return;
    if (document.visibilityState === 'hidden') {
      if (GM.e1Enabled(cur) && !cur.v1Fallback) {
        if (cur.out || Object.keys(cur.acc || {}).length > 0) flush2(true);
      } else if (cur.pending > 0) {
        flushV1();
      }
    } else if (document.visibilityState === 'visible') {
      if (GM.pendingCount(cur) > 0 || !cur.synced || Date.now() - cur.synced > 60000) {
        refresh(false);
      }
    }
  });

  setInterval(async () => {
    await expireEv();
    draw();
    const cur = db.get(['me', 'cv', 'state2', 'v1Fallback']);
    if (!cur.me) return;
    if (GM.e1Enabled(cur) && !cur.v1Fallback) await flush2(false);
    else await flushV1();
  }, 60000);

  // 初期描画 & 初回セットアップ自動展開 & 起動時同期
  // GM 保存領域の読み込み（と旧 localStorage からの移行）が終わるまでは
  // バッジ表示のみで、検知・記録・送信は開始しない。
  draw();
  document.documentElement.append(host);

  loadSecure().then(() => {
    const old = db.get(['ed', 'acc']);
    const a = GM.foldImages(old.ed), b = GM.foldImages(old.acc);
    if (a || b) db.set({ ...(old.ed ? { ed: old.ed } : {}), ...(old.acc ? { acc: old.acc } : {}) });
    o = readAll();
    draw();
    ensureWatcher();
    // 最初から「くわしい推定」を使う（2026-12-23 方針変更）。同意画面は出さない。
    // まだ一度も選んでいない人だけが対象。自分でオフにした人はそのまま。設定からオフにできる。
    if (!o.cvPrompted && !GM.optedIn(o)) {
      return setConsent(true).then(() => { o = readAll(); draw(); return expireEv(); });
    }
    return expireEv();
  }).then(() => {
    const cur = db.get(['me']);
    if (cur.me) refresh(false);
  });
})(typeof GM !== 'undefined' ? GM : null);
