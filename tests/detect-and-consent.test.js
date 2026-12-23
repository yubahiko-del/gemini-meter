'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const GE = require('../extension/estimator.js');
const { GM_DETECT, watchGemini } = require('../extension/detect.js');

describe('detect.js 監査修正 (指摘6・指摘7・同意取消時の監視停止)', () => {
  it('指摘7: モデル判定は表示名(labelText)のみを使い、extraTextの文字が混ざらない', () => {
    assert.deepEqual(GM_DETECT.parseModelAndThink('', 'Pro'), { model: 'unk', think: 'unk', label: '', via: 'default' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('', 'ライトモード'), { model: 'unk', think: 'unk', label: '', via: 'default' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('', '高速ツール'), { model: 'unk', think: 'unk', label: '', via: 'default' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Gemini 2.5 Flash', 'Pro ツール'), { model: 'flash', think: 'off', label: 'Gemini 2.5 Flash', via: 'default' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Gemini 2.5 Flash', 'ライトテーマ'), { model: 'flash', think: 'off', label: 'Gemini 2.5 Flash', via: 'default' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Gemini 2.5 Flash', 'Deep Research Pro'), { model: 'flash', think: 'research', label: 'Gemini 2.5 Flash', via: 'tool' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('', 'Deep Think ライト'), { model: 'unk', think: 'high', label: '', via: 'tool' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Pro', '思考ツール'), { model: 'pro', think: 'std', label: 'Pro', via: 'default' });
  });

  it('スマホ画面の「Neon 高」等のモデル名＋思考レベル漢字を判定できる', () => {
    assert.deepEqual(GM_DETECT.parseModelAndThink('Neon 高', ''), { model: 'pro', think: 'high', label: 'Neon 高', via: 'level' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Hydrogen 低', ''), { model: 'flash', think: 'unk', label: 'Hydrogen 低', via: 'level' }); // 指摘3: 低→unk
    assert.deepEqual(GM_DETECT.parseModelAndThink('Carbon 中', ''), { model: 'pro', think: 'std', label: 'Carbon 中', via: 'level' });
    // 監査20261219 指摘1: 英語レベル表記
    assert.deepEqual(GM_DETECT.parseModelAndThink('Neon High', ''), { model: 'pro', think: 'high', label: 'Neon High', via: 'level' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Neon Medium', ''), { model: 'pro', think: 'std', label: 'Neon Medium', via: 'level' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Neon Low', ''), { model: 'pro', think: 'unk', label: 'Neon Low', via: 'level' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Neon Extra High', ''), { model: 'pro', think: 'high', label: 'Neon Extra High', via: 'level' });
    // 指摘2: ラベル漢字が周辺テキストの「思考」より優先
    assert.deepEqual(GM_DETECT.parseModelAndThink('Neon 高', 'Thinking'), { model: 'pro', think: 'high', label: 'Neon 高', via: 'level' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Hydrogen 低', '思考プロセスを表示'), { model: 'flash', think: 'unk', label: 'Hydrogen 低', via: 'level' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Hydrogen', '思考プロセスを表示'), { model: 'flash', think: 'off', label: 'Hydrogen', via: 'default' });
    // 指摘5: 区切りなし・括弧
    assert.deepEqual(GM_DETECT.parseModelAndThink('Neon高', ''), { model: 'pro', think: 'high', label: 'Neon高', via: 'level' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Neon（高）', ''), { model: 'pro', think: 'high', label: 'Neon（高）', via: 'level' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Neon　高', ''), { model: 'pro', think: 'high', label: 'Neon 高', via: 'level' });
    // 指摘4: pro でレベル不明なら std
    assert.deepEqual(GM_DETECT.parseModelAndThink('Carbon', ''), { model: 'pro', think: 'std', label: 'Carbon', via: 'default' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Argon', ''), { model: 'pro', think: 'std', label: 'Argon', via: 'default' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('高速', ''), { model: 'flash', think: 'off', label: '高速', via: 'default' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Neon', '高'), { model: 'pro', think: 'std', label: 'Neon', via: 'default' }); // extraの漢字は使わず pro不明→std
  });

  it('指摘6: 生成物専用セレクタのみ数え、汎用 img / video や不明セレクタは数えない', () => {
    const imgSels = GM_DETECT.IMAGE_SELECTORS.split(',').map(s => s.trim());
    const vidSels = GM_DETECT.VIDEO_SELECTORS.split(',').map(s => s.trim());
    assert.equal(imgSels.includes('img'), false);
    assert.equal(imgSels.includes('img.image'), false);
    assert.equal(imgSels.some(s => s.includes('single-image')), false);
    assert.equal(vidSels.includes('video'), false);
    assert.equal(vidSels.includes('[data-test-id*="video"] video'), false);

    // 汎用 <img> (512x512) や <video> のみを含む回答要素は images=0, videos=0
    const genericImg = { naturalWidth: 512, naturalHeight: 512, closest: () => null };
    const genericVid = { duration: 10 };
    const nonGenResp = {
      textContent: 'テスト回答',
      querySelector: () => null,
      querySelectorAll(sel) {
        if (sel === 'img') return [genericImg];
        if (sel === 'video') return [genericVid];
        if (sel === 'message-content') return [{ textContent: 'テスト回答' }];
        return [];
      }
    };
    const rNonGen = GM_DETECT.inspectResponse(nonGenResp, GE);
    assert.equal(rNonGen.images, 0, '汎用 img は数えない');
    assert.equal(rNonGen.videos, 0, '汎用 video は数えない');
    assert.deepEqual(rNonGen.outChars, { ja: 5, other: 0 });

    // 生成物専用セレクタに一致するものだけ数える
    const genImg = { naturalWidth: 1024, naturalHeight: 1024, closest: () => null };
    const genVid = { duration: 5.2 };
    const genResp = {
      textContent: '',
      querySelector: () => null,
      querySelectorAll(sel) {
        if (sel === GM_DETECT.IMAGE_SELECTORS) return [genImg];
        if (sel === GM_DETECT.VIDEO_SELECTORS) return [genVid];
        return [];
      }
    };
    const rGen = GM_DETECT.inspectResponse(genResp, GE);
    assert.equal(rGen.images, 1);
    assert.deepEqual(rGen.imageDims, [{ w: 1024, h: 1024 }]);
    assert.equal(rGen.videos, 1);
    assert.equal(rGen.videoSec, 5.2);
  });

  it('実機(2026-12-23): 生成画像は button.image-button の中にあっても数え、それ以外のボタン内の画像は数えない', () => {
    // 実際のGeminiの構造: single-image.generated-image > ... > button.image-button > img.image
    const inImageButton = { naturalWidth: 1024, naturalHeight: 1024,
      closest: s => (s.startsWith('button:not(.image-button)') ? null : (s.startsWith('button') ? { className: 'image-button' } : null)) };
    const inOtherButton = { naturalWidth: 24, naturalHeight: 24, closest: () => ({ className: 'menu-button' }) };
    const resp = (imgs) => ({
      textContent: '', querySelector: () => null,
      querySelectorAll(sel) { return sel === GM_DETECT.IMAGE_SELECTORS ? imgs : []; }
    });
    assert.equal(GM_DETECT.inspectResponse(resp([inImageButton]), GE).images, 1);
    assert.equal(GM_DETECT.inspectResponse(resp([inOtherButton]), GE).images, 0);
    assert.equal(GM_DETECT.inspectResponse(resp([inImageButton, inOtherButton]), GE).images, 1);
  });

  it('軽微: 同意取消後は実行中の出力監視(setInterval)を即座に止め、onDone2を呼ばない', () => {
    const intervals = new Map();
    let nextIv = 1;
    let userQueries = 0;
    let modelResponses = 0;
    let readRespCount = 0;
    let optedIn = true;
    const listeners = {};
    let moCallback = null;

    const fakeResp = {
      textContent: '回答テスト',
      querySelector: () => null,
      querySelectorAll() { readRespCount++; return []; }
    };
    const fakeEditor = { textContent: '質問です', closest: s => (s === '.ql-editor' ? fakeEditor : null) };

    const orig = {
      document: globalThis.document,
      location: globalThis.location,
      addEventListener: globalThis.addEventListener,
      removeEventListener: globalThis.removeEventListener,
      MutationObserver: globalThis.MutationObserver,
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
      GE: globalThis.GE
    };

    try {
      globalThis.GE = GE;
      globalThis.location = { pathname: '/app/abc123' };
      globalThis.document = {
        documentElement: {},
        querySelector: sel => (sel.includes('.ql-editor') ? fakeEditor : null),
        querySelectorAll(sel) {
          if (sel === 'user-query') return new Array(userQueries);
          if (sel === 'model-response') return new Array(modelResponses).fill(fakeResp);
          return [];
        }
      };
      globalThis.addEventListener = (t, fn) => { listeners[t] = fn; };
      globalThis.removeEventListener = () => {};
      globalThis.MutationObserver = class {
        constructor(cb) { moCallback = cb; }
        observe() {}
        disconnect() {}
      };
      globalThis.setInterval = fn => {
        const id = nextIv++;
        intervals.set(id, fn);
        return id;
      };
      globalThis.clearInterval = id => { intervals.delete(id); };

      const asks = [];
      const dones = [];
      const stop = watchGemini(() => {}, {
        isOptedIn: () => optedIn,
        onAsk2: (eid, how, f) => asks.push({ eid, how, f }),
        onDone2: (eid, f) => dones.push({ eid, f })
      });

      // Enter 送信 → user-query 増加 → ask2 + 出力監視開始
      listeners.keydown({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13, target: fakeEditor });
      userQueries = 1;
      moCallback();
      assert.equal(asks.length, 1);
      assert.equal(intervals.size, 1, '出力監視タイマーが動いている');

      // 同意を取り消した状態でタイマーが発火した場合: DOM を読まずに監視停止し onDone2 も呼ばない
      optedIn = false;
      modelResponses = 1;
      const [fn1] = intervals.values();
      fn1();
      assert.equal(intervals.size, 0, '同意取消後の tick で監視タイマーが止まる');
      assert.equal(readRespCount, 0, '同意取消後は回答要素を読まない');
      assert.equal(dones.length, 0, '同意取消後は onDone2 を呼ばない');

      // stopOutputWatchers() による即時停止も検証
      optedIn = true;
      listeners.keydown({ key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13, target: fakeEditor });
      userQueries = 2;
      moCallback();
      assert.equal(intervals.size, 1);
      stop.stopOutputWatchers();
      assert.equal(intervals.size, 0, 'stopOutputWatchers() で即座に監視が止まる');

      stop();
    } finally {
      Object.assign(globalThis, orig);
    }
  });
});

describe('同意UI 監査修正 (指摘4: 同意文を表示してそのボタンで確定する)', () => {
  it('popup.js: #optin チェック時は setConsent を送らず #consent を表示し、#btnOptIn で確定する', async () => {
    const popupCode = fs.readFileSync(path.resolve(__dirname, '../extension/popup.js'), 'utf8');
    const GM = require('../extension/common.js');

    let store = { cv: 0, cvPrompted: 1, show: true, days: {} };
    const sent = [];
    const elems = new Map();
    const makeEl = id => {
      const e = {
        id,
        hidden: id === 'consent',
        checked: false,
        value: '',
        textContent: '',
        style: {},
        dataset: {},
        focused: false,
        scrolled: false,
        focus() { this.focused = true; },
        scrollIntoView() { this.scrolled = true; },
        querySelector: () => ({ disabled: false, textContent: '' }),
        replaceChildren() {},
        append() {}
      };
      elems.set(id, e);
      return e;
    };
    const getEl = id => elems.get(id) || makeEl(id);

    const sandbox = {
      GM, GE,
      HOME: { yen: 31 },
      homeOf: () => ({ yen: '0円', aircon: '0秒', phone: '0%', led: '0秒' }),
      window: { scrollTo() {} },
      document: {
        activeElement: null,
        getElementById: getEl,
        createElement: () => makeEl('dyn-' + Math.random())
      },
      chrome: {
        storage: {
          local: {
            async get() { return structuredClone(store); },
            async set(obj) { Object.assign(store, obj); }
          },
          onChanged: { addListener() {} }
        },
        runtime: {
          async sendMessage(m) {
            sent.push(m);
            if (m.k === 'setConsent') store.cv = m.on ? 1 : 0;
            if (m.k === 'dismissConsent') store.cvPrompted = 1;
            return {};
          }
        }
      },
      navigator: { clipboard: { async writeText() {} } },
      Date, Math, Number, String, Array, Object, Error, Boolean, Promise
    };

    vm.createContext(sandbox);
    vm.runInContext(popupCode, sandbox, { filename: 'popup.js' });
    await new Promise(r => setImmediate(r));

    // 初期状態: cv=0, cvPrompted=1 → consent は非表示、optin は未チェック
    assert.equal(getEl('consent').hidden, true);
    assert.equal(getEl('optin').checked, false);

    // #optin にチェックを入れても、まだ setConsent は送られず #consent が開く
    sent.length = 0;
    getEl('optin').checked = true;
    await getEl('optin').onchange();
    assert.equal(sent.some(m => m.k === 'setConsent'), false, '#optin だけではオプトインしない');
    assert.equal(getEl('optin').checked, false, '確定前はチェックを戻す');
    assert.equal(getEl('consent').hidden, false, '同意文ボックスが表示される');
    assert.equal(getEl('btnOptIn').focused, true);

    // 「今まで通りにする」で閉じられる
    await getEl('btnKeepV1').onclick();
    assert.equal(getEl('consent').hidden, true);
    assert.equal(store.cv, 0);

    // 再度 #optin → #btnOptIn で初めて setConsent({ on: true }) が送られる
    getEl('optin').checked = true;
    await getEl('optin').onchange();
    assert.equal(getEl('consent').hidden, false);
    sent.length = 0;
    await getEl('btnOptIn').onclick();
    assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ k: 'setConsent', on: true }]);
    assert.equal(store.cv, 1);

    // 同意済みの状態から #optin を外すと同意取消 (on: false) が送られる
    sent.length = 0;
    getEl('optin').checked = false;
    await getEl('optin').onchange();
    assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ k: 'setConsent', on: false }]);
    assert.equal(store.cv, 0);
  });

  it('content.js: optInLink 押下時は setConsent を送らず consentBox を表示し、btnOptIn で確定する + 同意取消で監視停止', async () => {
    const contentCode = fs.readFileSync(path.resolve(__dirname, '../extension/content.js'), 'utf8');
    const GM = require('../extension/common.js');

    let store = { cv: 0, cvPrompted: 1, show: true, days: {} };
    const sent = [];
    let onChangedCb = null;
    let stopWatchersCalled = 0;

    const makeEl = name => {
      const listeners = {};
      return {
        name,
        hidden: false,
        textContent: '',
        scrollTop: 99,
        style: {},
        dataset: {},
        classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
        focused: false,
        setAttribute() {},
        focus() { this.focused = true; },
        addEventListener(t, fn) { listeners[t] = fn; },
        click() { listeners.click?.(); }
      };
    };

    const nodes = new Map();
    const getNode = sel => {
      if (!nodes.has(sel)) nodes.set(sel, makeEl(sel));
      return nodes.get(sel);
    };
    const shadowRoot = {
      innerHTML: '',
      activeElement: null,
      querySelector: getNode
    };
    const hostEl = {
      id: '',
      style: { cssText: '', display: '' },
      attachShadow: () => shadowRoot
    };

    const stopFn = () => {};
    stopFn.stopOutputWatchers = () => { stopWatchersCalled++; };

    const sandbox = {
      window: {},
      GM, GE,
      homeOf: () => ({ yen: '0円', aircon: '0秒', phone: '0%', led: '0秒' }),
      watchGemini: () => stopFn,
      document: {
        activeElement: null,
        getElementById: () => null,
        createElement: () => hostEl,
        documentElement: { append() {} },
        addEventListener() {},
        removeEventListener() {}
      },
      chrome: {
        storage: {
          local: { async get() { return structuredClone(store); } },
          onChanged: { addListener(cb) { onChangedCb = cb; } }
        },
        runtime: {
          id: 'test-ext',
          async sendMessage(m) { sent.push(m); return {}; }
        }
      },
      setInterval: () => 1,
      clearInterval: () => {},
      // 長いタイマー（待機アニメーションの静まり待ち等）は即時実行すると再帰するので実行しない
      setTimeout: (fn, ms) => { if (!(ms >= 5000)) fn(); return 1; },
      clearTimeout: () => {},
      Date, Math, Number, String, Array, Object, Error, Boolean, Promise
    };

    vm.createContext(sandbox);
    vm.runInContext(contentCode, sandbox, { filename: 'content.js' });
    await new Promise(r => setImmediate(r));

    const consentBox = getNode('[data-f="consentBox"]');
    const optInLink = getNode('[data-f="optInLink"]');
    const btnOptIn = getNode('[data-f="btnOptIn"]');
    const btnKeepV1 = getNode('[data-f="btnKeepV1"]');
    const panel = getNode('#gm-panel');

    assert.equal(consentBox.hidden, true);
    assert.equal(optInLink.hidden, false);

    // optInLink を押しても setConsent は送られず、同意文が表示される
    sent.length = 0;
    optInLink.click();
    assert.equal(sent.some(m => m.k === 'setConsent'), false, 'optInLink だけではオプトインしない');
    assert.equal(consentBox.hidden, false, '同意文が表示される');
    assert.equal(optInLink.hidden, true);
    assert.equal(panel.scrollTop, 0);
    assert.equal(btnOptIn.focused, true);

    // btnKeepV1 で閉じられる
    btnKeepV1.click();
    assert.equal(consentBox.hidden, true);
    assert.equal(optInLink.hidden, false);

    // 再度 optInLink → btnOptIn で確定送信
    optInLink.click();
    sent.length = 0;
    btnOptIn.click();
    assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ k: 'setConsent', on: true }]);

    // 同意取消のストレージ変化で stopOutputWatchers が呼ばれる
    stopWatchersCalled = 0;
    onChangedCb({ cv: { newValue: 0 } });
    assert.equal(stopWatchersCalled, 1, '同意取消時に出力監視を停止する');
  });
});
