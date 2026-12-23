// 根拠: Elsworth et al. (Google, 2025) 表2。質問1回あたりの中央値
var GM = {
  wh: 0.24, co2: 0.03, water: 0.26,
  // 不具合調査用の短い記録（2026-12-23）。何が起きたかと時刻だけで、質問・回答の文章は入れない。
  // chrome.storage.local の diag_page（画面側）と diag_bg（裏側）に最新40件ずつ。開発者ツールの Application → Extension storage → Local で見られる
  diag(where, what) {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
      const d = new Date(), t = [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':');
      const line = t + ' ' + where + ': ' + String(what).slice(0, 120);
      // 書き込みが重なって消えないよう、1件ずつ順番に保存する。裏側（bg）と画面側は別の場所に分ける
      const key = where === 'bg' ? 'diag_bg' : 'diag_page';
      GM._diagQ = (GM._diagQ || Promise.resolve()).then(() => chrome.storage.local.get(key))
        .then(o => chrome.storage.local.set({ [key]: (o[key] || []).concat(line).slice(-40) })).catch(() => {});
    } catch { /* 記録できなくても本体は止めない */ }
  },
  CV: 1,
  api: 'https://script.google.com/macros/s/AKfycbyOkJlWK38_y4-VEzndgFDyyqXlStvHOI5yqixAD5JZ5Vmdc2dKjvI5aW6cAWfCr-4/exec',
  day(n = 0) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  },
  // Phase 2 (e1) 用の JST (Asia/Tokyo) 日付文字列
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
  // オプトイン状態（cv >= 1 で同意済み）
  optedIn(o) { return !!(o && Number(o.cv) >= 1); },
  // e1 表示・記録が有効か（サーバー緊急停止 cfg.e1 === false でない）
  e1Enabled(o) { return GM.optedIn(o) && o?.state2?.cfg?.e1 !== false; },
  // 今日の e1 日別集計（ローカル ed とサーバー state2 + 未送信分を整合）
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
  // 直近7日間のローカル e1 集計（不明率監視 F-10 / V-8 用）
  weekE1(o) {
    const ed = (o && o.ed) || {};
    let c = 0, w = 0, im = 0, lo = 0, hi = 0, h = 0, modelUnk = 0;
    for (let i = 0; i < 7; i++) {
      const d = ed[GM.jstDay(i)];
      if (!d) continue;
      c += d.c || 0;
      w += d.w || 0;
      im += d.im || 0;
      lo += d.lo || 0;
      hi += d.hi || 0;
      h += d.h || 0;
      modelUnk += Math.max(0, (Array.isArray(d.qm) ? (d.qm[0] || 0) : 0) - (d.man || 0)); // 手動記録はモデル不明に数えない
    }
    return { c, w, im, lo, hi, h, modelUnk, modelUnkRate: c > 0 ? modelUnk / c : 0 };
  },
  // 未送信回数合計（v1 pending + v2 acc + v2 out）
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
  // 改善率 R（整数 %、-50〜+50）からティアを算出（V-2）
  tierFromR(r) {
    if (typeof r !== 'number' || !Number.isFinite(r)) return { tier: '-', label: '計測中' };
    if (r >= 20) return { tier: 'S', label: 'とてもスリム' };
    if (r >= 5) return { tier: 'A', label: 'スリム' };
    if (r >= -10) return { tier: 'B', label: '安定ペース' };
    return { tier: 'C', label: '基準より多め' };
  },
  // 参加中はサーバーの記録＋未送信分、参加前はこのブラウザの記録
  today(o) {
    // v1Fallback は送信形式だけの話。ローカル表示・集計は e1 のまま維持する
    if (GM.e1Enabled(o)) return GM.todayE1(o).c;
    const s = o.me && o.state, t = GM.day();
    if (!s) return (o.days || {})[t] || 0;
    const x = s.days.find(d => d.d === t);
    return (x ? x.c : 0) + (o.pending || 0);
  },
  MIN_WEEK: 5,
  MIN_PREV: 5,
  MIN_DAYS: 30,
  MAX_RATIO: 2.5,
  // 未参加時にローカル記録から直近7日・30日を集計
  localCounts(o) {
    const days = o.days || {};
    let w = 0, m = 0;
    for (let i = 0; i < 30; i++) {
      const c = days[GM.day(i)] || 0;
      if (i < 7) w += c;
      m += c;
    }
    return { w, m };
  },
  // o.days の最古記録日から今日までの観測日数（当日含む）。記録がなければ null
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
  // 直近7日 w とその前の23日平均 (m-w)/23*7 を比べて改善率と効率ティアを算出
  // obsDays（任意）: ローカル最古記録日からの観測日数。30日未満なら計測中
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
  },
  paceShort(p) {
    if (!p.ready) return '計測中';
    const pct = p.improvePct ?? (Math.round(Math.abs(p.improve) * 100) * (p.improve < 0 ? -1 : 1));
    if (pct === 0) return '±0%';
    if (pct > 0) return `${pct}%スリム`;
    return `+${-pct}%`;
  },
  // 参加中の全メンバー（未送信分反映済み）と今週のチーム合計を返す（v1 用）
  team(o) {
    if (!(o.me && o.state && Array.isArray(o.state.rank))) return null;
    const pend = o.pending || 0;
    const myObs = GM.obsDays(o);
    const members = o.state.rank.map(x => {
      const w = x.w + (x.me ? pend : 0);
      const m = x.m + (x.me ? pend : 0);
      const t = x.t + (x.me ? pend : 0);
      return { ...x, w, m, t, pace: GM.pace(w, m, x.me ? myObs : undefined) };
    });
    const weekTotal = members.reduce((s, x) => s + x.w, 0);
    const me = members.find(x => x.me) || null;
    return { members, me, weekTotal, count: members.length };
  }
};
if (typeof module !== 'undefined' && module.exports) module.exports = GM;
