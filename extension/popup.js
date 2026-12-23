const $ = i => document.getElementById(i);
let o = {};
let showConsent = false;
const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
const send = async (k, d = {}) => { const r = await chrome.runtime.sendMessage({ k, ...d }); if (r?.error) throw Error(r.error); };
const fmtPctDiff = r => r > 0 ? `−${r}%` : r === 0 ? '±0%' : `+${-r}%`;
// 倍率の言葉表示（content.js の multWords と同一仕様）
const multWords = (m, unknownAvg) => {
  if (!(m > 0)) return unknownAvg ? '今日の平均 —' : '—';
  if (unknownAvg) return '今日の平均 約' + (m < 10 ? m.toFixed(1) : String(Math.round(m))) + '倍';
  if (m < 1.5) return '軽い質問なみ';
  if (m < 10) return '軽い質問の約' + m.toFixed(1) + '倍';
  return '軽い質問の約' + Math.round(m) + '倍';
};
const BASE_MWH = 241;
const pw = ratio => (typeof phoneWords === 'function' ? phoneWords(ratio) : homeOf(ratio * 15, o.rate).phone);
// 換算はスマホ＋電気代の2つ。幅で換算し言葉で丸める（§3）。エアコン/LEDは「くわしく」
function drawConv(tWh, loWh, hiWh) {
  const h = homeOf(tWh, o.rate);
  const words = pw(tWh / 15);
  $('hp').textContent = words.startsWith('約') ? words : 'およそ' + words;
  let hpSub = '';
  if (typeof homeRange === 'function' && hiWh > loWh) {
    const r = homeRange(loWh, hiWh);
    if (r.phoneLo !== r.phoneHi) hpSub = '（' + r.phone + '）';
    if (r.wide) hpSub = '幅が大きい推定です' + (hpSub ? ' ' + hpSub : '');
  }
  $('hpSub').textContent = hpSub;
  $('hpSub').hidden = !hpSub;
  $('hy').textContent = '約' + h.yen;
  let hySub = '';
  if (hiWh > loWh) hySub = `（${homeOf(loWh, o.rate).yen.replace(/円$/, '')}〜${homeOf(hiWh, o.rate).yen}）`;
  $('hySub').textContent = hySub;
  $('hySub').hidden = !hySub;
  $('ha').textContent = `エアコン（500W）: ${h.aircon}`;
  $('hl').textContent = `照明（LED 8W）: ${h.led}`;
}

function cmpMessageV1(me, count, rate) {
  const solo = count <= 1 ? ' ほかの方にもこの拡張機能を使ってもらうと、チームでの記録も見られます。' : '';
  if (!me) return '';
  const p = me.pace;
  const myWh = me.w * GM.wh;
  if (!p.ready) {
    if (p.reason === 'week') {
      return `今週はまだ${me.w}回のため計測中です。週${GM.MIN_WEEK}回以上になると、自分の過去ペースとの比較が表示されます。` + solo;
    }
    return `今週は${me.w}回（${GM.fmt(myWh)} Wh）です。前の23日間の記録がもう少し貯まると、自分の過去ペースと比べられます。` + solo;
  }
  const baseStr = GM.fmt(p.base, 1);
  const pct = Math.abs(p.improvePct);
  const diffWh = Math.abs(p.base - me.w) * GM.wh;
  if (p.improvePct >= 5) {
    return `自分の前のペース（週平均 ${baseStr}回）より ${pct}% スリムです（${GM.fmt(diffWh)} Wh・スマホの充電${pw(diffWh / 15)}ぶん軽くなりました）。` + solo;
  }
  if (p.improvePct >= -10) {
    return `自分の前のペース（週平均 ${baseStr}回）とほぼ同じ安定ペースです（今週 ${me.w}回・${GM.fmt(myWh)} Wh）。` + solo;
  }
  return `自分の前のペース（週平均 ${baseStr}回）より ${pct}% 多めに活用しています（今週 ${me.w}回・${GM.fmt(myWh)} Wh）。` + solo;
}

function cmpMessageV2(me2) {
  if (!me2) return '';
  if (me2.status === 'ready' && me2.r != null) {
    if (me2.r >= 5) return `基準より ${me2.r}% 少なめです。いい使い方が続いています。`;
    if (me2.r >= -10) return '基準とほぼ同じです。この使い方を続けられています。';
    return `今週は基準より ${-me2.r}% 多めでした。調べ物が多い週だったかもしれません。`;
  }
  if (me2.status === 'rest') return '今週は記録が少ないので、順位はお休みです。';
  if (me2.status === 'short') {
    const left = me2.base?.left ?? 14;
    return `記録が少なかったため、もう一度基準をつくります（あと${left}日）。いつも通り使ってください。`;
  }
  const left = me2.base?.left ?? 14;
  return `いまは基準をつくっている期間です（あと${left}日）。いつも通り使ってください。`;
}

function drawE1() {
  const td = GM.todayE1(o);
  const wk = GM.weekE1(o);
  const tWh = td.w / 1000;
  const p = GM.pendingCount(o);
  const s2 = o.me && o.state2 && o.state2.srv === 'v2' ? o.state2 : null;
  const on = !!o.me;

  $('hdrLabel').textContent = '今日の自分';
  $('wh').textContent = td.w > 0 ? '約' + GM.parts(td.w, td.im).total : '0';
  $('cnt').textContent = '質問 ' + td.c + '回';
  $('ex').textContent = `CO2 約${GM.sig2Val(GM.co2FromWh(tWh))} g・水 約${GM.sig2Val(GM.waterFromWh(tWh))} mL（推定）`;

  $('range').hidden = td.c === 0;
  $('range').textContent = td.c > 0 ? `推定の幅 ${GE.sig2(td.lo)}〜${GE.sig2(td.hi)} Wh` : '';
  $('parts').hidden = td.c === 0;
  $('parts').textContent = GM.partsText(td.w, td.im);
  $('heavy').hidden = !(td.h > 0);
  $('heavyVal').textContent = td.h > 0 ? `約${GE.sig2(td.h)} Wh` : '';
  $('modelUnk').hidden = !(wk.modelUnk > 0);
  $('modelUnk').textContent = wk.modelUnk > 0 ? `この7日間のうち ${wk.modelUnk}回はモデルが分からず、幅を広めに計算しました` : '';
  const avgMult = td.c > 0 ? (td.w / td.c) / BASE_MWH : 0;
  $('avgMult').textContent = avgMult > 0
    ? `今日の平均倍率: ${multWords(avgMult)}（1回あたり約${GE.sig2(td.w / td.c)} Wh）`
    : '今日の平均倍率: まだ記録がありません';

  drawConv(tWh, td.lo / 1000, td.hi / 1000);

  showConsent = false;
  $('consent').hidden = true;
  $('out').hidden = on;
  $('in').hidden = $('acct').hidden = !on;
  $('footNote').textContent = '※推定値です。Web版だけを数えます。文字数だけを数え、本文は保存も送信もしません。';
  $('joinNote').textContent = '参加すると、ニックネームと直近7日の推定電力（質問・画像・合計）、改善率が参加者全員に見えます。質問の本文や画像は保存も送信もしません。';

  const everyRows = on ? GM.everyone(o) : null;
  $('every').hidden = !everyRows;
  if (everyRows) {
    const max = Math.max(1, ...everyRows.map(r => r.w));
    $('everyList').replaceChildren(...everyRows.map((r, i) => {
      const p = GM.parts(r.w, r.im), li = el('li', r.me ? 'me' : ''), top = el('div', 'r'), bar = el('div', 'bar'), b = el('i');
      top.append(el('span', 'pos', String(i + 1)), el('b', '', r.n + (r.me ? '（あなた）' : '')), el('span', 'metric', p.total + ' Wh'));
      b.style.width = (r.w / max * 100) + '%'; bar.append(b);
      li.append(top, bar, el('span', 's', `質問 ${p.q} Wh ＋ 画像 ${p.img} Wh`));
      return li;
    }));
  }

  if (!on) return;

  // チーム目標バー（team !== null のときだけ表示）
  const team = s2?.team;
  if (team) {
    $('teamGoal').hidden = false;
    $('tgTitle').textContent = `チーム目標 −${team.goal}%`;
    $('tgNow').textContent = `いま ${fmtPctDiff(team.pct)}`;
    const barPct = Math.max(0, Math.min(100, Math.round((team.pct / team.goal) * 100)));
    $('tgBar').style.width = barPct + '%';
    $('tgNote').textContent = team.pct >= team.goal
      ? `チームで基準比−${team.goal}%を達成しました`
      : `チームはいま基準比${fmtPctDiff(team.pct)}です`;
  } else {
    $('teamGoal').hidden = true;
  }

  // e1 では v1 のチーム合計Whカードを出さない（1カラムで自分の基準比を表示）
  $('teamCard').hidden = true;
  $('sumV1').style.gridTemplateColumns = '1fr';
  $('meCardTitle').textContent = '今週の自分（基準との比較）';

  const me2 = s2?.me;
  const mt = $('mtier');
  if (me2) {
    const ti = me2.status === 'ready' && me2.r != null ? GM.tierFromR(me2.r) : { tier: '-', label: '計測中' };
    mt.dataset.t = ti.tier;
    if (me2.status === 'ready' && me2.r != null) {
      mt.textContent = `ティア ${ti.tier}（${ti.label}）`;
      const lbl = me2.r > 0 ? '基準より少なめ' : me2.r === 0 ? '基準とほぼ同じ' : '基準より多め';
      $('mpace').textContent = `${fmtPctDiff(me2.r)} ${lbl}`;
    } else if (me2.status === 'rest') {
      mt.textContent = 'お休み';
      $('mpace').textContent = '今週は記録が少ないためお休み';
    } else {
      mt.textContent = '基準づくり中';
      $('mpace').textContent = `あと ${me2.base?.left ?? 14}日`;
    }
    $('mweek').textContent = `直近7日 ${wk.c}回（${wk.w > 0 ? '約' + GE.sig2(wk.w) : '0'} Wh・推定）`;
    $('cmp').textContent = cmpMessageV2(me2);
    if (document.activeElement !== $('nn')) $('nn').value = me2.name || '';
  } else {
    mt.dataset.t = '-';
    mt.textContent = '同期中';
    $('mpace').textContent = '読み込み中…';
    $('mweek').textContent = '';
    $('cmp').textContent = '';
  }

  $('rkTitle').textContent = '省エネ改善率ランキング（今週）';
  $('rkDesc').textContent = '自分の基準と比べた改善率で並べています。自己申告の値で、評価や賞品には結び付けません。';

  const board = s2?.board;
  if (board && board.status === 'ok' && Array.isArray(board.rows)) {
    $('rkEmpty').hidden = true;
    $('rk').replaceChildren(...board.rows.map(row => {
      const li = el('li', row.me ? 'me' : '');
      const rDiv = el('div', 'r');
      const ti = GM.tierFromR(row.r);
      const tierBadge = el('span', 'tier', ti.tier);
      tierBadge.dataset.t = ti.tier;
      // 仕様 5.3 / design-duet 3.2: バーは 0〜+50% のみ描画、マイナスはバーなしで「基準より多め」、回数・Wh補足行なし
      const metricText = row.r > 0 ? `−${row.r}%` : row.r === 0 ? '±0%' : '基準より多め';
      rDiv.append(
        el('span', 'pos', String(row.k)),
        tierBadge,
        el('b', '', String(row.n ?? '') + (row.me ? '（あなた）' : '')),
        el('span', 'metric', metricText)
      );
      li.append(rDiv);
      if (row.r > 0) {
        const bar = el('div', 'bar'), fill = el('i');
        const pct = Math.max(4, Math.min(100, Math.round((row.r / 50) * 100)));
        fill.style.width = pct + '%';
        fill.dataset.t = ti.tier;
        bar.append(fill);
        li.append(bar);
      }
      return li;
    }));
  } else {
    $('rk').replaceChildren();
    $('rkEmpty').hidden = false;
    $('rkEmpty').textContent = '参加者が5人以上になると順位が出ます。';
  }

  $('sy').textContent = p ? `未送信 ${p}回（自動で送り直します）` : o.synced ? '更新 ' + new Date(o.synced).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '';
}

function drawV1() {
  const n = GM.today(o), tm = GM.team(o), on = !!tm, p = GM.pendingCount(o);
  $('hdrLabel').textContent = '今日の自分';
  $('wh').textContent = GM.fmt(n * GM.wh);
  $('cnt').textContent = '質問 ' + n + '回';
  $('ex').textContent = `CO2 ${GM.fmt(n * GM.co2)} g・水 ${GM.fmt(n * GM.water)} mL`;

  $('range').hidden = true;
  $('heavy').hidden = true;
  $('parts').hidden = true;
  $('every').hidden = true;
  $('modelUnk').hidden = true;
  $('avgMult').textContent = '今日の平均倍率: 軽い質問なみ（回数のみで推定中）';
  $('teamGoal').hidden = true;

  drawConv(n * GM.wh, n * GM.wh, n * GM.wh);

  const showConsentPrompt = !GM.optedIn(o) && (!o.cvPrompted || showConsent);
  $('consent').hidden = !showConsentPrompt;
  $('out').hidden = on;
  $('in').hidden = $('acct').hidden = !on;
  $('footNote').textContent = '※推定値です。Web版だけを数えます。文字数だけを数え、本文は保存も送信もしません。';
  $('joinNote').textContent = 'ニックネームが記録されます。質問の文章は送りません。';
  if (!on) return;

  const showTeamTotal = tm.count > 1;
  $('teamCard').hidden = !showTeamTotal;
  $('sumV1').style.gridTemplateColumns = showTeamTotal ? '1fr 1fr' : '1fr';
  $('meCardTitle').textContent = '自分の先週比';

  const sumWh = tm.weekTotal * GM.wh;
  $('twh').textContent = GM.fmt(sumWh);
  $('tsub').textContent = `${tm.count}人・合計 ${tm.weekTotal}回`;

  const me = tm.me;
  if (me) {
    const mp = me.pace;
    const mt = $('mtier');
    mt.dataset.t = mp.tier;
    mt.textContent = mp.ready ? `ティア ${mp.tier}（${mp.label}）` : '計測中';
    $('mpace').textContent = GM.paceText(mp);
    $('mweek').textContent = `今週 ${me.w}回（${GM.fmt(me.w * GM.wh)} Wh）`;
    $('cmp').textContent = cmpMessageV1(me, tm.count, o.rate);
  } else {
    const mt = $('mtier');
    mt.dataset.t = '-'; mt.textContent = '';
    $('mpace').textContent = ''; $('mweek').textContent = ''; $('cmp').textContent = '';
  }

  $('rkTitle').textContent = 'スリム度ランキング（今週の過去比）';
  $('rkDesc').textContent = '今週の回数が、各自の前の23日平均よりどれだけスリムかで並べています。';
  $('rkEmpty').hidden = true;

  const sorted = [...tm.members].sort((a, b) => {
    if (a.pace.ready !== b.pace.ready) return a.pace.ready ? -1 : 1;
    if (a.pace.ready) {
      const diff = b.pace.improve - a.pace.improve;
      if (Math.abs(diff) > 1e-9) return diff;
    }
    if (b.w !== a.w) return b.w - a.w;
    return String(a.n ?? '').localeCompare(String(b.n ?? ''), 'ja');
  });
  const readyList = sorted.filter(x => x.pace.ready);

  $('rk').replaceChildren(...sorted.map(x => {
    const li = el('li', x.me ? 'me' : '');
    const row = el('div', 'r');
    const pos = x.pace.ready
      ? String(readyList.filter(y => y.pace.improve > x.pace.improve + 1e-9).length + 1)
      : '—';
    const tierBadge = el('span', 'tier', x.pace.tier);
    tierBadge.dataset.t = x.pace.tier;
    row.append(
      el('span', 'pos', pos),
      tierBadge,
      el('b', '', String(x.n ?? '') + (x.me ? '（あなた）' : '')),
      el('span', 'metric', GM.paceShort(x.pace))
    );
    li.append(row);

    if (x.pace.ready) {
      const bar = el('div', 'bar'), fill = el('i');
      const pct = Math.max(12, Math.min(100, Math.round((x.pace.improve + 0.5) * 100)));
      fill.style.width = pct + '%';
      fill.dataset.t = x.pace.tier;
      bar.append(fill);
      li.append(bar);
      if (x.me) {
        li.append(el('span', 's', `今週 ${x.w}回（${GM.fmt(x.w * GM.wh)} Wh）・前ペース 週${GM.fmt(x.pace.base, 1)}回`));
      }
    } else if (x.me) {
      const why = x.pace.reason === 'week'
        ? `今週 ${x.w}回・週${GM.MIN_WEEK}回以上で表示`
        : `今週 ${x.w}回・前の記録を蓄積中`;
      li.append(el('span', 's', why));
    }
    return li;
  }));

  $('sy').textContent = p ? `未送信 ${p}回（自動で送り直します）` : o.synced ? '更新 ' + new Date(o.synced).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '';
  if (document.activeElement !== $('nn')) $('nn').value = o.state.name;
}

async function draw() {
  o = await chrome.storage.local.get(null);
  if (document.activeElement !== $('rate')) $('rate').value = o.rate || HOME.yen;
  $('err').hidden = !o.error; $('err').textContent = o.error || '';
  $('show').checked = o.show !== false;
  $('meterHint').textContent = o.show !== false ? '自分のくわしい数字は、Geminiの画面右上の緑のメーターで見られます。' : '緑のメーターは今オフです。くわしい数字は、下の「今日の自分のくわしい数字」で見られます。';
  $('optin').checked = GM.optedIn(o);
  $('last').textContent = o.last ? '最後に数えた時刻：' + new Date(o.last).toLocaleString('ja-JP') : 'まだ質問を数えていません。Geminiで1回質問してみてください。';

  if (GM.e1Enabled(o) && typeof GE !== 'undefined') {
    drawE1();
  } else {
    drawV1();
  }
}

const form = (id, f) => $(id).onsubmit = async e => {
  e.preventDefault(); const b = $(id).querySelector('button'), t = b.textContent; b.disabled = true; b.textContent = '送信中…'; $('err').hidden = true;
  try { await f(); await chrome.storage.local.set({ error: '' }); await draw(); } catch (x) { $('err').textContent = x.message; $('err').hidden = false; }
  b.disabled = false; b.textContent = t;
};
form('join', () => send('join', { nick: $('nick').value, code: $('inv').value }));
form('link', () => send('link', { code: $('lc').value }));
form('ren', () => send('rename', { nick: $('nn').value }));
form('rf', () => chrome.storage.local.set({ rate: Math.min(200, Math.max(1, Number($('rate').value) || HOME.yen)) }));
$('plus').onclick = () => chrome.runtime.sendMessage({ k: 'ask', how: 'manual' });
$('show').onchange = () => chrome.storage.local.set({ show: $('show').checked });
$('optin').onchange = async () => {
  if ($('optin').checked) {
    // 同意文を表示して確認ボタンで確定するまでオプトインしない
    $('optin').checked = false;
    showConsent = true;
    await draw();
    window.scrollTo?.(0, 0);
    $('consent').scrollIntoView?.({ block: 'start' });
    $('btnOptIn').focus();
    return;
  }
  try { await send('setConsent', { on: false }); await draw(); }
  catch (x) { $('err').textContent = x.message; $('err').hidden = false; }
};
$('btnOptIn').onclick = async () => {
  showConsent = false;
  try { await send('setConsent', { on: true }); await draw(); }
  catch (x) { $('err').textContent = x.message; $('err').hidden = false; }
};
$('btnKeepV1').onclick = async () => {
  showConsent = false;
  try { await send('dismissConsent'); await draw(); } catch {}
};
$('cp').onclick = async () => { try { await navigator.clipboard.writeText(o.me.id + '.' + o.me.token); $('cp').textContent = 'コピーしました（他の人に見せないでください）'; } catch { $('cp').textContent = 'コピーできませんでした'; } };
// 不具合調査用。時刻と動いた順番、版、今日の合計だけ（文章・ニックネーム・引き継ぎコードは入れない）
$('diagCp').onclick = async () => {
  const x = await chrome.storage.local.get(['diag_page', 'diag_bg', 'ed']);
  const text = ['Gemini電力メーター ' + (chrome.runtime.getManifest?.().version || ''), '今日 ' + JSON.stringify((x.ed || {})[GM.jstDay(0)] || {}), '[画面]', ...(x.diag_page || []), '[裏側]', ...(x.diag_bg || [])].join('\n');
  try { await navigator.clipboard.writeText(text); $('diagCp').textContent = 'コピーしました。チャットに貼り付けてください'; } catch { $('diagCp').textContent = 'コピーできませんでした'; }
};
let arm = 0;
$('bye').onclick = async () => { if (Date.now() - arm > 5000) { arm = Date.now(); $('bye').textContent = 'もう一度押すと消えます（元に戻せません）'; return; } try { await send('leave'); } catch (x) { $('err').textContent = x.message; $('err').hidden = false; } $('bye').textContent = 'ランキングから抜けて記録を消す'; };
chrome.storage.local.set({ popupAt: Date.now() }); // Geminiの画面で開いているメーターを閉じる合図
chrome.storage.onChanged.addListener(draw); draw(); send('refresh').catch(() => {});
