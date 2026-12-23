if (typeof importScripts === 'function') {
  importScripts('common.js', 'estimator.js');
}
const db = chrome.storage.local;
let q = Promise.resolve(); // 保存の順番待ち
const lock = f => { const r = q.then(f); q = r.catch(e => { console.error(e); GM.diag('bg', 'エラー ' + (e && e.message)); }); return r; };

const BACKOFF_MINS = [1, 2, 4, 8, 16, 30];
const EV_EXPIRE_MS = 12 * 60 * 1000; // B-7: research打ち切り(600秒)より長くし、done2確定を先に受け取る（監査20261219 指摘6）
const ACC_AGE_MS = 5 * 60 * 1000;    // B-4(a): 最古事象から5分
const ACC_COUNT_FLUSH = 20;          // B-4(b): 20回以上
const MAX_BATCH_DAYS = 3;            // B-9
const MAX_DAY_C = 100;               // B-9
const MAX_DAY_H = 2000000;           // B-9

function clientVersion() {
  try { return chrome.runtime.getManifest?.().version || '2.9.0'; } catch { return '2.9.0'; }
}

function makeUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

async function api(f, ...a) {
  let j;
  try {
    const r = await fetch(GM.api, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ f, a }),
      credentials: 'omit',
      signal: AbortSignal.timeout(30000)
    });
    j = await r.json();
  } catch {
    throw Error('サーバーにつながりませんでした。通信を確認してください。');
  }
  if (j.error) throw Error(String(j.error).replace(/^Error:\s*/, ''));
  return j.ok;
}

async function badge() {
  const n = GM.today(await db.get(null));
  await chrome.action.setBadgeBackgroundColor({ color: '#d4261f' });
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
}

/* ---- v1 (Phase 1) 記録・送信 ---- */
const add = (n, how) => lock(async () => {
  const { days = {}, pending = 0, me } = await db.get(['days', 'pending', 'me']);
  const t = GM.day(), old = GM.day(40);
  days[t] = (days[t] || 0) + n;
  for (const k in days) if (k < old) delete days[k];
  await db.set({ days, pending: me ? pending + n : 0, last: Date.now(), how });
  await badge();
});

let sending = false;
async function flush() {
  if (sending) return;
  sending = true;
  try {
    for (;;) {
      const { me, pending = 0 } = await db.get(['me', 'pending']);
      if (!me || pending < 1) break;
      const state = await api('record', me.id, me.token);
      await lock(async () => {
        const x = await db.get(['me', 'pending']);
        if (x.me?.id === me.id) {
          await db.set({ state, pending: Math.max(0, (x.pending || 0) - 1), error: '', synced: Date.now() });
        }
      });
    }
  } catch (e) { await fail(e); }
  sending = false;
  await badge();
}

async function fail(e) {
  const m = e.message;
  if (m === 'AUTH') {
    await db.remove(['me', 'state', 'state2', 'pending', 'acc', 'out', 'badOut', 'backoff']);
    await db.set({ error: 'ランキングの記録が見つかりません。もう一度参加してください。' });
  } else if (/上限/.test(m)) {
    await db.set({ pending: 0, error: m });
  } else {
    await db.set({ error: m });
  }
}

/* ---- v2 (Phase 2 / e1) 記録・バッチ送信 ---- */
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

async function handleAsk2(m) {
  let shouldTrigger = false;
  let fallbackV1 = false;
  let sendV1 = false;
  await lock(async () => {
    const o = await db.get(['cv', 'state2', 'me', 'ev', 'ed', 'acc', 'v1Fallback', 'days', 'pending']);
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
      if (accCount >= ACC_COUNT_FLUSH) shouldTrigger = true;
    } else if (sendV1) {
      const t = GM.day(), oldDay = GM.day(40);
      days[t] = (days[t] || 0) + 1;
      for (const k in days) if (k < oldDay) delete days[k];
      pending += 1;
    }

    await db.set({ ev, ed, acc, days, pending, last: now, how: m.how || (isManual ? 'manual' : 'send') });
    await badge();
  });

  if (fallbackV1) {
    await add(1, m.how || 'send');
    await flush();
    return;
  }
  if (sendV1) await flush();
  else if (shouldTrigger) flush2(false);
}

async function handleDone2(m) {
  await lock(async () => {
    const o = await db.get(['cv', 'state2', 'v1Fallback', 'ev', 'ed', 'acc', 'me']);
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
    // 仕様 F-5: 打ち切り時は途中までの文字数を使いつつ OUT 不明フラグを立てる
    if (fin.partial) finalEst.qm |= GE.Q.OUT;

    if (!ed[entry.d]) ed[entry.d] = emptyEd();
    applyDeltaToBucket(ed[entry.d], entry.est, finalEst);
    if (o.me && acc[entry.d] && acc[entry.d].c > 0) {
      applyDeltaToBucket(acc[entry.d], entry.est, finalEst);
    }

    // more: 文字まで数えたが、画像があとから出るかもしれない。控えを残し、次の done2 では増えた分だけを足す
    const added = finalEst.w - (entry.shown || 0);
    if (fin.more) ev[m.eid] = { ...entry, est: finalEst, shown: finalEst.w };
    else delete ev[m.eid];
    const out = { ev, ed, acc, last: Date.now() };
    if (added > 0) out.lastDone = { eid: m.eid, w: added, partial: !!fin.partial, t: Date.now() };
    await db.set(out);
    await badge();
  });
}

// B-7: 12分以上未確定の ev を出力不明(F4)のまま確定して削除
async function expireEv(now = Date.now()) {
  await lock(async () => {
    const { ev } = await db.get('ev');
    if (!ev || typeof ev !== 'object') return;
    let changed = false;
    for (const eid in ev) {
      if (now - (ev[eid]?.t || 0) >= EV_EXPIRE_MS) {
        delete ev[eid];
        changed = true;
      }
    }
    if (changed) await db.set({ ev });
  });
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

// B-3 / B-9: acc を out に封印（1件のみ、3日上限・日上限クランプ）
async function seal(force = false, now = Date.now()) {
  let sealed = false;
  await lock(async () => {
    const o = await db.get(['me', 'cv', 'state2', 'ev', 'acc', 'out', 'v1Fallback']);
    if (!o.me || !GM.e1Enabled(o) || o.v1Fallback) return;
    if (o.out) { sealed = true; return; }
    const acc = o.acc || {};
    const ev = o.ev || {};
    if (!accReadyToSeal(acc, ev, now, force)) return;

    const openDays = new Set();
    for (const eid in ev) if (ev[eid]?.d) openDays.add(ev[eid].d);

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
    if (batchDays.length === 0) return;

    const out = {
      bid: makeUuid(),
      fv: GE.FV,
      cv: o.cv || GM.CV,
      client: clientVersion(),
      days: batchDays
    };
    await db.set({ out, acc });
    sealed = true;
  });
  return sealed;
}

// v1 へ戻す前に out を同じ bid で1回だけ再送して確認する（監査20261219 指摘7）。
// 成功/dup なら記録済みとして out を消す。E1_OFF・通信失敗など確認できない場合は
// 二重計上を避けるため out を badOut に隔離し、回数を v1 pending へ回さない。
async function reconcileOut() {
  const snap = await db.get(['me', 'out']);
  if (!snap.me || !snap.out) return;
  const batch = snap.out;
  try {
    const state2 = await api('record2', snap.me.id, snap.me.token, batch);
    await lock(async () => {
      const x = await db.get(['me', 'out']);
      if (x.me?.id === snap.me.id && x.out?.bid === batch.bid) {
        await db.set({ state2, out: null, synced: Date.now() });
      }
    });
  } catch (e) {
    await lock(async () => {
      const x = await db.get(['me', 'out']);
      if (x.me?.id === snap.me.id && x.out?.bid === batch.bid) {
        await db.set({
          out: null,
          badOut: { at: Date.now(), error: 'v1移行前に記録済みか確認できず隔離: ' + e.message, batch }
        });
      }
    });
  }
}

// acc の未送信回数を pending に移して e1 送信キューを空にする（out は reconcileOut 済み前提）
async function moveE1ToPending(extra = {}, opts = {}) {
  // opts.outUnrecorded: v1サーバー確認済み等、out が未記録と確定している場合のみ回数を移す
  if (!opts.outUnrecorded) await reconcileOut();
  await lock(async () => {
    const o = await db.get(['pending', 'acc', 'out', 'state2']);
    let moved = 0;
    if (opts.outUnrecorded && o.out && Array.isArray(o.out.days)) {
      for (const d of o.out.days) moved += Math.max(0, Math.floor(d.c || 0));
    }
    if (o.acc && typeof o.acc === 'object') {
      for (const k in o.acc) moved += Math.max(0, Math.floor(o.acc[k]?.c || 0));
    }
    const patch = typeof extra === 'function' ? extra(o, moved) : extra;
    await db.set({
      pending: (o.pending || 0) + moved,
      // ev は残す: 生成中のローカル確定（done2）を v1 移行で捨てない
      acc: {},
      out: null,
      backoff: { tries: 0, nextAt: 0 },
      ...patch
    });
  });
}

// B-5: 旧サーバー（record2なし）へ戻された場合、acc と out の回数を pending に移して v1 に切り替え
async function fallbackToV1Server() {
  // 以前 v2 だった形跡（state2.srv==='v2'）がなければ out は未記録確定として回数を移す。
  // v2 からロールバックされた可能性がある場合は二重計上防止のため隔離側に倒す。
  const { state2 } = await db.get('state2');
  await moveE1ToPending({ v1Fallback: true, error: '' }, { outUnrecorded: state2?.srv !== 'v2' });
  await flush();
}

let sending2 = false;
async function flush2(force = false) {
  if (sending2) return;
  sending2 = true;
  try {
    await expireEv();
    const o0 = await db.get(['me', 'cv', 'state2', 'pending', 'out', 'acc', 'backoff', 'v1Fallback']);
    if (!o0.me) return;
    if (!GM.e1Enabled(o0) || o0.v1Fallback) {
      await flush();
      return;
    }
    // B-8: v1 の未送信が残っていれば先に送り切る
    if (o0.pending > 0) {
      await flush();
    }

    for (let rounds = 0; rounds < 5; rounds++) {
      const cur = await db.get(['me', 'cv', 'state2', 'out', 'acc', 'backoff', 'v1Fallback']);
      if (!cur.me || !GM.e1Enabled(cur) || cur.v1Fallback) break;
      if (cur.out && !force && (cur.backoff?.nextAt || 0) > Date.now()) break;
      if (!cur.out) {
        const didSeal = await seal(force);
        if (!didSeal) break;
      }
      const snap = await db.get(['me', 'out']);
      if (!snap.me || !snap.out) break;
      const batch = snap.out;

      try {
        const state2 = await api('record2', snap.me.id, snap.me.token, batch);
        await lock(async () => {
          const x = await db.get(['me', 'out']);
          if (x.me?.id === snap.me.id && x.out?.bid === batch.bid) {
            await db.set({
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
          await flush();
          break;
        }
        // 残りの acc があれば継続（force時のみ連続送信）
        if (!force) break;
      } catch (e) {
        const msg = e.message;
        if (msg === 'AUTH') {
          await fail(e);
          break;
        }
        // 緊急停止 E1_OFF: acc/out の回数を pending に移し v1 で送信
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
          await flush();
          break;
        }
        // B-5: サーバーに record2 が無い（v1へロールバックされた）か、v2 での検証エラーかを確認
        if (/不正なリクエスト/.test(msg)) {
          let probe = 'unknown';
          let st2 = null;
          try {
            st2 = await api('getState2', snap.me.id, snap.me.token);
            probe = 'v2';
          } catch (e2) {
            if (e2.message === 'AUTH') {
              await fail(e2);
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
              await flush();
              break;
            }
            // v2 サーバーが確認できた上での検証エラー: 永久停止を防ぐため out を隔離・破棄し error に残す
            await lock(async () => {
              const x = await db.get(['me', 'out']);
              if (x.me?.id === snap.me.id && x.out?.bid === batch.bid) {
                await db.set({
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
        // 通信エラー等: out（同じ bid）を保持したまま指数バックオフ（1→2→4→8→16→30分）
        await lock(async () => {
          const x = await db.get('backoff');
          const tries = (x.backoff?.tries || 0);
          const mins = BACKOFF_MINS[Math.min(tries, BACKOFF_MINS.length - 1)];
          await db.set({
            backoff: { tries: tries + 1, nextAt: Date.now() + mins * 60000 },
            error: msg
          });
        });
        break;
      }
    }
  } finally {
    sending2 = false;
    await badge();
  }
}

async function refresh() {
  const o = await db.get(['me', 'pending', 'cv', 'state2', 'acc', 'out', 'v1Fallback']);
  if (!o.me) return;
  if (GM.optedIn(o)) {
    await expireEv();
    if (o.pending > 0) await flush();
    if (o.state2?.cfg?.e1 !== false && !o.v1Fallback && (o.out || Object.keys(o.acc || {}).length > 0)) {
      await flush2(true);
      const after = await db.get(['out', 'state2']);
      if (after.state2 && !after.out && after.state2?.cfg?.e1 !== false) return;
    }
    try {
      const state2 = await api('getState2', o.me.id, o.me.token);
      await lock(async () => {
        const x = await db.get('me');
        if (x.me?.id === o.me.id) {
          await db.set({ state2, v1Fallback: false, error: '', synced: Date.now() });
        }
      });
      if (state2?.cfg?.e1 !== false) {
        await badge();
        return;
      }
      await moveE1ToPending({ error: '' });
    } catch (e) {
      if (e.message === 'AUTH') { await fail(e); await badge(); return; }
      if (/不正なリクエスト/.test(e.message)) {
        await fallbackToV1Server();
      } else {
        await fail(e);
        await badge();
        return;
      }
    }
  }
  // v1 refresh
  const o1 = await db.get(['me', 'pending']);
  if (!o1.me) return;
  if (o1.pending) return flush();
  try {
    const state = await api('getState', o1.me.id, o1.me.token);
    await lock(async () => {
      const x = await db.get(['me', 'pending']);
      if (x.me?.id === o1.me.id && !x.pending) await db.set({ state, error: '', synced: Date.now() });
    });
  } catch (e) { await fail(e); }
  await badge();
}

const run = {
  async join({ nick, code }) {
    const me = await api('register', nick, code);
    const o = await db.get(['cv', 'days', 'ed', 'me']);
    if (GM.optedIn(o)) {
      let state2 = null, state = null, isV1 = false;
      try { state2 = await api('getState2', me.id, me.token); }
      catch (e) {
        if (/不正なリクエスト/.test(e.message)) { isV1 = true; state = await api('getState', me.id, me.token); }
        else throw e;
      }
      await lock(async () => {
        const t = GM.jstDay(0);
        const curEd = (o.ed || {})[t];
        const acc = {};
        // 既に参加済みだった場合、ed は旧アカウント送信済み分を含むため再送しない
        if (!o.me && !isV1 && curEd && curEd.c > 0 && curEd.c <= 50) {
          acc[t] = {
            c: curEd.c,
            w: curEd.w,
            im: curEd.im || 0,
            h: curEd.h || 0,
            man: curEd.man || 0,
            qm: Array.isArray(curEd.qm) ? [...curEd.qm] : [0, 0, 0, 0],
            firstAt: Date.now()
          };
        }
        await db.set({
          me,
          state: state || null,
          state2: state2 || null,
          v1Fallback: isV1,
          error: '',
          synced: Date.now(),
          pending: isV1 && !o.me ? Math.min(50, Math.max((o.days || {})[GM.day()] || 0, curEd?.c || 0)) : 0,
          acc,
          out: null,
          backoff: { tries: 0, nextAt: 0 }
        });
      });
      if (isV1) await flush(); else await flush2(true);
      return;
    }
    const state = await api('getState', me.id, me.token);
    await lock(async () => {
      const { days = {} } = await db.get('days');
      await db.set({ me, state, error: '', synced: Date.now(), pending: o.me ? 0 : Math.min(50, days[GM.day()] || 0) });
    });
    flush();
  },

  async link({ code }) {
    const [id, token] = String(code).trim().split('.');
    const o = await db.get(['cv', 'me', 'days', 'ed', 'pending', 'acc', 'out', 'backoff', 'state2', 'v1Fallback']);
    const sameAccount = o.me?.id === id;
    const firstLink = !o.me;
    if (GM.optedIn(o)) {
      let state2 = null, state = null, isV1 = false;
      try { state2 = await api('getState2', id, token || ''); }
      catch (e) {
        if (e.message === 'AUTH') throw Error('引き継ぎコードが正しくありません。');
        if (/不正なリクエスト/.test(e.message)) {
          isV1 = true;
          try { state = await api('getState', id, token || ''); }
          catch (e2) { throw Error(e2.message === 'AUTH' ? '引き継ぎコードが正しくありません。' : e2.message); }
        } else throw e;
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
      if (isV1) await flush(); else await flush2(true);
      await badge();
      return;
    }
    let state;
    try { state = await api('getState', id, token || ''); }
    catch (e) { throw Error(e.message === 'AUTH' ? '引き継ぎコードが正しくありません。' : e.message); }
    await lock(() => db.set({
      me: { id, token }, state,
      state2: sameAccount ? (o.state2 || null) : null,
      v1Fallback: sameAccount ? !!o.v1Fallback : false,
      error: '', synced: Date.now(),
      pending: sameAccount ? (o.pending || 0) : firstLink ? Math.min(50, (o.days || {})[GM.day()] || 0) : 0,
      acc: sameAccount ? (o.acc || {}) : {},
      out: sameAccount ? (o.out || null) : null
    }));
    await flush();
    await badge();
  },

  async rename({ nick }) {
    const { me, cv } = await db.get(['me', 'cv']);
    const state = await api('rename', me.id, me.token, nick);
    await db.set({ state });
    if (GM.optedIn({ cv })) {
      try {
        const state2 = await api('getState2', me.id, me.token);
        await db.set({ state2 });
      } catch {}
    }
  },

  async leave() {
    const { me } = await db.get('me');
    await api('leave', me.id, me.token);
    await lock(() => db.remove(['me', 'state', 'state2', 'pending', 'synced', 'acc', 'out', 'badOut', 'backoff', 'v1Fallback']));
    await badge();
  },

  // B-8: 同意の切り替え（オン時は v1 pending を送り切ってから e1 へ、オフ時は acc/out の回数を pending へ移し v1 へ）
  async setConsent({ on }) {
    const enable = !!on;
    if (enable) {
      const { me, pending = 0 } = await db.get(['me', 'pending']);
      if (me && pending > 0) {
        await flush();
      }
      await lock(() => db.set({ cv: GM.CV, cvPrompted: GM.CV }));
      await refresh();
    } else {
      await moveE1ToPending({
        cv: 0,
        cvPrompted: GM.CV
      });
      await refresh();
    }
    await badge();
  },

  async dismissConsent() {
    await lock(() => db.set({ cvPrompted: GM.CV }));
  },

  refresh
};

function handleMessage(m, s, reply) {
  if (m && /^(ask|ask2|done2)$/.test(m.k)) GM.diag('bg', '受信 ' + m.k + (m.how ? ' ' + m.how : ''));
  if (m?.k === 'ask') {
    db.get(['cv', 'state2', 'v1Fallback']).then(o => {
      if (m.how === 'manual' && GM.e1Enabled(o)) {
        return handleAsk2({ k: 'ask2', how: 'manual', f: { manual: true } }).then(() => flush2(true));
      }
      return add(1, m.how || 'manual').then(flush);
    }).then(() => reply(true), () => reply(false));
    return true;
  }
  if (m?.k === 'ask2') {
    handleAsk2(m).then(() => reply(true), () => reply(false));
    return true;
  }
  if (m?.k === 'done2') {
    handleDone2(m).then(() => reply(true), () => reply(false));
    return true;
  }
  if (m?.k === 'openPopup') {
    if (!s?.tab?.url?.startsWith('https://gemini.google.com/') || !chrome.action.openPopup) { reply(false); return; }
    chrome.action.openPopup({ windowId: s.tab.windowId }).then(() => reply(true), () => reply(false));
    return true;
  }
  if (m?.k === 'panelOpen') {
    refresh().then(() => reply(true), () => reply(false));
    return true;
  }
  if (m?.k === 'setConsent' || m?.k === 'dismissConsent') {
    const extUrl = chrome.runtime.getURL('');
    const allowed = s?.url?.startsWith(extUrl) || s?.tab?.url?.startsWith('https://gemini.google.com/');
    if (!allowed) return;
    run[m.k](m).then(() => reply({}), e => reply({ error: e.message }));
    return true;
  }
  if (Object.hasOwn(run, m?.k ?? '') && s?.url?.startsWith(chrome.runtime.getURL(''))) {
    run[m.k](m).then(() => reply({}), e => reply({ error: e.message }));
    return true;
  }
}

async function onAlarm() {
  await expireEv();
  const o = await db.get(['cv', 'state2', 'v1Fallback']);
  if (GM.e1Enabled(o) && !o.v1Fallback) {
    await flush2(false);
  } else {
    await flush();
  }
}

async function init() {
  await expireEv();
  await lock(async () => {
    const x = await db.get(['ed', 'acc']);
    const a = GM.foldImages(x.ed), b = GM.foldImages(x.acc);
    if (a || b) await db.set({ ...(x.ed ? { ed: x.ed } : {}), ...(x.acc ? { acc: x.acc } : {}) });
  });
  if (!await chrome.alarms.get('flush')) {
    await chrome.alarms.create('flush', { periodInMinutes: 1 });
  }
  // 最初から「くわしい推定」を使う（2026-12-23 方針変更）。同意画面は出さない。
  // まだ一度も選んでいない人（cvPrompted なし）だけが対象。自分でオフにした人はそのまま。設定からオフにできる。
  const c = await db.get(['cv', 'cvPrompted']);
  if (!c.cvPrompted && !GM.optedIn(c)) await run.setConsent({ on: true });
  await badge();
}

chrome.runtime.onMessage.addListener(handleMessage);
chrome.alarms.onAlarm.addListener(() => onAlarm());
chrome.runtime.onStartup.addListener(() => init().then(refresh));
chrome.runtime.onInstalled.addListener(async () => {
  await init();
  for (const t of await chrome.tabs.query({ url: 'https://gemini.google.com/*' })) {
    chrome.scripting.executeScript({
      target: { tabId: t.id },
      files: ['common.js', 'estimator.js', 'home.js', 'detect.js', 'content.js']
    }).catch(() => {});
  }
});

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    api, add, flush, handleAsk2, handleDone2, expireEv, seal, flush2,
    refresh, run, handleMessage, onAlarm, init, fallbackToV1Server,
    BACKOFF_MINS, EV_EXPIRE_MS, ACC_AGE_MS, ACC_COUNT_FLUSH
  };
}
