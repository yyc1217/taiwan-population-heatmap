// The bottom sheet: village / town cards with trend charts, ranking list and the about text.
import { F, METRIC, isAge, val } from './constants.js';
import { drawHighlight, tooltip } from './map.js';
import { fullName, recOf, townNameOf } from './records.js';
import { colorFn } from './scale.js';
import { $, cache, ccOf, comparing, esc, fmtDelta, fmtInt, fmtShare, fmtVal, metric, period, rocLabel, shownVillages, state, store, tl, townOf } from './state.js';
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
  if (isAge(metric())) sub = `資料時間：${esc(store.META.age.label)}（戶籍人口）`;
  let html = `<h2>${esc(name)}</h2><div class="sub">${sub}</div>${trendHtml(code)}`;

  if (isAge(metric())) {
    if (!rec) html += `<p class="note">無資料。</p>`;
    else {
      const cur = metric();
      const kpi = (m) => `<div class="kpi${cur === m ? ' on' : ''}"><div class="k">${METRIC[m]}</div><div class="v"><i style="background:${cur === m ? color(val(rec, m)) : 'transparent'}"></i>${fmtShare(val(rec, m))}</div></div>`;
      const rows = [
        ['總人口', fmtInt(rec[0])],
        ['65歲以上人口', fmtInt(rec[9])],
        ['0–14歲人口', fmtInt(rec[10])],
        [`全國 65歲以上／0–14歲`, `${fmtShare(store.META.age.avg.o)}／${fmtShare(store.META.age.avg.y)}`],
      ];
      const r = rankOf(code, state.county ? Object.keys(cache[ccOf(code)].data).map((c) => ({ code: c, rec: recOf(c) })) : unitPool());
      if (r) rows.push([`${METRIC[cur]} ${state.county ? '縣市內' : '全國'}排名（高→低）`, `${r[0]} / ${r[1]}`]);
      html += `<div class="kpis">${kpi('o')}${kpi('y')}</div><table class="facts">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`;
      if (rec[0] < 200) html += `<p class="note">人口少於 200 人，比例容易受少數人影響，解讀時請留意。</p>`;
    }
  } else if (!rec) {
    html += `<p class="note">${tl.on ? '此時這個里還沒設立，沒有資料。' : state.county ? '此里在期間起點尚未設立（新設里），無法計算這段期間的增長。可改選較短的期間。' : '無資料。'}</p>`;
  } else {
    const cur = metric();
    const kpi = (m) => `<div class="kpi${cur === m ? ' on' : ''}"><div class="k">${METRIC[m]}</div><div class="v"><i style="background:${cur === m ? color(val(rec, m)) : 'transparent'}"></i>${fmtVal(val(rec, m), m)}</div></div>`;
    html += `<div class="kpis">${kpi('n')}${kpi('g')}${kpi('c')}${kpi('s')}${kpi('z')}${kpi('x')}</div>`;
    const rows = [
      ['期初人口', fmtInt(rec[F.ps])],
      ['期末人口', fmtInt(rec[F.pe])],
      ['人口增減', fmtDelta(rec[F.pe] - rec[F.ps])],
      ['　自然增加（出生−死亡）', fmtDelta(rec[F.nat])],
      ['　社會增加（遷入−遷出）', fmtDelta(rec[F.soc])],
    ];
    if (rec[F.adj]) rows.push(['　村里界線調整', fmtDelta(rec[F.adj])]);
    const pool = unitPool();
    if (state.county) {
      const t = townOf(code);
      const all = Object.keys(cache[ccOf(code)].data).map((c) => ({ code: c, rec: recOf(c), town: townOf(c) }));
      const r1 = rankOf(code, all);
      const r2 = rankOf(code, all.filter((x) => x.town === t));
      if (r1) rows.push([`${METRIC[metric()]} 縣市內排名`, `${r1[0]} / ${r1[1]}`]);
      if (r2) rows.push([`${METRIC[metric()]} 區內排名`, `${r2[0]} / ${r2[1]}`]);
    } else {
      const r1 = rankOf(code, pool);
      const r2 = rankOf(code, pool.filter((x) => x.code.slice(0, 5) === code.slice(0, 5)));
      if (r1) rows.push([`${METRIC[metric()]} 全國排名`, `${r1[0]} / ${r1[1]}`]);
      if (r2) rows.push([`${METRIC[metric()]} 縣市內排名`, `${r2[0]} / ${r2[1]}`]);
    }
    html += `<table class="facts">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`;
    if (rec[F.adj]) html += `<p class="note">期間內有村里界線調整，「人口增長率」已扣除調整造成的人口移轉，只計自然增加與社會增加。</p>`;
    if (rec[F.ps] < 200) html += `<p class="note">人口少於 200 人，比率容易劇烈波動，解讀時請留意。</p>`;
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
    <div class="sub">${METRIC[metric()]}・${esc(isAge(metric()) ? store.META.age.label : tl.on ? frameLabel(curFrame()).join(' ') : period().label)}・共 ${items.length} 筆</div>
    <div class="list-tabs"><div class="seg" id="seg-sort">
      <button data-v="desc" aria-checked="${state.sort === 'desc'}">由高到低</button>
      <button data-v="asc" aria-checked="${state.sort === 'asc'}">由低到高</button></div></div>
    <ol class="rank">${items
      .map((x, i) => `<li data-code="${x.code}"><span class="no">${i + 1}</span><span class="sw" style="background:${color(val(x.rec, m))}"></span><span class="nm">${esc(x.name)}</span><span class="val">${fmtVal(val(x.rec, m), m)}</span></li>`)
      .join('')}</ol>`;
  openSheet(html, keepScroll);
}

export function openAbout() {
  const p = period();
  openSheet(`<div class="about"><h2>關於這張圖</h2>
    <p>顏色代表人口變化：越藍代表人口減少越多（冷），越紅代表增加越多（熱），灰色接近 0。</p>
    <h3>指標</h3>
    <p><b>人口增加數</b>＝期末人口 − 期初人口 − 村里界線調整。扣除界線調整，是為了不讓里的合併或分割看起來像人口暴增或暴跌。<b>人口增長率</b>＝人口增加數 ÷ 期初人口。</p>
    <p><b>社會增加數</b>＝期間內遷入 − 遷出的人數，只看人口移動，不含出生與死亡。遷入遷出包含跨縣市、跨區，以及同區內不同里之間的遷移。<b>社會增加率</b>＝社會增加數 ÷ 期初人口。</p>
    <p><b>自然增加數</b>＝出生 − 死亡，由「人口增減 − 社會增加 − 村里界線調整」推算（含少量其他戶籍登記）。<b>自然增加率</b>＝自然增加數 ÷ 期初人口。和社會增加並排看，可以分辨一個地方是「生得少、老化」還是「人搬走」。</p>
    <p>「人數」容易受區域大小影響，人口多的地方數字自然大；「比率」則能比較大小不同的區域。</p>
    <p><b>年齡結構</b>顯示最新月份 65 歲以上與 0–14 歲人口占總人口的比例。顏色以全國比例為中心：紅色代表高於全國，藍色代表低於全國。</p>
    <h3>色階基準</h3>
    <p>「基準」決定色階的上下限是拿哪些區域來算。上下限取這些區域（人口 200 人以上）的第 5 與第 95 百分位數，再往外取整數（例如 352 人取成 400 人、12.5% 取成 15%），超過的區域都顯示為最深色。同樣的數字在不同基準下顏色會不同，下方圖例會標出目前的基準和上下限。</p>
    <dl class="bases">
      <dt>全國基準（預設）</dt>
      <dd>用全國所有的區域來算：全國圖用全國 368 個鄉鎮市區，縣市圖與鄉鎮市區圖用全國約 7,800 個里。不論看哪個縣市、哪個鄉鎮市區，上下限都一樣，同一個顏色就代表同樣的數字，<b>適合比較不同縣市</b>。缺點是成長特別快（或特別慢）的縣市，很多里會一起落在最深色，看不出彼此差異。</dd>
      <dt>縣市基準</dt>
      <dd>只用目前這個縣市的里來算，上下限會隨縣市不同。<b>適合看縣市內部</b>哪裡相對成長快、哪裡流失多，但不能拿顏色和其他縣市比較。</dd>
      <dt>鄉鎮基準</dt>
      <dd>在鄉鎮市區頁面才有，只用這個鄉鎮市區的里來算，<b>適合細看區內各里的差異</b>。里的數量少時（十幾二十個），上下限容易受個別里影響。</dd>
      <dt>比較範圍基準</dt>
      <dd>用「＋」加入鄰近地區比較時才有，取代縣市／鄉鎮基準，用畫面上所有的里合起來算，<b>適合比較畫面上這幾個地區</b>。加入或移除地區後，上下限會跟著改變。</dd>
    </dl>
    <p>其他情況：播放歷年變化時，整段播放用同一組上下限，顏色可以前後比較；「年齡結構」的色階以全國比例為中心（灰色＝和全國相同，紅色＝高於全國，藍色＝低於全國），上下限取到整數百分比。</p>
    <h3>播放歷年變化</h3>
    <p>按「▶ 播放歷年變化」可以逐年或逐月播放。「累計」顯示從 107 年 1 月（新設的里從設立那個月）到該時間點累計增加多少；「當期」只顯示那一年或那個月的增減。整段播放使用同一組色階上下限，顏色可以前後比較。點選區域會顯示每月人口走勢圖。</p>
    <h3>與鄰近地區比較</h3>
    <p>在縣市或鄉鎮市區頁面，地圖四周八個方位各有一個「＋」，每按一次就把那個方向接壤的地區再加一層進來（可跨縣市）。加入後「＋」旁會出現「－」，按一次移除該方向最外面一次加入的地區。點按後畫面會提示加入或移除了哪些地區。比較時可以改用「比較範圍基準」，並用「比較表」看各地區的合計。同時顯示的里最多約 2,500 個。</p>
    <h3>資料</h3>
    <p>人口：<a href="https://www.ris.gov.tw/app/portal/346" target="_blank" rel="noopener">內政部戶政司</a> 戶籍人口統計開放資料（ODRP013 各村里現住人口數、ODRP011 各村里遷入遷出統計），每月自動更新，目前資料到 ${rocLabel(store.META.end)}。目前期間：${rocLabel(p.start)} → ${rocLabel(p.end)}。</p>
    <p>原始資料與處理程式都公開在 <a href="https://github.com/yyc1217/taiwan-population-heatmap/tree/main/data/raw" target="_blank" rel="noopener">GitHub</a>，可自由下載使用。</p>
    <p>界圖：內政部國土測繪中心 村里界圖（${esc(cache.nation?.source?.file ?? '')}；村里 ${esc(cache[store.META.villageCounties[0]]?.geo?.source?.file ?? 'VILLAGE_NLSC')}），經 pdmaptw 簡化。依政府資料開放授權條款使用。</p>
    <p class="note">戶籍人口不等於實際居住人口。新設的里在期間起點尚無資料，會顯示為灰色。</p></div>`);
}
