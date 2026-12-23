'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function createHarness() {
  let store = {};
  let badgeText = '';
  const alarms = new Map();
  let fetchHandler = async () => ({ ok: {} });

  const storageLocal = {
    async get(keys) {
      if (keys == null) return structuredClone(store);
      if (typeof keys === 'string') return { [keys]: structuredClone(store[keys]) };
      if (Array.isArray(keys)) {
        const res = {};
        for (const k of keys) if (k in store) res[k] = structuredClone(store[k]);
        return res;
      }
      return structuredClone(store);
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) store[k] = structuredClone(v);
    },
    async remove(keys) {
      for (const k of (Array.isArray(keys) ? keys : [keys])) delete store[k];
    }
  };

  globalThis.chrome = {
    storage: { local: storageLocal },
    action: {
      async setBadgeBackgroundColor() {},
      async setBadgeText({ text }) { badgeText = text; }
    },
    alarms: {
      async get(name) { return alarms.get(name) || null; },
      async create(name, info) { alarms.set(name, info); },
      onAlarm: { addListener() {} }
    },
    runtime: {
      getManifest() { return { version: '2.4.0' }; },
      getURL(p) { return 'chrome-extension://testid/' + (p || ''); },
      onMessage: { addListener() {} },
      onStartup: { addListener() {} },
      onInstalled: { addListener() {} }
    },
    tabs: { async query() { return []; } },
    scripting: { async executeScript() {} }
  };

  globalThis.GM = require('../extension/common.js');
  globalThis.GE = require('../extension/estimator.js');
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    const resp = await fetchHandler(body.f, body.a);
    return { async json() { return resp; } };
  };

  const bgPath = path.resolve(__dirname, '../extension/background.js');
  delete require.cache[bgPath];
  const bg = require(bgPath);

  return {
    bg,
    getStore: () => structuredClone(store),
    setStore: async obj => { store = structuredClone(obj); },
    getBadge: () => badgeText,
    setFetch: fn => { fetchHandler = fn; }
  };
}

describe('background.js (仕様 3章・X-4)', () => {
  let h;
  beforeEach(() => { h = createHarness(); });

  it('X-4(a): 送信失敗しても out の bid が変わらず、バックオフが伸びる', async () => {
    await h.setStore({
      cv: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' }
    });
    const calls = [];
    h.setFetch(async (fn, args) => {
      calls.push({ fn, args });
      throw new Error('network down');
    });

    await h.bg.handleAsk2({
      k: 'ask2', eid: 'e1', how: 'send',
      f: { model: 'flash', think: 'off', inChars: { ja: 60, other: 0 }, files: 0 }
    });
    await h.bg.handleDone2({
      k: 'done2', eid: 'e1',
      f: { outChars: { ja: 500, other: 0 }, images: 0, videos: 0, partial: false }
    });

    await h.bg.flush2(true);
    const s1 = h.getStore();
    assert.ok(s1.out, 'out が残っていること');
    const bid1 = s1.out.bid;
    assert.match(bid1, /^[0-9a-f-]{36}$/);
    assert.equal(s1.out.days[0].w, 241);
    assert.equal(s1.backoff.tries, 1);

    await h.bg.flush2(true);
    const s2 = h.getStore();
    assert.equal(s2.out.bid, bid1, '再送でも bid が変わらないこと');
    assert.equal(s2.backoff.tries, 2);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].args[2].bid, calls[1].args[2].bid);
  });

  it('X-4(b): 重複応答 (dup:true) で二重に引かれず out が消える', async () => {
    await h.setStore({
      cv: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' }
    });
    h.setFetch(async (fn, args) => {
      assert.equal(fn, 'record2');
      return { ok: { srv: 'v2', fv: 'e1', cfg: { e1: true }, ack: args[2].bid, dup: true, me: { name: 'A', days: [], base: { st: 'building', left: 14 }, r: null, status: 'building' }, board: { status: 'few', rows: null }, team: null } };
    });

    await h.bg.handleAsk2({ k: 'ask2', eid: 'e1', how: 'send', f: { model: 'flash', think: 'off', inChars: { ja: 60, other: 0 }, files: 0 } });
    await h.bg.handleDone2({ k: 'done2', eid: 'e1', f: { outChars: { ja: 500, other: 0 }, images: 0, videos: 0 } });
    await h.bg.flush2(true);

    const s = h.getStore();
    assert.equal(s.out, null);
    assert.deepEqual(s.acc, {});
    assert.equal(s.state2.dup, true);
  });

  it('X-4(c): done2 が来なくても12分で（監査20261219 指摘6: research打ち切り600秒より長い） F4 (出力不明) として確定し送信できる', async () => {
    await h.setStore({
      cv: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' }
    });
    await h.bg.handleAsk2({
      k: 'ask2', eid: 'stuck1', how: 'send',
      f: { model: 'flash', think: 'off', inChars: { ja: 60, other: 0 }, files: 0 }
    });
    const before = h.getStore();
    assert.ok(before.ev.stuck1, 'ev に未確定事象が残っている');

    assert.ok(h.bg.EV_EXPIRE_MS > 600000, '期限は research 打ち切り(600秒)より長い');
    // 12分経過をシミュレート
    await h.bg.expireEv(Date.now() + h.bg.EV_EXPIRE_MS + 1000);
    const after = h.getStore();
    assert.equal(after.ev.stuck1, undefined, 'ev が確定削除されている');

    const dayKey = globalThis.GM.jstDay(0);
    assert.equal(after.ed[dayKey].c, 1);
    assert.equal(after.ed[dayKey].w, 241);
    assert.deepEqual(after.ed[dayKey].qm, [0, 0, 0, 1], 'OUT 不明フラグのみ立つ');

    const sealed = await h.bg.seal(true);
    assert.equal(sealed, true);
  });

  it('done2 の負の差分（短い回答）および partial:true (OUT不明維持) が正しく反映される', async () => {
    await h.setStore({
      cv: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' }
    });
    await h.bg.handleAsk2({
      k: 'ask2', eid: 'short1', how: 'send',
      f: { model: 'flash', think: 'off', inChars: { ja: 60, other: 0 }, files: 0 }
    });
    // 暫定は outDef=500 → w=241。確定は outChars={ja:10,other:0} → w=45, partial:true → qm[3]=1
    await h.bg.handleDone2({
      k: 'done2', eid: 'short1',
      f: { outChars: { ja: 10, other: 0 }, images: 0, videos: 0, partial: true }
    });
    const d = globalThis.GM.jstDay(0);
    const s = h.getStore();
    assert.equal(s.ed[d].w, 45);
    assert.equal(s.acc[d].w, 45);
    assert.deepEqual(s.ed[d].qm, [0, 0, 0, 1]);
  });

  it('X-4(d): record2 が無い旧サーバー (v1) で acc/out 回数を pending に移し v1 record に戻る', async () => {
    await h.setStore({
      cv: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' }
    });
    const called = [];
    h.setFetch(async fn => {
      called.push(fn);
      if (fn === 'record2' || fn === 'getState2') return { error: '不正なリクエストです。' };
      if (fn === 'record') return { ok: { today: '2026-12-16', name: 'A', total: 1, days: [], rank: [{ n: 'A', w: 1, m: 1, t: 1, me: true }], limit: 500 } };
      return { ok: {} };
    });

    await h.bg.handleAsk2({ k: 'ask2', eid: 'v1a', how: 'send', f: { model: 'flash', think: 'off', inChars: { ja: 60, other: 0 } } });
    await h.bg.handleDone2({ k: 'done2', eid: 'v1a', f: { outChars: { ja: 500, other: 0 }, images: 0, videos: 0 } });
    await h.bg.handleAsk2({ k: 'ask2', eid: 'v1b', how: 'manual', f: { manual: true } });

    await h.bg.flush2(true);
    const s = h.getStore();
    assert.equal(s.v1Fallback, true);
    assert.equal(s.out, null);
    assert.deepEqual(s.acc, {});
    assert.equal(s.pending, 0, '2回分すべて v1 record で送信完了');
    assert.equal(called.filter(x => x === 'record').length, 2);
  });

  it('B-8: 同意オンで v1 pending を送り切ってから cv=1 に切り替わる', async () => {
    await h.setStore({
      cv: 0,
      pending: 2,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' }
    });
    const order = [];
    h.setFetch(async fn => {
      order.push(fn);
      if (fn === 'record') return { ok: { today: '2026-12-16', name: 'A', total: 2, days: [], rank: [], limit: 500 } };
      if (fn === 'getState2') return { ok: { srv: 'v2', fv: 'e1', cfg: { e1: true }, me: { name: 'A', days: [], base: { st: 'building', left: 14 }, r: null, status: 'building' }, board: { status: 'few', rows: null }, team: null } };
      return { ok: {} };
    });

    await h.bg.run.setConsent({ on: true });
    const s = h.getStore();
    assert.equal(s.cv, 1);
    assert.equal(s.pending, 0);
    assert.deepEqual(order, ['record', 'record', 'getState2']);
  });

  it('B-5 AUTH エラー時はローカルの ed を残したまま参加解除する', async () => {
    const d = globalThis.GM.jstDay(0);
    await h.setStore({
      cv: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'bad' },
      ed: { [d]: { c: 1, w: 241, lo: 90, hi: 663, h: 0, man: 0, qm: [0, 0, 0, 0] } },
      acc: { [d]: { c: 1, w: 241, h: 0, man: 0, qm: [0, 0, 0, 0], firstAt: Date.now() - 600000 } }
    });
    h.setFetch(async () => ({ error: 'AUTH' }));
    await h.bg.flush2(true);
    const s = h.getStore();
    assert.equal(s.me, undefined);
    assert.equal(s.ed[d].w, 241, 'ローカルの e1 データ ed は残る');
    assert.match(s.error, /もう一度参加/);
  });

  it('F5 backup 検出は 240mWh 固定・qm=15 になる', async () => {
    await h.setStore({ cv: 1 });
    await h.bg.handleAsk2({ k: 'ask2', eid: 'bk1', how: 'backup', f: { backup: true } });
    const d = globalThis.GM.jstDay(0);
    const s = h.getStore();
    assert.equal(s.ed[d].c, 1);
    assert.equal(s.ed[d].w, 240);
    assert.equal(s.ed[d].man, 0);
    assert.deepEqual(s.ed[d].qm, [1, 1, 1, 1]);
    assert.equal(s.ev.bk1, undefined);
  });

  it('監査20261219-7: E1_OFF 時は確認できない out を隔離し、acc のみ v1 record で送信する（二重計上防止）', async () => {
    const d = globalThis.GM.jstDay(0);
    await h.setStore({
      cv: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' },
      out: {
        bid: '22222222-2222-4222-8222-222222222222',
        fv: 'e1', cv: 1, client: '2.4.0',
        days: [{ d, c: 2, w: 482, h: 0, man: 0, qm: [0, 0, 0, 0] }]
      },
      acc: { [d]: { c: 3, w: 723, h: 0, man: 0, qm: [0, 0, 0, 0], firstAt: Date.now() } }
    });
    const called = [];
    h.setFetch(async fn => {
      called.push(fn);
      if (fn === 'record2') return { error: 'E1_OFF' };
      if (fn === 'getState2') return { ok: { srv: 'v2', fv: 'e1', cfg: { e1: false }, me: { name: 'A', days: [] } } };
      if (fn === 'record') return { ok: { today: d, name: 'A', total: 5, days: [{ d, c: 5 }], rank: [{ n: 'A', w: 5, m: 5, t: 5, me: true }], limit: 500 } };
      return { ok: {} };
    });

    await h.bg.flush2(true);
    const s = h.getStore();
    assert.equal(s.out, null);
    assert.deepEqual(s.acc, {});
    assert.equal(s.state2.cfg.e1, false);
    assert.equal(s.v1Fallback, true);
    assert.equal(s.pending, 0, 'acc(3) のみ v1 record で送信される');
    assert.equal(called.filter(x => x === 'record').length, 3);
    assert.equal(s.badOut.batch.bid, '22222222-2222-4222-8222-222222222222', 'out は badOut に隔離される');
  });

  it('監査20261219-7: 同意取消時は out を再送確認し、記録済みなら v1 に回さず acc のみ移す', async () => {
    const d = globalThis.GM.jstDay(0);
    await h.setStore({
      cv: 1,
      pending: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' },
      out: {
        bid: '33333333-3333-4333-8333-333333333333',
        fv: 'e1', cv: 1, client: '2.4.0',
        days: [{ d, c: 2, w: 482, h: 0, man: 0, qm: [0, 0, 0, 0] }]
      },
      acc: { [d]: { c: 3, w: 723, h: 0, man: 0, qm: [0, 0, 0, 0], firstAt: Date.now() } },
      ev: { e1: { d, f: {}, est: { w: 241, lo: 90, hi: 663, h: 0, qm: 0 }, t: Date.now() } }
    });
    const called = [];
    h.setFetch(async (fn, args) => {
      called.push(fn);
      if (fn === 'record2') return { ok: { srv: 'v2', cfg: { e1: true }, ack: args[2].bid, dup: true, me: { name: 'A', days: [] } } };
      if (fn === 'record') return { ok: { today: d, name: 'A', total: 4, days: [{ d, c: 4 }], rank: [{ n: 'A', w: 4, m: 4, t: 4, me: true }], limit: 500 } };
      if (fn === 'getState') return { ok: { today: d, name: 'A', total: 4, days: [{ d, c: 4 }], rank: [{ n: 'A', w: 4, m: 4, t: 4, me: true }], limit: 500 } };
      return { ok: {} };
    });

    await h.bg.run.setConsent({ on: false });
    const s = h.getStore();
    assert.equal(s.cv, 0);
    assert.equal(s.out, null);
    assert.deepEqual(s.acc, {});
    assert.ok(s.ev.e1, 'ev は残り、生成中のローカル確定を捨てない');
    assert.equal(s.pending, 0, 'pending(1) + acc(3) = 4回が v1 で送信される（out は記録済み確認）');
    assert.equal(called.filter(x => x === 'record').length, 4);
    assert.equal(called.filter(x => x === 'record2').length, 1, 'out は同じ bid で1回だけ再送確認する');
  });

  it('監査20261219-7(オフライン): 同意取消時に確認できない out は隔離し、acc のみ pending に残る', async () => {
    const d = globalThis.GM.jstDay(0);
    await h.setStore({
      cv: 1,
      pending: 0,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' },
      out: {
        bid: '33333333-3333-4333-8333-333333333334',
        fv: 'e1', cv: 1, client: '2.4.0',
        days: [{ d, c: 2, w: 482, h: 0, man: 0, qm: [0, 0, 0, 0] }]
      },
      acc: { [d]: { c: 1, w: 241, h: 0, man: 0, qm: [0, 0, 0, 0], firstAt: Date.now() } }
    });
    h.setFetch(async () => { throw new Error('offline'); });

    await h.bg.run.setConsent({ on: false });
    const s = h.getStore();
    assert.equal(s.cv, 0);
    assert.equal(s.out, null);
    assert.deepEqual(s.acc, {});
    assert.equal(s.pending, 1, 'acc(1) のみ pending。out(2) は二重計上防止のため回さない');
    assert.equal(s.badOut.batch.days[0].c, 2, 'out は badOut に隔離保持される');
  });

  it('監査3: v2 サーバー確認済みの不正リクエストで out を隔離/破棄し error に残し、後続の送信が止まらない', async () => {
    const d = globalThis.GM.jstDay(0);
    const badBatch = {
      bid: 'bad-bid-format',
      fv: 'e1', cv: 1, client: '2.4.0',
      days: [{ d, c: 1, w: 241, h: 0, man: 0, qm: [0, 0, 0, 0] }]
    };
    await h.setStore({
      cv: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' },
      out: badBatch,
      acc: { [d]: { c: 2, w: 482, h: 0, man: 0, qm: [0, 0, 0, 0], firstAt: Date.now() - 600000 } }
    });
    h.setFetch(async (fn, args) => {
      if (fn === 'record2') {
        if (args[2].bid === 'bad-bid-format') return { error: '不正なリクエストです。' };
        return { ok: { srv: 'v2', fv: 'e1', cfg: { e1: true }, ack: args[2].bid, dup: false, me: { name: 'A', days: [] } } };
      }
      if (fn === 'getState2') {
        return { ok: { srv: 'v2', fv: 'e1', cfg: { e1: true }, me: { name: 'A', days: [] } } };
      }
      return { ok: {} };
    });

    await h.bg.flush2(true);
    const s1 = h.getStore();
    assert.equal(s1.out, null, '不正な out が破棄されている');
    assert.equal(s1.badOut.batch.bid, 'bad-bid-format', 'badOut に隔離されている');
    assert.match(s1.error, /不正なリクエスト/, 'error に残っている');
    assert.equal(s1.backoff.tries, 0);

    // 次の flush2 で残りの正常な acc が滞りなく送信できる
    await h.bg.flush2(true);
    const s2 = h.getStore();
    assert.equal(s2.out, null);
    assert.deepEqual(s2.acc, {});
    assert.equal(s2.error, '');
    assert.equal(s2.state2.srv, 'v2');
  });

  it('監査3(境界): getState2 確認が通信失敗した場合は v2 確定でないため out を破棄せずバックオフ保持する', async () => {
    const d = globalThis.GM.jstDay(0);
    const batch = {
      bid: '44444444-4444-4444-8444-444444444444',
      fv: 'e1', cv: 1, client: '2.4.0',
      days: [{ d, c: 1, w: 241, h: 0, man: 0, qm: [0, 0, 0, 0] }]
    };
    await h.setStore({
      cv: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' },
      out: batch
    });
    h.setFetch(async fn => {
      if (fn === 'record2') return { error: '不正なリクエストです。' };
      if (fn === 'getState2') throw new Error('network down');
      return { ok: {} };
    });

    await h.bg.flush2(true);
    const s = h.getStore();
    assert.equal(s.out.bid, batch.bid, 'v2/v1 判定不能時は out を保持する');
    assert.equal(s.badOut, undefined);
    assert.equal(s.backoff.tries, 1);
  });
  it('v1Fallback は送信形式のみ: GM.today は e1 ローカル集計を返す', () => {
    const GM = globalThis.GM;
    const t = GM.day();
    const o = { cv: 1, v1Fallback: true, days: { [t]: 7 }, ed: { [GM.jstDay(0)]: { c: 99, w: 1, lo: 0, hi: 0, h: 0, man: 0, qm: [0,0,0,0] } } };
    assert.equal(GM.today(o), 99);
    assert.equal(GM.today({ ...o, v1Fallback: false }), 99);
  });

  it('再現20261219: 旧サーバーへ連携しても e1 表示用集計・同意が残り、送信だけ回数になる', async () => {
    const GM = globalThis.GM;
    const d = GM.jstDay(0);
    await h.setStore({
      cv: 1, cvPrompted: 1,
      ed: { [d]: { c: 6, w: 37000, lo: 1000, hi: 90000, h: 0, man: 0, qm: [0, 0, 0, 0] } }
    });
    const called = [];
    h.setFetch(async fn => {
      called.push(fn);
      if (fn === 'getState2' || fn === 'record2') return { error: '不正なリクエストです。' };
      if (fn === 'getState' || fn === 'record') return { ok: { today: d, name: 'A', total: 7, days: [{ d, c: 7 }], rank: [{ n: 'A', w: 7, m: 7, t: 7, me: true }], limit: 500 } };
      return { ok: {} };
    });
    await h.bg.run.link({ code: '11111111-1111-4111-8111-111111111111.tok' });
    let s = h.getStore();
    assert.equal(s.v1Fallback, true);
    assert.equal(s.cv, 1, '同意が消えない');
    assert.equal(s.ed[d].c, 6, 'ローカル集計が消えない');
    assert.equal(s.ed[d].w, 37000);
    assert.equal(s.pending, 0, '今日6回分は v1 record で送信済み');
    assert.equal(called.filter(x => x === 'record').length, 6);

    // Neon 高（pro/high）の送信: ローカルは e1 推定、サーバーへは回数だけ
    await h.bg.handleAsk2({ k: 'ask2', eid: 'neon1', how: 'send', f: { model: 'pro', think: 'high', inChars: { ja: 60, other: 0 } } });
    await h.bg.handleDone2({ k: 'done2', eid: 'neon1', f: { outChars: { ja: 500, other: 0 }, images: 0, videos: 0 } });
    s = h.getStore();
    assert.equal(s.ed[d].c, 7);
    assert.ok(s.ed[d].w > 37000, 'e1 推定 Wh がローカルに積まれる');
    assert.ok(s.lastDone.w > 1000, 'Neon 高の確定推定が lastDone に残る');
    assert.equal(GM.today(s), 7, 'バッジ回数は e1 集計');
    assert.equal(called.filter(x => x === 'record').length, 7, '送信は回数のみ');
    assert.equal(called.filter(x => x === 'record2').length, 0);
  });

  it('同一アカウント再連携では未送信キュー・ローカル集計・同意を消さない', async () => {
    const GM = globalThis.GM;
    const d = GM.jstDay(0);
    const out = { bid: '55555555-5555-4555-8555-555555555555', fv: 'e1', cv: 1, client: '2.9.0', days: [{ d, c: 1, w: 241, h: 0, man: 0, qm: [0, 0, 0, 0] }] };
    await h.setStore({
      cv: 1, v1Fallback: true,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' },
      ed: { [d]: { c: 3, w: 2000, lo: 500, hi: 5000, h: 0, man: 0, qm: [0, 0, 0, 0] } },
      pending: 0,
      acc: { [d]: { c: 2, w: 482, h: 0, man: 0, qm: [0, 0, 0, 0], firstAt: Date.now() } },
      out
    });
    h.setFetch(async fn => {
      if (fn === 'getState2') return { error: '不正なリクエストです。' };
      return { ok: { today: d, name: 'A', total: 3, days: [{ d, c: 3 }], rank: [{ n: 'A', w: 3, m: 3, t: 3, me: true }], limit: 500 } };
    });
    await h.bg.run.link({ code: '11111111-1111-4111-8111-111111111111.tok' });
    const s = h.getStore();
    assert.equal(s.cv, 1);
    assert.equal(s.ed[d].w, 2000);
    assert.equal(s.acc[d].c, 2, 'acc が消えない');
    assert.equal(s.out.bid, out.bid, 'out が消えない');
  });

  it('監査20261219-11: h 超過分は c=0 の繰り越しとして次バッチに残る', async () => {
    const d = globalThis.GM.jstDay(0);
    await h.setStore({
      cv: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' },
      acc: { [d]: { c: 1, w: 241, h: 2500000, man: 0, qm: [0, 0, 0, 0], firstAt: Date.now() - 600000 } }
    });
    assert.equal(await h.bg.seal(true), true);
    let s = h.getStore();
    assert.equal(s.out.days[0].h, 2000000);
    assert.equal(s.acc[d].c, 0);
    assert.equal(s.acc[d].h, 500000, '超過 50万 mWh が繰り越される');
    // out を消して再封印すると c=0, h=500000 の日として送れる
    await h.setStore({ ...s, out: null });
    assert.equal(await h.bg.seal(true), true);
    s = h.getStore();
    assert.deepEqual(s.out.days[0], { d, c: 0, w: 0, im: 0, h: 500000, man: 0, qm: [0, 0, 0, 0] });
    assert.deepEqual(s.acc, {});
  });

  it('監査20261219-13: late>0 の応答は error に残る', async () => {
    await h.setStore({
      cv: 1,
      me: { id: '11111111-1111-4111-8111-111111111111', token: 'tok' }
    });
    h.setFetch(async (fn, args) => ({ ok: { srv: 'v2', cfg: { e1: true }, ack: args[2].bid, dup: false, late: 1, me: { name: 'A', days: [] } } }));
    await h.bg.handleAsk2({ k: 'ask2', eid: 'late1', how: 'send', f: { model: 'flash', think: 'off', inChars: { ja: 60, other: 0 } } });
    await h.bg.handleDone2({ k: 'done2', eid: 'late1', f: { outChars: { ja: 500, other: 0 }, images: 0, videos: 0 } });
    await h.bg.flush2(true);
    assert.match(h.getStore().error, /記録されませんでした/);
  });
});
