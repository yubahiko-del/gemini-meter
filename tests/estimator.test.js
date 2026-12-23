'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const GE = require('../extension/estimator.js');
const { GM_DETECT } = require('../extension/detect.js');

describe('estimator.js (仕様 1.4 T1〜T21 & X-2)', () => {
  it('T1: flash, off, in {ja:60}, out {ja:500} → 代表値が 0.24Wh (241mWh) に合う', () => {
    const r = GE.estimate({ model: 'flash', think: 'off', inChars: { ja: 60, other: 0 }, outChars: { ja: 500, other: 0 } });
    assert.equal(r.w, 241);
    assert.equal(r.lo, 90);
    assert.equal(r.hi, 663);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 0);
  });

  it('T2: すべて不明 ({}) → k=0.8、上限クランプ、qm=15', () => {
    const r = GE.estimate({});
    assert.equal(r.w, 201);
    assert.equal(r.lo, 26);
    assert.equal(r.hi, 20000);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 15);
  });

  it('T3: pro, high, in {ja:200}, out {ja:1500} → 重い設定で大きくなる', () => {
    const r = GE.estimate({ model: 'pro', think: 'high', inChars: { ja: 200, other: 0 }, outChars: { ja: 1500, other: 0 } });
    assert.equal(r.w, 6650);
    // 仕様 1.3 の式で lo.jaTok=0.7 を適用した厳密値: 20 + 2*(0.008*140 + 0.2*(1050+1000)) = 842.24 → 842
    assert.equal(r.lo, 842);
    assert.equal(r.hi, 20000);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 0);
  });

  it('T4: lite, off, in {other:400}, out {other:800} → 4文字=1トークン', () => {
    const r = GE.estimate({ model: 'lite', think: 'off', inChars: { ja: 0, other: 400 }, outChars: { ja: 0, other: 800 } });
    assert.equal(r.w, 81);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 0);
  });

  it('T5: flash, std, in {ja:60}, out {ja:500}, files:2 → 添付と思考の加算', () => {
    const r = GE.estimate({ model: 'flash', think: 'std', inChars: { ja: 60, other: 0 }, outChars: { ja: 500, other: 0 }, files: 2 });
    assert.equal(r.w, 673);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 0);
  });

  it('T6: pro, high, in {ja:60}, out {ja:20000} → 上限クランプ 20000', () => {
    const r = GE.estimate({ model: 'pro', think: 'high', inChars: { ja: 60, other: 0 }, outChars: { ja: 20000, other: 0 } });
    assert.equal(r.w, 20000);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 0);
  });

  it('T7: flash, off, in {0,0}, out {0,0} → 固定分 c0=40 のみ', () => {
    const r = GE.estimate({ model: 'flash', think: 'off', inChars: { ja: 0, other: 0 }, outChars: { ja: 0, other: 0 } });
    assert.equal(r.w, 40);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 0);
  });

  it('T8: manual:true → 240mWh固定, lo=26, hi=20000, qm=31', () => {
    const r = GE.estimate({ manual: true });
    assert.equal(r.w, 240);
    assert.equal(r.lo, 26);
    assert.equal(r.hi, 20000);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 31);
  });

  it('T9: images:1 → 画像1100は合計 w に入り、内訳 im にも出る（h は動画だけ）', () => {
    const r = GE.estimate({ model: 'flash', think: 'off', inChars: { ja: 60, other: 0 }, outChars: { ja: 0, other: 0 }, images: 1 });
    assert.equal(r.w, 1141);
    assert.equal(r.im, 1100);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 0);
  });

  it('T10: videos:1 → 動画は h=940000', () => {
    const r = GE.estimate({ model: 'flash', think: 'off', inChars: { ja: 20, other: 0 }, outChars: { ja: 0, other: 0 }, videos: 1 });
    assert.equal(r.w, 40);
    assert.equal(r.h, 940000);
    assert.equal(r.qm, 0);
  });

  it('T11: 不正な inChars ({ja:-1, other:5}) は不明として扱う (qm=4)', () => {
    const r = GE.estimate({ model: 'flash', think: 'off', inChars: { ja: -1, other: 5 }, outChars: { ja: 500, other: 0 } });
    assert.equal(r.w, 241);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 4);
  });

  it('T12: 未知のモデル名 "ultra" → unk (w=201, qm=1)', () => {
    const r = GE.estimate({ model: 'ultra', think: 'off', inChars: { ja: 60, other: 0 }, outChars: { ja: 500, other: 0 } });
    assert.equal(r.w, 201);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 1);
  });

  it('T13: 添付ファイル50件は10件で頭打ち (w=200)', () => {
    const r = GE.estimate({ model: 'flash', think: 'off', inChars: { ja: 0, other: 0 }, outChars: { ja: 0, other: 0 }, files: 50 });
    assert.equal(r.w, 200);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 0);
  });

  it('T14: Deep Research (w=10042)', () => {
    const r = GE.estimate({ model: 'flash', think: 'research', inChars: { ja: 100, other: 0 }, outChars: { ja: 5000, other: 0 } });
    assert.equal(r.w, 10042);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 0);
  });

  it('T15: 重い生成の上限 (images:99→8, videos:9→2, h=1880000、画像8枚は w)', () => {
    const r = GE.estimate({ images: 99, videos: 9 });
    assert.equal(r.h, 2 * 940000);
    assert.equal(r.im, 8 * 1100);
  });

  it('T16: estimate(null) が例外を出さない', () => {
    const r = GE.estimate(null);
    assert.equal(r.w, 201);
    assert.equal(r.h, 0);
    assert.equal(r.qm, 15);
  });

  it('T17: sumDay([T1, T8, T2]) の集計', () => {
    const t1 = GE.estimate({ model: 'flash', think: 'off', inChars: { ja: 60, other: 0 }, outChars: { ja: 500, other: 0 } });
    const t8 = GE.estimate({ manual: true });
    const t2 = GE.estimate({});
    const s = GE.sumDay([t1, t8, t2]);
    assert.equal(s.c, 3);
    assert.equal(s.w, 682);
    assert.equal(s.man, 1);
    assert.deepEqual(s.qm, [2, 2, 2, 2]);
  });

  it('T18: sig2() の有効数字2桁表示', () => {
    assert.equal(GE.sig2(241), '0.24');
    assert.equal(GE.sig2(4310), '4.3');
    assert.equal(GE.sig2(12400), '12');
    assert.equal(GE.sig2(123000), '120');
    assert.equal(GE.sig2(0), '0');
    assert.equal(GE.sig2(-10), '0');
  });

  it('T19: countChars() が空白を除き、日本語/全角とその他を分ける', () => {
    assert.deepEqual(GE.countChars('あいう abc\n漢字'), { ja: 5, other: 3 });
    assert.deepEqual(GE.countChars('ＡＢ１ 　xy'), { ja: 3, other: 2 });
    assert.deepEqual(GE.countChars(''), { ja: 0, other: 0 });
  });

  it('T20: 純粋関数であること（同じ入力で同一出力）', () => {
    const input = { model: 'pro', think: 'std', inChars: { ja: 120, other: 40 }, outChars: { ja: 800, other: 120 }, files: 1, images: 1 };
    assert.deepEqual(GE.estimate(input), GE.estimate(input));
  });

  it('T21 & X-2: FV="e1" と係数テーブルのハッシュ固定', () => {
    assert.equal(GE.FV, 'e1');
    const hash = crypto.createHash('sha256').update(JSON.stringify(GE.S)).digest('hex');
    const expectedS = {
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
    const expectedHash = crypto.createHash('sha256').update(JSON.stringify(expectedS)).digest('hex');
    assert.equal(hash, expectedHash, 'e1 の係数が変わっています。係数を変える場合は FV を上げてください');
  });
});

describe('detect.js モデル・思考レベルのキーワード判定 (仕様 2.2)', () => {
  it('優先順位とフォールバック', () => {
    assert.deepEqual(GM_DETECT.parseModelAndThink('2.5 Flash-Lite', ''), { model: 'lite', think: 'unk', label: '2.5 Flash-Lite', via: 'default' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Gemini 2.5 Pro', ''), { model: 'pro', think: 'std', label: 'Gemini 2.5 Pro', via: 'default' }); // 指摘4: pro不明→std
    assert.deepEqual(GM_DETECT.parseModelAndThink('高速（Flash）', ''), { model: 'flash', think: 'off', label: '高速（Flash）', via: 'default' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Flash 思考モード', ''), { model: 'flash', think: 'std', label: 'Flash 思考モード', via: 'keyword' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Pro', 'Deep Think'), { model: 'pro', think: 'high', label: 'Pro', via: 'tool' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('Flash', 'Deep Research'), { model: 'flash', think: 'research', label: 'Flash', via: 'tool' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('じっくり考える', ''), { model: 'unk', think: 'high', label: 'じっくり考える', via: 'keyword' });
    assert.deepEqual(GM_DETECT.parseModelAndThink('', ''), { model: 'unk', think: 'unk', label: '', via: 'default' });
  });
});
