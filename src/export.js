// Saving the playback as an animated GIF or an MP4 video, made in the browser.
// Every frame is the map as it is on screen (same view, zoom and colour scale), drawn onto a canvas
// with a title, the year, the legend and the site's address. Between years the colours glide like
// in the playback (values are interpolated, then coloured). The encoders load only when needed.
import { val } from './constants.js';
import { gAreas, svg } from './map.js';
import { recOf } from './records.js';
import { colorFn } from './scale.js';
import { openSheet } from './sheet.js';
import { $, esc, metric, metricLabel, state, store, tl } from './state.js';
import { frameLabel, tlFrames } from './timeline.js';
import { recolor, tlStop } from './playback.js';

const SITE_TEXT = ['yyc1217.github.io/taiwan-population-heatmap', '資料：內政部戶政司 ・ 授權：CC BY 4.0'];
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// timing of the animation: glide steps between frames, how long each frame holds
function timing(format) {
  const year = tl.step === 'year';
  return format === 'gif'
    ? { glide: year ? 5 : 0, glideMs: 70, holdMs: year ? 1000 : 150, lastMs: 2500 }
    : { glide: year ? 15 : 4, glideMs: 1000 / 30, holdMs: year ? 1000 : 120, lastMs: 2500 };
}

let mp4Ok = null; // can this browser encode H.264 into MP4? (checked once)
async function canMp4() {
  if (mp4Ok != null) return mp4Ok;
  try {
    if (!('VideoEncoder' in window)) return (mp4Ok = false);
    const { canEncodeVideo } = await import('mediabunny');
    const [w, h] = canvasSize(2);
    mp4Ok = await canEncodeVideo('avc', { width: w, height: h });
  } catch {
    mp4Ok = false;
  }
  return mp4Ok;
}

const HEAD = 62, LEGEND = 58, FOOT = 42;
function canvasSize(scale) {
  const vb = svg.node().viewBox.baseVal;
  const even = (v) => Math.round(v / 2) * 2;
  return [even(vb.width * scale), even((vb.height + HEAD + LEGEND + FOOT) * scale)];
}

// the page's map styles, with CSS variables resolved, so the SVG renders the same as an image
function mapStyles() {
  const cs = getComputedStyle(document.documentElement);
  const rules = [];
  for (const sheet of document.styleSheets) {
    let list;
    try { list = sheet.cssRules; } catch { continue; }
    for (const r of list) if (r.selectorText?.includes('#map')) rules.push(r.cssText);
  }
  const font = cs.getPropertyValue('--font');
  return `#map { font-family: ${font}; }\n${rules.join('\n')}`.replace(/var\((--[\w-]+)\)/g, (_, v) => cs.getPropertyValue(v).trim());
}

async function svgImage(styles) {
  const node = svg.node();
  const vb = node.viewBox.baseVal;
  const clone = node.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', vb.width);
  clone.setAttribute('height', vb.height);
  const st = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  st.textContent = styles;
  clone.insertBefore(st, clone.firstChild);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// one picture: title, map, year, legend, address
function compose(ctx, scale, img, info, label) {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  const font = v('--font');
  const W = ctx.canvas.width / scale, mapH = img.height;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = v('--bg');
  ctx.fillRect(0, 0, W, ctx.canvas.height / scale);
  // title
  ctx.fillStyle = v('--text');
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 20px ${font}`;
  ctx.fillText(info.place, 16, 30, W - 32);
  ctx.fillStyle = v('--text-2');
  ctx.font = `500 13px ${font}`;
  ctx.fillText(info.ends, 16, 52, W - 32);
  // map
  ctx.fillStyle = v('--surface');
  ctx.fillRect(0, HEAD, W, mapH);
  ctx.drawImage(img, 0, HEAD, img.width, mapH);
  // year, as on screen
  ctx.font = `700 26px ${font}`;
  const w1 = ctx.measureText(label[0]).width;
  ctx.font = `500 12px ${font}`;
  const bw = Math.max(w1, ctx.measureText(label[1]).width) + 28;
  const by = HEAD + mapH - 74;
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  roundRect(ctx, 12, by, bw, 62, 10);
  ctx.fill();
  ctx.fillStyle = v('--text');
  ctx.font = `700 26px ${font}`;
  ctx.fillText(label[0], 26, by + 32);
  ctx.fillStyle = v('--text-2');
  ctx.font = `500 12px ${font}`;
  ctx.fillText(label[1], 26, by + 51);
  // legend
  const ly = HEAD + mapH + 12;
  const grad = ctx.createLinearGradient(16, 0, W - 16, 0);
  for (let i = 0; i <= 10; i++) grad.addColorStop(i / 20, info.color.coldI(i / 10));
  for (let i = 0; i <= 10; i++) grad.addColorStop(0.5 + i / 20, info.color.hotI(i / 10));
  ctx.fillStyle = grad;
  roundRect(ctx, 16, ly, W - 32, 12, 6);
  ctx.fill();
  ctx.fillStyle = v('--text-2');
  ctx.font = `500 12px ${font}`;
  const [a, b, c] = info.ticks;
  ctx.textAlign = 'left'; ctx.fillText(a, 16, ly + 32);
  ctx.textAlign = 'center'; ctx.fillText(b, W / 2, ly + 32);
  ctx.textAlign = 'right'; ctx.fillText(c, W - 16, ly + 32);
  // address
  ctx.textAlign = 'left';
  ctx.fillStyle = v('--text-2');
  ctx.font = `500 11px ${font}`;
  ctx.fillText(SITE_TEXT[0], 16, HEAD + mapH + LEGEND + 14, W - 32);
  ctx.fillText(SITE_TEXT[1], 16, HEAD + mapH + LEGEND + 30, W - 32);
}

// every picture of the animation as [values to paint, frame label, duration in ms]
function plan(format) {
  const frames = tlFrames();
  const m = metric();
  const nodes = gAreas.selectAll('path.area').nodes().filter((n) => n.__data__);
  const vals = [], pops = [];
  frames.forEach((_, i) => {
    tl.frame = i;
    const recs = nodes.map((n) => recOf(n.__data__.code));
    vals.push(recs.map((r) => val(r, m)));
    pops.push(recs.map((r) => r?.[0]));
  });
  const t = timing(format);
  const shots = [];
  frames.forEach((f, i) => {
    const label = frameLabel(f);
    if (i && t.glide) {
      for (let k = 1; k < t.glide; k++) {
        const e = ease(k / t.glide);
        shots.push([vals[i].map((v, j) => {
          const a = vals[i - 1][j];
          return v == null || a == null ? v : a + (v - a) * e;
        }), label, t.glideMs, pops[i]]);
      }
    }
    shots.push([vals[i], label, i === frames.length - 1 ? t.lastMs : t.holdMs, pops[i]]);
  });
  return { nodes, shots };
}

function paint(nodes, values, color, pops) {
  nodes.forEach((n, j) => {
    const c = color(values[j], pops?.[j]);
    n.setAttribute('fill', c ?? 'url(#nodata)');
    n.classList.toggle('nodata', !c);
  });
}

async function render(format, progress) {
  const scale = format === 'gif' ? 1 : 2;
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = canvasSize(scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: format === 'gif' });
  const color = colorFn();
  const info = {
    color,
    place: $('crumbs').textContent.replace(/›/g, ' › ').replace(/\s+/g, ' ').trim(),
    ends: $('legend').querySelector('.ends')?.textContent ?? '',
    ticks: [...$('legend').querySelectorAll('.ticks span')].map((s) => s.textContent),
  };
  const styles = mapStyles();
  const { nodes, shots } = plan(format);
  const draw = async (k) => {
    paint(nodes, shots[k][0], color, shots[k][3]);
    compose(ctx, scale, await svgImage(styles), info, shots[k][1]);
    progress((k + 1) / shots.length);
  };

  if (format === 'gif') {
    const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
    // one palette for the whole animation, from the first and last pictures
    const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    await draw(0);
    const p0 = pixels();
    await draw(shots.length - 1);
    const p1 = pixels();
    const both = new Uint8ClampedArray(p0.length + p1.length);
    both.set(p0);
    both.set(p1, p0.length);
    const palette = quantize(both, 256);
    const gif = GIFEncoder();
    for (let k = 0; k < shots.length; k++) {
      await draw(k);
      gif.writeFrame(applyPalette(pixels(), palette), canvas.width, canvas.height, { palette: k ? undefined : palette, delay: shots[k][2], repeat: 0 });
    }
    gif.finish();
    return new Blob([gif.bytes()], { type: 'image/gif' });
  }

  const { Output, Mp4OutputFormat, BufferTarget, CanvasSource, QUALITY_HIGH } = await import('mediabunny');
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec: 'avc', bitrate: QUALITY_HIGH, keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: 30 });
  await output.start();
  let t = 0;
  for (let k = 0; k < shots.length; k++) {
    await draw(k);
    const d = shots[k][2] / 1000;
    await source.add(t, d);
    t += d;
  }
  await output.finalize();
  return new Blob([output.target.buffer], { type: 'video/mp4' });
}

const fmtSize = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} KB`);

function fileName(ext) {
  const year = (f) => frameLabel(f)[0].match(/\d+/)[0];
  const place = $('crumbs').textContent.split('›').map((x) => x.trim()).filter(Boolean).slice(1).join('') || '全國';
  return `台灣人口熱圖_${place}_${metricLabel()}_${year(tlFrames()[0])}-${year(tlFrames().at(-1))}年.${ext}`.replace(/[\s/\\:*?"<>|]+/g, '');
}

export async function openExport() {
  if (tl.playing) tlStop();
  const n = tlFrames().length;
  const span = `${frameLabel(tlFrames()[0])[0]}–${frameLabel(tlFrames().at(-1))[0]}`;
  const unit = tl.step === 'year' ? '以年為單位' : '以月為單位';
  openSheet(`<h2>下載動畫</h2>
    <div class="sub">${esc(metricLabel())}・${tl.mode === 'cum' ? '累計' : '當期'}・${unit}（${esc(span)}，共 ${n} 格）</div>
    <div id="dl-choose">
    <p class="hint">會依目前畫面的範圍與縮放製作，並附上標題、年份、圖例與網站網址。</p>
    <div class="dl-opts" role="radiogroup" aria-label="格式">
      <label><input type="radio" name="dl-fmt" value="gif" checked><span><b>GIF 動畫</b>在 LINE、簡報、網頁裡會自動循環播放。顏色最多 256 色，檔案較大。</span></label>
      <label><input type="radio" name="dl-fmt" value="mp4" id="dl-mp4"><span><b>MP4 影片</b>適合 Instagram、Threads、Facebook、YouTube，畫質較好、檔案較小。<em id="dl-mp4-note"></em></span></label>
    </div>
    ${tl.step === 'month' ? '<p class="hint">以月為單位有一百多格，製作要比較久（MP4 在手機上可能要半分鐘以上）。</p>' : ''}
    <button class="pill-play" id="dl-go" type="button">開始製作</button>
    </div>
    <div class="dl-progress" id="dl-progress" hidden><span id="dl-what"></span><div class="dl-track"><i id="dl-bar"></i></div><span id="dl-pct">0%</span></div>
    <div id="dl-result"></div>`);
  canMp4().then((ok) => {
    if (ok || !$('dl-mp4')) return;
    $('dl-mp4').disabled = true;
    $('dl-mp4-note').textContent = '（這個瀏覽器不支援製作 MP4，請改用 GIF 或其他瀏覽器）';
  });
  $('dl-go').addEventListener('click', async () => {
    const format = document.querySelector('input[name="dl-fmt"]:checked').value;
    const frame = tl.frame;
    // while making (and after), only the progress and the result show; the choice comes back on request
    $('dl-choose').hidden = true;
    $('dl-what').textContent = `正在製作 ${format.toUpperCase()}…`;
    $('dl-bar').style.width = '0';
    $('dl-pct').textContent = '0%';
    $('dl-progress').hidden = false;
    $('dl-result').innerHTML = '';
    let blob;
    try {
      blob = await render(format, (p) => {
        $('dl-bar').style.width = `${Math.round(p * 100)}%`;
        $('dl-pct').textContent = `${Math.round(p * 100)}%`;
      });
    } catch (e) {
      $('dl-result').innerHTML = `<p class="hint">製作失敗：${esc(e.message)}</p>`;
      $('dl-choose').hidden = false;
      return;
    } finally {
      tl.frame = frame;
      recolor(); // back to the frame on screen
      $('dl-progress').hidden = true;
    }
    showResult(blob, fileName(format));
  });
}

// saving needs a fresh tap (the making took too long to count as one), so offer buttons
function showResult(blob, name) {
  const url = URL.createObjectURL(blob);
  const file = new File([blob], name, { type: blob.type });
  const canShare = navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches;
  const media = blob.type === 'image/gif'
    ? `<img src="${url}" alt="動畫預覽">`
    : `<video src="${url}" autoplay muted loop playsinline></video>`;
  // buttons first, so they are in view without scrolling past the preview
  $('dl-result').innerHTML = `<div class="dl-actions">
      <a class="pill-play" id="dl-save" href="${url}" download="${esc(name)}">儲存檔案（${fmtSize(blob.size)}）</a>
      ${canShare ? '<button class="pill-cmp" id="dl-share" type="button">分享…</button>' : ''}
      <button class="dl-again" id="dl-again" type="button">改用其他格式</button>
    </div>
    <div class="dl-preview">${media}</div>`;
  $('dl-again').addEventListener('click', () => {
    $('dl-result').innerHTML = '';
    $('dl-choose').hidden = false;
  });
  $('dl-share')?.addEventListener('click', () => navigator.share({ files: [file], title: name }).catch(() => {}));
}
