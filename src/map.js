// The SVG map: setup, zoom, drawing, labels, highlight, legend and tooltip.
import { geoMercator, geoPath } from 'd3-geo';
import { select } from 'd3-selection';
import { zoom as d3zoom } from 'd3-zoom';
import { feature, merge, mesh } from 'topojson-client';
import { buildCompareButtons, placeCompareButtons } from './compare.js';
import { COUNTY_INSETS, INSETS, MAIN_EXTENT, METRIC, PANEL_COUNTIES, RING, TOOLS, fitShape, inInset, isAge, mainPart, val } from './constants.js';
import { fullName, recOf, townNameOf } from './records.js';
import { colorFn } from './scale.js';
import { selectArea } from './sheet.js';
import { $, ageChange, base, cache, ccOf, comparing, dataOf, esc, fmtLimit, fmtShare, fmtVal, involvedCounties, metric, metricLabel, period, shownTowns, state, store, tl, townOf } from './state.js';
import { navigate, urlOf } from './url.js';

export const svg = select('#map');

// hatch pattern for "no data", so it never reads as a near-zero gray
svg.append('defs').html(`<pattern id="nodata" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
  <rect width="6" height="6" class="nd-bg"/><line x1="0" y1="0" x2="0" y2="6" class="nd-ln"/></pattern>`);

export const root = svg.append('g');

export const gAreas = root.append('g');

export const gOutline = root.append('g');

export const gHl = root.append('g');

export const gInsetFrames = root.append('g');

export const gLabels = svg.append('g');

export const tooltip = $('tooltip');

export const zoomer = d3zoom()
  .scaleExtent([1, 16])
  .clickDistance(8)
  .on('zoom', (ev) => {
    store.transform = ev.transform;
    root.attr('transform', store.transform);
    placeLabels();
    placeCompareButtons();
  });

svg.call(zoomer).on('dblclick.zoom', null);

export const ringExtent = (w, h) => [[RING, RING], [w - TOOLS - RING / 2, h - RING]];

export function size() {
  const r = $('map-wrap').getBoundingClientRect();
  return [Math.max(r.width, 100), Math.max(r.height, 100)];
}

export function draw() {
  const [w, h] = size();
  svg.attr('viewBox', `0 0 ${w} ${h}`);
  gAreas.selectAll('*').remove();
  gOutline.selectAll('*').remove();
  gInsetFrames.selectAll('*').remove();
  gHl.selectAll('*').remove();
  gLabels.selectAll('*').remove();

  const color = colorFn();
  let groups; // [{features, path}]
  let outlines = []; // [{geom, path}]
  let labels = []; // [{text, xy}]

  store.cmpView = null;
  if (!state.county) {
    const topo = cache.nation.topo;
    const towns = feature(topo, topo.objects.pdmaptw).features;
    const main = towns.filter((f) => !inInset(f.properties.code));
    const pad = 12;
    const pMain = geoMercator().fitExtent([[pad, pad], [w - pad, h - pad]], MAIN_EXTENT);
    groups = [{ features: main, path: geoPath(pMain) }];
    const countyMesh = mesh(topo, topo.objects.county, (a, b) => a !== b);
    outlines.push({ geom: countyMesh, path: geoPath(pMain) });

    // insets for 連江縣 / 金門縣, stacked in the top-left corner
    const bw = Math.min(w * 0.26, 140);
    const bh = Math.min(h * 0.16, 110);
    Object.keys(INSETS).forEach((cc, i) => {
      const fs = towns.filter((f) => f.properties.code.startsWith(cc) && inInset(f.properties.code));
      const box = [[pad, pad + i * (bh + 8)], [pad + bw, pad + i * (bh + 8) + bh]];
      const inner = [[box[0][0] + 6, box[0][1] + 6], [box[1][0] - 6, box[1][1] - 16]];
      if (PANEL_COUNTIES[cc] === null && fs.length > 1) {
        // 連江縣's islands are tiny and far apart: one small cell per township (2 × 2), each fitted
        // on its own, so every township is big enough to see and tap
        const cols = 2, rows = Math.ceil(fs.length / cols), gap = 4;
        const cw = (inner[1][0] - inner[0][0] - gap * (cols - 1)) / cols;
        const ch = (inner[1][1] - inner[0][1] - gap * (rows - 1)) / rows;
        [...fs].sort((a, b) => a.properties.code.localeCompare(b.properties.code)).forEach((f, k) => {
          const x = inner[0][0] + (k % cols) * (cw + gap), y = inner[0][1] + Math.floor(k / cols) * (ch + gap);
          groups.push({ features: [f], path: geoPath(geoMercator().fitExtent([[x + 2, y + 2], [x + cw - 2, y + ch - 2]], f)) });
        });
      } else {
        groups.push({ features: fs, path: geoPath(geoMercator().fitExtent(inner, { type: 'FeatureCollection', features: fs })) });
      }
      // the whole dashed box is a tap target for the county
      gInsetFrames.append('rect').attr('class', 'inset-frame hit').attr('x', box[0][0]).attr('y', box[0][1]).attr('width', bw).attr('height', bh).attr('rx', 6)
        .on('click', (ev) => { ev.stopPropagation(); navigate(urlOf(cc)); })
        .append('title').text(`查看${INSETS[cc]}`);
      gInsetFrames.append('text').attr('class', 'label').attr('x', box[0][0] + bw / 2).attr('y', box[1][1] - 4).style('font-size', '11px').text(INSETS[cc]);
    });

    // county labels at the centroid of their largest town group (main island only)
    const counties = feature(topo, topo.objects.county).features.filter((f) => !INSETS[f.properties.code]);
    const pth = geoPath(pMain);
    labels = counties.map((f) => ({ text: f.properties.name.replace(/[市縣]$/, ''), xy: pth.centroid(mainPart(f)), area: pth.area(f), minK: 0 }));
  } else if (comparing()) {
    // several towns / partial counties side by side: every involved county's villages on one projection
    const towns = shownTowns();
    const shownT = (g) => g && towns.has(g.properties.code);
    const vills = [];
    const topos = involvedCounties().map((cc) => cache[cc].geo.topo);
    for (const topo of topos) for (const f of feature(topo, topo.objects.pdmaptw).features) if (towns.has(townOf(f.properties.code))) vills.push(f);
    const pad = 16;
    const proj = geoMercator().fitExtent(ringExtent(w, h), fitShape(vills));
    const path = geoPath(proj);
    groups = [{ features: vills, path }];
    for (const topo of topos) {
      const tg = topo.objects.town;
      outlines.push({ geom: mesh(topo, tg, (a, b) => shownT(a) || shownT(b)), path });
      // whole units: the primary county / town solid, added groups dashed (county level: partial counties)
      const own = tg.geometries.filter((g) => shownT(g) && (state.town ? g.properties.code === state.town : ccOf(g.properties.code) === state.county));
      const added = tg.geometries.filter((g) => shownT(g) && !own.includes(g));
      if (own.length) outlines.push({ geom: merge(topo, own), path, cls: 'unit' });
      if (added.length && !state.town) outlines.push({ geom: merge(topo, added), path, cls: 'unit partial' });
      if (added.length && state.town) outlines.push({ geom: merge(topo, added), path, cls: 'unit' });
      if (!state.town) {
        for (const f of feature(topo, tg).features.filter((f) => towns.has(f.properties.code))) {
          labels.push({ text: f.properties.name.slice(3), xy: path.centroid(mainPart(f)), area: path.area(f), minK: 0 });
        }
      }
    }
    if (state.town) {
      labels = vills
        .filter((f) => dataOf(f.properties.code))
        .map((f) => ({ text: dataOf(f.properties.code).n, xy: path.centroid(mainPart(f)), area: path.area(f), minK: 0 }));
    }
    store.cmpView = { proj };
  } else if (state.town) {
    const { topo } = cache[state.county].geo;
    const vills = feature(topo, topo.objects.pdmaptw).features.filter((f) => townOf(f.properties.code) === state.town);
    const pad = 16;
    const proj = geoMercator().fitExtent(ringExtent(w, h), fitShape(vills));
    const path = geoPath(proj);
    store.cmpView = { proj };
    groups = [{ features: vills, path }];
    const townF = feature(topo, topo.objects.town).features.filter((f) => f.properties.code === state.town);
    outlines.push({ geom: { type: 'FeatureCollection', features: townF }, path });
    const data = cache[state.county].data;
    labels = vills
      .filter((f) => data[f.properties.code])
      .map((f) => ({ text: data[f.properties.code].n, xy: path.centroid(mainPart(f)), area: path.area(f), minK: 0 }));
  } else if (state.county in PANEL_COUNTIES) {
    // small multiples: each panel (a town, or a group of towns) fitted into its own cell, name on top
    const { topo } = cache[state.county].geo;
    const vills = feature(topo, topo.objects.pdmaptw).features;
    const towns = feature(topo, topo.objects.town).features.sort((a, b) => a.properties.code.localeCompare(b.properties.code));
    const panels = PANEL_COUNTIES[state.county] ?? towns.map((t) => ({ name: t.properties.name.slice(3), towns: [t.properties.code] }));
    // island counties have no land neighbours, so no +/- ring: use the whole map but the tools column
    const [[x0, y0], [x1, y1]] = [[12, 12], [w - TOOLS, h - 12]];
    // rows: a wide panel fills a row (and gets more height); other panels go two to a row
    const rowsOf = [];
    for (const p of panels) {
      const last = rowsOf.at(-1);
      if (!p.wide && last && !last.wide && last.items.length < 2) last.items.push(p);
      else rowsOf.push({ wide: !!p.wide, items: [p] });
    }
    const GAP = 10, HEAD = 22;
    const weight = (r) => (r.wide ? 1.6 : 1);
    const unitH = (y1 - y0 - GAP * (rowsOf.length - 1)) / rowsOf.reduce((t, r) => t + weight(r), 0);
    groups = [];
    let cy = y0;
    rowsOf.forEach((row) => {
      const ch = unitH * weight(row);
      const cols = row.wide ? 1 : 2;
      const cw = (x1 - x0 - GAP * (cols - 1)) / cols;
      row.items.forEach((pan, k) => {
        const cx = x0 + k * (cw + GAP);
        const inPanel = (code) => pan.towns.includes(townOf(code));
        const fs = vills.filter((f) => inPanel(f.properties.code));
        // fit to the villages, and clip islets outside the cell
        const proj = geoMercator().fitExtent([[cx + 8, cy + HEAD + 4], [cx + cw - 8, cy + ch - 8]], fitShape(fs)).clipExtent([[cx + 1, cy + HEAD], [cx + cw - 1, cy + ch - 1]]);
        const path = geoPath(proj);
        if (!store.cmpView) store.cmpView = { proj };
        groups.push({ features: fs, path });
        const tg = topo.objects.town;
        const own = (g) => g && pan.towns.includes(g.properties.code);
        outlines.push({ geom: mesh(topo, tg, (a, b) => own(a) || own(b)), path });
        gInsetFrames.append('rect').attr('class', 'inset-frame').attr('x', cx).attr('y', cy).attr('width', cw).attr('height', ch).attr('rx', 8);
        gInsetFrames.append('text').attr('class', 'label panel-title').attr('x', cx + 10).attr('y', cy + 16).text(pan.name);
        if (pan.towns.length > 1) {
          // several towns in one panel: label the towns, as on other county maps
          for (const t of towns.filter((t) => own(t))) labels.push({ text: t.properties.name.slice(3), xy: path.centroid(mainPart(t)), area: path.area(t), minK: 0 });
        } else {
          for (const f of fs) if (dataOf(f.properties.code)) labels.push({ text: dataOf(f.properties.code).n, xy: path.centroid(mainPart(f)), area: path.area(f), minK: 0 });
        }
      });
      cy += ch + GAP;
    });
  } else {
    const { topo } = cache[state.county].geo;
    const vills = feature(topo, topo.objects.pdmaptw).features;
    const towns = feature(topo, topo.objects.town).features;
    const inset = COUNTY_INSETS[state.county];
    const inInsetTown = (code) => inset && code.startsWith(inset.town);
    const mainV = vills.filter((f) => !inInsetTown(f.properties.code));
    const pad = 16;
    const proj = geoMercator().fitExtent(ringExtent(w, h), fitShape(mainV));
    const path = geoPath(proj);
    store.cmpView = { proj };
    groups = [{ features: mainV, path }];
    const mainTowns = towns.filter((f) => !inInsetTown(f.properties.code));
    outlines.push({ geom: mesh(topo, topo.objects.town, (a, b) => a !== b || !inInsetTown(a.properties.code)), path });
    labels = mainTowns.map((f) => ({ text: f.properties.name.replace(/^.{3}/, ''), xy: path.centroid(mainPart(f)), area: path.area(f), minK: 0 }));
    if (inset) {
      const fs = vills.filter((f) => inInsetTown(f.properties.code));
      const bw = Math.min(w * 0.3, 140), bh = Math.min(h * 0.16, 100);
      const box = [[pad, pad], [pad + bw, pad + bh]];
      const p = geoMercator().fitExtent([[box[0][0] + 8, box[0][1] + 8], [box[1][0] - 8, box[1][1] - 18]], { type: 'FeatureCollection', features: fs });
      groups.push({ features: fs, path: geoPath(p) });
      gInsetFrames.append('rect').attr('class', 'inset-frame').attr('x', box[0][0]).attr('y', box[0][1]).attr('width', bw).attr('height', bh).attr('rx', 6);
      gInsetFrames.append('text').attr('class', 'label').attr('x', box[0][0] + bw / 2).attr('y', box[1][1] - 5).style('font-size', '11px').text(inset.label);
    }
  }

  store.currentFeatures = [];
  for (const g of groups) {
    for (const f of g.features) {
      const code = f.properties.code;
      const rec = recOf(code);
      const v = val(rec, metric());
      const c = color(v);
      // codes with letters (…S01 islets, …P01 ports, …R01 rivers) are land outside any village
      if (!/^\d+$/.test(code)) {
        gAreas.append('path').attr('d', g.path(f)).attr('class', 'area off');
        continue;
      }
      gAreas
        .append('path')
        .attr('d', g.path(f))
        .attr('class', `area${c ? '' : ' nodata'}`)
        .attr('fill', c ?? 'url(#nodata)')
        .datum({ code, f, path: g.path })
        .on('click', (ev, d) => {
          ev.stopPropagation();
          // national map: a tap goes straight into that county's village map
          // a tap drills down: national -> county -> town; on a town map it opens the village card
          const cc = d.code.slice(0, 5);
          if (!state.county && store.META.villageCounties.includes(cc)) navigate(urlOf(cc));
          else if (state.county && !state.town) navigate(urlOf(townOf(d.code)));
          else selectArea(d.code);
        })
        .on('pointermove', (ev, d) => {
          if (ev.pointerType !== 'mouse') return;
          showTip(ev, d.code, d.f);
        })
        .on('pointerleave', () => (tooltip.hidden = true));
      store.currentFeatures.push({ code, f, path: g.path });
    }
  }
  svg.attr('data-level', state.town ? 'town' : state.county ? 'county' : 'nation');
  for (const o of outlines) gOutline.append('path').attr('class', `outline-halo ${o.cls ?? ''}`).attr('d', o.path(o.geom));
  for (const o of outlines) gOutline.append('path').attr('class', `outline ${o.cls ?? ''}`).attr('d', o.path(o.geom));

  gLabels
    .selectAll('text')
    .data(labels.filter((l) => Number.isFinite(l.xy[0])))
    .join('text')
    .attr('class', 'label')
    .text((d) => d.text);
  placeLabels();
  drawHighlight();
  drawLegend(color);
  buildCompareButtons();
}

// place labels at the zoomed position; where two collide, keep the larger area's label
export function placeLabels() {
  const placed = [];
  const nodes = gLabels.selectAll('text').nodes().map((n) => ({ n, d: select(n).datum() }));
  nodes.sort((a, b) => (b.d.area ?? 0) - (a.d.area ?? 0));
  for (const { n, d } of nodes) {
    const x = store.transform.applyX(d.xy[0]);
    const y = store.transform.applyY(d.xy[1]) + 4;
    const hw = d.text.length * 6.5 + 2, hh = 8;
    const box = [x - hw, y - hh - 4, x + hw, y + hh - 4];
    const hit = placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
    const show = state.labels && store.transform.k >= d.minK && !hit;
    if (show) placed.push(box);
    select(n).attr('x', x).attr('y', y).attr('display', show ? null : 'none');
  }
}

export function drawHighlight() {
  gHl.selectAll('*').remove();
  if (!state.selected) return;
  const it = store.currentFeatures.find((x) => x.code === state.selected);
  if (it) gHl.append('path').attr('class', 'hl').attr('d', it.path(it.f));
}

export function drawLegend(color) {
  const stops = [];
  for (let i = 0; i <= 10; i++) stops.push(`${color.coldI(i / 10)} ${i * 5}%`);
  for (let i = 0; i <= 10; i++) stops.push(`${color.hotI(i / 10)} ${50 + i * 5}%`);
  const unit = state.county ? '里' : '鄉鎮市區';
  const baseTxt = !state.county ? '全國鄉鎮市區' : base() === 'national' ? '全國各里' : base() === 'compare' ? '比較範圍各里' : base() === 'town' ? `${townNameOf(state.town).slice(3)}各里` : `${store.META.counties[state.county].name}各里`;
  $('legend').innerHTML = `
    <div class="scale">
      <div class="ends">${esc(metricLabel())}・${isAge(metric()) && !ageChange() ? esc(store.META.age.label) : tl.on ? (tl.mode === 'cum' ? '累計' : tl.step === 'year' ? '每年' : '每月') : esc(period().label)}・${esc(baseTxt)}基準</div>
      <div class="ramp" style="background:linear-gradient(90deg, ${stops.join(',')})"></div>
      ${legendTicks(color)}
    </div>
    <div class="nd"><i></i>無資料</div>`;
  $('legend').title = `色階上下限取${baseTxt}（人口 ≥ 200 的${unit}）第 5 與第 95 百分位數中離中間值較遠者，兩邊對稱${color.log ? '（對數色階：以中位數的倍數計）' : ''}`;
}

// the three legend ticks: low end, centre, high end
function legendTicks(color) {
  const m = metric();
  const t = (a, b, c) => `<div class="ticks"><span>${a}</span><span>${b}</span><span>${c}</span></div>`;
  if (isAge(m) && !ageChange()) return t(`較低 ≤${fmtLimit(color.lo)}`, `全國 ${fmtShare(color.center)}`, `≥${fmtLimit(color.hi)} 較高`);
  if (m === 'b') return t(`較少 ≤${fmtLimit(color.lo)}`, `中位數 ${fmtLimit(color.center)}`, `≥${fmtLimit(color.hi)} 較多`);
  if (m === 'br') return t(`較低 ≤${fmtLimit(color.lo)}`, `平均 ${fmtLimit(color.center)}`, `≥${fmtLimit(color.hi)} 較高`);
  return t(`減少 ≤${fmtLimit(color.lo)}`, '0', `≥${fmtLimit(color.hi)} 增加`);
}

export function showTip(ev, code, f) {
  const rec = recOf(code);
  const wrap = $('map-wrap').getBoundingClientRect();
  tooltip.innerHTML = `<b>${esc(fullName(code, f))}</b>${metricLabel()} ${fmtVal(val(rec, metric()))}`;
  tooltip.hidden = false;
  const x = ev.clientX - wrap.left;
  const y = ev.clientY - wrap.top;
  tooltip.style.left = `${Math.min(x + 14, wrap.width - tooltip.offsetWidth - 8)}px`;
  tooltip.style.top = `${Math.max(y - tooltip.offsetHeight - 10, 8)}px`;
}
