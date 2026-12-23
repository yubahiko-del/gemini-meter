(() => {
  // 同じタブで動いている前の版が「まだ生きている」ときだけ二重起動を避ける。
  // 拡張機能を更新すると前の版は止まる（chrome.runtime.id が消える）が、window の目印は残る。
  // 以前は目印だけで判断していたため、更新後は新しい版が起動せず、止まった前の版の表示だけが残っていた（2026-12-23 修正）。
  try { if (window.__gemMeterAlive && window.__gemMeterAlive()) return; } catch { /* 前の版の確認に失敗したら作り直す */ }
  try { window.__gemMeterStop && window.__gemMeterStop(); } catch { /* 止められなくても先へ進む */ }
  window.__gemMeter = true;
  window.__gemMeterAlive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  document.getElementById('gemini-power-meter')?.remove();
  const host = document.createElement('div');
  host.id = 'gemini-power-meter';
  host.style.cssText = 'position:fixed;right:max(16px,env(safe-area-inset-right));top:calc(72px + env(safe-area-inset-top));z-index:2147483000;pointer-events:none';
  const root = host.attachShadow({ mode: 'open' });
  const LEAF_PATH = 'M12 21c-4.5-1.2-7-4.6-7-9.5C5 6 8.5 3.2 13 3c3.4-.2 6 1.4 6 1.4S18.6 8 17 11.5C15.3 15.2 13.5 18 12 21z';
  const LOGO = `<span class="lg"><svg class="logo" viewBox="0 0 24 24" aria-hidden="true"><g class="lf-all"><g class="lf"><path d="${LEAF_PATH}"/></g><g class="bt"><path d="M13.2 6.5 9.8 12h2.6l-1.6 5.5 4.4-6.2h-2.7l1.7-4.8z"/></g></g></svg></span>`;
  const RING_SPK = '<span class="ring" aria-hidden="true"></span>'
    + '<span class="spk" aria-hidden="true" style="--sx:24px;--sy:-9px"></span>'
    + '<span class="spk" aria-hidden="true" style="--sx:26px;--sy:3px"></span>'
    + '<span class="spk" aria-hidden="true" style="--sx:22px;--sy:11px"></span>'
    + '<span class="spk" aria-hidden="true" style="--sx:18px;--sy:-13px"></span>';
  const BULB = '<g class="bulb"><g class="bulb-buzz"><circle class="bulb-glow" cx="12" cy="10" r="8.5"/><path class="bulb-glass" d="M12 3.5a6.5 6.5 0 0 1 3.9 11.7c-.6.5-.9 1.1-.9 1.8h-6c0-.7-.3-1.3-.9-1.8A6.5 6.5 0 0 1 12 3.5z"/><path class="fil" d="M9.6 14.2 10.8 9.2l1.2 2.6 1.2-2.6 1.2 5"/><path d="M9.8 19.4h4.4M10.6 21.4h2.8"/><path class="rays" d="M12 .6v1.7M4.6 3.4l1.2 1.2M19.4 3.4l-1.2 1.2M2.4 10h1.7M19.9 10h1.7"/></g></g>';
  const BADGE_LOGO = LOGO.replace('><svg', '>' + RING_SPK + '<svg').replace('</svg>', BULB + '</svg>');
  root.innerHTML = `
<style>
  /* 白基調＋緑バッジ（レビュー§1案A）。旧トークン名は別名で残す */
  :host{all:initial;--accent:#1F6E46;--accent-ink:#FFFFFF;--accent-sub:#DCEBE2;--accent-edge:transparent;--paper:#FFFFFF;--ink:#1D2A20;--sub:#55665A;--leaf:#276A42;--leaf-soft:#E3F1E6;--line:#D5DFD8;--card:#F2F7F3;--focus:#2F7D4F;--track:#E3EAE5;--fill:#2F7D4F;--sun:var(--accent);--sun-edge:var(--accent-edge);--sun-ink:var(--accent-ink);--amber:var(--fill);--brass:var(--fill);--gauge:var(--fill);--glass:var(--paper);--shadow:0 4px 20px rgba(38,77,52,.13),0 1px 3px rgba(38,77,52,.07)}
  @media(prefers-color-scheme:dark){:host{--accent:#237A4C;--accent-sub:#DDEDE3;--paper:#F3F6F4;--line:#CBD6CF;--shadow:0 6px 24px rgba(0,0,0,.45),0 1px 3px rgba(0,0,0,.3)}}
  *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
  [hidden]{display:none!important}
  .wrap{display:flex;flex-direction:column;align-items:flex-end;gap:8px;font:13px/1.5 "Hiragino Sans","Yu Gothic UI",Meiryo,-apple-system,sans-serif;color:var(--ink)}
  .glass{background:var(--paper);border:1px solid var(--line);box-shadow:var(--shadow)}
  /* バッジ2行: 上段「軽い質問の約23倍」下段「今日 約7.3 Wh・2回」。バッジだけ緑で塗る */
  .badge-wrap{position:relative;display:flex;justify-content:flex-end}
  .badge{position:relative;overflow:hidden;pointer-events:auto;appearance:none;-webkit-appearance:none;display:flex;align-items:center;gap:8px;background:var(--accent);color:var(--accent-ink);border:1.5px solid var(--accent-edge);border-radius:999px;min-height:44px;padding:5px 14px 5px 10px;box-shadow:0 2px 10px rgba(31,110,70,.25);font:inherit;cursor:pointer;touch-action:manipulation;transition:transform 120ms ease-out}
  .badge:active{transform:scale(.97) translateY(1px)}
  .badge.pop{animation:gm-pop 280ms cubic-bezier(.2,.8,.2,1)}
  @keyframes gm-pop{0%{transform:scale(1);box-shadow:0 0 0 0 rgba(47,125,79,0)}50%{transform:scale(1.04);box-shadow:0 0 0 4px rgba(47,125,79,.18)}100%{transform:scale(1);box-shadow:0 0 0 0 rgba(47,125,79,0)}}
  .close:focus-visible,.btn:focus-visible,summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
  .badge:focus-visible{outline:2px solid #FFFFFF;outline-offset:0;box-shadow:0 0 0 4px var(--accent)}
  .logo{width:18px;height:18px;flex-shrink:0;fill:none;stroke:var(--accent-ink);stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
  .p-title .logo{stroke:var(--leaf)}
  /* 葉アニメーション: transform/opacityのみ、色は1回transition */
  .lg{display:inline-flex;width:18px;height:18px;flex-shrink:0;position:relative}
  .lg svg{width:100%;height:100%;overflow:visible}
  .lg .lf-all{transform-box:view-box;transform-origin:50% 88%}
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
  /* 生成中はバッジ下辺の進み具合バー1本だけ（§3.1） */
  .gen-bar{position:absolute;left:14px;right:14px;bottom:3px;height:3px;border-radius:999px;overflow:hidden;opacity:0;transition:opacity 300ms ease-out;pointer-events:none}
  .badge.gen .gen-bar{opacity:1}
  .gen-bar-fill{display:block;height:100%;width:100%;background:#FFE58A;border-radius:inherit;transform:scaleX(0);transform-origin:left center}
  .badge.gen-indet .gen-bar-fill{width:30%;animation:gm-gen-band 2.4s linear infinite}
  .badge.gen-indet.gen-slow .gen-bar-fill{animation-duration:3.6s}
  @keyframes gm-gen-band{from{transform:translateX(-100%)}to{transform:translateX(333%)}}
  .badge.gen-det .gen-bar-fill{transition:transform 250ms linear}
  .badge.gen-det.gen-finish .gen-bar-fill{transition:transform 200ms linear}
  .b-text{display:flex;flex-direction:column;align-items:flex-start;line-height:1.25;min-width:9.5em}
  .b-mult{font-size:12px;white-space:nowrap}
  .b-mult .num{font-size:17px;font-weight:700;font-variant-numeric:tabular-nums}
  .b-sub{font-size:11px;color:var(--accent-sub);font-variant-numeric:tabular-nums;white-space:nowrap}
  .b-sub .gen-num{display:inline-block;min-width:4.5ch;text-align:right;font-variant-numeric:tabular-nums}
  .gen-dots{display:inline-block;clip-path:inset(0 100% 0 0);animation:gm-dots 1.2s steps(4) infinite}
  @keyframes gm-dots{to{clip-path:inset(0 0 0 0)}}
  .chev{font-size:10px;line-height:1;color:var(--accent-sub)}
  /* 増分チップ: バッジ直下に絶対配置し、レイアウトをずらさない */
  .chip{position:absolute;top:calc(100% + 6px);right:0;z-index:2;pointer-events:none;background:var(--leaf-soft);color:var(--leaf);border:1px solid var(--line);border-radius:999px;padding:4px 12px;font-size:12.5px;font-weight:700;font-variant-numeric:tabular-nums;opacity:0;white-space:nowrap}
  .chip.show{animation:gm-chip 2000ms forwards}
  @keyframes gm-chip{0%{opacity:0;transform:translateY(4px);animation-timing-function:ease-out}9%{opacity:1;transform:translateY(0)}89%{opacity:1;transform:translateY(0);animation-timing-function:ease-in}100%{opacity:0;transform:translateY(-4px)}}
  .chip.partial{color:var(--sub)}
  .live{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
  .panel{pointer-events:auto;width:320px;max-width:calc(100vw - 32px);max-height:calc(100dvh - 148px);overflow-y:auto;border-radius:20px;transform-origin:top right}
  .panel.opening{animation:gm-in 280ms cubic-bezier(.22,1,.36,1)}
  .panel.closing{animation:gm-out 200ms ease-in forwards}
  @keyframes gm-in{from{opacity:0;transform:scale(.96) translateY(-6px)}to{opacity:1;transform:none}}
  @keyframes gm-out{to{opacity:0;transform:scale(.97) translateY(-4px)}}
  .p-head{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 0}
  .p-title{display:flex;align-items:center;gap:7px;font-size:12px;font-weight:700;letter-spacing:.08em;color:var(--sub);margin:0}
  .p-title .logo{width:18px;height:18px}
  .close{position:relative;appearance:none;-webkit-appearance:none;width:28px;height:28px;border:1px solid var(--line);border-radius:50%;background:var(--card);color:var(--sub);font:400 15px/1 sans-serif;cursor:pointer;display:grid;place-items:center;padding:0;touch-action:manipulation;transition:transform 120ms ease-out}
  .close::before{content:"";position:absolute;inset:-8px}
  .close:active{transform:scale(.94)}
  .p-body{padding:8px 16px 16px;display:grid;gap:14px}
  .sec{display:grid;gap:6px}
  .sec + .sec{border-top:1px solid var(--line);padding-top:12px}
  .sec-h{font-size:11.5px;font-weight:700;letter-spacing:.06em;color:var(--sub);margin:0}
  .today-line{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
  .today-wh{font-size:28px;font-weight:700;line-height:1.15;font-variant-numeric:tabular-nums}
  .hero-head{font-size:16px;font-weight:700;line-height:1.4;margin:0}
  .hero-head .num{font-size:22px;font-variant-numeric:tabular-nums}
  .muted{color:var(--sub);font-size:12px;line-height:1.5}
  .warn{border:1px solid var(--line);border-radius:12px;padding:7px 10px;font-size:11.5px;line-height:1.5;color:var(--sub)}
  .heavy{background:var(--card);border-radius:12px;padding:7px 10px;font-size:12px;font-weight:700;display:flex;justify-content:space-between;align-items:center;font-variant-numeric:tabular-nums}
  /* 対数ゲージ（×1左端・×10中央・×100右端）: トラック＋左端から点までの塗り */
  .gauge{position:relative;height:6px;border-radius:3px;background:var(--track);margin-top:6px;box-shadow:inset 0 0 0 1px #B9C9BE}
  .gauge-fill{position:absolute;left:0;top:0;bottom:0;width:0;border-radius:inherit;background:linear-gradient(90deg,#2F7D4F 0%,#6FB287 55%,#CDEBD6 82%,#FFFFFF 100%);box-shadow:inset 0 0 0 1px rgba(31,92,56,.35);transition:width 400ms cubic-bezier(.22,1,.36,1)}
  .gauge-dot{position:absolute;z-index:2;top:50%;width:12px;height:12px;border-radius:50%;background:#1F5C38;border:2px solid #FFFFFF;box-shadow:0 0 0 1.5px var(--ink),0 1px 4px rgba(0,0,0,.3);transform:translate(-50%,-50%);transition:left 400ms cubic-bezier(.22,1,.36,1)}
  .gauge-scale{display:flex;justify-content:space-between;font-size:10px;color:var(--sub)}
  .widthbar{position:relative;height:6px;border-radius:3px;background:var(--track)}
  .widthbar .seg{position:absolute;top:0;height:100%;border-radius:3px;background:var(--fill);opacity:.55}
  .widthbar .dot2{position:absolute;top:50%;width:12px;height:12px;border-radius:50%;background:#1F5C38;border:2px solid #FFFFFF;box-shadow:0 0 0 1.5px var(--ink),0 1px 4px rgba(0,0,0,.3);transform:translate(-50%,-50%)}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
  .card{background:var(--card);border-radius:14px;padding:10px 12px;animation:gm-card 160ms ease-out both}
  .grid2 .card:nth-child(2){animation-delay:40ms}
  @keyframes gm-card{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
  .k{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--sub)}
  .k svg{width:14px;height:14px;stroke:var(--sub);fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0}
  .v{display:block;font-size:16px;font-weight:700;line-height:1.35;margin-top:2px}
  .v-sub{display:block;font-size:11px;color:var(--sub);line-height:1.45;margin-top:2px}
  .conv-note{font-size:10.5px;color:var(--sub);line-height:1.5;margin:0}
  .eco{background:var(--leaf-soft);color:var(--leaf);border-radius:14px;padding:10px 12px;display:flex;gap:8px;align-items:flex-start}
  .eco svg{width:14px;height:14px;stroke:var(--leaf);fill:none;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0;margin-top:2px}
  .resource{font-size:11.5px;line-height:1.5;margin:0}
  .resource .src{color:var(--sub);font-size:10.5px}
  .week-bars{display:flex;align-items:flex-end;gap:6px;height:44px;padding-top:4px}
  .wb{flex:1;display:grid;gap:3px;justify-items:center}
  .wb i{display:block;width:100%;max-width:22px;border-radius:4px 4px 2px 2px;background:var(--card);min-height:3px}
  .wb i.max{background:var(--fill)}
  .wb span{font-size:9.5px;color:var(--sub)}
  .kv{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
  .kv strong{font-size:14px;font-variant-numeric:tabular-nums}
  .tier-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .tier{display:inline-flex;align-items:center;gap:4px;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:700;background:var(--card);color:var(--sub)}
  .tier[data-t="S"],.tier[data-t="A"]{color:var(--ink)}
  .tier[data-t="S"]{box-shadow:inset 0 0 0 1px var(--fill)}
  .bar{height:6px;background:var(--track);border-radius:3px;overflow:hidden}
  .bar i{display:block;height:100%;background:linear-gradient(90deg,#2F7D4F 0%,#6FB287 55%,#CDEBD6 82%,#FFFFFF 100%);box-shadow:inset 0 0 0 1px rgba(31,92,56,.35);border-radius:3px;width:0;transition:width 400ms cubic-bezier(.22,1,.36,1)}
  details{border-top:1px solid var(--line);padding-top:4px}
  summary{font-size:12.5px;font-weight:700;cursor:pointer;padding:6px 0}
  .details-body{display:grid;gap:6px;padding:4px 0 2px}
  .parts{font-size:13px;font-weight:600;margin-top:4px}
  .every{display:grid;gap:8px}
  .ev-top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
  .ev-top b{overflow-wrap:anywhere}
  .ev-top strong{font-size:16px;white-space:nowrap}
  .join-box,.consent-box{background:var(--card);border-radius:14px;padding:12px;font-size:12px;line-height:1.6;display:grid;gap:8px}
  .consent-actions{display:flex;gap:8px;flex-wrap:wrap}
  .btn{appearance:none;-webkit-appearance:none;min-height:40px;padding:6px 14px;border:1px solid var(--line);border-radius:999px;background:var(--paper);color:var(--ink);font:inherit;font-size:12.5px;font-weight:700;cursor:pointer;touch-action:manipulation;transition:transform 120ms ease-out}
  .btn:active{transform:scale(.98)}
  .btn.pri{background:var(--accent);color:var(--accent-ink);border-color:var(--accent)}
  .opt-link{appearance:none;-webkit-appearance:none;background:none;border:none;padding:10px 0;color:var(--sub);font:inherit;font-size:12px;font-weight:700;text-decoration:underline;text-underline-offset:3px;cursor:pointer;text-align:left}
  .note{border-top:1px solid var(--line);padding-top:10px;font-size:11px;line-height:1.55;color:var(--sub);margin:0}
  @media(prefers-reduced-motion:reduce){
    .badge,.close,.btn,.bar i,.gauge-dot,.gauge-fill,.gen-bar,.badge.gen-det .gen-bar-fill{transition:none}
    .lg,.lg .lf-all,.lg .lf,.lg .bt,.lg .bulb,.lg .bulb-buzz,.lg .bulb-glow,.lg .fil,.ring,.spk,.wind i{animation:none!important}
    .wind{display:none}
    .lg .lf-all,.lg .bulb{transition:none}
    .spk{opacity:0}
    .ring{transition:none}
    .badge.gen .ring{opacity:1;transform:none}
    .lg .bt path{transition:none}
    .badge.gen-indet .gen-bar{opacity:0}
    .badge.gen-indet .gen-bar-fill,.gen-dots{animation:none}
    .gen-dots{display:none}
    .badge.pop{animation:none}
    .chip{transition:opacity 120ms ease-out;transform:none}
    .chip.show{animation:none;opacity:1;transform:none}
    .panel.opening,.panel.closing,.card{animation:gm-fade 120ms ease-out}
    @keyframes gm-fade{from{opacity:0}to{opacity:1}}
  }
</style>
<div class="wrap">
  <div class="badge-wrap">
    <button type="button" class="badge" aria-expanded="false" aria-controls="gm-panel" aria-busy="false">
      ${BADGE_LOGO}
      <span class="b-text"><span class="b-mult">—</span><span class="b-sub"></span></span>
      <span class="chev" aria-hidden="true">▾</span>
      <span class="wind" aria-hidden="true"><i></i><i></i><i></i></span><span class="gen-bar" aria-hidden="true"><span class="gen-bar-fill"></span></span>
    </button>
    <div class="chip" aria-hidden="true" hidden></div>
  </div>
  <span class="live" aria-live="polite"></span>
  <section id="gm-panel" class="panel glass" aria-label="Gemini電力メーター詳細" hidden>
    <div class="p-head">
      <h2 class="p-title">${LOGO}電力メーター</h2>
      <button type="button" class="close" aria-label="閉じる">×</button>
    </div>
    <div class="p-body">
      <div class="consent-box" data-f="consentBox" hidden>
        <div>新しい版では、推定の精度を上げるために、質問と回答の<strong>文字数</strong>を数えます。数えるのは文字の数（日本語とそれ以外）だけで、文章そのものは保存も送信もしません。サーバーに送るのは、1日ごとの回数と推定Whの合計、読み取れなかった項目の件数です。</div>
        <div>ランキングは自分で記録した値にもとづくもので、成績や賞品には結び付けません。いつでも設定から元に戻せます。元に戻すと、今まで通り回数だけで数えます。</div>
        <div class="consent-actions">
          <button type="button" class="btn pri" data-f="btnOptIn">くわしい推定を使う</button>
          <button type="button" class="btn" data-f="btnKeepV1">今まで通りにする</button>
        </div>
      </div>
      <div class="sec">
        <p class="sec-h">今日</p>
        <div class="today-line"><span class="today-wh" data-f="tWh">0 Wh</span><span class="muted" data-f="tCnt"></span></div>
        <div class="widthbar" data-f="widthBar" hidden><span class="seg" data-f="widthSeg"></span><span class="dot2" data-f="widthDot"></span></div>
        <span class="muted" data-f="tRange" hidden></span>
        <div class="parts" data-f="tParts" hidden></div>
        <div class="heavy" data-f="tHeavy" hidden><span>動画（別枠・合計に入れません）</span><span data-f="tHeavyVal"></span></div>
      </div>
      <div class="sec">
        <p class="sec-h">今のモード</p>
        <p class="hero-head" data-f="heroHead">—</p>
        <span class="muted">軽い質問 = Flash・思考なし・短い質問1回 ≒ 0.24 Wh</span>
        <div class="gauge" aria-hidden="true"><span class="gauge-fill" data-f="gaugeFill"></span><span class="gauge-dot" data-f="gaugeDot"></span></div>
        <div class="gauge-scale" aria-hidden="true"><span>軽い</span><span>×10</span><span>×100</span></div>
        <div class="warn" data-f="modelWarn" hidden></div>
      </div>
      <div class="sec">
        <p class="sec-h">身近な換算（今日の分）</p>
        <div class="grid2">
          <div class="card"><span class="k"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M10.5 18h3"/></svg>スマホの充電</span><span class="v" data-f="hp"></span><span class="v-sub" data-f="hpSub"></span></div>
          <div class="card"><span class="k"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M8.5 7.5 12 12l3.5-4.5M12 12v5M9 14.5h6"/></svg>電気代</span><span class="v" data-f="hy"></span><span class="v-sub" data-f="hySub"></span></div>
        </div>
        <p class="conv-note">スマホ1回分 = 15 Wh（一般的なスマホ電池の容量。充電ロスは含めない）。データセンター側の推定で、端末の電池は減りません。</p>
        <div class="eco"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5c2.8 3.6 5 6.6 5 9.6a5 5 0 1 1-10 0c0-3 2.2-6 5-9.6z"/></svg><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19C5 10 11 4.5 20 4c.5 9-5 15-14 15M5 19c3-6 7-9.5 11-11.5"/></svg><p class="resource" data-f="resource"></p></div>
      </div>
      <div class="sec">
        <p class="sec-h" data-f="weekTitle">今週の自分（直近7日）</p>
        <div class="week-bars" data-f="weekBars" aria-hidden="true"></div>
        <div class="kv" data-f="myWeekRow"><span class="muted">回数・消費電力</span><strong data-f="myWeek"></strong></div>
        <div class="kv"><span class="muted" data-f="myPaceLabel">先週比の目安</span><strong data-f="myPace"></strong></div>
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
      <div class="sec" data-f="teamSec" hidden>
        <p class="sec-h">みんなの今週合計（直近7日）</p>
        <div class="kv"><strong data-f="teamWh"></strong><span class="muted" data-f="teamSub"></span></div>
        <span class="muted" data-f="teamHome"></span>
      </div>
      <div class="sec" data-f="joinSec" hidden>
        <p class="sec-h">みんなの記録を見るには</p>
        <div class="join-box">ツールバーの拡張機能アイコンからニックネームを登録すると、チーム目標や自分の基準との比較が見られます。</div>
      </div>
      <details>
        <summary>くわしく</summary>
        <div class="details-body">
          <span class="muted">推定のしくみ: モデルと思考レベル、質問・回答の文字数から1回ごとの消費電力を推定し、軽い質問（0.24 Wh）との倍率で表示しています。幅は推定の不確かさです。画像1枚は約1.1 Wh（幅0.2〜4.5 Wh）としています。Googleが画像生成の電力を公開していないため、一般的な画像生成AIの測定値（ML.ENERGY）からの推定で、Gemini自体の値ではありません。</span>
          <span class="muted" data-f="avgMult"></span>
          <span class="muted" data-f="ha"></span>
          <span class="muted" data-f="hl"></span>
          <span class="muted" data-f="modelUnkNote" hidden></span>
        </div>
      </details>
      <button type="button" class="opt-link" data-f="optInLink" hidden>くわしい推定を使う</button>
      <p class="note" data-f="note">※推定値です。Web版だけを数えます。文字数だけを数え、本文は保存も送信もしません。</p>
    </div>
  </section>
</div>`;

  const badge = root.querySelector('.badge');
  const genBarFill = root.querySelector('.gen-bar-fill');
  const bMult = root.querySelector('.b-mult');
  const bSub = root.querySelector('.b-sub');
  const chip = root.querySelector('.chip');
  const live = root.querySelector('.live');
  const chev = root.querySelector('.chev');
  const badgeWrap = root.querySelector('.badge-wrap');
  const panel = root.querySelector('#gm-panel');
  const closeBtn = root.querySelector('.close');
  const f = k => root.querySelector(`[data-f="${k}"]`);

  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let o = {}, open = false, stale = false, showConsent = false;
  let lastMode = { model: 'unk', think: 'unk', label: '', via: 'default' };
  let shownWh = 0, shownCnt = 0;
  let multAnim = null; // モード変化時の倍率カウントアップ（§5-1）

  const BASE_MWH = 241; // 軽い質問の e1 代表値（0.24Wh 基準）
  // 倍率の言葉表示。unknownAvg=true は「今日の平均」として出す
  const multWords = (m, unknownAvg) => {
    if (!(m > 0)) return unknownAvg ? '今日の平均 —' : '—';
    if (unknownAvg) return '今日の平均 約' + (m < 10 ? m.toFixed(1) : String(Math.round(m))) + '倍';
    if (m < 1.5) return '軽い質問なみ';
    if (m < 10) return '軽い質問の約' + m.toFixed(1) + '倍';
    return '軽い質問の約' + Math.round(m) + '倍';
  };
  // 表示名優先。Deep Think はツール選択（via='tool'）のときだけ出す
  const modeLabel = mt => {
    if (!mt) return '';
    const label = mt.label || '';
    if (mt.via === 'tool') {
      const tool = mt.think === 'research' ? 'Deep Research' : 'Deep Think';
      if (!label) return tool;
      return label.includes(tool) ? label : label + '・' + tool;
    }
    if (label) return label;
    if (mt.via === 'level') {
      return '思考レベル ' + (mt.think === 'high' ? '高' : mt.think === 'std' ? '中' : '低');
    }
    const mNames = { lite: 'Lite', flash: 'Flash', pro: 'Pro' };
    const tNames = { off: '高速', std: '思考', high: '思考レベル 高', research: 'Deep Research' };
    return [mNames[mt.model], tNames[mt.think]].filter(Boolean).join('・');
  };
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
  window.__gemMeter = { multWords, modeLabel, gustFrame, GUST_DUR };

  // 数字だけ大きく出す（DOMが使えない環境ではテキストに落とす）
  const renderRich = (el, text) => {
    if (!el || typeof el.replaceChildren !== 'function' || typeof el.append !== 'function') {
      if (el) el.textContent = text;
      return;
    }
    const parts = String(text).split(/(\d+(?:\.\d+)?)/).filter(p => p !== '');
    const lastNum = parts.map((p, i) => (/^\d/.test(p) ? i : -1)).filter(i => i >= 0).pop();
    const nodes = parts.map((p, i) => {
      if (i === lastNum) {
        const s = document.createElement('span');
        s.className = 'num';
        s.textContent = p;
        return s;
      }
      return document.createTextNode(p);
    });
    el.replaceChildren(...nodes);
  };
  const pw = ratio => (typeof phoneWords === 'function' ? phoneWords(ratio) : homeOf(ratio * 15, o.rate).phone);
  const phoneMain = wh => {
    const w = pw(wh / 15);
    return w.startsWith('約') ? w : 'およそ' + w;
  };

  const setOpen = next => {
    const was = open;
    open = !!next && !stale;
    if (!open) showConsent = false;
    badge.setAttribute('aria-expanded', String(open));
    chev.textContent = open ? '▴' : '▾';
    if (open) {
      panel.hidden = false;
      panel.classList.remove('closing');
      panel.classList.add('opening');
      setTimeout(() => panel.classList.remove('opening'), 300);
      if (alive()) chrome.runtime.sendMessage({ k: 'panelOpen' }).catch(() => {});
    } else if (was && !panel.hidden) {
      panel.classList.add('closing');
      setTimeout(() => { panel.hidden = true; panel.classList.remove('closing'); }, reduced() ? 0 : 200);
    } else {
      panel.hidden = true;
    }
  };

  badge.addEventListener('click', () => { if (stale) { if (typeof location !== 'undefined') location.reload(); } else setOpen(!open); });
  closeBtn.addEventListener('click', () => { setOpen(false); badge.focus(); });

  /* 葉アニメーションのJSつなぎ。
     待機の浮遊は枠内の葉ロゴだけ。風は右→左、決め打ち間隔で最大40回/ページ。
     タイマーはガスト・入力の静まり待ち・後片付けが各1本（setIntervalは増やさない）。 */
  const gen = { eids: new Map(), timer: 0, startT: 0, lo: 0, hi: 0, shown: 0, center: 0, hasOutput: false, pendingEnd: false, pendingTimer: 0, barTimer: 0, consumed: new Set() };
  const GUST_GAPS = [45, 70, 55, 90, 60, 75]; // 秒。決め打ちの数列を順に回す
  const GUST_FIRST = 20e3, GUST_MAX_PER_PAGE = 40;
  let gustTimer = 0, gustIdx = 0, gustCount = 0, gustRaf = 0;
  const lgEl = root.querySelector('.badge .lg');
  const windEls = typeof root.querySelectorAll === 'function' ? [...root.querySelectorAll('.wind i')] : [];
  let idleTimer = 0, lastInputT = Date.now(), lastScrollT = 0, lastActivityT = Date.now();
  const setIdle = () => {
    badgeWrap.classList.toggle('sleep', Date.now() - lastActivityT > 1800e3);
    badgeWrap.classList.toggle('idle',
      !stale && !document.hidden && gen.eids.size === 0 && !reduced());
  };
  const armIdleTimer = () => {
    clearTimeout(idleTimer);
    const remain = lastActivityT + 1800e3 - Date.now();
    if (remain > 0) idleTimer = setTimeout(() => { idleTimer = 0; setIdle(); }, remain);
  };
  const idleSoon = () => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setIdle());
    else setIdle();
  };
  const wake = () => {
    lastActivityT = Date.now();
    if (badgeWrap.classList.contains('sleep')) { badgeWrap.classList.remove('sleep'); setIdle(); }
    if (!idleTimer) armIdleTimer();
  };
  const onActivity = () => { lastInputT = Date.now(); wake(); };
  const canGust = () =>
    !reduced() && !document.hidden && !stale && gen.eids.size === 0 &&
    !open && !chipState.visible && !badgeWrap.classList.contains('sleep') &&
    !(typeof badge.matches === 'function' && badge.matches(':hover,:focus-within')) &&
    Date.now() - lastInputT > 4e3 && Date.now() - lastScrollT > 1.5e3 &&
    gustCount < GUST_MAX_PER_PAGE;
  const scheduleGust = ms => {
    clearTimeout(gustTimer);
    gustTimer = 0;
    if (document.hidden || stale || gustCount >= GUST_MAX_PER_PAGE) return;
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
    gustTimer = 0;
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
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('input', onActivity, { passive: true });
    document.addEventListener('keydown', onActivity, { passive: true });
    document.addEventListener('pointermove', wake, { passive: true });
    document.addEventListener('scroll', () => { lastScrollT = Date.now(); wake(); }, { capture: true, passive: true });
  }
  setIdle();
  armIdleTimer();
  scheduleGust(GUST_FIRST);

  f('btnOptIn').addEventListener('click', () => {
    if (!alive()) return;
    showConsent = false;
    chrome.runtime.sendMessage({ k: 'setConsent', on: true }).catch(() => {});
  });
  f('btnKeepV1').addEventListener('click', () => {
    if (!alive()) return;
    showConsent = false;
    chrome.runtime.sendMessage({ k: 'dismissConsent' }).catch(() => {});
    draw();
  });
  f('optInLink').addEventListener('click', () => {
    showConsent = true;
    draw();
    panel.scrollTop = 0;
    f('btnOptIn').focus();
  });

  const onDocPointer = e => {
    onActivity(); // ポインタ操作でも眠った葉を起こす（§2）
    if (open && !e.composedPath().includes(host)) setOpen(false);
  };
  const onDocKey = e => {
    if (open && e.key === 'Escape') {
      const inMeter = document.activeElement === host || !!root.activeElement;
      setOpen(false);
      if (inMeter) badge.focus();
    }
  };
  document.addEventListener('pointerdown', onDocPointer, true);
  document.addEventListener('keydown', onDocKey, true);

  const fmtPctDiff = r => r > 0 ? `−${r}%` : r === 0 ? '±0%' : `+${-r}%`;
  const currentMult = () => {
    if (typeof GM_DETECT === 'undefined' || typeof GE === 'undefined') return { mult: 0, known: false };
    lastMode = GM_DETECT.readModelAndThink(document);
    const known = lastMode.model !== 'unk' || lastMode.think !== 'unk';
    if (!known) return { mult: 0, known: false };
    return { mult: GE.estimate({ model: lastMode.model, think: lastMode.think }).w / BASE_MWH, known: true };
  };
  const gaugePct = m => Math.max(0, Math.min(100, (m > 0 ? Math.log10(m) / 2 : 0) * 100));
  const setGauge = m => {
    const pct = gaugePct(m);
    f('gaugeDot').style.left = pct + '%';
    f('gaugeFill').style.width = pct + '%';
  };

  let subLocked = false; // 生成中・カウントアップ中は draw() で下段を上書きしない
  const cubicBezier = (x1, y1, x2, y2) => p => {
    let t = p;
    for (let i = 0; i < 5; i++) {
      const x = 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t;
      const dx = 3 * (1 - t) * (1 - t) * x1 + 6 * (1 - t) * t * (x2 - x1) + 3 * t * t * (1 - x2);
      if (Math.abs(dx) < 1e-6) break;
      t = Math.min(1, Math.max(0, t - (x - p) / dx));
    }
    return 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t;
  };
  const easeOutExpo = cubicBezier(.16, 1, .3, 1);
  // モード変化検知時だけ上段の倍率を400msで数え上げる（reduced-motionは即時）
  const animateMult = (from, to) => {
    if (reduced() || typeof requestAnimationFrame !== 'function' || !(from > 0) || !(to > 0) || from === to) {
      multAnim = null;
      renderRich(bMult, multWords(to, false));
      return;
    }
    multAnim = { to, raf: 0 };
    const t0 = performance.now(), dur = 400;
    const step = t => {
      if (!multAnim || multAnim.to !== to) return;
      const p = Math.min(1, (t - t0) / dur);
      renderRich(bMult, multWords(from + (to - from) * easeOutExpo(p), false));
      if (p < 1) multAnim.raf = requestAnimationFrame(step);
      else { multAnim = null; renderRich(bMult, multWords(to, false)); }
    };
    multAnim.raf = requestAnimationFrame(step);
  };
  const renderBadge = (mult, unknownAvg, tWh, cnt, unconsented) => {
    if (multAnim && !unconsented && !unknownAvg && mult === multAnim.to) {
      // カウントアップ中は上段を上書きしない
    } else {
      if (multAnim && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(multAnim.raf);
      multAnim = null;
      renderRich(bMult, unconsented ? 'タップして計測を開始' : multWords(mult, unknownAvg));
    }
    if (!subLocked) {
      bSub.setAttribute('aria-hidden', 'false');
      bSub.textContent = `今日 約${tWh > 0 ? (typeof GE !== 'undefined' ? GE.sig2(tWh * 1000) : tWh.toFixed(2)) : '0'} Wh・${cnt}回`;
      shownWh = tWh; shownCnt = cnt;
    }
  };

  const drawWeekBars = values => {
    const wrap = f('weekBars');
    if (!wrap || typeof wrap.replaceChildren !== 'function') return;
    const max = Math.max(...values, 0);
    const days = ['日', '月', '火', '水', '木', '金', '土'];
    const nodes = values.map((v, i) => {
      const d = new Date(); d.setDate(d.getDate() - (6 - i));
      const col = document.createElement('div'); col.className = 'wb';
      const bar = document.createElement('i');
      bar.style.height = (max > 0 ? Math.max(3, Math.round(v / max * 30)) : 3) + 'px';
      if (v === max && max > 0) bar.className = 'max';
      const lab = document.createElement('span'); lab.textContent = days[d.getDay()];
      col.append(bar, lab);
      return col;
    });
    wrap.replaceChildren(...nodes);
  };
  const weekValuesE1 = () => {
    const ed = o.ed || {};
    return Array.from({ length: 7 }, (_, i) => (ed[GM.jstDay(6 - i)]?.w || 0) / 1000);
  };
  const weekValuesV1 = () => {
    const days = o.days || {};
    return Array.from({ length: 7 }, (_, i) => (days[GM.day(6 - i)] || 0) * GM.wh);
  };

  const drawResource = tWh => {
    if (typeof f('resource').append !== 'function') return;
    const water = GM.waterFromWh(tWh), co2 = GM.co2FromWh(tWh);
    f('resource').innerHTML = '';
    const span = document.createElement('span');
    span.textContent = `冷却水 約${water < 1 ? water.toFixed(2) : water.toFixed(1)} mL ・ CO2 約${co2 < 1 ? co2.toFixed(2) : co2.toFixed(1)} g `;
    const src = document.createElement('span');
    src.className = 'src';
    src.textContent = '（0.24Whあたり水0.26mL・CO2 0.03g、Elsworth et al. 2025）';
    f('resource').append(span, src);
  };

  // 換算はスマホ＋電気代の2つ。幅で換算し言葉で丸める（§3）
  const drawConv = (tWh, loWh, hiWh) => {
    const h = homeOf(tWh, o.rate);
    f('hp').textContent = phoneMain(tWh);
    let hpSub = '';
    if (typeof homeRange === 'function' && hiWh > loWh) {
      const r = homeRange(loWh, hiWh);
      if (r.phoneLo !== r.phoneHi) hpSub = '（' + r.phone + '）';
      if (r.wide) hpSub = '幅が大きい推定です' + (hpSub ? ' ' + hpSub : '');
    }
    f('hpSub').textContent = hpSub;
    f('hpSub').hidden = !hpSub;
    f('hy').textContent = '約' + h.yen;
    let hySub = '';
    if (hiWh > loWh) {
      const loY = homeOf(loWh, o.rate).yen.replace(/円$/, '');
      const hiY = homeOf(hiWh, o.rate).yen;
      hySub = `（${loY}〜${hiY}）`;
    }
    f('hySub').textContent = hySub;
    f('hySub').hidden = !hySub;
    f('ha').textContent = `エアコン（500W）: ${h.aircon}`;
    f('hl').textContent = `照明（LED 8W）: ${h.led}`;
  };

  const drawWidthBar = (w, lo, hi) => {
    const show = w > 0 && lo > 0 && hi > lo;
    f('widthBar').hidden = !show;
    if (!show) return;
    const pos = v => Math.max(0, Math.min(100, (Math.log(v) - Math.log(lo)) / (Math.log(hi) - Math.log(lo)) * 100));
    f('widthSeg').style.left = '0%';
    f('widthSeg').style.width = '100%';
    f('widthDot').style.left = pos(w) + '%';
  };

  const drawE1 = () => {
    const td = GM.todayE1(o);
    const wk = GM.weekE1(o);
    const tWh = td.w / 1000;
    const s2 = o.me && o.state2 && o.state2.srv === 'v2' ? o.state2 : null;
    const me2 = s2?.me || null;
    const tierInfo = me2 && me2.status === 'ready' && me2.r != null ? GM.tierFromR(me2.r) : { tier: '-', label: '計測中' };
    const cur = currentMult();
    const avgMult = td.c > 0 ? (td.w / td.c) / BASE_MWH : 0;
    const heroMult = cur.known ? cur.mult : avgMult;

    renderBadge(heroMult, !cur.known, tWh, td.c, false);
    if (cur.known) {
      const head = heroMult < 1.5
        ? `${modeLabel(lastMode)}：軽い質問なみ`
        : `${modeLabel(lastMode)}：軽い質問の約${heroMult < 10 ? heroMult.toFixed(1) : Math.round(heroMult)}倍`;
      renderRich(f('heroHead'), head);
    } else {
      // Geminiの「自動モード」はモデルを画面に出さないので、不明とせず自動モードと書く（2026-12-23）
      const autoMode = /自動|auto/i.test(lastMode?.label || '');
      renderRich(f('heroHead'), avgMult > 0 ? `今日の平均：${multWords(avgMult)}` : (autoMode ? '自動モード（モデルはGeminiが選びます）' : '今のモードは不明です'));
    }
    setGauge(heroMult);

    showConsent = false;
    f('consentBox').hidden = true;
    f('optInLink').hidden = true;
    f('tWh').textContent = td.c > 0 ? '約' + GM.parts(td.w, td.im).total + ' Wh' : '0 Wh';
    f('tCnt').textContent = td.c + '回';
    drawWidthBar(td.w, td.lo, td.hi);
    f('tRange').hidden = td.c === 0;
    f('tRange').textContent = td.c > 0 ? `推定の幅 ${GE.sig2(td.lo)}〜${GE.sig2(td.hi)} Wh` : '';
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
    // 警告は「今のモードが不明」のときだけ。過去7日の件数は「くわしく」へ
    f('modelWarn').hidden = cur.known;
    const autoNote = /自動|auto/i.test(lastMode?.label || '');
    f('modelWarn').textContent = cur.known ? '' : autoNote
      ? '自動モードでは使われたモデルが画面に出ないため、モデル不明として幅を広くとって推定しています'
      : (avgMult > 0
        ? `今のモードを読み取れていません。今日の平均（${multWords(avgMult)}）を表示しています`
        : '今のモードを読み取れていません');
    f('modelUnkNote').hidden = !(wk.modelUnk > 0);
    f('modelUnkNote').textContent = wk.modelUnk > 0
      ? `この7日間のうち ${wk.modelUnk}回はモデルが分からず、幅を広めに計算しました` : '';
    f('avgMult').textContent = avgMult > 0
      ? `今日の平均倍率: ${multWords(avgMult)}（1回あたり約${GE.sig2(td.w / td.c)} Wh）`
      : '今日の平均倍率: まだ記録がありません';

    drawConv(tWh, td.lo / 1000, td.hi / 1000);
    drawResource(tWh);
    drawWeekBars(weekValuesE1());

    f('weekTitle').textContent = '今週の自分（基準との比較）';
    f('myWeekRow').hidden = false;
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
      } else if (me2.status === 'short') {
        const left = me2.base?.left ?? 14;
        f('myPace').textContent = `基準づくり中（あと${left}日）`;
        f('myPaceNote').textContent = `もう一度基準をつくります（あと${left}日）。いつも通り使ってください`;
        tierEl.textContent = '基準づくり中';
        f('tierNote').textContent = '';
      } else {
        const left = me2.base?.left ?? 14;
        f('myPace').textContent = `基準づくり中（あと${left}日）`;
        f('myPaceNote').textContent = `いまは基準をつくっている期間です（あと${left}日）。いつも通り使ってください`;
        tierEl.textContent = '基準づくり中';
        f('tierNote').textContent = '';
      }
    } else {
      f('myPace').textContent = o.me ? '同期中' : '未参加';
      f('myPaceNote').textContent = o.me
        ? 'サーバーは回数のみ送信の互換モードです。推定はこの端末で続けています'
        : '参加すると14日間の基準をつくって比較できます';
      tierEl.textContent = '計測中';
      f('tierNote').textContent = '';
    }

    f('teamSec').hidden = true;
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

    f('joinSec').hidden = !!o.me;
    f('note').textContent = '※推定値です。Web版だけを数えます。文字数だけを数え、本文は保存も送信もしません。';
  };

  const drawV1 = () => {
    const n = GM.today(o);
    const tWh = n * GM.wh;
    const tm = GM.team(o);
    const local = GM.localCounts(o);
    const myW = tm && tm.me ? tm.me.w : local.w;
    const myM = tm && tm.me ? tm.me.m : local.m;
    const pace = GM.pace(myW, myM, GM.obsDays(o));
    const consented = GM.optedIn(o);
    const unconsented = !consented && !o.cvPrompted;

    renderBadge(1, false, tWh, n, unconsented);
    renderRich(f('heroHead'), '1回：軽い質問なみ');
    setGauge(1);

    const showConsentPrompt = !consented && (!o.cvPrompted || showConsent);
    f('consentBox').hidden = !showConsentPrompt;
    f('optInLink').hidden = consented || showConsentPrompt;
    f('widthBar').hidden = true;
    f('tRange').hidden = true;
    f('tHeavy').hidden = true;
    f('tParts').hidden = true;
    f('everySec').hidden = true;
    f('modelWarn').hidden = true;
    f('modelUnkNote').hidden = true;
    f('avgMult').textContent = '今日の平均倍率: 軽い質問なみ（回数のみで推定中）';
    f('teamGoalSec').hidden = true;

    f('tWh').textContent = '約' + GM.fmt(tWh) + ' Wh';
    f('tCnt').textContent = n + '回';
    drawConv(tWh, tWh, tWh);
    drawResource(tWh);
    drawWeekBars(weekValuesV1());

    f('weekTitle').textContent = '今週の自分（直近7日）';
    f('myWeekRow').hidden = false;
    f('myWeek').textContent = `${myW}回（${GM.fmt(myW * GM.wh)} Wh）`;
    f('myPaceLabel').textContent = '先週比の目安';
    f('myPace').textContent = GM.paceText(pace);
    if (pace.ready) {
      f('myPaceNote').textContent = `前の23日平均：週 ${GM.fmt(pace.base, 1)}回との比較`;
    } else if (pace.reason === 'week') {
      f('myPaceNote').textContent = `週${GM.MIN_WEEK}回以上で先週比とティアが表示されます（現在 ${myW}回）`;
    } else {
      f('myPaceNote').textContent = '前の23日間の記録がもう少し貯まると表示されます';
    }

    const tierEl = f('tier');
    tierEl.dataset.t = pace.tier;
    tierEl.textContent = pace.ready ? `ティア ${pace.tier}（${pace.label}）` : '計測中';
    f('tierNote').textContent = pace.ready ? '自分の過去ペース比' : `週${GM.MIN_WEEK}回未満または記録蓄積中`;

    if (tm && tm.count > 1) {
      f('teamSec').hidden = false;
      f('joinSec').hidden = true;
      const sumWh = tm.weekTotal * GM.wh;
      const th = homeOf(sumWh, o.rate);
      f('teamWh').textContent = GM.fmt(sumWh) + ' Wh';
      f('teamSub').textContent = `${tm.count}人・合計 ${tm.weekTotal}回`;
      f('teamHome').textContent = tm.weekTotal ? `電気代 約${th.yen}・スマホの充電 ${pw(sumWh / 15)}・エアコン ${th.aircon}` : 'まだ今週の記録はありません';
    } else {
      f('teamSec').hidden = true;
      f('joinSec').hidden = !!o.me;
    }

    f('note').textContent = '※推定値です。Web版だけを数えます。文字数だけを数え、本文は保存も送信もしません。';
  };

  const draw = () => {
    if (stale) return;
    const visible = o.show !== false;
    host.style.display = visible ? '' : 'none';
    if (!visible && open) setOpen(false);
    if (GM.e1Enabled(o) && typeof GE !== 'undefined') {
      drawE1();
    } else {
      drawV1();
    }
  };

  /* 生成中表示（レビュー§3）:
     表示値は出力文字数からの推定だけ（乱数・経過時間項なし）。
     shown は center へ 0.35 ずつ追従し、減らさない。
     center/lo が3倍未満のうちは数字を出さず「計算中/考え中 N秒」。
     複数生成は lo/hi/center の合計。更新4Hz、60秒超1Hz、hidden中は停止。 */
  const renderSubNum = (prefix, num, suffix) => {
    if (typeof bSub.replaceChildren !== 'function' || typeof bSub.append !== 'function') {
      bSub.textContent = prefix + num + suffix;
      return;
    }
    const span = document.createElement('span');
    span.className = 'gen-num';
    span.textContent = num;
    bSub.replaceChildren(document.createTextNode(prefix), span, document.createTextNode(suffix));
  };
  const renderSubDots = () => {
    if (typeof bSub.replaceChildren !== 'function' || typeof bSub.append !== 'function') {
      bSub.textContent = '計算中...';
      return;
    }
    const span = document.createElement('span');
    span.className = 'gen-dots';
    span.textContent = '...';
    bSub.replaceChildren(document.createTextNode('計算中'), span);
  };
  const barX = v => (gen.lo > 0 && gen.hi > gen.lo)
    ? Math.max(0, Math.min(1, Math.log(Math.max(v, gen.lo) / gen.lo) / Math.log(gen.hi / gen.lo)))
    : 1;
  const clearBarClasses = () => badge.classList.remove('gen-indet', 'gen-det', 'gen-slow', 'gen-finish', 'gen-warm');
  const resetGenRange = () => { gen.lo = 0; gen.hi = 0; gen.center = 0; gen.shown = 0; gen.hasOutput = false; };
  // mode: indet（不確定の帯）/ det（確定位置）/ finish（確定位置へ200ms→300msで消す）/ fade（位置そのまま消す）/ off
  const setGenClass = on => { badge.classList.toggle('gen', !!on); badgeWrap.classList.toggle('gen', !!on); };
  const setGenBar = (mode, x) => {
    if (mode === 'indet') {
      setGenClass(true);
      badge.classList.add('gen-indet');
      badge.classList.remove('gen-det');
      badge.classList.remove('gen-finish');
      if (x) badge.classList.add('gen-slow'); else badge.classList.remove('gen-slow');
      genBarFill.style.transform = '';
    } else if (mode === 'det' || mode === 'finish') {
      setGenClass(true);
      badge.classList.add('gen-det');
      badge.classList.remove('gen-indet');
      badge.classList.remove('gen-slow');
      if (mode === 'finish') badge.classList.add('gen-finish'); else badge.classList.remove('gen-finish');
      genBarFill.style.transform = `scaleX(${x})`;
      if (mode === 'finish') {
        clearTimeout(gen.barTimer);
        gen.barTimer = setTimeout(() => {
          setGenClass(false);
          gen.barTimer = setTimeout(() => { clearBarClasses(); genBarFill.style.transform = ''; resetGenRange(); }, 300);
        }, 200);
      }
    } else if (mode === 'fade') {
      setGenClass(false);
      badge.classList.remove('gen-warm');
      clearTimeout(gen.barTimer);
      gen.barTimer = setTimeout(() => { clearBarClasses(); genBarFill.style.transform = ''; resetGenRange(); }, 300);
    } else {
      clearTimeout(gen.barTimer);
      setGenClass(false);
      badge.classList.remove('gen-warm');
      clearBarClasses();
      genBarFill.style.transform = '';
    }
  };
  const recomputeGen = () => {
    gen.lo = 0; gen.hi = 0; gen.center = 0; gen.hasOutput = false;
    for (const e of gen.eids.values()) {
      gen.lo += e.lo;
      gen.hi += e.hi;
      gen.center += e.center;
      if (e.hasOutput) gen.hasOutput = true;
    }
  };
  const renderGenSub = () => {
    subLocked = true;
    bSub.setAttribute('aria-hidden', 'true');
    const elapsed = Date.now() - gen.startT;
    const sec = Math.floor(elapsed / 1000);
    const det = gen.hasOutput && gen.lo > 0 && gen.center / gen.lo >= 3;
    // gen-warm は文言（考え中 n秒）のためだけ。演出は gen の間ずっと（v2 §4）
    if (!det && elapsed > 3000) badge.classList.add('gen-warm');
    else badge.classList.remove('gen-warm');
    if (det) {
      renderSubNum('この質問 約', GE.sig2(gen.shown), ' Wh');
      setGenBar('det', barX(gen.shown));
    } else if (reduced()) {
      bSub.textContent = `計算中（${sec}秒）`;
      setGenBar('indet', elapsed > 12000);
    } else if (elapsed > 3000) {
      bSub.textContent = `考え中 ${sec}秒`;
      setGenBar('indet', elapsed > 12000);
    } else {
      renderSubDots();
      setGenBar('indet', false);
    }
  };
  const scheduleGenTick = () => {
    if (gen.timer || stale || gen.eids.size === 0 || document.hidden) return;
    const elapsed = Date.now() - gen.startT;
    gen.timer = setTimeout(genTick, reduced() || elapsed > 60000 ? 1000 : 250);
  };
  const genTick = () => {
    gen.timer = 0;
    if (stale || gen.eids.size === 0 || document.hidden) return;
    if (gen.center > 0) {
      gen.shown = Math.max(gen.shown, gen.shown + (gen.center - gen.shown) * 0.35);
    }
    renderGenSub();
    scheduleGenTick();
  };
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        clearTimeout(gen.timer);
        gen.timer = 0;
        clearTimeout(gustTimer);
        gustTimer = 0;
        stopGust();
        setIdle();
      } else if (!stale) {
        wake();
        setIdle();
        scheduleGust(20e3);
        if (gen.eids.size > 0) {
          renderGenSub();
          scheduleGenTick();
        }
      }
    });
  }
  const onGenStart = (eid, mode) => {
    if (stale || !eid || mode?.backup || typeof GE === 'undefined') return;
    clearTimeout(gen.pendingTimer);
    gen.pendingEnd = false;
    clearTimeout(gen.barTimer);
    if (gen.eids.size === 0) {
      gen.startT = Date.now();
      resetGenRange();
    }
    const est = GE.estimate({ model: mode?.model, think: mode?.think });
    gen.eids.set(eid, { mode, lo: est.lo, hi: est.hi, center: 0, hasOutput: false });
    recomputeGen();
    badge.setAttribute('aria-busy', 'true');
    badgeWrap.classList.remove('idle'); // 生成中は待機の浮遊を止め、風も止める（v2 §3・§4）
    stopGust();
    renderGenSub();
    scheduleGenTick();
  };
  const onGenTick = (eid, outChars) => {
    const e = gen.eids.get(eid);
    if (!e || !outChars || typeof GE === 'undefined') return;
    e.center = GE.estimate({ model: e.mode?.model, think: e.mode?.think, outChars }).w;
    e.hasOutput = true;
    recomputeGen();
  };
  const onGenEnd = eid => {
    if (!gen.eids.has(eid)) return;
    gen.eids.delete(eid);
    if (gen.eids.size > 0) {
      recomputeGen();
      renderGenSub();
      return;
    }
    clearTimeout(gen.timer);
    gen.timer = 0;
    badge.setAttribute('aria-busy', 'false');
    // lastDone（確定値）が storage 経由で来るまで下段とバーを保持する。
    // 来なければ控えめな「途中まで」チップを出し、後着の lastDone は二重に出さない。
    gen.pendingEnd = true;
    gen.pendingTimer = setTimeout(() => {
      gen.pendingEnd = false;
      const approx = Math.round(gen.shown > 0 ? gen.shown : gen.center > 0 ? gen.center : gen.lo);
      gen.consumed.add(eid);
      if (approx > 0) showPartialFallback(approx);
      else { setGenBar('fade'); idleSoon(); subLocked = false; draw(); }
    }, 1500);
  };

  /* 確定ポップ＋増分チップ（約2000ms）＋今日合計カウントアップ400ms。
     下段は「この質問 2.5 Wh」を600ms見せてから合計へ（チップ静止+300msも満たす）。 */
  const chipState = { sum: 0, count: 0, partial: false, visible: false, t2: 0, countTimer: 0 };
  const showChip = (wMwh, partial) => {
    if (chipState.visible) {
      chipState.sum += wMwh;
      chipState.count++;
      chipState.partial = chipState.partial || !!partial;
    } else {
      chipState.sum = wMwh;
      chipState.count = 1;
      chipState.partial = !!partial;
      chipState.visible = true;
    }
    const wh = GE.sig2(chipState.sum);
    chip.textContent = chipState.partial
      ? `+約${wh} Wh（${chipState.count > 1 ? chipState.count + '件・' : ''}途中まで）`
      : `+${wh} Wh${chipState.count > 1 ? '（' + chipState.count + '件）' : ''}`;
    if (chipState.partial) chip.classList.add('partial'); else chip.classList.remove('partial');
    chip.hidden = false;
    chip.classList.remove('show');
    void chip.offsetWidth; // 合算時も入場アニメーションを再始動
    chip.classList.add('show');
    clearTimeout(chipState.t2);
    chipState.t2 = setTimeout(() => {
      chip.classList.remove('show');
      chip.hidden = true;
      chipState.visible = false;
    }, 2000);
  };
  const countUpSub = (fromWh, toWh, cnt) => {
    subLocked = true;
    bSub.setAttribute('aria-hidden', 'false');
    const render = v => { bSub.textContent = `今日 約${GE.sig2(v * 1000)} Wh・${cnt}回`; };
    if (reduced() || typeof requestAnimationFrame !== 'function') {
      render(toWh);
      shownWh = toWh; shownCnt = cnt;
      subLocked = gen.eids.size > 0;
      return;
    }
    const t0 = performance.now(), dur = 400;
    const step = t => {
      const p = Math.min(1, (t - t0) / dur);
      render(fromWh + (toWh - fromWh) * easeOutExpo(p));
      if (p < 1) requestAnimationFrame(step);
      else { shownWh = toWh; shownCnt = cnt; subLocked = gen.eids.size > 0; if (!subLocked) draw(); }
    };
    requestAnimationFrame(step);
  };
  const showDone = (wMwh, partial, prevWh, todayWh, cnt) => {
    if (stale || !(wMwh > 0)) return;
    clearTimeout(gen.pendingTimer);
    gen.pendingEnd = false;
    showChip(wMwh, partial);
    live.textContent = partial
      ? `途中まで 約${GE.sig2(wMwh)} Wh。今日 約${GE.sig2(todayWh * 1000)} Wh`
      : `この質問 ${GE.sig2(wMwh)} Wh。今日 約${GE.sig2(todayWh * 1000)} Wh`;
    if (gen.eids.size > 0) return; // 同時生成中はチップだけ（下段は生成中表示が持つ）
    subLocked = true;
    bSub.setAttribute('aria-hidden', 'false');
    if (partial) {
      renderSubNum('途中まで 約', GE.sig2(wMwh), ' Wh');
      setGenBar('fade');
    } else {
      renderSubNum('この質問 ', GE.sig2(wMwh), ' Wh');
      if (gen.lo > 0) setGenBar('finish', barX(wMwh)); else setGenBar('off');
      if (!reduced()) {
        badge.classList.remove('pop');
        badgeWrap.classList.remove('done');
        void badge.offsetWidth;
        badge.classList.add('pop');
        badgeWrap.classList.add('done'); // 葉ロゴの「やった」跳ね380ms
        setTimeout(() => { badge.classList.remove('pop'); badgeWrap.classList.remove('done'); }, 380);
      }
    }
    idleSoon();
    clearTimeout(chipState.countTimer);
    chipState.countTimer = setTimeout(() => {
      if (gen.eids.size === 0) countUpSub(Math.max(0, prevWh), todayWh, cnt);
    }, 600);
  };
  // lastDone が来なかったときの控えめな打ち切り表示（合計は実データで描き直す）
  const showPartialFallback = approx => {
    if (stale || !(approx > 0)) return;
    showChip(approx, true);
    live.textContent = `途中まで 約${GE.sig2(approx)} Wh`;
    if (gen.eids.size > 0) return;
    subLocked = true;
    bSub.setAttribute('aria-hidden', 'false');
    renderSubNum('途中まで 約', GE.sig2(approx), ' Wh');
    setGenBar('fade');
    idleSoon();
    clearTimeout(chipState.countTimer);
    chipState.countTimer = setTimeout(() => {
      if (gen.eids.size > 0) return;
      subLocked = false;
      draw();
    }, 600);
  };

  const seenDone = new Set();
  const handleLastDone = ld => {
    if (!ld || !ld.eid || !(ld.w > 0)) return;
    const key = ld.eid + '@' + ld.t;
    if (seenDone.has(key)) return;
    seenDone.add(key);
    if (gen.consumed.has(ld.eid)) { gen.consumed.delete(ld.eid); return; }
    if (Date.now() - (ld.t || 0) > 60000) return;
    if (gen.eids.has(ld.eid)) {
      gen.eids.delete(ld.eid);
      if (gen.eids.size > 0) recomputeGen();
      else {
        clearTimeout(gen.timer);
        gen.timer = 0;
        badge.setAttribute('aria-busy', 'false');
      }
    }
    const td = GM.e1Enabled(o) ? GM.todayE1(o) : null;
    const todayWh = td ? td.w / 1000 : shownWh + ld.w / 1000;
    const cnt = td ? td.c : shownCnt;
    showDone(ld.w, ld.partial, Math.max(0, todayWh - ld.w / 1000), todayWh, cnt);
  };

  const handleStale = () => {
    stale = true;
    setOpen(false);
    clearTimeout(gen.timer);
    clearTimeout(gen.pendingTimer);
    clearTimeout(gen.barTimer);
    clearTimeout(chipState.t2);
    clearTimeout(chipState.countTimer);
    clearTimeout(gustTimer);
    stopGust();
    clearTimeout(idleTimer);
    chipState.visible = false;
    gen.eids.clear();
    subLocked = false;
    badge.setAttribute('aria-busy', 'false');
    badge.classList.remove('gen');
    clearBarClasses();
    renderRich(bMult, '更新されました');
    bSub.textContent = '再読み込みしてください';
    chip.hidden = true;
    badge.classList.remove('idle', 'gust');
    document.removeEventListener('pointerdown', onDocPointer, true);
    document.removeEventListener('keydown', onDocKey, true);
    clearInterval(timer);
    clearInterval(modeTimer);
    stop();
  };

  const timer = setInterval(() => { if (alive()) draw(); }, 60000);
  let lastMultKey = '', prevMult = 0;
  const modeTimer = setInterval(() => {
    if (!alive() || stale || !GM.e1Enabled(o)) return;
    const cur = currentMult();
    const key = cur.known ? lastMode.model + '/' + lastMode.think + '/' + (lastMode.label || '') + '/' + (lastMode.via || '') : 'unk';
    if (key !== lastMultKey) {
      const from = prevMult;
      lastMultKey = key;
      draw();
      if (cur.known && from > 0 && cur.mult > 0 && from !== cur.mult) animateMult(from, cur.mult);
    }
    if (cur.known) prevMult = cur.mult;
  }, 800);
  try { GM.diag('画面', '起動 ' + String(location.pathname).split('/').slice(0, 2).join('/')); } catch { /* 調査用 */ }
  const stop = watchGemini(
    how => {
      if (!alive()) { handleStale(); return; }
      chrome.runtime.sendMessage({ k: 'ask', how }).then(() => GM.diag('画面', 'ask 送信OK'), e => GM.diag('画面', 'ask 送信失敗 ' + (e && e.message)));
      // v1: 揺れ表示はせず、送信時点で +0.24Wh を確定表示
      if (typeof GE !== 'undefined') showDone(240, false, shownWh, shownWh + 0.24, shownCnt + 1);
    },
    {
      isOptedIn: () => GM.e1Enabled(o),
      onAsk2: (eid, how, feat) => {
        if (!alive()) { handleStale(); return; }
        chrome.runtime.sendMessage({ k: 'ask2', eid, how, f: feat }).then(() => GM.diag('画面', 'ask2 送信OK'), e => GM.diag('画面', 'ask2 送信失敗 ' + (e && e.message)));
        if (feat?.backup && typeof GE !== 'undefined') {
          showDone(240, false, shownWh, shownWh + 0.24, shownCnt + 1);
        }
      },
      onDone2: (eid, feat) => {
        if (!alive()) return;
        chrome.runtime.sendMessage({ k: 'done2', eid, f: feat }).catch(() => {});
      },
      onGenStart,
      onGenTick,
      onGenEnd
    }
  );

  // 次の版が起動したときに、この版の監視と表示を止めてもらうための入口
  window.__gemMeterStop = () => {
    try { stop(); } catch { /* 止まっていてもよい */ }
    clearInterval(timer);
    clearInterval(modeTimer);
    host.remove();
  };

  chrome.storage.local.get(null).then(x => {
    o = x;
    if (o.lastDone?.eid) seenDone.add(o.lastDone.eid + '@' + o.lastDone.t);
    draw();
    document.documentElement.append(host);
  });
  chrome.storage.onChanged.addListener(c => {
    for (const k in c) o[k] = c[k].newValue;
    if (!GM.e1Enabled(o)) stop.stopOutputWatchers?.();
    draw();
    if (c.lastDone?.newValue) handleLastDone(c.lastDone.newValue);
  });
})();
