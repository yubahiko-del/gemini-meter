'use strict';
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const CODE_GS = fs.readFileSync(path.resolve(__dirname, '../apps-script/Code.gs'), 'utf8');

function createGasEnv(initialDate = '2026-12-01') {
  const propsMap = new Map();
  const cacheMap = new Map();
  const logs = [];
  let nowMs = Date.parse(initialDate + 'T12:00:00+09:00');
  let uuidSeq = 1;

  const setDate = ymd => { nowMs = Date.parse(ymd + 'T12:00:00+09:00'); };
  const formatJst = dt => {
    const j = new Date(dt.getTime() + 9 * 36e5);
    return j.getUTCFullYear() + '-' +
      String(j.getUTCMonth() + 1).padStart(2, '0') + '-' +
      String(j.getUTCDate()).padStart(2, '0');
  };

  class MockDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() { return nowMs; }
  }

  const sandbox = {
    Date: MockDate,
    Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, isNaN,
    PropertiesService: {
      getScriptProperties() {
        return {
          getProperty(k) { return propsMap.has(k) ? propsMap.get(k) : null; },
          setProperty(k, v) { propsMap.set(k, String(v)); },
          setProperties(o) { for (const k in o) propsMap.set(k, String(o[k])); },
          deleteProperty(k) { propsMap.delete(k); },
          getProperties() { return Object.fromEntries(propsMap.entries()); }
        };
      }
    },
    CacheService: {
      getScriptCache() {
        return {
          get(k) { return cacheMap.has(k) ? cacheMap.get(k) : null; },
          put(k, v) { cacheMap.set(k, String(v)); },
          remove(k) { cacheMap.delete(k); }
        };
      }
    },
    LockService: {
      getScriptLock() {
        return { tryLock() { return true; }, releaseLock() {} };
      }
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      getUuid() {
        const hex = String(uuidSeq++).padStart(12, '0');
        return `00000000-0000-4000-8000-${hex}`;
      },
      newBlob(s) { return { getBytes() { return Buffer.from(String(s)); } }; },
      formatDate(dt) { return formatJst(dt); },
      computeDigest(_alg, str) { return crypto.createHash('sha256').update(String(str)).digest(); },
      base64Encode(buf) { return Buffer.from(buf).toString('base64'); }
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(s) {
        return { text: s, setMimeType() { return this; } };
      }
    },
    Logger: { log(msg) { logs.push(String(msg)); } }
  };

  vm.createContext(sandbox);
  vm.runInContext(CODE_GS, sandbox, { filename: 'Code.gs' });

  const post = (f, a) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify({ f, a }) } }).text);
  const makeBid = n => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;

  return { sandbox, propsMap, cacheMap, logs, setDate, post, makeBid };
}

describe('Code.gs v2 (仕様 4章・X-5〜X-8)', () => {
  let env;
  beforeEach(() => { env = createGasEnv('2026-12-01'); });

  it('record2 の冪等ID (dup:true)、2日前ルール (late)、日上限クランプと cap フラグ', () => {
    const u = env.sandbox.register('テスト太郎', '');
    const bid1 = env.makeBid(1);
    const batch = {
      bid: bid1, fv: 'e1', cv: 1, client: '2.4.0',
      days: [
        { d: '2026-12-01', c: 5, w: 1200, h: 2900, man: 1, qm: [1, 0, 0, 1] },
        { d: '2026-11-28', c: 2, w: 480, h: 0, man: 0, qm: [0, 0, 0, 0] } // 3日前 → late
      ]
    };
    const r1 = env.sandbox.record2(u.id, u.token, batch);
    assert.equal(r1.srv, 'v2');
    assert.equal(r1.ack, bid1);
    assert.equal(r1.dup, false);
    assert.equal(r1.late, 1);
    assert.equal(r1.me.days[6].c, 5);
    assert.equal(r1.me.days[6].w, 1200);
    assert.equal(r1.me.days[6].h, 2900);

    // 同じ bid で再送 → 二重加算されない
    const rDup = env.sandbox.record2(u.id, u.token, batch);
    assert.equal(rDup.dup, true);
    assert.equal(rDup.me.days[6].c, 5);
    assert.equal(rDup.me.days[6].w, 1200);

    // 日上限 DAY_W_CAP=150000 超過 → エラーにならず上限で止まり cap[d]=1
    const rCap = env.sandbox.record2(u.id, u.token, {
      bid: env.makeBid(2), fv: 'e1', cv: 1, client: '2.4.0',
      days: [{ d: '2026-12-01', c: 10, w: 160000, h: 2000000, man: 0, qm: [0, 0, 0, 0] }]
    });
    assert.equal(rCap.me.days[6].w, 150000);
    const saved = JSON.parse(env.propsMap.get('u:' + u.id));
    assert.equal(saved.cap['2026-12-01'], 1);
  });

  it('validateBatch_ が不正リクエストを拒否する', () => {
    const u = env.sandbox.register('検証太郎', '');
    const cases = [
      { bid: 'bad-bid', fv: 'e1', cv: 1, days: [{ d: '2026-12-01', c: 1, w: 240, h: 0, man: 0, qm: [0, 0, 0, 0] }] },
      { bid: env.makeBid(10), fv: 'e2', cv: 1, days: [{ d: '2026-12-01', c: 1, w: 240, h: 0, man: 0, qm: [0, 0, 0, 0] }] },
      { bid: env.makeBid(11), fv: 'e1', cv: 0, days: [{ d: '2026-12-01', c: 1, w: 240, h: 0, man: 0, qm: [0, 0, 0, 0] }] },
      { bid: env.makeBid(111), fv: 'e1', cv: 101, days: [{ d: '2026-12-01', c: 1, w: 240, h: 0, man: 0, qm: [0, 0, 0, 0] }] },
      { bid: env.makeBid(112), fv: 'e1', cv: 999999999, days: [{ d: '2026-12-01', c: 1, w: 240, h: 0, man: 0, qm: [0, 0, 0, 0] }] },
      { bid: env.makeBid(12), fv: 'e1', cv: 1, days: [] },
      { bid: env.makeBid(13), fv: 'e1', cv: 1, days: [{ d: '2026-12-01', c: 1, w: 20001, h: 0, man: 0, qm: [0, 0, 0, 0] }] },
      { bid: env.makeBid(14), fv: 'e1', cv: 1, days: [{ d: '2026-12-01', c: 1, w: -1, h: 0, man: 0, qm: [0, 0, 0, 0] }] },
      { bid: env.makeBid(15), fv: 'e1', cv: 1, days: [{ d: '2026-12-01', c: 1, w: 240, h: 0, man: 2, qm: [0, 0, 0, 0] }] },
      { bid: env.makeBid(16), fv: 'e1', cv: 1, days: [{ d: '2026-12-01', c: 1, w: 240, h: 0, man: 0, qm: [2, 0, 0, 0] }] },
      {
        bid: env.makeBid(17), fv: 'e1', cv: 1,
        days: [
          { d: '2026-12-01', c: 1, w: 240, h: 0, man: 0, qm: [0, 0, 0, 0] },
          { d: '2026-12-01', c: 1, w: 240, h: 0, man: 0, qm: [0, 0, 0, 0] }
        ]
      }
    ];
    for (const bad of cases) {
      assert.throws(() => env.sandbox.record2(u.id, u.token, bad), /不正なリクエスト/);
    }
    // cv 上限境界 (MAX_CV=100) は受け付ける
    const okCv = env.sandbox.record2(u.id, u.token, {
      bid: env.makeBid(113), fv: 'e1', cv: 100,
      days: [{ d: '2026-12-01', c: 1, w: 240, h: 0, man: 0, qm: [0, 0, 0, 0] }]
    });
    assert.equal(okCv.ack, env.makeBid(113));
  });

  it('基準期間の延長（14→21→28→short作り直し）と確定（ready）', () => {
    const u = env.sandbox.register('基準太郎', '');
    // 12/01 に初回送信 → b.s = 2026-12-02, l = 14
    env.sandbox.record2(u.id, u.token, {
      bid: env.makeBid(1), fv: 'e1', cv: 1,
      days: [{ d: '2026-12-01', c: 5, w: 1200, h: 0, man: 0, qm: [0, 0, 0, 0] }]
    });
    // 2日しか使わない（条件 5日・20回 未満）
    env.setDate('2026-12-05');
    env.sandbox.record2(u.id, u.token, {
      bid: env.makeBid(2), fv: 'e1', cv: 1,
      days: [{ d: '2026-12-05', c: 3, w: 720, h: 0, man: 0, qm: [0, 0, 0, 0] }]
    });

    // 14日経過 (2026-12-16) → l が 21 に延長
    env.setDate('2026-12-16');
    let st = env.sandbox.getState2(u.id, u.token);
    assert.equal(st.me.status, 'building');
    let saved = JSON.parse(env.propsMap.get('u:' + u.id));
    assert.equal(saved.b.l, 21);

    // 21日経過 (2026-12-23) → l が 28 に延長
    env.setDate('2026-12-23');
    st = env.sandbox.getState2(u.id, u.token);
    assert.equal(st.me.status, 'building');
    saved = JSON.parse(env.propsMap.get('u:' + u.id));
    assert.equal(saved.b.l, 28);

    // 28日経過 (2026-12-30) → short で作り直し
    env.setDate('2026-12-30');
    st = env.sandbox.getState2(u.id, u.token);
    assert.equal(st.me.status, 'short');
    saved = JSON.parse(env.propsMap.get('u:' + u.id));
    assert.equal(saved.b.st, 'short');
    assert.equal(saved.b.s, '2026-12-30');
  });

  it('改善率 ±50% クランプ、チーム3人境界、ランキング5人境界、プライバシー検証 (X-5/X-6)', () => {
    const users = [];
    // 5人を作成し、2026-12-01 に開始、12/02〜12/06 の5日で計25回（各日 1000mWh → E_base=1000）
    const recentWs = [
      200,   // +80% → クランプ +50%
      800,   // +20%
      800,   // +20% (同率2位テスト)
      1100,  // -10%
      2000   // -100% → クランプ -50%
    ];
    let bidN = 100;
    for (let i = 0; i < 5; i++) {
      env.setDate('2026-12-01');
      const u = env.sandbox.register(`ユーザー${i + 1}`, '');
      users.push(u);
      env.sandbox.record2(u.id, u.token, {
        bid: env.makeBid(bidN++), fv: 'e1', cv: 1,
        days: [{ d: '2026-12-01', c: 1, w: 500, h: 0, man: 0, qm: [0, 0, 0, 0] }]
      });
      for (let d = 2; d <= 6; d++) {
        const ymd = `2026-12-0${d}`;
        env.setDate(ymd);
        env.sandbox.record2(u.id, u.token, {
          bid: env.makeBid(bidN++), fv: 'e1', cv: 1,
          days: [{ d: ymd, c: 5, w: 1000, h: 0, man: 0, qm: [0, 0, 0, 0] }]
        });
      }
    }

    // 12/16 (基準確定日): まだ基準期間後の利用日が0日なので rest
    env.setDate('2026-12-16');
    const stRest = env.sandbox.getState2(users[0].id, users[0].token);
    assert.equal(stRest.me.status, 'rest');
    assert.equal(stRest.board.status, 'few');
    assert.equal(stRest.board.rows, null);
    assert.equal(stRest.team, null);

    // 順次、直近3日 (12/16, 12/17, 12/18) を記録して 2人→3人→4人→5人 の境界を確認
    const addRecent3 = idx => {
      for (const ymd of ['2026-12-16', '2026-12-17', '2026-12-18']) {
        env.setDate(ymd);
        env.sandbox.record2(users[idx].id, users[idx].token, {
          bid: env.makeBid(bidN++), fv: 'e1', cv: 1,
          days: [{ d: ymd, c: 2, w: recentWs[idx], h: 0, man: 0, qm: [0, 0, 0, 0] }]
        });
      }
    };

    // 2人だけ対象: team=null, board=few
    addRecent3(0);
    addRecent3(1);
    env.setDate('2026-12-19');
    env.cacheMap.clear();
    let s2 = env.sandbox.getState2(users[0].id, users[0].token);
    assert.equal(s2.me.status, 'ready');
    assert.equal(s2.me.r, 50, '+80% は +50% にクランプ');
    assert.equal(s2.team, null, '2人ではチーム目標を出さない');
    assert.equal(s2.board.status, 'few');
    assert.equal(s2.board.rows, null);

    // 3人対象: team が出る、board はまだ few
    addRecent3(2);
    env.setDate('2026-12-19');
    env.cacheMap.clear();
    s2 = env.sandbox.getState2(users[0].id, users[0].token);
    assert.ok(s2.team !== null, '3人以上でチーム目標が出る');
    assert.equal(s2.team.goal, 10);
    assert.equal(s2.board.status, 'few');
    assert.equal(s2.board.rows, null);

    // 4人対象: まだ few
    addRecent3(3);
    env.setDate('2026-12-19');
    env.cacheMap.clear();
    s2 = env.sandbox.getState2(users[0].id, users[0].token);
    assert.equal(s2.board.status, 'few');
    assert.equal(s2.board.rows, null);

    // 5人対象: board.status === 'ok'
    addRecent3(4);
    env.setDate('2026-12-19');
    env.cacheMap.clear();
    s2 = env.sandbox.getState2(users[0].id, users[0].token);
    assert.equal(s2.board.status, 'ok');
    assert.equal(s2.board.rows.length, 5);
    assert.deepEqual(
      JSON.parse(JSON.stringify(s2.board.rows)),
      [
        { n: 'ユーザー1', r: 50, k: 1, me: true },
        { n: 'ユーザー2', r: 20, k: 2, me: false },
        { n: 'ユーザー3', r: 20, k: 2, me: false },
        { n: 'ユーザー4', r: -10, k: 4, me: false },
        { n: 'ユーザー5', r: -50, k: 5, me: false }
      ]
    );

    // doPost 経由でも同じ応答が返ることを確認
    const postRes = env.post('getState2', [users[0].id, users[0].token]);
    assert.equal(postRes.ok.board.status, 'ok');
    assert.equal(postRes.ok.board.rows.length, 5);

    // X-6 プライバシー検証: 応答 JSON に他人の ID・回数・Wh や自分の b.e / bids / cap / q が含まれない
    const jsonStr = JSON.stringify(s2);
    for (let i = 1; i < 5; i++) {
      assert.equal(jsonStr.includes(users[i].id), false, '他人の ID が含まれないこと');
    }
    assert.equal('e' in s2.me.base, false, '自分の b.e は返さない');
    assert.equal('bids' in s2.me, false);
    assert.equal('cap' in s2.me, false);
    assert.equal('q' in s2.me, false);
    for (const row of s2.board.rows) {
      assert.deepEqual(Object.keys(row).sort(), ['k', 'me', 'n', 'r']);
    }

    // X-7: v1 getState は自分の1行だけを返す
    const v1State = env.sandbox.getState(users[0].id, users[0].token);
    assert.equal(v1State.rank.length, 1);
    assert.equal(v1State.rank[0].n, 'ユーザー1');
    assert.equal(v1State.rank[0].me, true);
    assert.equal(JSON.stringify(v1State).includes('ユーザー2'), false);
  });

  it('X-8: v2 データがある状態で v1 record を呼んでも v2 フィールドが壊れない', () => {
    const u = env.sandbox.register('互換太郎', '');
    env.sandbox.record2(u.id, u.token, {
      bid: env.makeBid(1), fv: 'e1', cv: 1,
      days: [{ d: '2026-12-01', c: 2, w: 482, h: 0, man: 0, qm: [0, 0, 0, 0] }]
    });
    env.sandbox.record(u.id, u.token);
    const saved = JSON.parse(env.propsMap.get('u:' + u.id));
    assert.equal(saved.d['2026-12-01'], 3);
    assert.equal(saved.fv, 'e1');
    assert.equal(saved.e['2026-12-01'].w, 482);
    assert.equal(saved.bids.length, 1);
  });

  it('week: 参加者全員の質問・画像の内訳が見え、IDは返さない', () => {
    const a = env.sandbox.register('新しい版', ''), b = env.sandbox.register('古い版', '');
    env.sandbox.record2(a.id, a.token, { bid: env.makeBid(1), fv: 'e1', cv: 1,
      days: [{ d: '2026-12-01', c: 2, w: 1340, im: 1100, h: 0, man: 0, qm: [0, 0, 0, 0] }] });
    env.sandbox.record(b.id, b.token); env.sandbox.record(b.id, b.token, 'img');
    const st = env.sandbox.getState2(b.id, b.token);
    const rows = JSON.parse(JSON.stringify(st.week));
    assert.deepEqual(rows.find(x => x.n === '新しい版'), { n: '新しい版', q: 240, im: 1100, me: false });
    assert.deepEqual(rows.find(x => x.n === '古い版'), { n: '古い版', q: 240, im: 1100, me: true });
    assert.equal(JSON.stringify(st).includes(a.id), false);
    assert.throws(() => env.sandbox.record2(a.id, a.token, { bid: env.makeBid(2), fv: 'e1', cv: 1,
      days: [{ d: '2026-12-01', c: 1, w: 100, im: 101, h: 0, man: 0, qm: [0, 0, 0, 0] }] }), /不正/);
    env.sandbox.adminBackup(); env.sandbox.leave(a.id, a.token);
    assert.equal([...env.propsMap.keys()].some(k => k.includes(a.id)), false, '抜けたら控えも消える');
  });

  it('2.3.0互換: record(id, token, \'img\') は質問として数えず、状態だけ返す', () => {
    const u = env.sandbox.register('画像太郎', '');
    env.sandbox.record(u.id, u.token);
    const st = env.sandbox.record(u.id, u.token, 'img');
    const saved = JSON.parse(env.propsMap.get('u:' + u.id));
    assert.equal(saved.d['2026-12-01'], 1);
    assert.equal(st.rank.find(x => x.me).w, 1);
    assert.throws(() => env.sandbox.record(u.id, 'x', 'img'), /AUTH/);
  });

  it('MAX_USERS=90 上限（監査20261219 指摘8: bids50件の容量見積もり）、E1_OFF キルスイッチ、adminBackup/adminRestore/adminStats', () => {
    for (let i = 0; i < 90; i++) env.sandbox.register(`人${i}`, '');
    assert.throws(() => env.sandbox.register('人90', ''), /上限/);

    // キルスイッチ
    const firstKey = [...env.propsMap.keys()].find(k => k.startsWith('u:'));
    env.propsMap.set('E1_OFF', '1');
    // テスト用に1人消して再登録して確認
    env.propsMap.delete(firstKey);
    const u = env.sandbox.register('キル確認', '');
    const stOff = env.sandbox.getState2(u.id, u.token);
    assert.equal(stOff.cfg.e1, false);
    // E1_OFF 中の record2 は停止中エラー (E1_OFF) を返し、データを破棄・更新しない
    assert.throws(() => env.sandbox.record2(u.id, u.token, {
      bid: env.makeBid(998), fv: 'e1', cv: 1,
      days: [{ d: '2026-12-01', c: 2, w: 480, h: 0, man: 0, qm: [0, 0, 0, 0] }]
    }), /^Error: E1_OFF$/);
    const offPost = env.post('record2', [u.id, u.token, {
      bid: env.makeBid(998), fv: 'e1', cv: 1,
      days: [{ d: '2026-12-01', c: 2, w: 480, h: 0, man: 0, qm: [0, 0, 0, 0] }]
    }]);
    assert.equal(offPost.error, 'E1_OFF');
    assert.throws(() => env.sandbox.record2(u.id, 'wrong-token', {
      bid: env.makeBid(998), fv: 'e1', cv: 1,
      days: [{ d: '2026-12-01', c: 1, w: 240, h: 0, man: 0, qm: [0, 0, 0, 0] }]
    }), /^Error: AUTH$/);
    const savedDuringOff = JSON.parse(env.propsMap.get('u:' + u.id));
    assert.equal(savedDuringOff.t, 0);
    assert.equal(savedDuringOff.bids, undefined);
    env.propsMap.delete('E1_OFF');

    // adminStats でモデル不明率 >30% の警告が出て、個人名を含まないこと
    env.sandbox.record2(u.id, u.token, {
      bid: env.makeBid(999), fv: 'e1', cv: 1,
      days: [{ d: '2026-12-01', c: 4, w: 804, h: 0, man: 0, qm: [3, 0, 0, 0] }]
    });
    const stats = env.sandbox.adminStats();
    assert.equal(stats.totalUsers, 90);
    assert.ok(stats.warnings.length >= 1, 'モデル不明率 > 30% の警告が出ること');
    assert.equal(JSON.stringify(stats).includes('キル確認'), false, '統計に個人名を含めないこと');

    // adminBackup → 全消去 → adminRestore
    const bk = env.sandbox.adminBackup();
    assert.equal(bk.count, 90);
    for (const k of [...env.propsMap.keys()]) if (k.startsWith('u:')) env.propsMap.delete(k);
    const restored = env.sandbox.adminRestore();
    assert.equal(restored.restored, 90);
  });
  it('監査20261219-8: bid は50件保持され、古い bid の再送も dup になる', () => {
    const u = env.sandbox.register('冪等太郎', '');
    for (let i = 1; i <= 50; i++) {
      env.sandbox.record2(u.id, u.token, {
        bid: env.makeBid(i), fv: 'e1', cv: 1,
        days: [{ d: '2026-12-01', c: 1, w: 241, h: 0, man: 0, qm: [0, 0, 0, 0] }]
      });
    }
    const saved = JSON.parse(env.propsMap.get('u:' + u.id));
    assert.equal(saved.bids.length, 50);
    const res = env.sandbox.record2(u.id, u.token, {
      bid: env.makeBid(1), fv: 'e1', cv: 1,
      days: [{ d: '2026-12-01', c: 1, w: 241, h: 0, man: 0, qm: [0, 0, 0, 0] }]
    });
    assert.equal(res.dup, true, '最古の bid でも重複判定される');
    assert.equal(JSON.parse(env.propsMap.get('u:' + u.id)).d['2026-12-01'], 50, '二重計上されない');
  });

  it('監査20261219-12: 1日上限で切られた分は man/q も割り引かれる', () => {
    const u = env.sandbox.register('上限太郎', '');
    // まず 499 回入れる
    for (let i = 0; i < 5; i++) {
      env.sandbox.record2(u.id, u.token, {
        bid: env.makeBid(100 + i), fv: 'e1', cv: 1,
        days: [{ d: '2026-12-01', c: i < 4 ? 100 : 99, w: 0, h: 0, man: 0, qm: [0, 0, 0, 0] }]
      });
    }
    // 残り枠1回に対して c=100, man=100, q=[100,0,0,0] を送る
    env.sandbox.record2(u.id, u.token, {
      bid: env.makeBid(200), fv: 'e1', cv: 1,
      days: [{ d: '2026-12-01', c: 100, w: 0, h: 0, man: 100, qm: [100, 0, 0, 0] }]
    });
    const saved = JSON.parse(env.propsMap.get('u:' + u.id));
    assert.equal(saved.d['2026-12-01'], 500);
    assert.equal(saved.e['2026-12-01'].c, 500);
    assert.equal(saved.e['2026-12-01'].man, 1, 'man は加算回数比で割り引かれる');
    assert.equal(saved.e['2026-12-01'].q[0], 1, 'q は加算回数比で割り引かれる');
  });
});
