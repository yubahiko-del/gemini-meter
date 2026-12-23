'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const GE = require('../extension/estimator.js');
const GM = require('../extension/common.js');
const { GM_DETECT, watchGemini } = require('../extension/detect.js');
const { homeOf, phoneWords, homeRange } = require('../extension/home.js');

describe('UI再設計v2', () => {
  it('parseModelAndThink: 表示名labelとviaを残す', () => {
    assert.deepEqual(GM_DETECT.parseModelAndThink('Neon 高', ''),
      { model: 'pro', think: 'high', label: 'Neon 高', via: 'level' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Pro', 'Deep Think'),
      { model: 'pro', think: 'high', label: 'Pro', via: 'tool' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('  Neon   高  ', '').label, 'Neon 高');
    assert.equal(GM_DETECT.parseModelAndThink('あ'.repeat(30), '').label.length, 20);
    assert.equal(GM_DETECT.parseModelAndThink('Flash 思考モード', '').via, 'keyword');
    assert.equal(GM_DETECT.parseModelAndThink('Carbon', '').via, 'default');
    // GM_DETECT.readModelAndThink(doc) が呼べる（content.js TypeErrorバグ修正）
    const doc = {
      querySelector: sel => (sel.includes('bard-mode') ? { textContent: 'Neon 高' } : null),
      querySelectorAll: () => []
    };
    assert.deepEqual(GM_DETECT.readModelAndThink(doc),
      { model: 'pro', think: 'high', label: 'Neon 高', via: 'level' });
  });

  it('phoneWords境界値とhomeRange', () => {
    assert.equal(phoneWords(0), '1割未満');
    assert.equal(phoneWords(0.099), '1割未満');
    assert.equal(phoneWords(0.1), '4分の1ほど');
    assert.equal(phoneWords(0.349), '4分の1ほど');
    assert.equal(phoneWords(0.35), '半分ほど');
    assert.equal(phoneWords(0.649), '半分ほど');
    assert.equal(phoneWords(0.65), '1回分ほど');
    assert.equal(phoneWords(1.299), '1回分ほど');
    assert.equal(phoneWords(1.3), '約1回分');
    assert.equal(phoneWords(2.7), '約3回分');
    const r = homeRange(0.96, 40);
    assert.equal(r.wide, true);
    assert.equal(r.phoneLo, '1割未満');
    assert.equal(r.phoneHi, '約3回分');
    assert.equal(homeRange(7, 8).wide, false);
    assert.equal(homeRange(7, 8).phone, '半分ほど');
    assert.equal(homeOf(7.3).yen, '0.23円'); // homeOfは残す
  });

  it('weekE1: 手動記録だけの週は modelUnkRate 0', () => {
    const today = GM.jstDay(0);
    const manualOnly = { ed: { [today]: { c: 3, w: 720, lo: 78, hi: 60000, h: 0, man: 3, qm: [3, 3, 3, 3] } } };
    const wk = GM.weekE1(manualOnly);
    assert.equal(wk.modelUnk, 0);
    assert.equal(wk.modelUnkRate, 0);
    const mixed = { ed: { [today]: { c: 3, w: 720, lo: 78, hi: 60000, h: 0, man: 1, qm: [2, 0, 0, 0] } } };
    assert.equal(GM.weekE1(mixed).modelUnk, 1);
  });

  it('featにlabelが入らず、同意取消でonGenEndが必ず呼ばれる', () => {
    const intervals = new Map();
    let nextIv = 1, userQueries = 0, optedIn = true, moCallback = null;
    const fakeEditor = { textContent: '質問です', closest: s => (s === '.ql-editor' ? fakeEditor : null) };
    const orig = {
      document: globalThis.document, location: globalThis.location,
      addEventListener: globalThis.addEventListener, removeEventListener: globalThis.removeEventListener,
      MutationObserver: globalThis.MutationObserver,
      setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, GE: globalThis.GE
    };
    const listeners = {};
    try {
      globalThis.GE = GE;
      globalThis.location = { pathname: '/app/abc123' };
      globalThis.document = {
        documentElement: {},
        querySelector: sel => sel.includes('.ql-editor') ? fakeEditor
          : sel.includes('bard-mode') ? { textContent: 'Neon 高' } : null,
        querySelectorAll: sel => sel === 'user-query' ? new Array(userQueries) : []
      };
      globalThis.addEventListener = (t, fn) => { listeners[t] = fn; };
      globalThis.removeEventListener = () => {};
      globalThis.MutationObserver = class { constructor(cb) { moCallback = cb; } observe() {} disconnect() {} };
      globalThis.setInterval = fn => { const id = nextIv++; intervals.set(id, fn); return id; };
      globalThis.clearInterval = id => { intervals.delete(id); };

      const asks = [], starts = [], ends = [], dones = [];
      const stop = watchGemini(() => {}, {
        isOptedIn: () => optedIn,
        onAsk2: (eid, how, f) => asks.push({ eid, how, f }),
        onDone2: (eid, f) => dones.push({ eid, f }),
        onGenStart: (eid, mode) => starts.push({ eid, mode }),
        onGenEnd: (eid, info) => ends.push({ eid, info })
      });
      listeners.keydown({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13, target: fakeEditor });
      userQueries = 1;
      moCallback();
      assert.equal(asks.length, 1);
      assert.equal(asks[0].f.model, 'pro');
      assert.equal(asks[0].f.think, 'high');
      assert.equal('label' in asks[0].f, false, 'featにlabelを入れない');
      assert.equal('via' in asks[0].f, false);
      assert.equal(starts.length, 1);
      assert.equal('label' in starts[0].mode, false);

      optedIn = false;
      const [fn] = intervals.values();
      fn();
      assert.equal(dones.length, 0);
      assert.deepEqual(ends, [{ eid: asks[0].eid, info: { partial: true } }]);
      stop();
    } finally {
      Object.assign(globalThis, orig);
    }
  });

  it('内訳: 質問＋画像＝合計が表示上も合い、2.9.6までの別枠の画像は合計へ移る', () => {
    for (const [w, im] of [[1144, 1100], [1149, 1104], [7, 0], [20000, 8800], [3335, 1115]]) {
      const p = GM.parts(w, im);
      assert.equal(Math.round(p.q * 100) + Math.round(p.img * 100), Math.round(p.total.replace(/,/g, '') * 100));
    }
    assert.equal(GM.partsText(1144, 1100), '質問 0.04 Wh ＋ 画像 1.10 Wh ＝ 合計 1.14 Wh');
    const ed = { x: { c: 1, w: 44, lo: 21, hi: 19355, h: 941100 } };
    assert.equal(GM.foldImages(ed), true);
    assert.deepEqual([ed.x.w, ed.x.im, ed.x.h], [1144, 1100, 940000]);
    assert.equal(GM.foldImages(ed), false, '2回呼んでも二重に足さない');
    const t = GM.jstDay(0);
    const rows = GM.everyone({ me: {}, ed: { [t]: { c: 1, w: 1144, im: 1100 } }, state2: { week: [{ n: 'A', q: 500, im: 0 }, { n: 'B', q: 0, im: 0, me: true }] } });
    assert.deepEqual(rows.map(r => [r.n, r.w, r.im]), [['B', 1144, 1100], ['A', 500, 0]]);
  });

  it('content.js: 拡張機能を更新したら、止まった前の版を片付けて新しい版が起動する（2026-12-23 不具合修正）', async () => {
    const contentCode = fs.readFileSync(path.resolve(__dirname, '../extension/content.js'), 'utf8');
    const node = () => ({ hidden: false, textContent: '', innerHTML: '', style: {}, dataset: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, focus() {}, addEventListener() {} });
    const shadowRoot = { innerHTML: '', activeElement: null, querySelector: () => node() };
    let removed = 0, watches = 0, stops = 0;
    const sandbox = {
      window: {}, GM, GE, GM_DETECT, homeOf, phoneWords, homeRange,
      watchGemini: () => { watches++; const s = () => { stops++; }; s.stopOutputWatchers = () => {}; return s; },
      document: {
        activeElement: null, hidden: false, getElementById: () => null,
        createElement: () => ({ id: '', style: { cssText: '', display: '' }, attachShadow: () => shadowRoot, remove() { removed++; } }),
        querySelector: () => null, querySelectorAll: () => [],
        documentElement: { append() {} }, addEventListener() {}, removeEventListener() {}
      },
      chrome: {
        storage: { local: { async get() { return { cv: 1 }; } }, onChanged: { addListener() {} } },
        runtime: { id: 'test-ext', async sendMessage() { return {}; } }
      },
      setInterval: () => 1, clearInterval: () => {}, setTimeout: () => 1, clearTimeout: () => {},
      Date, Math, Number, String, Array, Object, Error, Boolean, Promise, Set, Map
    };
    vm.createContext(sandbox);
    vm.runInContext(contentCode, sandbox);
    assert.equal(watches, 1);
    // 前の版がまだ生きているあいだは、二重に起動しない
    vm.runInContext(contentCode, sandbox);
    assert.equal(watches, 1, '生きている版があれば起動しない');
    // 拡張機能を更新すると前の版は止まる（runtime.id が消える）。新しい版は前の版を片付けて起動する
    sandbox.chrome.runtime.id = undefined;
    vm.runInContext(contentCode, sandbox);
    assert.equal(watches, 2, '更新後は新しい版が起動する');
    assert.equal(stops, 1, '前の版の監視を止める');
    assert.equal(removed, 1, '前の版の表示を消す');
  });

  it('content.js: e1でdrawE1が例外なく描画され、文言がv2仕様になる', async () => {
    const contentCode = fs.readFileSync(path.resolve(__dirname, '../extension/content.js'), 'utf8');
    const today = GM.jstDay(0);
    const store = {
      cv: 1, show: true,
      ed: { [today]: { c: 2, w: 7300, lo: 960, hi: 40000, h: 0, man: 0, qm: [0, 0, 0, 0] } }
    };
    const makeEl = name => {
      const listeners = {};
      return {
        name, hidden: false, textContent: '', innerHTML: '', scrollTop: 0,
        style: {}, dataset: {},
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        setAttribute() {}, focus() {},
        addEventListener(t, fn) { listeners[t] = fn; },
        click() { listeners.click?.(); }
      };
    };
    const nodes = new Map();
    const getNode = sel => {
      if (!nodes.has(sel)) nodes.set(sel, makeEl(sel));
      return nodes.get(sel);
    };
    const shadowRoot = { innerHTML: '', activeElement: null, querySelector: getNode };
    const hostEl = { id: '', style: { cssText: '', display: '' }, attachShadow: () => shadowRoot };
    const stopFn = () => {};
    stopFn.stopOutputWatchers = () => {};
    let watchOpts = null;
    const timeouts = [];
    const sandbox = {
      window: {},
      GM, GE, GM_DETECT, homeOf, phoneWords, homeRange,
      watchGemini: (onAsk, opts) => { watchOpts = opts; return stopFn; },
      document: {
        activeElement: null, hidden: false,
        getElementById: () => null,
        createElement: () => hostEl,
        querySelector: sel => (sel.includes('bard-mode') ? { textContent: 'Neon 高' } : null),
        querySelectorAll: () => [],
        documentElement: { append() {} },
        addEventListener() {}, removeEventListener() {}
      },
      chrome: {
        storage: {
          local: { async get() { return structuredClone(store); } },
          onChanged: { addListener() {} }
        },
        runtime: { id: 'test-ext', async sendMessage() { return {}; } }
      },
      setInterval: () => 1, clearInterval: () => {},
      setTimeout: (fn, ms) => { timeouts.push({ fn, ms }); return timeouts.length; }, clearTimeout: () => {},
      Date, Math, Number, String, Array, Object, Error, Boolean, Promise, Set, Map
    };
    vm.createContext(sandbox);
    vm.runInContext(contentCode, sandbox, { filename: 'content.js' });
    await new Promise(r => setImmediate(r));

    assert.equal(getNode('.b-mult').textContent, '軽い質問の約23倍');
    assert.equal(getNode('.b-sub').textContent, '今日 約7.3 Wh・2回');
    assert.equal(getNode('[data-f="heroHead"]').textContent, 'Neon 高：軽い質問の約23倍');
    assert.equal(getNode('[data-f="modelWarn"]').hidden, true);
    assert.equal(getNode('[data-f="hp"]').textContent, 'およそ半分ほど');
    assert.match(getNode('[data-f="hpSub"]').textContent, /幅が大きい推定です/);
    assert.match(getNode('[data-f="hpSub"]').textContent, /1割未満/);
    assert.match(getNode('[data-f="hpSub"]').textContent, /約3回分/);
    assert.equal(getNode('[data-f="hy"]').textContent, '約0.23円');
    assert.equal(getNode('[data-f="hySub"]').textContent, '（0.03〜1.2円）');
    assert.match(getNode('[data-f="avgMult"]').textContent, /軽い質問の約15倍/);
    assert.match(getNode('[data-f="ha"]').textContent, /エアコン/);

    const { multWords, modeLabel, gustFrame, GUST_DUR } = sandbox.window.__gemMeter;
    // 風アニメーションv4: 連続関数の単体検証（位置・速度の連続性、行き過ぎ、収束）
    assert.equal(GUST_DUR, 4.75);
    const f0 = gustFrame(0), fOut = gustFrame(1.25), fIn = gustFrame(1.85), fEnd = gustFrame(GUST_DUR);
    assert.ok(Math.abs(f0.x) < 1e-9 && Math.abs(f0.y) < 1e-9 && f0.rot === 0 && f0.o === 1);
    assert.ok(Math.abs(fOut.x + 126) < 1e-6 && fOut.o === 0, '左へ飛び出して消える');
    assert.ok(Math.abs(fIn.x - 212) < 1e-6 && fIn.o === 0, '右側から戻り始める');
    assert.deepEqual([fEnd.x, fEnd.y, fEnd.rot, fEnd.o], [0, 0, 0, 1], '定位置に収まる');
    let prev = gustFrame(0), prevV = null, minX = Infinity;
    for (let t = 0.001; t <= GUST_DUR; t += 0.001) {
      const fr = gustFrame(t), v = (fr.x - prev.x) / 0.001;
      assert.ok(Math.abs(fr.x - prev.x) < 1.2, `位置が跳ばない t=${t}`);
      assert.ok(Math.abs(fr.rot - prev.rot) < 0.8, `回転が跳ばない t=${t}`);
      if (prevV !== null) assert.ok(Math.abs(v - prevV) < 15, `速度が跳ばない t=${t}`);
      assert.ok(fr.o >= 0 && fr.o <= 1);
      for (const w of fr.wind) assert.ok(w.o >= 0 && w.o <= 0.5);
      if (t > 1.85) minX = Math.min(minX, fr.x);
      prev = fr; prevV = v;
    }
    assert.ok(minX < -1 && minX > -6, `行き過ぎは小さく減衰する (${minX})`);
    assert.equal(multWords(1.49), '軽い質問なみ');
    assert.equal(multWords(1.5), '軽い質問の約1.5倍');
    assert.equal(multWords(3.24), '軽い質問の約3.2倍');
    assert.equal(multWords(22.6), '軽い質問の約23倍');
    assert.equal(multWords(15.14, true), '今日の平均 約15倍');
    assert.equal(multWords(3.24, true), '今日の平均 約3.2倍');
    assert.equal(modeLabel(GM_DETECT.parseModelAndThink('Neon 高', '')), 'Neon 高');
    assert.equal(modeLabel({ model: 'pro', think: 'high', label: '', via: 'level' }), '思考レベル 高');
    assert.ok(!modeLabel(GM_DETECT.parseModelAndThink('Neon 高', '')).includes('Deep Think'));
    assert.equal(modeLabel({ model: 'pro', think: 'high', label: 'Pro', via: 'tool' }), 'Pro・Deep Think');
    assert.equal(typeof watchOpts.onGenStart, 'function');
    assert.equal(typeof watchOpts.onGenTick, 'function');
    assert.equal(typeof watchOpts.onGenEnd, 'function');
    // 生成中: 出力前は数字を出さず「計算中」、出力後は推定へ0.35追従（乱数なし）
    watchOpts.onGenStart('e-test', { model: 'pro', think: 'high' });
    assert.equal(getNode('.b-sub').textContent, '計算中...');
    watchOpts.onGenTick('e-test', { ja: 100, other: 0 });
    const genTickCb = timeouts.filter(t => t.ms === 250).pop();
    assert.ok(genTickCb, '生成中更新は250ms（4Hz）');
    genTickCb.fn();
    // center=GE.estimate(pro/high/outChars ja100).w、shown=center*0.35
    const center = GE.estimate({ model: 'pro', think: 'high', outChars: { ja: 100, other: 0 } }).w;
    assert.equal(getNode('.b-sub').textContent, `この質問 約${GE.sig2(center * 0.35)} Wh`);
    assert.match(getNode('.gen-bar-fill').style.transform, /^scaleX\(0\.\d+\)$/);
    // lastDoneが来なければ控えめな「途中まで」チップ
    watchOpts.onGenEnd('e-test', { partial: false });
    const pendingCb = timeouts.filter(t => t.ms === 1500).pop();
    assert.ok(pendingCb);
    pendingCb.fn();
    assert.equal(getNode('.chip').hidden, false);
    assert.match(getNode('.chip').textContent, /途中まで/);
    assert.match(getNode('.b-sub').textContent, /^途中まで 約/);
  });

  it('レビュー反映: トークン・単一バー・チップ配置・aria（静的確認）', () => {
    const content = fs.readFileSync(path.resolve(__dirname, '../extension/content.js'), 'utf8');
    const popupHtml = fs.readFileSync(path.resolve(__dirname, '../extension/popup.html'), 'utf8');
    const popupJs = fs.readFileSync(path.resolve(__dirname, '../extension/popup.js'), 'utf8');
    for (const src of [content, popupHtml]) {
      assert.match(src, /--accent:#1F6E46/);
      assert.match(src, /--accent:#237A4C/); // ダーク
      assert.match(src, /--paper:#F3F6F4/); // ダーク
      assert.match(src, /--line:#D5DFD8/);
      assert.match(src, /--track:#E3EAE5;--fill:#2F7D4F/);
      // 大輔指定: ゲージ塗りは左緑→右端（マーカー位置）白のグラデーション
      assert.match(src, /linear-gradient\(90deg,#2F7D4F 0%,#6FB287 55%,#CDEBD6 82%,#FFFFFF 100%\)/);
    }
    assert.doesNotMatch(content, /gm-gen-ring|gm-blink|gm-vein|gm-slot|gm-sheen|gm-float-up/);
    assert.doesNotMatch(content, /Math\.random/);
    assert.match(content, /gen\.shown \+ \(gen\.center - gen\.shown\) \* 0\.35/);
    assert.match(content, /gen\.center \/ gen\.lo >= 3/);
    assert.match(content, /\.chip\{position:absolute;top:calc\(100% \+ 6px\);right:0/);
    assert.doesNotMatch(content, /aria-label="電力メーター"/);
    assert.match(content, /\.b-text\{[^}]*min-width:9\.5em/);
    const userscript = fs.readFileSync(path.resolve(__dirname, '../userscript/gemini-meter.user.js'), 'utf8');
    for (const src of [content, userscript]) {
      // 導線ピル削除
      assert.doesNotMatch(src, /モデルを切り替える|guide-row|guideBtn|guideX|GUIDE_MULT|updateGuide|guideNote/);
      // アニメーションv4（実機フィードバック2026-12-19: 枠外の緑要素なし、風は右→左、
      // 葉ロゴの往復はJS駆動の連続関数、計算中は豆電球がビリビリ震える）
      const KF = ['gm-leaf-float', 'gm-ring', 'gm-spk', 'gm-leaf-hop',
        'gm-bulb-buzz', 'gm-bulb-glow', 'gm-fil'];
      for (const name of KF) {
        assert.match(src, new RegExp('@keyframes ' + name), name);
      }
      assert.doesNotMatch(src, /gm-leaf-sway|gm-leaf-drift|gm-leaf-sip|gm-bolt-zap|gm-mote-in|leaf-fly/);
      // 枠の外の緑要素（相棒の葉・背面発光・飛ぶ子葉）は置かない
      assert.doesNotMatch(src, /buddy|halo|gust-leaf|gustLeaf|gm-gl-/);
      // 風の筋はバッジ枠内（overflow:hiddenでクリップ）で右→左に流れる
      assert.match(src, /\.wind\{position:absolute;inset:0;[^}]*overflow:hidden;pointer-events:none\}/);
      // 葉ロゴの往復はCSSキーフレーム刻みではなくJS駆動の連続関数（gustFrame）
      assert.doesNotMatch(src, /@keyframes gm-wind|@keyframes gm-leaf-gust|@keyframes gm-zap|@keyframes gm-gulp|@keyframes gm-shiver/);
      assert.match(src, /const GUST_DUR = 4\.75/);
      assert.match(src, /const gustFrame = t =>/);
      assert.match(src, /requestAnimationFrame\(step\)/);
      assert.match(src, /cancelAnimationFrame\(gustRaf\)/);
      // 計算中は葉→豆電球（ビリビリ震え＋発光明滅）、確定で葉に戻る
      assert.match(src, /class="bulb"/);
      assert.match(src, /\.badge\.gen \.lg \.bulb\{opacity:1/);
      assert.match(src, /\.badge\.gen \.lg \.lf-all\{opacity:0\}/);
      assert.match(src, /\.badge\.gen \.lg \.bulb-buzz\{[^}]*animation:gm-bulb-buzz 110ms/);
      // 追加要素は aria-hidden＋pointer-events:none（§7-1）
      for (const cls of ['ring', 'spk', 'wind']) {
        assert.match(src, new RegExp('class="' + cls + '"[^>]*aria-hidden="true"'), cls);
        assert.match(src, new RegExp('\\.' + cls + '\\{[^}]*pointer-events:none'), cls);
      }
      // 数字が出ても計算中の演出を止めない（§7-2）
      assert.doesNotMatch(src, /\.badge\.gen:not\(\.gen-det\) \.lg|\.badge\.gen\.gen-warm \.lg/);
      // 風の頻度（§7-3）
      assert.match(src, /GUST_GAPS = \[45, 70, 55, 90, 60, 75\]/);
      assert.match(src, /GUST_FIRST = 20e3, GUST_MAX_PER_PAGE = 40/);
      assert.doesNotMatch(src, /style\.animationDuration/);
      assert.doesNotMatch(src, /setProperty\('--s[xy]'/);
      assert.equal(src.split('setInterval(').length - 1, 2, 'setIntervalは既存2本のまま');
      // reduced-motionで新規アニメーション停止＋飛ぶ葉/風非表示（§7-4）
      const rm = src.slice(src.indexOf('@media(prefers-reduced-motion:reduce)'));
      assert.match(rm, /\.lg,\.lg \.lf-all,\.lg \.lf,\.lg \.bt,\.lg \.bulb,\.lg \.bulb-buzz,\.lg \.bulb-glow,\.lg \.fil,\.ring,\.spk,\.wind i\{animation:none!important\}/);
      // reduced-motionでは豆電球の静的表示のみ（遷移なし）
      assert.match(rm, /\.lg \.lf-all,\.lg \.bulb\{transition:none\}/);
      assert.match(rm, /\.wind\{display:none\}/);
      // 新規keyframesはtransform/opacityのみ
      for (const name of KF) {
        const start = src.indexOf('@keyframes ' + name);
        let depth = 0, end = start;
        for (let i = src.indexOf('{', start); i < src.length; i++) {
          if (src[i] === '{') depth++;
          if (src[i] === '}' && --depth === 0) { end = i; break; }
        }
        assert.doesNotMatch(src.slice(start, end), /(?:^|[{;])\s*(width|height|left|top|margin|padding|box-shadow)\s*:/, name);
      }
    }
    // 拡張とユーザースクリプトでkeyframesの名前と数値が一致（§7-6）
    const kfOf = src => {
      const out = {};
      for (const m of src.matchAll(/@keyframes (gm-[a-z-]+)\{/g)) {
        let depth = 0, end = m.index;
        for (let i = src.indexOf('{', m.index); i < src.length; i++) {
          if (src[i] === '{') depth++;
          if (src[i] === '}' && --depth === 0) { end = i; break; }
        }
        out[m[1]] = src.slice(m.index, end + 1).replace(/\s+/g, '');
      }
      return out;
    };
    const kfC = kfOf(content), kfU = kfOf(userscript);
    for (const name of ['gm-leaf-float', 'gm-ring', 'gm-spk', 'gm-leaf-hop',
      'gm-bulb-buzz', 'gm-bulb-glow', 'gm-fil']) {
      assert.equal(kfU[name], kfC[name], name);
      assert.ok(kfC[name] && kfU[name], name + ' が両方にある');
    }
    // gustFrame（連続関数の数学）も拡張とユーザースクリプトで一致
    const gustOf = src => {
      const a = src.indexOf('const GUST_DUR');
      const b = src.indexOf('\n  };', src.indexOf('const gustFrame', a));
      return src.slice(a, b).replace(/\s+/g, '');
    };
    assert.equal(gustOf(userscript), gustOf(content), 'gustFrame一致');
    // バージョン上げ（§7-7、原因Aの再発防止）
    const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../extension/manifest.json'), 'utf8'));
    assert.equal(manifest.version, '2.10.1');
    assert.match(userscript, /^\/\/ @version\s+2\.10\.5$/m);
    assert.doesNotMatch(content, /今日の推定|軽いモードに戻す|\.logo\.leaf/);
    assert.match(content, /location\.reload\(\)/);
    // 注記は e1/v1・popup で同一文言
    const note = '※推定値です。Web版だけを数えます。文字数だけを数え、本文は保存も送信もしません。';
    assert.ok(content.split(note).length >= 4, 'content注記統一');
    assert.ok(popupJs.split(note).length >= 3, 'popup注記統一');
    assert.ok(popupHtml.includes(note));
  });

  it('background.js: done2でlastDoneを保存する', async () => {
    let store = { cv: 1 };
    globalThis.chrome = {
      storage: {
        local: {
          async get(keys) {
            if (Array.isArray(keys)) {
              const res = {};
              for (const k of keys) if (k in store) res[k] = structuredClone(store[k]);
              return res;
            }
            return structuredClone(store);
          },
          async set(obj) { for (const [k, v] of Object.entries(obj)) store[k] = structuredClone(v); },
          async remove(keys) { for (const k of (Array.isArray(keys) ? keys : [keys])) delete store[k]; }
        }
      },
      action: { async setBadgeBackgroundColor() {}, async setBadgeText() {} },
      alarms: { async get() { return null; }, async create() {}, onAlarm: { addListener() {} } },
      runtime: {
        getManifest: () => ({ version: '2.4.0' }),
        getURL: p => 'chrome-extension://testid/' + (p || ''),
        onMessage: { addListener() {} }, onStartup: { addListener() {} }, onInstalled: { addListener() {} }
      },
      tabs: { async query() { return []; } },
      scripting: { async executeScript() {} }
    };
    globalThis.GM = GM;
    globalThis.GE = GE;
    const bgPath = path.resolve(__dirname, '../extension/background.js');
    delete require.cache[bgPath];
    const bg = require(bgPath);
    await bg.handleAsk2({
      k: 'ask2', eid: 'e-last', how: 'send',
      f: { model: 'flash', think: 'off', inChars: { ja: 60, other: 0 }, files: 0 }
    });
    await bg.handleDone2({
      k: 'done2', eid: 'e-last',
      f: { outChars: { ja: 500, other: 0 }, images: 0, videos: 0, partial: true }
    });
    assert.equal(store.lastDone.eid, 'e-last');
    assert.equal(store.lastDone.w, 241);
    assert.equal(store.lastDone.partial, true);
    assert.equal(typeof store.lastDone.t, 'number');
  });
});
