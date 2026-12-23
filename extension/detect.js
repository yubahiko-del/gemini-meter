// 質問を送ったことを、画面の変化だけで見分ける（2026年12月の実際のGeminiで測って決めた）。
// 同意前（Phase 1）: 読むのは要素の個数と入力欄が空かどうかだけ。文字数も数えない。
// 同意後（Phase 2 / e1）: 文字数（日本語/それ以外）だけをメモリ上で数え、文字列はその場で捨てる。
// 表示名の対応表（仕様 2.2。実機変更時はここだけ直せば FV を変えずに済む）
var GM_DETECT = {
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
  // 生成物専用セレクタのみ数え、不明・汎用要素は数えない側に倒す
  IMAGE_SELECTORS: 'generated-image img, .generated-image img, [data-test-id*="generated-image"] img',
  VIDEO_SELECTORS: 'generated-video video, .generated-video video, [data-test-id*="generated-video"] video',

  parseModelAndThink(labelText, extraText) {
    const label = String(labelText || '');
    const extra = String(extraText || '');
    // 元の表示名（空白整理して20文字まで）。表示専用で、feat・送信データには入れない
    const dispLabel = label.replace(/[\s\u3000]+/g, ' ').trim().slice(0, 20);
    let via = 'default'; // 'tool' | 'level' | 'keyword' | 'default'
    let model = 'unk';
    for (const [m, re] of GM_DETECT.MODEL_RULES) {
      if (re.test(label)) { model = m; break; }
    }
    // 1) ツール名（Deep Research / Deep Think）は周辺テキストからも拾う
    let think = 'unk';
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
    return { model, think, label: dispLabel, via };
  },

  // 画面上の部品ラベルだけからモデル・思考レベルを読み取る（表示名は表示専用、送らない）
  readModelAndThink(doc) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d) return GM_DETECT.parseModelAndThink('', '');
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
  // 部品の名前に頼らない調べ方（2026-12-23: user-query も model-response も generated-image も無い画面の人がいた）。
  // 画面全体から、大きい画像の要素と文字数だけを数える。横のメニュー・入力欄・このメーターは除く。文章は保持しない。
  // side-navigation-v2 は会話の全体を包んでいる（2026-12-23 実機確認）ので、入力欄を含む部品はメニューとみなさない
  MENU: 'nav, [role="navigation"], mat-sidenav, bard-sidenav, side-navigation-v2',
  SKIP: 'script, style, noscript, template, rich-textarea, input-area-v2, input-container, [contenteditable="true"], textarea, #gemini-power-meter',
  scan(doc, est) {
    const r = { imgs: [], ja: 0, other: 0, tags: new Set(), shadow: 0, frames: 0 };
    const shadowOf = el => { try { return (typeof chrome !== 'undefined' && chrome.dom?.openOrClosedShadowRoot) ? chrome.dom.openOrClosedShadowRoot(el) : el.shadowRoot; } catch { return el.shadowRoot || null; } };
    const walk = (n, depth) => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { const k = est.countChars(c.data); r.ja += k.ja; r.other += k.other; continue; }
        if (c.nodeType !== 1 || (c.matches && c.matches(GM_DETECT.SKIP))) continue;
        if (c.matches && c.matches(GM_DETECT.MENU) && !c.querySelector('[contenteditable="true"], textarea')) continue;
        const tag = c.localName;
        if (tag === 'img') {
          const b = c.getBoundingClientRect();
          if (b.width >= 250 && b.height >= 200 && (!c.complete || c.naturalWidth === 0 || c.naturalWidth >= 400)) r.imgs.push(c);
          continue;
        }
        if (tag.includes('-')) r.tags.add(tag);
        if (depth > 200) continue;
        const sh = tag.includes('-') || tag === 'div' ? shadowOf(c) : null;
        if (sh) { r.shadow++; walk(sh, depth + 1); }
        if (tag === 'iframe') { try { if (c.contentDocument?.body) { r.frames++; walk(c.contentDocument.body, depth + 1); } } catch { /* 別サイトの枠は見ない */ } continue; }
        walk(c, depth + 1);
      }
    };
    if (doc && doc.body && doc.body.firstChild) walk(doc.body, 0);
    return r;
  },
  // 調査用: 画像のまわりの部品名だけ（文章・URLは含まない）
  trail(el) {
    const a = [];
    for (let e = el; e && a.length < 9; e = e.parentElement || (e.getRootNode && e.getRootNode().host)) a.push(e.localName + (e.classList && e.classList[0] ? '.' + String(e.classList[0]).slice(0, 24) : ''));
    return a.join('<');
  },

  // 回答要素から文字数（本文保持なし）・思考要素・生成画像（枚数・寸法）・動画（本数・秒数）を抽出
  inspectResponse(respEl, ge) {
    const est = ge || (typeof GE !== 'undefined' ? GE : null);
    if (!respEl || !est) return { outChars: null, images: 0, imageDims: [], videos: 0, videoSec: null, hasThought: false };
    const hasThought = GM_DETECT.THOUGHT_SELECTORS.some(sel => !!respEl.querySelector(sel));

    // 回答本文の文字数のみカウント（思考プロセス欄は除外）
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

    // 生成画像の枚数と寸法（生成物専用セレクタのみ。汎用 img は拾わない。URL・alt は読まない）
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

    // 生成動画の本数と秒数（生成物専用セレクタのみ）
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

function watchGemini(onAsk, opts) {
  opts = opts || {};
  const isOptedIn = typeof opts.isOptedIn === 'function' ? opts.isOptedIn : () => false;
  const onAsk2 = typeof opts.onAsk2 === 'function' ? opts.onAsk2 : null;
  const onDone2 = typeof opts.onDone2 === 'function' ? opts.onDone2 : null;
  const onGenStart = typeof opts.onGenStart === 'function' ? opts.onGenStart : null;
  const onGenTick = typeof opts.onGenTick === 'function' ? opts.onGenTick : null;
  const onGenEnd = typeof opts.onGenEnd === 'function' ? opts.onGenEnd : null;

  const count = s => document.querySelectorAll(s).length;
  const now = () => ({ u: count('user-query'), m: count('model-response'), path: location.pathname });
  // 入力欄。Geminiは人によって画面のつくりが違うことがあるので、いくつかの形を順に探す（2026-12-23）
  const EDITOR_SEL = 'rich-textarea .ql-editor[contenteditable="true"], .ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"], input-area-v2 [contenteditable="true"], [contenteditable="true"][role="textbox"], rich-textarea textarea, input-area-v2 textarea';
  const editor = () => document.querySelector(EDITOR_SEL);
  const inEditor = t => !!(t && t.closest && (t.closest('.ql-editor') || t.closest(EDITOR_SEL + ', rich-textarea')));
  const editorText = e => (e && (typeof e.value === 'string' ? e.value : e.textContent)) || '';
  const filled = () => editorText(editor()).trim() !== '';
  const makeEid = () => (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : 'e-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);

  const readModelAndThink = () => GM_DETECT.readModelAndThink(document);

  function readFiles() {
    // 入れ子のプレビュー要素を二重に数えないよう、最外側の要素だけ数える（監査20261219 指摘15）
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

  function startOutputWatch(eid, preM, basePath, initThink, base, inChars) {
    if (!onDone2 || typeof GE === 'undefined' || !isOptedIn()) return;
    // 部品名に頼らない監視が前の質問で続いていたら、次の質問の画像を取り込まないよう先に終える
    for (const w of [...activeWatchers]) if (w.closeGeneric) w.closeGeneric();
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
    let imgCount = 0, imgStill = 0, ticks = 0, errors = 0;
    const freshImages = () => {
      const q = document.querySelectorAll('user-query');
      const lastQ = q[q.length - 1];
      return [...document.querySelectorAll(GM_DETECT.IMAGE_SELECTORS)].filter(im => !seenImgs.has(im) &&
        (!lastQ || !lastQ.compareDocumentPosition || (lastQ.compareDocumentPosition(im) & 4)) &&
        !(im.closest && im.closest('button:not(.image-button), .avatar, [class*="icon"]')));
    };

    // 部品の名前が見つからない画面用（GM_DETECT.scan）
    let gSig = '', gStill = 0, gImg = 0, gImgStill = 0, gSent = false, gTold = false;
    const generic = () => {
      const s = GM_DETECT.scan(document, GE);
      const imgs = s.imgs.filter(im => !base.imgs.has(im));
      const ic = inChars || { ja: 0, other: 0 };
      const ja = Math.max(0, s.ja - base.ja - ic.ja), other = Math.max(0, s.other - base.other - ic.other);
      const info = { outChars: ja + other > 0 ? { ja: Math.min(ja, 1e5), other: Math.min(other, 1e5) } : (imgs.length ? { ja: 0, other: 0 } : null), images: imgs.length, imageDims: [], videos: 0, videoSec: null, hasThought: false };
      if (!gTold && (ticks === 20 || imgs.length)) {
        gTold = true;
        const names = [...s.tags].join(' ');
        for (let i = 0; i < names.length && i < 540; i += 108) dg('部品名 ' + names.slice(i, i + 108));
        dg('枠の中' + s.shadow + '・' + s.frames + ' 大きい画像' + s.imgs.length + ' うち新しい' + imgs.length);
        if (imgs[0]) dg('画像 ' + GM_DETECT.trail(imgs[0]));
      }
      if (info.outChars || info.images) lastInfo = info;
      return info;
    };
    // 途中の値を先に送り、監視は続ける（文字のあとから画像が出ることがあるため）
    const sendSoFar = () => {
      gSent = true;
      dg('文字まで数えた。画像が出ないか、しばらく見ています');
      try { onDone2(eid, { ...lastInfo, genMs: Date.now() - startMs, partial: false, more: true }); } finally { endGen(false); }
    };

    let ended = false;
    const endGen = partial => {
      if (ended) return;
      ended = true;
      if (onGenEnd) onGenEnd(eid, { partial: !!partial });
    };
    const finish = partial => {
      clearInterval(iv);
      activeWatchers.delete(stopWatch);
      if (!isOptedIn()) { endGen(true); return; }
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
      try { if (typeof GM !== 'undefined' && GM.diag) GM.diag('検知', '回答おわり 画像' + payload.images + '枚' + (partial ? '（途中で打ち切り）' : '')); } catch { /* 調査用 */ }
      try { onDone2(eid, payload); } finally { endGen(partial); }
    };

    const stopWatch = () => { clearInterval(iv); endGen(true); };
    if (base) stopWatch.closeGeneric = () => { if (gSent) finish(false); };
    activeWatchers.add(stopWatch);

    const iv = setInterval(() => {
      try {
        // 同意が取り消されたら出力監視も即座に止める（文字数読み取り・done2送信をしない）
        if (!isOptedIn()) {
          clearInterval(iv);
          activeWatchers.delete(stopWatch);
          endGen(true);
          return;
        }
        // 別の会話へ移動したら打ち切り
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
          // 再生成など model-response の総数が変わらないケース
          target = resps[resps.length - 1];
          sawResponse = true;
        }

        // 回答の部品が見つからなくても、質問のあとに新しい画像が出ていれば、それを回答とみなす
        const fresh = freshImages();
        if (!target && fresh.length) target = (fresh[0].closest && fresh[0].closest('model-response, generated-image, .generated-image')) || fresh[0].parentElement;
        if (++ticks % 20 === 0 && !gSent) {
          dg('待っています ' + ticks + '秒 質問' + count('user-query') + ' 回答' + resps.length + '(前' + preM + ') 停止ボタン' + (stopping ? 'あり' : 'なし') +
            ' 作成中' + (GM_DETECT.imageGenPending(target) ? 'あり' : 'なし') + ' 新しい画像' + fresh.length + ' 生成画像の部品' + count('generated-image, single-image'));
        }
        if (target) {
          const info = GM_DETECT.inspectResponse(target);
          info.images = Math.max(info.images, fresh.length);
          lastInfo = info;
          // 画像が出て枚数が変わらなければ、停止ボタンや「作成中」の飾りが残っていても終わりとする
          // （前の回答を見ているだけのときは数えない）
          if (info.images > 0 && info.images === imgCount && (resps.length > preM || fresh.length)) imgStill++;
          else { imgCount = info.images; imgStill = 0; }
          const empty = target.querySelectorAll ? [...target.querySelectorAll('generated-image')].some(el => !el.querySelector('img')) : false;
          if (imgCount > 0 && imgStill >= (empty ? 30 : stopping ? 15 : 6)) { finish(false); return; }
          if (onGenTick && info.outChars) onGenTick(eid, info.outChars);
          const sig = `${info.outChars ? info.outChars.ja : -1}:${info.outChars ? info.outChars.other : -1}:${info.images}:${info.videos}`;
          if (sig === lastSig && (info.outChars !== null || info.images > 0 || info.videos > 0)) {
            if (!stopping) stableSec++;
            else stableSec = 0;
          } else {
            lastSig = sig;
            stableSec = 0;
          }
          if (GM_DETECT.imageGenPending(target)) stableSec = 0;   // 画像がまだ出ていない
          if (stableSec >= 3 && !stopping) {
            finish(false);
            return;
          }
        }

        if (!target && base && ticks >= 2 && !count('user-query') && !resps.length) {
          const info = generic();
          if (info.images > 0 && info.images === gImg) gImgStill++;
          else { gImg = info.images; gImgStill = 0; }
          if (gImg > 0 && gImgStill >= 6) { finish(false); return; }
          const sig = info.outChars ? info.outChars.ja + ':' + info.outChars.other : '';
          if (sig && sig === gSig && !stopping) gStill++;
          else { gSig = sig; gStill = 0; }
          if (!gSent && !gImg && gStill >= 5) sendSoFar();
        }

        // 画像を作っている途中なら、時間がかかっても最長10分までは待つ
        const limit = target && GM_DETECT.imageGenPending(target) ? Math.max(maxMs, 600000) : maxMs;
        if (Date.now() - startMs >= limit) {
          finish(!gSent);
        }
      } catch (e) {
        // 1回の失敗で監視を止めない。続くときは、それまでに分かった分で終える
        if (++errors === 1) dg('監視のエラー ' + (e && e.message));
        if (errors >= 5) finish(true);
      }
    }, 1000);
  }

  let g = null, weak = 0; // g: まだ数えていない操作
  let late = null; // 先に数えた質問。遅れて画面に出たとき二重に数えないための控え

  const arm = (strong, captureInput) => {
    if (!strong && g && g.strong && Date.now() - g.t < 5000) return;
    if (!strong && late && Date.now() - late.t < 60000 && count('user-query') <= late.u) return;
    clearTimeout(weak); weak = 0;
    const had = filled();
    let feat = null;
    // 同意済み（e1）かつ GE が読み込まれている場合のみ特徴量を抽出。未同意なら文字数を数えない（F-1）
    if (isOptedIn() && typeof GE !== 'undefined') {
      const mt = readModelAndThink();
      const files = readFiles();
      let inChars = null;
      if (captureInput) {
        const e = editor();
        if (e && had) {
          inChars = GE.countChars(editorText(e));
        } else if (files > 0) {
          inChars = { ja: 0, other: 0 };
        }
      }
      feat = { model: mt.model, think: mt.think, inChars, files };
    }
    // 質問の部品が1つも無いときは、名前に頼らない数え方のために、送る前の画像と文字数を控える
    let base = null;
    if (feat && strong && !count('user-query')) {
      try { const s = GM_DETECT.scan(document, GE); base = { imgs: new Set(s.imgs), ja: s.ja, other: s.other }; } catch (e) { dg('控えのエラー ' + (e && e.message)); }
    }
    const me = g = { ...now(), strong, t: Date.now(), had, feat, base };
    if (strong) setTimeout(() => { // 送信されて入力欄は空になったのに、質問がまだ画面に出ないとき（通信が遅い・部品名が変わった）
      if (g === me && me.had && !filled()) hitLate();
    }, 5000);
    check();
  };

  const dg = (w) => { try { if (typeof GM !== 'undefined' && GM.diag) GM.diag('検知', w); } catch { /* 調査用 */ } };
  // 質問の表示を待たずに数え、回答の監視も始める（2026-12-23: 以前は0.24 Wh固定で終わり、あとから出る画像を数えもらしていた）
  const hitLate = () => {
    const u = g.u;
    hit(isOptedIn() && g.feat ? 'late' : 'backup');
    late = { u, t: Date.now() };
  };
  const hit = how => {
    dg('数えた ' + how + ' 同意=' + isOptedIn());
    const snap = g;
    g = null; clearTimeout(weak); weak = 0;
    if (isOptedIn() && onAsk2 && typeof GE !== 'undefined') {
      const eid = makeEid();
      const isBackup = how === 'backup';
      let f;
      if (isBackup) {
        f = { model: 'unk', think: 'unk', inChars: null, files: 0, backup: true };
      } else if (snap && snap.feat) {
        f = snap.feat;
      } else {
        const mt = readModelAndThink();
        f = { model: mt.model, think: mt.think, inChars: null, files: readFiles() };
      }
      onAsk2(eid, how, f);
      if (onGenStart) onGenStart(eid, { model: f.model, think: f.think, backup: isBackup });
      if (!isBackup) {
        startOutputWatch(eid, snap ? snap.m : count('model-response'), snap ? snap.path : location.pathname, f.think, snap && snap.base, f.inChars);
      } else if (onGenEnd) {
        onGenEnd(eid, { partial: false, backup: true });
      }
      return;
    }
    onAsk(how);
  };

  const waiting = n => n.u - n.m > g.u - g.m;
  function check() {
    if (!g) return;
    if (Date.now() - g.t > 8000) { if (g.strong) dg('8秒待っても質問が増えず取りやめ 質問' + count('user-query') + '・回答' + count('model-response')); g = null; clearTimeout(weak); weak = 0; return; }
    const n = now();
    if (g.strong) { if (n.u > g.u || waiting(n)) hit('send'); return; }
    // 会話の中のボタンや候補カードを押したあと、同じ会話で質問がちょうど1つ増えたら数える。
    // 回答がすぐ出ても逃さないよう、待ち時間は見ない。
    const home = /\/(app|gem\/[^/]+)\/?$/.test(g.path);
    if (n.u === g.u + 1 && (n.path === g.path && g.u > 0 || home && g.u === 0)) { hit('button'); return; }
    // 編集や作り直しなど質問の数が増えない操作は、回答待ちが0.8秒続いたときだけ数える
    const ok = waiting(n) && (n.path === g.path || !/\/(app|gem\/[^/]+)\/\w+/.test(g.path) && n.u <= 1);
    if (!ok) { clearTimeout(weak); weak = 0; }
    else if (!weak) weak = setTimeout(() => { weak = 0; if (g && !g.strong && waiting(now())) hit('button'); }, 800);
  }

  const key = e => {
    if (e.key === 'Enter' && inEditor(e.target)) dg('Enter shift=' + e.shiftKey + ' 変換中=' + (e.isComposing || e.keyCode === 229) + ' 入力あり=' + filled());
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && inEditor(e.target) && filled()) {
      arm(true, true);
    }
  };
  const click = e => {
    if (e.composedPath?.().some(el => el?.id === 'gemini-power-meter')) return;
    const t = e.target; if (!t.closest) return;
    if (t.closest('.send-button, [data-test-id="send-button-container"]')) {
      dg('送信ボタン 入力あり=' + filled());
      // 送信ボタンは入力があるときだけ押せる。入力欄を見つけられない画面でも数えられるよう、押されたら待ち受ける
      // （本当に送られなければ8秒で取りやめるので、余分には数えない）
      arm(true, true);
      return;
    }
    if (t.closest('[data-test-id="regenerate-option"]')) { arm(true, false); return; }
    if (t.closest('a[href], nav, [data-test-id="conversation"], mat-sidenav, side-navigation-content, .ql-editor')) {
      if (g && !g.strong) g = null;
      return;
    }
    if (t.closest('.follow-up-button, follow-up')) { arm(true, false); return; } // 回答の下に出る候補（IN不明）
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

if (typeof module !== 'undefined' && module.exports) module.exports = { GM_DETECT, watchGemini };
