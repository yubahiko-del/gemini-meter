/**
 * Gemini電力メーターのサーバー側（Google Apps Script） v2
 * ランキングの記録だけを受け持ちます。質問や回答の文章は受け取りません。
 * 任意: 「スクリプト プロパティ」に INVITE_CODE を追加すると、その合言葉を知っている人だけが参加できます。
 *       緊急停止: E1_OFF=1 を設定すると cfg.e1=false を返し、クライアントを v1 に戻します。
 *       合言葉はこのファイルにもGitHubにも書かないでください。
 */
const LIMIT_PER_DAY = 500;       // 1人が1日に記録できる回数（v1/v2 共通）
const MAX_USERS = 90;            // 容量見積もり: 1人あたり d(35日)約0.6KB + e(29日)約2.0KB + bids(50件)約2.0KB + その他約0.3KB ≒ 4.9KB。90人で約441KB < 500KB（監査20261219 指摘8）
const DAY_W_CAP = 150000;        // 1日あたりのテキスト推定 mWh 上限（仕様 4.4 R-1）
const DAY_H_CAP = 3000000;       // 1日あたりの重い生成 mWh 上限（仕様 4.4 R-1）
const ACCEPTED_FV = ['e1'];      // 受け付ける推定式の版
const CURRENT_FV = 'e1';
const MAX_CV = 100;              // 同意版 cv の上限（異常値防止）
const MIN_CLIENT = '2.4.0';      // Phase 2 対応クライアント版
const V1_ASK_MWH = 240;          // 回数だけ送る版の質問1回
const V1_IMG_MWH = 1100;         // 2.3.0 が送る画像1枚
const IMG_LIMIT_PER_DAY = 200;   // 2.3.0 からの画像の上限（1日）
const BIDS_MAX = 50;             // 冪等ID の保持件数。PC+スマホ併用でも押し出されないよう50件（1件約39B、50件で約2.0KB/人。監査20261219 指摘8）
const BOARD_MIN_USERS = 5;       // ランキング表示の最低対象人数（仕様 4.6 H-2）
const TEAM_MIN_USERS = 3;        // チーム目標表示の最低対象人数（仕様 4.6 H-4）
const TEAM_GOAL_PCT = 10;        // チーム目標: 基準比 -10%（仕様 4.6 H-4）
const BOARD_CACHE_SEC = 21600;   // 6時間キャッシュ（仕様 4.5 A-5）

function doGet() { return json_({ ok: 'Gemini電力メーターのサーバーは動いています。', srv: 'v2' }); }

function doPost(e) {
  const api = {
    register: register,
    getState: getState,
    rename: rename,
    leave: leave,
    record: record,
    record2: record2,
    getState2: getState2
  };
  try {
    const q = JSON.parse(e.postData.contents);
    if (!Object.prototype.hasOwnProperty.call(api, q.f) || !Array.isArray(q.a)) {
      throw new Error('不正なリクエストです。');
    }
    return json_({ ok: api[q.f].apply(null, q.a) });
  } catch (x) {
    return json_({ error: String(x && x.message || x) });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---- 拡張機能から呼ばれる関数 ---- */
function register(nick, code) {
  const need = props_().getProperty('INVITE_CODE');
  if (need && String(code || '').trim() !== need.trim()) {
    throw new Error('合言葉が違います。このアプリを教えてくれた人に聞いてください。');
  }
  const name = cleanName_(nick);
  return locked_(() => {
    const all = props_().getProperties();
    const users = Object.keys(all).filter(k => k.indexOf('u:') === 0);
    if (users.length >= MAX_USERS) throw new Error('参加できる人数の上限に達しています。');
    if (users.some(k => JSON.parse(all[k]).n === name)) {
      throw new Error('そのニックネームは使われています。別の名前にしてください。');
    }
    const id = Utilities.getUuid();
    const token = Utilities.getUuid() + Utilities.getUuid();
    props_().setProperty('u:' + id, JSON.stringify({ n: name, h: hash_(token), d: {}, t: 0 }));
    return { id: id, token: token };
  });
}

function getState(id, token) {
  auth_(id, token);
  return state_(id);
}

function getState2(id, token) {
  const today = today_();
  let u = auth_(id, token);
  if (u.b && (u.b.st === 'building' || u.b.st === 'short')) {
    const endEx = addDays_(u.b.s, u.b.l || 14);
    if (today >= endEx) {
      locked_(() => {
        const cur = auth_(id, token);
        const changed = updateBaseline_(cur, today);
        save_(id, cur);
        if (changed) clearBoardCache_(today);
      });
    }
  }
  return state2_(id, { ack: null, dup: false, late: 0 });
}

function rename(id, token, nick) {
  const name = cleanName_(nick);
  return locked_(() => {
    const u = auth_(id, token);
    const all = props_().getProperties();
    if (Object.keys(all).some(k => k.indexOf('u:') === 0 && k !== 'u:' + id && JSON.parse(all[k]).n === name)) {
      throw new Error('そのニックネームは使われています。');
    }
    u.n = name;
    save_(id, u);
    clearBoardCache_(today_());
    return state_(id);
  });
}

function leave(id, token) {
  return locked_(() => {
    auth_(id, token);
    props_().deleteProperty('u:' + id);
    props_().deleteProperty('bk:u:' + id);   // バックアップの控えも残さない
    clearBoardCache_(today_());
    return true;
  });
}

/** v1: 質問1回を記録する。2.3.0 は画像1枚ごとに kind='img' で呼ぶので、質問とは別に u.i へ数える */
function record(id, token, kind) {
  if (kind === 'img') {
    locked_(() => {
      const u = auth_(id, token), t = today_(), old = day_(34);
      u.i = u.i || {};
      if ((u.i[t] || 0) >= IMG_LIMIT_PER_DAY) throw new Error('今日の画像の記録の上限に達しました。');
      u.i[t] = (u.i[t] || 0) + 1;
      Object.keys(u.i).forEach(k => { if (k < old) delete u.i[k]; });
      save_(id, u);
    });
    return state_(id);
  }
  add_(id, token, LIMIT_PER_DAY);
  return state_(id);
}

/** v2: 推定Whのバッチを冪等ID付きで記録する（仕様 4.4） */
function record2(id, token, batch) {
  auth_(id, token);
  if (isE1Off_()) {
    throw new Error('E1_OFF');
  }
  validateBatch_(batch);
  const res = locked_(() => {
    const u = auth_(id, token);
    const today = today_();
    const minDay = day_(2);
    u.bids = Array.isArray(u.bids) ? u.bids : [];
    if (u.bids.indexOf(batch.bid) !== -1) {
      return { dup: true, late: 0 };
    }

    if (!u.fv) {
      u.fv = batch.fv;
      u.cv = batch.cv;
      u.e = u.e || {};
      u.cap = u.cap || {};
      u.b = { s: addDays_(today, 1), st: 'building', l: 14, n: 0, c: 0, e: 0 };
    } else if (u.fv !== batch.fv) {
      u.fv = batch.fv;
      u.cv = batch.cv;
      u.e = {};
      u.cap = {};
      u.b = { s: addDays_(today, 1), st: 'building', l: 14, n: 0, c: 0, e: 0 };
    } else {
      u.cv = Math.max(u.cv || 0, batch.cv);
      if (!u.e) u.e = {};
      if (!u.cap) u.cap = {};
      if (!u.b) u.b = { s: addDays_(today, 1), st: 'building', l: 14, n: 0, c: 0, e: 0 };
    }
    if (!u.d) u.d = {};

    let late = 0;
    for (let i = 0; i < batch.days.length; i++) {
      const day = batch.days[i];
      if (day.d < minDay || day.d > today) {
        late++;
        continue;
      }
      const prevD = u.d[day.d] || 0;
      const addC = Math.min(day.c, Math.max(0, LIMIT_PER_DAY - prevD));
      const hitC = day.c > addC;
      u.d[day.d] = prevD + addC;
      u.t = (u.t || 0) + addC;

      const E = u.e[day.d] || (u.e[day.d] = { c: 0, w: 0, h: 0, man: 0, q: [0, 0, 0, 0] });
      const nextW = (E.w || 0) + day.w;
      const nextH = (E.h || 0) + day.h;
      const hitW = nextW > DAY_W_CAP;
      const hitH = nextH > DAY_H_CAP;
      E.c = (E.c || 0) + addC;
      E.w = Math.min(nextW, DAY_W_CAP);
      E.im = Math.min(E.w, (E.im || 0) + (day.im || 0));   // w のうち画像の分
      E.h = Math.min(nextH, DAY_H_CAP);
      // 回数上限で切られた分は man / q も同じ比で割り引く（不明率が100%を超えないように。監査20261219 指摘12）
      const scale = day.c > 0 ? addC / day.c : 0;
      E.man = (E.man || 0) + Math.min(addC, Math.floor(day.man * scale));
      if (!Array.isArray(E.q) || E.q.length !== 4) E.q = [0, 0, 0, 0];
      for (let j = 0; j < 4; j++) E.q[j] = (E.q[j] || 0) + Math.min(addC, Math.floor(day.qm[j] * scale));

      if (hitC || hitW || hitH) u.cap[day.d] = 1;
    }

    u.bids = [batch.bid].concat(u.bids).slice(0, BIDS_MAX);
    const baselineChanged = updateBaseline_(u, today);

    const oldD = day_(34);
    Object.keys(u.d).forEach(k => { if (k < oldD) delete u.d[k]; });
    const oldE = day_(28);
    Object.keys(u.e).forEach(k => { if (k < oldE) delete u.e[k]; });
    Object.keys(u.cap).forEach(k => { if (k < oldE) delete u.cap[k]; });

    save_(id, u);
    if (baselineChanged) clearBoardCache_(today);
    return { dup: false, late: late };
  });
  return state2_(id, { ack: batch.bid, dup: res.dup, late: res.late });
}

/* ---- 管理者用関数（仕様 4.8 / 7.3） ---- */

/** スクリプト プロパティ REMOVE_NAME に名前を入れて実行すると、その人を消す */
function adminRemove() {
  const name = props_().getProperty('REMOVE_NAME');
  if (!name) return;
  const all = props_().getProperties();
  Object.keys(all).forEach(k => {
    if (k.indexOf('u:') === 0 && JSON.parse(all[k]).n === name) { props_().deleteProperty(k); props_().deleteProperty('bk:' + k); }
  });
  props_().deleteProperty('REMOVE_NAME');
  clearBoardCache_(today_());
}

/** すべての u: を、同じスクリプト プロパティの中に bk: としてコピーする（v2 公開前に実行）。
 *  Googleドライブの権限を使わないで済むようにした（2026-12-23）。残すのは最新の1回分だけ */
function adminBackup() {
  const all = props_().getProperties(), copy = {};
  let count = 0, bytes = 0;
  Object.keys(all).forEach(k => {
    if (k.indexOf('bk:') !== 0) bytes += k.length + Utilities.newBlob(all[k]).getBytes().length;
    if (k.indexOf('u:') === 0) { copy['bk:' + k] = all[k]; count++; bytes += Utilities.newBlob(all[k]).getBytes().length; }
  });
  if (bytes > 450000) throw new Error('容量が足りないためバックアップできません（' + bytes + ' バイト）。');
  Object.keys(all).forEach(k => { if (k.indexOf('bk:') === 0) props_().deleteProperty(k); });
  copy['bk:at'] = new Date().toISOString();
  props_().setProperties(copy);
  Logger.log('Backup saved: ' + count + ' users');
  return { count: count, at: copy['bk:at'] };
}

/** adminBackup で取ったコピーから u: を書き戻す */
function adminRestore() {
  return locked_(() => {
    const all = props_().getProperties(), back = {};
    let restored = 0;
    Object.keys(all).forEach(k => { if (k.indexOf('bk:u:') === 0) { back[k.slice(3)] = all[k]; restored++; } });
    if (!restored) throw new Error('バックアップがありません。');
    props_().setProperties(back);
    clearBoardCache_(today_());
    Logger.log('Restored ' + restored + ' users.');
    return { restored: restored };
  });
}

/** 日ごとの統計・不明率・上限ヒット・d/e 差分をログに出す（個人名は出さない） */
function adminStats() {
  const all = props_().getProperties();
  const keys = Object.keys(all).filter(k => k.indexOf('u:') === 0);
  let totalBytes = 0;
  let e1Users = 0;
  const baseCounts = { none: 0, building: 0, short: 0, ready: 0 };
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(day_(i));
  const daily = {};
  days.forEach(d => { daily[d] = { active: 0, e1Count: 0, q: [0, 0, 0, 0], capHits: 0, deDiff: 0 }; });

  keys.forEach(k => {
    const raw = all[k];
    totalBytes += k.length + raw.length;
    const u = JSON.parse(raw);
    if (u.fv) e1Users++;
    const st = (u.b && u.b.st) ? u.b.st : 'none';
    baseCounts[st] = (baseCounts[st] || 0) + 1;

    days.forEach(d => {
      const dc = (u.d && u.d[d]) || 0;
      const eObj = u.e && u.e[d];
      if (dc > 0 || (eObj && eObj.w > 0)) daily[d].active++;
      if (eObj) {
        const ec = typeof eObj.c === 'number' ? eObj.c : dc;
        daily[d].e1Count += ec;
        if (Array.isArray(eObj.q)) {
          for (let j = 0; j < 4; j++) daily[d].q[j] += (eObj.q[j] || 0);
        }
        daily[d].deDiff += Math.abs(dc - ec);
      } else if (u.fv && dc > 0) {
        daily[d].deDiff += dc;
      }
      if (u.cap && u.cap[d]) daily[d].capHits++;
    });
  });

  const warnings = [];
  days.forEach(d => {
    const x = daily[d];
    x.modelUnkRate = x.e1Count > 0 ? Math.round((x.q[0] / x.e1Count) * 1000) / 1000 : 0;
    if (x.e1Count > 0 && x.modelUnkRate > 0.3) {
      const w = '[WARN] ' + d + ' モデル不明率 ' + Math.round(x.modelUnkRate * 100) + '% (>30%)';
      warnings.push(w);
      Logger.log(w);
    }
  });

  const summary = {
    today: today_(),
    totalUsers: keys.length,
    e1Users: e1Users,
    approxBytes: totalBytes,
    baseCounts: baseCounts,
    daily: daily,
    warnings: warnings
  };
  Logger.log(JSON.stringify(summary));
  return summary;
}

/* ---- 内部関数（doPost の一覧にないものは外から呼べない） ---- */
function props_() { return PropertiesService.getScriptProperties(); }
function cache_() { return CacheService.getScriptCache(); }
function isE1Off_() { return props_().getProperty('E1_OFF') === '1'; }
function day_(ago) { return Utilities.formatDate(new Date(Date.now() - ago * 864e5), 'Asia/Tokyo', 'yyyy-MM-dd'); }
function today_() { return day_(0); }
function hash_(s) { return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s))); }
function save_(id, u) { props_().setProperty('u:' + id, JSON.stringify(u)); }

function parseYmd_(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return NaN;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return NaN;
  return dt.getTime();
}

function addDays_(ymd, delta) {
  const ms = parseYmd_(ymd);
  const dt = new Date(ms + delta * 864e5);
  return dt.getUTCFullYear() + '-' +
    String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' +
    String(dt.getUTCDate()).padStart(2, '0');
}

function daysBetween_(a, b) {
  return Math.round((parseYmd_(b) - parseYmd_(a)) / 864e5);
}

function cleanName_(s) {
  const n = String(s || '').replace(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 20);
  if (!n) throw new Error('ニックネームを入れてください。');
  return n;
}

function auth_(id, token) {
  const raw = /^[\w-]{36}$/.test(String(id)) && props_().getProperty('u:' + id);
  const u = raw && JSON.parse(raw);
  if (!u || u.h !== hash_(token)) throw new Error('AUTH');
  return u;
}

function locked_(f) {
  const l = LockService.getScriptLock();
  if (!l.tryLock(10000)) throw new Error('混み合っています。もう一度お試しください。');
  try { return f(); } finally { l.releaseLock(); }
}

function validateBatch_(batch) {
  const bad = () => { throw new Error('不正なリクエストです。'); };
  if (!batch || typeof batch !== 'object' || Array.isArray(batch)) bad();
  if (typeof batch.bid !== 'string' || !/^[0-9a-f-]{36}$/.test(batch.bid)) bad();
  if (ACCEPTED_FV.indexOf(batch.fv) === -1) bad();
  if (!Number.isInteger(batch.cv) || batch.cv < 1 || batch.cv > MAX_CV) bad();
  if (!Array.isArray(batch.days) || batch.days.length < 1 || batch.days.length > 3) bad();
  const seen = {};
  for (let i = 0; i < batch.days.length; i++) {
    const day = batch.days[i];
    if (!day || typeof day !== 'object') bad();
    if (typeof day.d !== 'string' || isNaN(parseYmd_(day.d)) || seen[day.d]) bad();
    seen[day.d] = true;
    if (!Number.isInteger(day.c) || day.c < 0 || day.c > 100) bad();
    if (!Number.isInteger(day.w) || day.w < 0 || day.w > day.c * 20000) bad();
    if (day.im !== undefined && (!Number.isInteger(day.im) || day.im < 0 || day.im > day.w)) bad();
    if (!Number.isInteger(day.h) || day.h < 0 || day.h > 2000000) bad();
    if (!Number.isInteger(day.man) || day.man < 0 || day.man > day.c) bad();
    if (!Array.isArray(day.qm) || day.qm.length !== 4) bad();
    for (let j = 0; j < 4; j++) {
      if (!Number.isInteger(day.qm[j]) || day.qm[j] < 0 || day.qm[j] > day.c) bad();
    }
  }
}

function add_(id, token, limit) {
  locked_(() => {
    const u = auth_(id, token);
    const t = today_();
    const old = day_(34);
    if (!u.d) u.d = {};
    if ((u.d[t] || 0) >= limit) throw new Error('今日の記録の上限に達しました。');
    u.d[t] = (u.d[t] || 0) + 1;
    u.t = (u.t || 0) + 1;
    Object.keys(u.d).forEach(k => { if (k < old) delete u.d[k]; });
    save_(id, u);
  });
}

/** 基準期間の判定・延長（14→21→28→作り直し）。確定した場合に true を返す（仕様 4.5） */
function updateBaseline_(u, today) {
  if (!u || !u.b) return false;
  const b = u.b;
  if (b.st !== 'building' && b.st !== 'short') return false;
  const L = b.l || 14;
  const endEx = addDays_(b.s, L);
  if (today < endEx) return false;

  const endInc = addDays_(b.s, L - 1);
  const eMap = u.e || {};
  let n = 0, c = 0, W = 0;
  Object.keys(eMap).forEach(k => {
    if (k >= b.s && k <= endInc) {
      const obj = eMap[k];
      if (obj && obj.w > 0) {
        n++;
        W += obj.w;
        c += (typeof obj.c === 'number' ? obj.c : ((u.d && u.d[k]) || 0));
      }
    }
  });

  if (n >= 5 && c >= 20) {
    u.b = { s: b.s, l: L, end: endInc, st: 'ready', n: n, c: c, e: Math.round(W / n) };
    return true;
  }
  if (L < 28) {
    u.b = { s: b.s, l: L + 7, st: b.st, n: n, c: c, e: 0 };
    return updateBaseline_(u, today);
  }
  u.b = { s: today, l: 14, st: 'short', n: 0, c: 0, e: 0 };
  return false;
}

/** 1人分の直近7日（今日を含まない、基準期間後のみ）改善率を算出（仕様 4.5） */
function calcUserMetric_(u, today) {
  if (!u || !u.b || u.b.st !== 'ready' || !(u.b.e > 0)) {
    const st = (u && u.b && u.b.st === 'short') ? 'short' : 'building';
    return { status: st, r: null, eRecent: null, eBase: null };
  }
  const endInc = u.b.end || addDays_(u.b.s, (u.b.l || 14) - 1);
  const eMap = u.e || {};
  let n7 = 0, W7 = 0;
  for (let i = 1; i <= 7; i++) {
    const k = addDays_(today, -i);
    if (k <= endInc) continue;
    const obj = eMap[k];
    if (obj && obj.w > 0) {
      n7++;
      W7 += obj.w;
    }
  }
  if (n7 < 3) {
    return { status: 'rest', r: null, eRecent: null, eBase: u.b.e };
  }
  const eRecent = W7 / n7;
  const rawR = 1 - eRecent / u.b.e;
  const clipped = Math.max(-0.5, Math.min(0.5, rawR));
  const rPct = Math.round(clipped * 100);
  return { status: 'ready', r: rPct === 0 ? 0 : rPct, eRecent: eRecent, eBase: u.b.e };
}

function clearBoardCache_(today) {
  try { cache_().remove('board:' + today); } catch (e) {}
}

/** 全員分の改善率・順位・チーム目標を計算し CacheService に6時間保存（仕様 4.5 A-5 / 4.6） */
function getBoardData_(today) {
  const key = 'board:' + today;
  try {
    const cached = cache_().get(key);
    if (cached) return JSON.parse(cached);
  } catch (e) {}

  const all = props_().getProperties();
  const eligible = [];
  let sumRecent = 0, sumBase = 0;

  Object.keys(all).forEach(k => {
    if (k.indexOf('u:') !== 0) return;
    const uid = k.slice(2);
    const u = JSON.parse(all[k]);
    if (u.fv !== CURRENT_FV) return;
    const m = calcUserMetric_(u, today);
    if (m.status === 'ready') {
      eligible.push({ id: uid, n: u.n, r: m.r });
      sumRecent += m.eRecent;
      sumBase += m.eBase;
    }
  });

  eligible.sort((a, b) => {
    if (b.r !== a.r) return b.r - a.r;
    return String(a.n).localeCompare(String(b.n), 'ja');
  });

  const rows = eligible.map((x, idx) => {
    let rank = idx + 1;
    if (idx > 0 && eligible[idx - 1].r === x.r) {
      // 同率は同順位
      let j = idx - 1;
      while (j > 0 && eligible[j - 1].r === x.r) j--;
      rank = j + 1;
    }
    return { id: x.id, n: x.n, r: x.r, k: rank };
  });

  let team = null;
  if (eligible.length >= TEAM_MIN_USERS && sumBase > 0) {
    const tPct = Math.round((1 - sumRecent / sumBase) * 100);
    team = { pct: tPct === 0 ? 0 : tPct, goal: TEAM_GOAL_PCT };
  }

  const data = { count: eligible.length, rows: rows, team: team };
  try { cache_().put(key, JSON.stringify(data), BOARD_CACHE_SEC); } catch (e) {}
  return data;
}

/** v1 応答: 他人の行を返さず自分の1行だけにする（仕様 4.1 S-3 / K5） */
function state_(id) {
  const raw = props_().getProperty('u:' + id);
  const me = JSON.parse(raw);
  const days = [];
  for (let i = 0; i < 30; i++) days.push(day_(i));
  const sum = (u, n) => days.slice(0, n).reduce((s, k) => s + ((u.d && u.d[k]) || 0), 0);
  const rank = [{ n: me.n, w: sum(me, 7), m: sum(me, 30), t: me.t || 0, me: true }];
  return {
    today: days[0],
    name: me.n,
    total: me.t || 0,
    days: days.slice(0, 7).reverse().map(k => ({ d: k, c: (me.d && me.d[k]) || 0 })),
    rank: rank,
    limit: LIMIT_PER_DAY
  };
}

/** 参加者全員の直近7日の電力（mWh）。q=質問、im=画像、合計は q+im。IDは返さない（2026-12-23 追加） */
function week_(id) {
  const all = props_().getProperties(), days = [];
  for (let i = 0; i < 7; i++) days.push(day_(i));
  return Object.keys(all).filter(k => k.indexOf('u:') === 0).map(k => {
    const u = JSON.parse(all[k]);
    let q = 0, im = 0;
    days.forEach(d => {
      const E = (u.e && u.e[d]) || {};
      im += (E.im || 0) + ((u.i && u.i[d]) || 0) * V1_IMG_MWH;
      q += Math.max(0, (E.w || 0) - (E.im || 0));
      // 回数だけ送る古い版の分は1回0.24 Whとして足す
      q += Math.max(0, ((u.d && u.d[d]) || 0) - (E.c || 0)) * V1_ASK_MWH;
    });
    return { n: u.n, q: q, im: im, me: k === 'u:' + id };
  });
}

/** v2 応答: 最小化（他人のID、自分の b.e / bids / cap / q は返さない。仕様 4.7） */
function state2_(id, opts) {
  opts = opts || {};
  const today = today_();
  const me = JSON.parse(props_().getProperty('u:' + id));
  const eMap = me.e || {};
  const dMap = me.d || {};
  const days7 = [];
  for (let i = 6; i >= 0; i--) {
    const k = day_(i);
    const eObj = eMap[k];
    days7.push({
      d: k,
      c: eObj && typeof eObj.c === 'number' ? eObj.c : (dMap[k] || 0),
      w: eObj ? (eObj.w || 0) : 0,
      im: eObj ? (eObj.im || 0) : 0,
      h: eObj ? (eObj.h || 0) : 0
    });
  }

  const metric = calcUserMetric_(me, today);
  let baseInfo;
  if (!me.b) {
    baseInfo = { st: 'building', left: 14 };
  } else if (me.b.st === 'ready') {
    baseInfo = { st: 'ready', left: 0 };
  } else {
    const endEx = addDays_(me.b.s, me.b.l || 14);
    baseInfo = { st: me.b.st, left: Math.max(0, daysBetween_(today, endEx)) };
  }

  const bd = getBoardData_(today);
  let board;
  if (bd.count >= BOARD_MIN_USERS) {
    board = {
      status: 'ok',
      rows: bd.rows.map(row => ({ n: row.n, r: row.r, k: row.k, me: row.id === id }))
    };
  } else {
    board = { status: 'few', rows: null };
  }

  return {
    srv: 'v2',
    fv: CURRENT_FV,
    today: today,
    cfg: { e1: !isE1Off_(), minClient: MIN_CLIENT },
    ack: opts.ack || null,
    dup: !!opts.dup,
    late: opts.late || 0,
    me: {
      name: me.n,
      days: days7,
      base: baseInfo,
      r: metric.r,
      status: metric.status
    },
    week: week_(id),
    board: board,
    team: bd.team,
    caps: { c: LIMIT_PER_DAY, w: DAY_W_CAP }
  };
}
