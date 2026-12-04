// Playing the year / month animation.
import { rerender, syncControls } from './app.js';
import { buildCompareButtons, openCompare } from './compare.js';
import { val, yearlyKind } from './constants.js';
import { draw, drawLegend, gAreas } from './map.js';
import { recOf } from './records.js';
import { colorFn } from './scale.js';
import { openList, selectArea } from './sheet.js';
import { $, metric, state, tl } from './state.js';
import { curFrame, ensureTimeline, frameLabel, tlFrames } from './timeline.js';
import { writeUrl } from './url.js';

// keep the info card above the playback controls and legend while playing
export function placeSheet() {
  const h = tl.on ? $('timeline').offsetHeight + $('legend').offsetHeight : 0;
  document.documentElement.style.setProperty('--sheet-bottom', `${h}px`);
}

export function updateFrameUI() {
  placeSheet();
  if (!tl.on) return;
  writeUrl();
  const frames = tlFrames();
  const [main, sub] = frameLabel(curFrame());
  $('frame-main').textContent = main;
  $('frame-sub').textContent = sub;
  $('tl-slider').max = String(frames.length - 1);
  $('tl-slider').value = String(tl.frame);
  $('tl-slider').setAttribute('aria-valuetext', `${main} ${sub}`);
  $('tl-toggle').textContent = tl.playing ? '❚❚' : '▶';
  $('tl-toggle').setAttribute('aria-label', tl.playing ? '暫停' : '播放');
}

// colours glide between frames while playing: values (not colours) are interpolated, so a change
// from blue to red passes through the white centre like the legend does. Yearly frames glide during
// their first 45 % and then hold; monthly frames are short, so they glide through 90 % of the frame
// for a continuous flow. At most 30 updates a second on touch devices, never with reduced motion. The map shows in-between values only while gliding; cards always show the frame.
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const coarse = matchMedia('(pointer: coarse)');
let glide = 0; // requestAnimationFrame id
let finish = () => {}; // jump a glide to its end

function stopGlide() {
  cancelAnimationFrame(glide);
  finish();
  finish = () => {};
}
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

function setFill(el, c) {
  el.setAttribute('fill', c ?? 'url(#nodata)');
  el.classList.toggle('nodata', !c);
}

// repaint fills only (no geometry) for a new frame; animate: glide from the previous frame
export function recolor(animate = false) {
  stopGlide();
  const color = colorFn();
  const m = metric();
  const key = `${m}|${color.lo}|${color.hi}|${color.center}`; // values are only comparable on one scale
  const ms = frameMs() * (tl.step === 'month' ? 0.9 : 0.45);
  const smooth = animate && !reduceMotion.matches;
  const moving = [];
  gAreas.selectAll('path.area').each(function (d) {
    if (!d) return; // non-village land
    const rec = recOf(d.code);
    const v = val(rec, m), pop = rec?.[0];
    const prev = this.__v;
    this.__v = { key, v };
    const c = color(v, pop);
    if (smooth && c && prev?.key === key && prev.v != null && prev.v !== v) {
      moving.push([this, prev.v, v, pop]);
      this.classList.remove('nodata');
    }
    else setFill(this, c);
  });
  if (moving.length) {
    const t0 = performance.now(), gap = coarse.matches ? 33 : 0;
    let last = 0;
    const step = (now) => {
      const t = Math.min((now - t0) / ms, 1);
      if (t < 1 && now - last < gap) { glide = requestAnimationFrame(step); return; }
      last = now;
      const e = ease(t);
      for (const [el, a, b, pop] of moving) el.setAttribute('fill', color(a + (b - a) * e, pop));
      if (t < 1) glide = requestAnimationFrame(step);
      else finish = () => {};
    };
    glide = requestAnimationFrame(step);
    finish = () => { for (const [el, , b, pop] of moving) el.setAttribute('fill', color(b, pop)); };
  }
  drawLegend(color);
  updateFrameUI();
  if (!$('sheet').hidden) {
    if (state.selected) selectArea(state.selected, true);
    else if ($('sheet-body').querySelector('.rank')) openList(true);
    else if ($('sheet-body').querySelector('.cmp-table')) openCompare(true);
  }
}

export const frameMs = () => (tl.step === 'year' ? 1200 : 300) / tl.speed;

export function tlStop() {
  const was = tl.playing;
  tl.playing = false;
  clearTimeout(tl.timer);
  stopGlide(); // land on the frame's own colours
  updateFrameUI();
  if (was) buildCompareButtons();
}

export function tlTick() {
  if (!tl.playing) return;
  if (tl.frame >= tlFrames().length - 1) return tlStop();
  tl.frame++;
  recolor(true);
  tl.timer = setTimeout(tlTick, frameMs());
}

export function tlPlay() {
  if (tl.frame >= tlFrames().length - 1) tl.frame = 0;
  tl.playing = true;
  buildCompareButtons();
  recolor();
  tl.timer = setTimeout(tlTick, frameMs());
}

export async function tlOpen() {
  $('loading').hidden = false;
  try {
    await ensureTimeline();
  } catch (e) {
    $('loading').textContent = `載入失敗：${e.message}`;
    return;
  }
  $('loading').hidden = true;
  tl.on = true;
  tl.frame = 0;
  if (yearlyKind(state.kind) || metric() === 'gf') tl.step = 'year'; // yearly data: age, households, women
  syncControls();
  draw();
  tlPlay();
}

export function tlClose() {
  tl.on = false;
  tlStop();
  $('frame-label').hidden = true;
  placeSheet();
  rerender();
}
