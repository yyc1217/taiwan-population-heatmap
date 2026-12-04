// The bottom sheet: village / town cards with trend charts, ranking list and the about text.
import { F, RAMPS, isAge, isHouse, isYearly, val } from './constants.js';
import { drawHighlight, tooltip } from './map.js';
import { fullName, recOf, townNameOf } from './records.js';
import { colorFn } from './scale.js';
import { $, ageChange, cache, ccOf, comparing, esc, fmtDelta, fmtInt, fmtShare, fmtVal, metric, metricLabel, period, rocLabel, shownVillages, state, store, tl, townOf } from './state.js';
import { curFrame, ensureTimeline, frameLabel, seriesOf, tlBase } from './timeline.js';

export function openSheet(html, keepScroll = false) {
  const top = $('sheet').scrollTop;
  $('sheet-body').innerHTML = html;
  $('sheet').hidden = false;
  $('sheet').scrollTop = keepScroll ? top : 0;
}

export function closeSheet() {
  $('sheet').hidden = true;
  if (state.selected) {
    state.selected = null;
    drawHighlight();
  }
}

export function rankOf(code, pool) {
  const m = metric();
  const arr = pool.filter((x) => x.rec).sort((a, b) => val(b.rec, m) - val(a.rec, m));
  const i = arr.findIndex((x) => x.code === code);
  return i < 0 ? null : [i + 1, arr.length];
}

export function unitPool() {
  if (!state.county) return Object.entries(store.TOWNS).map(([code, d]) => ({ code, name: d.n, rec: recOf(code) }));
  return shownVillages().map(([code, d]) => ({
    code,
    name: state.town && !comparing() ? d.n : fullName(code),
    rec: recOf(code),
    town: townOf(code),
  }));
}

// monthly population line for the info card, with the period (or the playback frame) shaded
export function trendHtml(code) {
  const se = seriesOf(code);
  if (!store.TLMETA || !se) {
    ensureTimeline()
      .then(() => { if (state.selected === code && !$('sheet').hidden && seriesOf(code)) selectArea(code, true); })
      .catch(() => {});
    return `<div class="trend"><div class="t-head">人口走勢載入中…</div></div>`;
  }
  const ms = store.TLMETA.months, N = ms.length, i = se.i;
  let lo = Infinity, hi = -Infinity;
  for (let k = i; k < N; k++) if (se.P[k] != null) { lo = Math.min(lo, se.P[k]); hi = Math.max(hi, se.P[k]); }
  const pad = (hi - lo) * 0.1 || Math.max(1, hi * 0.01);
  lo -= pad; hi += pad;
  const W = 300, H = 72, x = (k) => ((k / (N - 1)) * W).toFixed(1), y = (v) => (H - ((v - lo) / (hi - lo)) * H).toFixed(1);
  let d = '';
  for (let k = i; k < N; k++) if (se.P[k] != null) d += `${d ? 'L' : 'M'}${x(k)},${y(se.P[k])}`;
  let b, m;
  if (tl.on) { const f = curFrame(); m = f[0]; b = tlBase(se, f[1]); }
  else { b = ms.indexOf(period().start); m = N - 1; }
  b = Math.max(b, i);
  const band = m > b ? `<rect class="t-band" x="${x(b)}" y="0" width="${(x(m) - x(b)).toFixed(1)}" height="${H}"/>` : '';
  const mark = tl.on ? `<line class="t-mark" x1="${x(m)}" x2="${x(m)}" y1="0" y2="${H}"/>` : '';
  return `<div class="trend"><div class="t-head">戶籍人口走勢（每月）・陰影為${tl.on ? '目前畫面' : '所選期間'}</div>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${band}<path class="t-area" d="${d}L${x(N - 1)},${H}L${x(i)},${H}Z"/><path class="t-line" d="${d}"/>${mark}</svg>
    <div class="t-foot"><span>${rocLabel(ms[i])} ${fmtInt(se.P[i])} 人</span><span>${rocLabel(ms[N - 1])} ${fmtInt(se.P[N - 1])} 人</span></div></div>`;
}

export function selectArea(code, keepScroll = false) {
  tooltip.hidden = true;
  state.selected = code;
  drawHighlight();
  const it = store.currentFeatures.find((x) => x.code === code);
  const rec = recOf(code);
  const p = period();
  const color = colorFn();
  const name = fullName(code, it?.f);
  let sub = `${rocLabel(p.start)} → ${rocLabel(p.end)}（${esc(p.label)}）`;
  if (tl.on) {
    const se = seriesOf(code), [m, q] = curFrame(), b = se ? tlBase(se, q) : q;
    sub = `${rocLabel(store.TLMETA.months[Math.max(b, 0)])} → ${rocLabel(store.TLMETA.months[m])}（${tl.mode === 'cum' ? '累計' : '當期'}）`;
  }
  if (isYearly(metric()) && !ageChange()) sub = `資料時間：${esc(store.META.age.label)}（戶籍人口）`;
  if (isYearly(metric()) && ageChange() && !tl.on) sub = `${rocLabel(p.start)} → ${esc(store.META.age.label)}（${esc(p.label)}）`;
  if (isYearly(metric()) && tl.on) {
    const [m] = curFrame();
    sub = `${tl.mode === 'cum' ? '自 107年1月' : '比前一年'} → ${rocLabel(store.TLMETA.months[m])}`;
  }
  let html = `<h2>${esc(name)}</h2><div class="sub">${sub}</div>${trendHtml(code)}`;

  if (isHouse(metric())) {
    // households: how many, how they changed, and people per household
    const cur = metric();
    if (!rec) html += `<p class="note">${ageChange() ? '這段期間的起點沒有這個里的資料（可能是新設的里）。' : '無資料。'}</p>`;
    else {
      const kpi = (m, title) => `<div class="kpi${cur === m ? ' on' : ''}"><div class="k">${title}</div><div class="v"><i style="background:${cur === m ? color(val(rec, m), rec[0]) : 'transparent'}"></i>${fmtVal(val(rec, m), m)}</div></div>`;
      const nat = store.META.age.nat;
      const rows = ageChange()
        ? [
          ['戶數', rec[37] == null ? fmtInt(rec[36]) : `${fmtInt(rec[37])} → ${fmtInt(rec[36])}`],
          ['平均每戶人數', rec[39] == null ? fmtVal(rec[38], 'hp').replace('+', '') : `${rec[39].toFixed(2)} → ${rec[38].toFixed(2)} 人`],
          ['總人口', `${fmtInt(rec[0])} → ${fmtInt(rec[1])}`],
        ]
        : [['戶數', fmtInt(rec[36])], ['總人口', fmtInt(rec[1])], ['全國平均每戶人數', `${(nat[0] / nat[3]).toFixed(2)} 人`]];
      const r = rankOf(code, state.county ? Object.keys(cache[ccOf(code)].data).map((c) => ({ code: c, rec: recOf(c) })) : unitPool());
      if (r) rows.push([`${metricLabel(cur)} ${state.county ? '縣市內' : '全國'}排名（高→低）`, `${r[0]} / ${r[1]}`]);
      html += ageChange() ? `<div class="kpis">${kpi('hn', '戶數增加數')}${kpi('hg', '戶數增加率')}${kpi('hp', '每戶人數變化')}</div>` : `<div class="kpis">${kpi('hp', '平均每戶人數')}</div>`;
      html += `<table class="facts">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`;
      if (ageChange() && rec[33] == null) html += `<p class="note">這段期間這個里的界線有調整（里的合併或分割），戶數跟著土地增減，無法比較戶數變化。</p>`;
      if (rec[0] < 200) html += `<p class="note">人口少於 200 人，比率容易受少數人影響，解讀時請留意。</p>`;
    }
  } else if (isAge(metric())) {
    if (!rec) html += `<p class="note">${ageChange() ? '這段期間的起點沒有這個里的年齡資料（可能是新設的里）。' : '無資料。'}</p>`;
    else {
      const cur = metric();
      // six cards, two by three: short titles (the subtitle says whether these are shares or changes)
      const short = { o: '65歲以上', w: '15–64歲', y: '0–14歲', d: '扶養比', ai: '老化指數', ma: '年齡中位數' };
      const kpi = (m) => `<div class="kpi${cur === m ? ' on' : ''}"><div class="k">${short[m]}${ageChange() ? '變化' : ''}</div><div class="v"><i style="background:${cur === m ? color(val(rec, m), rec[0]) : 'transparent'}"></i>${fmtVal(val(rec, m), m)}</div></div>`;
      const rows = ageChange()
        ? [
          ['65歲以上比例', `${fmtShare(rec[17])} → ${fmtShare(rec[15])}`],
          ['15–64歲比例', `${fmtShare(rec[22])} → ${fmtShare(rec[21])}`],
          ['0–14歲比例', `${fmtShare(rec[18])} → ${fmtShare(rec[16])}`],
          ['扶養比', `${fmtShare(rec[25])} → ${fmtShare(rec[24])}`],
          ['老化指數', `${rec[42] == null ? '—' : Math.round(rec[42])} → ${rec[41] == null ? '—' : Math.round(rec[41])}`],
          ['年齡中位數', `${rec[45] == null ? '—' : rec[45].toFixed(1)} → ${rec[44] == null ? '—' : rec[44].toFixed(1)} 歲`],
          ['總人口', `${fmtInt(rec[0])} → ${fmtInt(rec[1])}`],
        ]
        : [
          ['總人口', fmtInt(rec[0])],
          ['65歲以上人口', fmtInt(rec[13])],
          ['15–64歲人口', fmtInt(rec[20])],
          ['0–14歲人口', fmtInt(rec[14])],
          [`全國 65歲以上／15–64歲／0–14歲`, `${fmtShare(store.META.age.avg.o)}／${fmtShare(store.META.age.avg.w)}／${fmtShare(store.META.age.avg.y)}`],
          ['全國扶養比', fmtShare(store.META.age.avg.d)],
          ['全國老化指數／年齡中位數', `${Math.round(store.META.age.avg.ai)}／${store.META.age.avg.ma.toFixed(1)} 歲`],
        ];
      const r = rankOf(code, state.county ? Object.keys(cache[ccOf(code)].data).map((c) => ({ code: c, rec: recOf(c) })) : unitPool());
      if (r) rows.push([`${metricLabel(cur)} ${state.county ? '縣市內' : '全國'}排名（高→低）`, `${r[0]} / ${r[1]}`]);
      html += `<div class="kpis">${kpi('o')}${kpi('w')}${kpi('y')}${kpi('d')}${kpi('ai')}${kpi('ma')}</div><table class="facts">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`;
      if (rec[0] < 200) html += `<p class="note">人口少於 200 人，比例容易受少數人影響，解讀時請留意。</p>`;
    }
  } else if (!rec) {
    html += `<p class="note">${tl.on ? '此時這個里還沒設立，沒有資料。' : state.county ? '此里在期間起點尚未設立（新設里），無法計算這段期間的增長。可改選較短的期間。' : '無資料。'}</p>`;
  } else {
    const cur = metric();
    const kpi = (m) => `<div class="kpi${cur === m ? ' on' : ''}"><div class="k">${metricLabel(m)}</div><div class="v"><i style="background:${cur === m ? color(val(rec, m), rec[0]) : 'transparent'}"></i>${fmtVal(val(rec, m), m)}</div></div>`;
    // the birth view leads with births; the others with the three kinds of change
    const kpis = state.kind === 'b' ? ['b', 'br', 'gf', 'z'] : ['n', 'g', 'c', 's', 'z', 'x'];
    html += `<div class="kpis">${kpis.map(kpi).join('')}</div>`;
    const rows = [
      ['期初人口', fmtInt(rec[F.ps])],
      ['期末人口', fmtInt(rec[F.pe])],
      ['人口增減', fmtDelta(rec[F.pe] - rec[F.ps])],
      ['　自然增加（出生−死亡）', fmtDelta(rec[F.nat])],
      ...(rec[7] != null ? [['　　出生', fmtInt(rec[7])], ['　　死亡', fmtInt(rec[9])]] : []),
      ['　社會增加（遷入−遷出）', fmtDelta(rec[F.soc])],
    ];
    if (rec[F.adj]) rows.push(['　村里界線調整', fmtDelta(rec[F.adj])]);
    const pool = unitPool();
    if (state.county) {
      const t = townOf(code);
      const all = Object.keys(cache[ccOf(code)].data).map((c) => ({ code: c, rec: recOf(c), town: townOf(c) }));
      const r1 = rankOf(code, all);
      const r2 = rankOf(code, all.filter((x) => x.town === t));
      if (r1) rows.push([`${metricLabel()} 縣市內排名`, `${r1[0]} / ${r1[1]}`]);
      if (r2) rows.push([`${metricLabel()} 區內排名`, `${r2[0]} / ${r2[1]}`]);
    } else {
      const r1 = rankOf(code, pool);
      const r2 = rankOf(code, pool.filter((x) => x.code.slice(0, 5) === code.slice(0, 5)));
      if (r1) rows.push([`${metricLabel()} 全國排名`, `${r1[0]} / ${r1[1]}`]);
      if (r2) rows.push([`${metricLabel()} 縣市內排名`, `${r2[0]} / ${r2[1]}`]);
    }
    html += `<table class="facts">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`;
    if (rec[F.adj]) html += `<p class="note">期間內有村里界線調整，「人口增長率」已扣除調整造成的人口移轉，只計自然增加與社會增加。</p>`;
    if (rec[F.ps] < 200) html += `<p class="note">人口少於 200 人，比率容易劇烈波動，解讀時請留意。</p>`;
    if (state.kind === 'b') html += `<p class="note">出生率＝期間出生數 ÷ 期初人口，換算成每年每千人。一般生育率＝期間出生數 ÷ 15–49 歲女性（期初期末平均），換算成每年每千人；15–49 歲女性不到 100 人時不計算（—）。${store.META.birthsEstimated?.length ? `${store.META.birthsEstimated.join('、')}戶政司未提供資料，以前後月份平均估算。` : ''}</p>`;
  }

  if (state.county && !state.town) {
    html += `<button class="btn" data-go="${townOf(code)}">查看${esc(townNameOf(townOf(code)).slice(3))}各里 →</button>`;
  }
  if (!state.county) {
    const cc = code.slice(0, 5);
    const cname = store.META.counties[cc]?.name ?? '';
    if (store.META.villageCounties.includes(cc)) {
      html += `<button class="btn" data-go="${cc}">查看${esc(cname)}各里 →</button>`;
    } else {
      html += `<p class="note">${esc(cname)}的村里圖尚未開放。</p>`;
    }
  }
  openSheet(html, keepScroll);
}

export function openList(keepScroll = false) {
  const m = metric();
  const items = unitPool()
    .filter((x) => x.rec)
    .sort((a, b) => (state.sort === 'desc' ? val(b.rec, m) - val(a.rec, m) : val(a.rec, m) - val(b.rec, m)));
  const color = colorFn();
  const title = comparing() ? '比較範圍各里' : state.town ? `${townNameOf(state.town)}各里` : state.county ? `${store.META.counties[state.county].name}各里` : '全國鄉鎮市區';
  const html = `<h2>${esc(title)}排行</h2>
    <div class="sub">${metricLabel()}・${esc(isAge(metric()) && !ageChange() ? store.META.age.label : tl.on ? frameLabel(curFrame()).join(' ') : period().label)}・共 ${items.length} 筆</div>
    <div class="list-tabs"><div class="seg" id="seg-sort">
      <button data-v="desc" aria-checked="${state.sort === 'desc'}">由高到低</button>
      <button data-v="asc" aria-checked="${state.sort === 'asc'}">由低到高</button></div></div>
    <ol class="rank">${items
      .map((x, i) => `<li data-code="${x.code}"><span class="no">${i + 1}</span><span class="sw" style="background:${color(val(x.rec, m), x.rec?.[0])}"></span><span class="nm">${esc(x.name)}</span><span class="val">${fmtVal(val(x.rec, m), m)}</span></li>`)
      .join('')}</ol>`;
  openSheet(html, keepScroll);
}

export function openAbout() {
  const sw = (bg) => `<i class="sw" style="background:${bg}"></i>`;
  const ext = (href, txt) => `<a href="${href}" target="_blank" rel="noopener">${txt}</a>`;
  const est = store.META.birthsEstimated ?? [];
  openSheet(`<div class="about">
    <h2>使用說明</h2>
    <div class="sub">資料到 ${rocLabel(store.META.end)}・每兩個月自動更新</div>

    <h3>怎麼看顏色</h3>
    <ul class="key">
      <li>${sw(RAMPS.hot[4])}${sw(RAMPS.cold[0])}<span><b>人數</b>：紅色是增加、藍色是減少，越深變化越大</span></li>
      <li>${sw(RAMPS.rateHot[3])}${sw(RAMPS.rateCold[0])}<span><b>比率</b>：橘色是增加、靛藍色是減少，越深變化越大</span></li>
      <li>${sw(RAMPS.mid)}<span><b>灰色</b>：接近 0，沒什麼變化</span></li>
      <li><i class="sw nd"></i><span><b>斜線</b>：沒有資料或無法計算，例如期間內才新設的里</span></li>
    </ul>
    <p class="hint">例外：沒有正負之分的指標只用一種顏色，越深越多。出生數用紅色；出生率、一般生育率、年齡結構（比例、扶養比、老化指數、年齡中位數）和平均每戶人數用橘色。這些指標圖例中間的值寫在圖例上（中位數、平均或全國值；看「變化」時是 0）。</p>

    <h3>怎麼操作</h3>
    <ul class="howto">
      <li><b>點地圖</b>：全國 → 縣市 → 鄉鎮市區，一層層往下看；上方的「全國 › 縣市」可以退回上一層。在鄉鎮市區圖點里，會顯示詳細數字和人口走勢圖。</li>
      <li><b>上方按鈕</b>：選主題（人口、社會、自然、出生、年齡、戶數）、指標與期間。</li>
      <li><b>▶ 播放歷年變化</b>：逐年或逐月看怎麼變；播放列的 <b>⤓</b> 可以存成 GIF 或 MP4。</li>
      <li><b>＋ ／ －</b>（地圖四周）：加入或移除鄰近地區一起比較，再按「比較表」看各地區合計。</li>
      <li><b>☰</b> 排行列表；<b>名</b> 顯示或隱藏地名。</li>
      <li><b>往下捲</b>：地圖下方有這個地方的文字摘要，以及前往各縣市、鄉鎮市區的連結。</li>
      <li><b>分享</b>：直接複製網址，對方會看到一樣的畫面和設定。</li>
    </ul>

    <details>
      <summary>指標怎麼算</summary>
      <table class="defs">
        <tr><th>人口</th><td>人口多了或少了多少<small>人口增加數＝期末人口 − 期初人口（扣除村里界線調整）；增長率＝增加數 ÷ 期初人口</small></td></tr>
        <tr><th>社會</th><td>搬進來比搬出去多多少<small>遷入 − 遷出，含跨縣市、跨區、同區跨里；社會增加率＝÷ 期初人口</small></td></tr>
        <tr><th>自然</th><td>出生比死亡多多少<small>人口增加 − 社會增加；自然增加率＝÷ 期初人口</small></td></tr>
        <tr><th>出生</th><td>生了多少小孩<small>出生數；出生率＝出生數 ÷ 期初人口，每年每千人（‰）；一般生育率＝出生數 ÷ 15–49 歲女性，每年每千人，不受老人多寡影響</small></td></tr>
        <tr><th>年齡</th><td>老年、工作年齡、兒童人口各占多少<small>65 歲以上、15–64 歲、0–14 歲人口 ÷ 總人口；扶養比＝(0–14 歲＋65 歲以上) ÷ 15–64 歲，47% 是每 100 個 15–64 歲的人要扶養 47 人</small></td></tr>
        <tr><th></th><td>人口有多老<small>老化指數＝65 歲以上 ÷ 0–14 歲 × 100，186 是老人是小孩的 1.86 倍；年齡中位數是一半的人比它年輕、一半比它年長的年紀</small></td></tr>
        <tr><th>戶數</th><td>戶籍登記的戶數怎麼變<small>增加數＝期末戶數 − 期初戶數；增加率＝÷ 期初戶數；平均每戶人數＝人口 ÷ 戶數</small></td></tr>
      </table>
      <ul>
        <li><b>人數</b>是實際增減的人數，人口多的地方數字自然大；<b>比率</b>除以人口，大小不同的地區也能比。</li>
        <li>把社會增加和自然增加並排看，可以分辨一個地方是「人搬走了」還是「出生少、死亡多」。</li>
        <li><b>年齡</b>與<b>戶數</b>：選「最新」看現況，選期間看增減了多少（比例的變化以 % 表示，例如 20.0% → 23.5% 是 +3.5%）。</li>
        <li>為什麼扣除村里界線調整？里合併或分割時，人只是換了所屬的里，不是真的增加或減少。</li>
      </ul>
    </details>

    <details>
      <summary>顏色怎麼決定</summary>
      <p><b>跟誰比</b>：決定「多少算最深色」。</p>
      <dl class="bases">
        <dt>跟全國比（預設）</dt>
        <dd>用全國所有的里（全國圖用鄉鎮市區）。各地上下限都一樣，<b>適合跨縣市比較</b>。成長特別快的縣市可能一大片都是最深色。</dd>
        <dt>跟同縣市比</dt>
        <dd>只用這個縣市的里，<b>適合看縣市內部差異</b>。顏色不能拿來和其他縣市比。</dd>
        <dt>跟同鄉鎮比</dt>
        <dd>只用這個鄉鎮市區的里（在鄉鎮市區頁面才有），<b>適合細看區內各里</b>。</dd>
        <dt>跟比較範圍比</dt>
        <dd>用畫面上所有比較中的里（用「＋」比較時才有），<b>適合比較這幾個地區</b>。</dd>
      </dl>
      <p><b>上下限</b>：把範圍內各區的數字排一排，取前後 5% 的位置，用離中間值比較遠的那一個當上下限（再取整數），兩邊對稱：減少 1,200 和增加 1,200 一樣深。超過的都畫成最深色；人口不到 200 人的區不列入計算。播放時整段用同一組上下限，前後的顏色可以直接比較。</p>
      <p><b>對數色階</b>：出生數與老化指數各地差距很大，所以改看「是中間值的幾倍」，例如中間值的十分之一和十倍，離中間的顏色一樣遠。</p>
      <p><b>淡化人口少的里</b>（圖例下方的勾選框，預設不勾）：比率是「人數 ÷ 人口」，人口少的里只要幾個人進出就會大起大落。勾選後，在縣市與鄉鎮頁看比率時，人口未滿 1,000 的里往灰色淡化，人口越少越淡（300 人以下只剩約一成）。數字本身不變，資訊卡與排行照常顯示。</p>
    </details>

    <details>
      <summary>播放：累計與當期</summary>
      <ul>
        <li><b>累計</b>：從 107 年 1 月一路累計到畫面上的時間，適合看長期趨勢。新設的里從設立那個月開始算。</li>
        <li><b>當期</b>：只看那一年（或那個月）的增減，適合找出哪一年突然變化。</li>
        <li>可以選以「年」或「月」播放，拖曳時間軸可以跳到任何時間。年齡、戶數與一般生育率用的是每年一次的資料，只能以年播放。</li>
        <li>播放出生數時顯示「年均出生數」，否則累計的數字只會越來越大。</li>
      </ul>
    </details>

    <details>
      <summary>資料來源與注意事項</summary>
      <ul>
        <li><b>人口</b>：${ext('https://www.ris.gov.tw/app/portal/346', '內政部戶政司')}戶籍人口統計開放資料，民國 107 年 1 月起（ODRP013 人口、ODRP011 遷入遷出、ODRP012／ODRP060 出生與死亡、ODRP014 戶數與單一年齡人口）。</li>
        ${est.length ? `<li>出生與死亡：戶政司沒有提供 ${est.join('、')}的資料，以前後月份的平均估算。</li>` : ''}
        <li><b>界圖</b>：內政部國土測繪中心村里界圖，經 pdmaptw 簡化。</li>
        <li>戶籍人口不等於實際居住人口，例如在外地工作或讀書、但戶籍沒有遷的人。</li>
        <li>人口少的里比率容易大幅變動：色階上下限不計人口不到 200 人的區；一般生育率在 15–49 歲女性不到 100 人時不計算（斜線）；也可以勾選「淡化人口少的里」。</li>
        <li>戶數沒有界線調整的資料，期間內合併或分割過的里，戶數變化無法比較（斜線）；鄉鎮市區以上不受影響。</li>
        <li>「戶」是戶籍登記的戶，不等於一間房子：為了稅率、補助或讓長輩單獨設籍而分戶，會使戶數偏多、每戶人數偏少。</li>
        <li>這裡的出生率是粗出生率（出生數 ÷ 總人口），一般生育率是 ÷ 15–49 歲女性，兩者都不是「總生育率」（每位女性一生平均生幾個）。</li>
        <li><b>授權</b>：網站內容、地圖與下載的 GIF／MP4 採 ${ext('https://creativecommons.org/licenses/by/4.0/deed.zh-hant', '創用 CC 姓名標示 4.0（CC BY 4.0）')}，轉載、改作、商業使用都可以，請註明「台灣人口熱圖」與資料來源內政部戶政司。程式碼採 ${ext('https://github.com/yyc1217/taiwan-population-heatmap/blob/main/LICENSE', 'MIT')}；原始資料依${ext('https://data.gov.tw/license', '政府資料開放授權條款第 1 版')}；使用的第三方套件見${ext('https://github.com/yyc1217/taiwan-population-heatmap/blob/main/THIRD_PARTY_NOTICES.md', '授權聲明')}。</li>
      </ul>
    </details>

    <p class="source">原始碼與原始資料：${ext('https://github.com/yyc1217/taiwan-population-heatmap', 'github.com/yyc1217/taiwan-population-heatmap')}<br>網站內容採 ${ext('https://creativecommons.org/licenses/by/4.0/deed.zh-hant', 'CC BY 4.0')}，程式碼採 MIT 授權。</p>
    <p class="coffee">Buy me a coffee ${ext('https://diiosukorea.blogspot.com/p/blog-page.html?utm_source=taiwan-population-heatmap&utm_medium=website&utm_campaign=buy_me_a_coffee&utm_content=help_sheet', '<span role="img" aria-label="請我喝咖啡">☕</span>')}</p>
  </div>`);
}
