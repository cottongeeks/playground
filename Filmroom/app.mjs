import { calibrate, defaults } from './engine/calibrate.mjs';
import { canvas, startLab } from './engine/lab.mjs';

const $ = selector => document.querySelector(selector);
const frame = $('#frame'), strip = $('#strip'), stage = $('#stage');
const save = $('#save'), proof = $('#proof img'), download = $('#download-jpg');
const sizes = el => `${el.width} × ${el.height}`;
const pct = n => `${Math.round(100 * n)}%`;
const multiplier = n => `${n.toFixed(2)}×`;
const ev = n => `${n > 0 ? '+' : ''}${n.toFixed(2)} EV`;
const signed = n => `${n > 0 ? '+' : ''}${Math.round(100 * n)}`;
const order = ['kodak_gold_200', 'kodak_portra_400', 'fujifilm_pro_400h', 'kodak_ektar_100',
  'kodak_vision3_500t', 'hp5_plus', 'kodak_kodachrome_64'];
const stack = [], future = [];
let pack, develop, film, look = structuredClone(defaults), family = '';
let source, preview, draft, rendered, revision = 0, loading = 0, timer, notification;
let showing = 0, spotIndex = 0;
const spot = $('#spot'), newSpot = { x: 0.5, y: 0.5, r: 0.15, ev: 0.5 };
let zoom = 1, panX = 0, panY = 0;

function notice(text, permanent = false) {
  clearTimeout(notification);
  $('#notice').textContent = text;
  $('#notice').hidden = false;
  if (!permanent) notification = setTimeout(() => $('#notice').hidden = true, 4500);
}

function resize(image, maxEdge) {
  const ratio = Math.min(1, maxEdge / Math.max(image.width, image.height), Math.sqrt(24e6 / (image.width * image.height)));
  const out = canvas(Math.max(1, Math.floor(image.width * ratio)), Math.max(1, Math.floor(image.height * ratio)));
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, out.width, out.height);
  return out;
}

function draw(dest, src) {
  dest.width = src.width;
  dest.height = src.height;
  dest.getContext('2d').drawImage(src, 0, 0);
}

function histogram(image) {
  const graph = $('#hist'), ctx = graph.getContext('2d');
  const sample = resize(image, 600);
  const pixels = sample.getContext('2d').getImageData(0, 0, sample.width, sample.height).data;
  const channels = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let i = 0; i < pixels.length; i += 4) {
    channels[0][pixels[i]]++;
    channels[1][pixels[i + 1]]++;
    channels[2][pixels[i + 2]]++;
  }
  const peak = Math.max(...channels.map(bins => Math.max(...bins.slice(1, 255))), 1);
  ctx.clearRect(0, 0, graph.width, graph.height);
  ctx.globalCompositeOperation = 'screen';
  channels.forEach((bins, c) => {
    ctx.fillStyle = ['#ed5550b0', '#52d1879e', '#508bffbd'][c];
    ctx.beginPath();
    ctx.moveTo(0, graph.height);
    bins.forEach((count, i) => {
      const smooth = (2 * count + (bins[i - 1] || 0) + (bins[i + 1] || 0)) / 4;
      ctx.lineTo(i * graph.width / 255, graph.height * (1 - 0.98 * (smooth / peak) ** 0.65));
    });
    ctx.lineTo(graph.width, graph.height);
    ctx.fill();
  });
}

function updatePreview() {
  if (!source) return;
  const id = ++revision;
  const stock = film, photo = source;
  const superseded = () => id !== revision;
  rendered = null;
  clearTimeout(timer);
  const params = calibrate(pack, film, look);
  frame.setAttribute('aria-busy', 'true');
  async function paint(input, priority) {
    // During a drag, show completed drafts in order. Skip stale requests
    // still in the queue and only accept a final render for the latest edit.
    const cancelled = () => id < showing || photo !== source || stock !== film || (priority && superseded());
    try {
      const result = await develop(input, params, { priority, cancelled, superseded });
      if (!result || cancelled() || rendered) return;
      showing = id;
      draw($('#after'), result);
      histogram(result);
      if (input === preview && !superseded()) {
        rendered = result;
        frame.setAttribute('aria-busy', 'false');
      }
    } catch (err) {
      if (!cancelled()) {
        frame.setAttribute('aria-busy', 'false');
        notice(err.message);
      }
    }
  }
  if (develop.backend === 'webgpu') {
    paint(preview, 0);
  } else {
    paint(draft, 0);
    if (draft !== preview) timer = setTimeout(() => paint(preview, 1), 160);
  }
}

async function openPhoto(file) {
  const id = ++loading;
  const image = new Image();
  const url = file ? URL.createObjectURL(file) : 'coast.jpg';
  try {
    image.src = url;
    await image.decode();
    if (loading !== id) return;
    const full = resize(image, 8192);
    if (full.width !== image.width || full.height !== image.height) notice(`Resized to ${sizes(full)} to fit the browser’s memory.`);
    source = full;
    const edge = Math.max(full.width, full.height);
    preview = edge > 1600 ? resize(full, 1600) : full;
    draft = edge > 420 ? resize(preview, 420) : preview;
    $('#name').textContent = file?.name || 'Pacific Coast.jpg';
    $('#size').textContent = sizes(source);
    draw($('#before'), preview);
    draw($('#after'), preview);
    setZoom(1);
    compare(false);
    stack.length = future.length = 0;
    look = structuredClone(defaults);
    updateControls();
    updatePreview();
    $('#export').disabled = false;
    thumbnails(resize(preview, 210));
  } catch (err) {
    console.error(err);
    notice('Could not open this image. Try a JPEG, PNG or WebP photo.');
  } finally {
    if (file) URL.revokeObjectURL(url);
  }
}

function makeStrip() {
  const first = order.map(id => pack.films.find(f => f.id === id));
  for (const stock of new Set([...first, ...pack.films])) {
    const tile = document.createElement('button');
    tile.className = 'tile';
    tile.dataset.id = stock.id;
    tile.dataset.family = stock.family;
    tile.title = `${stock.name} · ${stock.note}`;
    tile.innerHTML = '<span><canvas></canvas><svg><use href="#check"/></svg></span><b></b>';
    tile.querySelector('b').textContent = stock.name;
    tile.onclick = () => {
      if (film === stock) return;
      remember();
      film = stock;
      Object.assign(look, { paper: '', filter: '', cross: false });
      updateControls();
      updatePreview();
    };
    strip.append(tile);
  }
}

function thumbnails(input) {
  const original = source;
  const cancelled = () => source !== original;
  for (const tile of strip.children) {
    const dest = tile.querySelector('canvas');
    draw(dest, input);
    const stock = pack.films.find(f => f.id === tile.dataset.id);
    develop(input, calibrate(pack, stock), { priority: tile.hidden ? 3 : 2, cancelled })
      .then(result => { if (result) draw(dest, result); }).catch(err => notice(err.message));
  }
}

function arrows() {
  $('#previous').disabled = strip.scrollLeft < 2;
  $('#next').disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 2;
}

function filterStocks(value) {
  family = value;
  for (const button of document.querySelectorAll('nav button')) button.setAttribute('aria-pressed', button.dataset.family === family);
  for (const tile of strip.children) tile.hidden = family && tile.dataset.family !== family;
  strip.scrollLeft = 0;
  arrows();
}

for (const button of document.querySelectorAll('nav button')) button.onclick = () => filterStocks(button.dataset.family);
$('#previous').onclick = () => strip.scrollBy({ left: -strip.clientWidth, behavior: 'smooth' });
$('#next').onclick = () => strip.scrollBy({ left: strip.clientWidth, behavior: 'smooth' });
strip.onscroll = arrows;
new ResizeObserver(arrows).observe(strip);

function displayFilm() {
  const fuji = film.id.startsWith('fujifilm');
  const ilford = /^(fp4|hp5|delta)/.test(film.id);
  const maker = fuji ? 'Fujifilm' : ilford ? 'Ilford' : 'Kodak';
  $('#maker').textContent = maker;
  $('h1').textContent = $('#result-name').textContent = film.name;
  $('#type').textContent = `${film.family.replace('Colour', 'Color').replace('Black and white', 'Black & white')}  ·  ISO ${film.iso}`;
  const roll = $('.roll');
  roll.style.setProperty('--label', film.mono ? '#e8e6e2' : fuji ? '#99dcac' : film.slide ? '#f4dfb1' : '#ffc526');
  roll.style.setProperty('--band', film.mono ? '#262626' : fuji ? '#006548' : film.name.startsWith('Portra') ? '#8c1846' : film.family === 'Cinema' ? '#25435f' : '#cf251a');
  $('.can b').textContent = maker;
  $('.can em').textContent = film.name.split(' ')[0];
  $('.can strong').textContent = film.iso;
  for (const tile of strip.children) tile.setAttribute('aria-pressed', tile.dataset.id === film.id);
}

const controls = [
  ['basic', 'intensity', 'Intensity', 0, 1, pct],
  ['basic', 'exposure', 'Exposure', -3, 3, ev],
  ['basic', 'contrast', 'Contrast', 0.5, 1.5, v => signed(v - 1)],
  ['basic', 'warmth', 'Warmth', -1, 1, signed],
  ['basic', 'grain', 'Grain', 0, 2.5, multiplier],
  ['basic', 'fade', 'Fade', 0, 1, pct],
  ['basic', 'halation', 'Halation', 0, 4, multiplier],
  ['process', 'format', 'Film format', [[24, 'Half frame'], [36, '35 mm'], [69, '6 × 7']]],
  ['process', 'light', 'Scene light', [[0, 'As balanced'], [1, 'Daylight'], [2, 'Shade'], [3, 'Tungsten']]],
  ['process', 'filter', 'Lens filter', []],
  ['process', 'cross', 'Cross-process', null],
  ['process', 'tint', 'Tint', -1, 1, signed],
  ['process', 'diffuse', 'Diffusion', 0, 1, pct],
  ['process', 'meter', 'Film exposure', -2, 2, ev],
  ['process', 'push', 'Push / pull', -1, 2, ev],
  ['process', 'colour', 'Color depth', 0, 2, pct],
  ['print', 'paper', 'Print paper', []],
  ['print', 'split', 'Split grade', -1, 1, signed],
  ['print', 'bright', 'Brightness', -1.5, 1.5, ev],
  ['print', 'bleach', 'Bleach bypass', 0, 1, pct],
  ['print', 'tone', 'Silver tone', -1, 1, signed],
  ['print', 'edges', 'Edges', -2, 2, ev],
  ['spot-sliders', 'ev', 'Spot exposure', -2, 2, ev],
  ['spot-sliders', 'r', 'Radius', 0.03, 0.5, pct],
];

function fillSelect(key, entries) {
  $(`#${key}`).replaceChildren(...entries.map(([v, text]) => new Option(text, v)));
}

function availability() {
  const slide = film.slide && !look.cross;
  for (const [key, show] of Object.entries({
    cross: film.slide && film.id !== 'kodak_kodachrome_64', meter: !slide,
    colour: !film.mono, paper: !slide, split: look.paper === 'mgsplit', tone: film.mono, bleach: !film.mono,
  })) $(`#${key}`).closest('label').hidden = !show;
}

function makeControls() {
  for (const [group, key, title, min, max, format] of controls) {
    const local = group === 'spot-sliders';
    const initial = (local ? newSpot : defaults)[key];
    const label = document.createElement('label');
    if (format) {
      label.className = 'slider';
      label.innerHTML = `<span class="row">${title}<output for="${key}"></output></span><input id="${key}" type="range" min="${min}" max="${max}" step="0.01" aria-label="${title}">`;
    } else {
      label.className = 'row';
      label.innerHTML = `${title}${min ? `<select id="${key}"></select>` : `<input id="${key}" type="checkbox">`}`;
    }
    $(`#${group}`).append(label);
    const input = $(`#${key}`);
    if (Array.isArray(min)) fillSelect(key, min);
    let editing = false;
    input.oninput = () => {
      if (!editing) remember();
      editing = true;
      const target = local ? look.spots[spotIndex] : look;
      target[key] = input.type === 'checkbox' ? input.checked : typeof initial === 'number' ? +input.value : input.value;
      if (format) sliderValue(key, format);
      else availability();
      if (local) showSpot();
      updatePreview();
    };
    input.onchange = () => { editing = false; };
    if (format) input.ondblclick = () => {
      input.value = initial;
      input.oninput();
      input.onchange();
    };
  }
}

function sliderValue(key, format) {
  const input = $(`#${key}`), value = +input.value;
  const pos = n => `${100 * (n - input.min) / (input.max - input.min)}%`;
  const base = +input.min < 0 ? 0 : key === 'contrast' ? 1 : +input.min;
  input.style.setProperty('--from', pos(Math.min(base, value)));
  input.style.setProperty('--to', pos(Math.max(base, value)));
  input.setAttribute('aria-valuetext', format(value));
  input.previousElementSibling.querySelector('output').value = format(value);
}

function updateControls() {
  displayFilm();
  const matching = list => list.filter(item => item.mono === film.mono).map(p => [p.id, p.name]);
  fillSelect('filter', [['', 'None'], ...matching(pack.filters)]);
  const paper = pack.papers.find(p => p.id === film.paper) ?? pack.papers[0];
  fillSelect('paper', [['', paper.name], ...matching(pack.papers).filter(([id]) => id !== paper.id)]);
  spotIndex = Math.min(spotIndex, Math.max(0, look.spots.length - 1));
  fillSelect('spots', look.spots.map((_, i) => [i, `Spot ${i + 1}`]));
  $('#spots').value = spotIndex;
  $('#new-spot').disabled = look.spots.length === 8;
  $('#spot-settings').hidden = !look.spots.length;
  showSpot();
  for (const [group, key, , , , format] of controls) {
    const input = $(`#${key}`);
    if (key === 'cross') input.checked = look[key];
    else if (group === 'spot-sliders') input.value = (look.spots[spotIndex] ?? newSpot)[key];
    else input.value = look[key];
    if (format) sliderValue(key, format);
  }
  availability();
  $('#back').disabled = !stack.length;
  $('#forward').disabled = !future.length;
}

function remember() {
  stack.push({ film, look: structuredClone(look) });
  future.length = 0;
  $('#back').disabled = false;
  $('#forward').disabled = true;
}

function restore(from, to) {
  if (!from.length) return;
  to.push({ film, look });
  ({ film, look } = from.pop());
  if (family && family !== film.family) filterStocks('');
  updateControls();
  $('.tile[aria-pressed=true]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
  updatePreview();
}

$('#back').onclick = () => restore(stack, future);
$('#forward').onclick = () => restore(future, stack);
$('#reset').onclick = () => {
  remember();
  look = structuredClone(defaults);
  updateControls();
  updatePreview();
};
for (const details of document.querySelectorAll('details')) details.ontoggle = () => {
  showSpot();
  if (details.open && $('.panel').scrollHeight > $('.panel').clientHeight) {
    const panel = $('.panel');
    panel.scrollBy({ top: details.getBoundingClientRect().top - panel.getBoundingClientRect().top, behavior: 'smooth' });
  }
};

function showSpot() {
  const current = look.spots[spotIndex];
  spot.hidden = !current || !$('#paper-panel').open;
  if (spot.hidden) return;
  spot.style.left = `${current.x * 100}%`;
  spot.style.top = `${current.y * 100}%`;
  spot.style.width = `${2 * current.r * Math.max(frame.clientWidth, frame.clientHeight)}px`;
}

$('#new-spot').onclick = () => {
  remember();
  compare(false);
  setZoom(1);
  spotIndex = look.spots.push({ ...newSpot }) - 1;
  updateControls();
  updatePreview();
  $('#done').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
};
$('#spots').onchange = e => { spotIndex = +e.target.value; updateControls(); };
$('#remove').onclick = () => {
  remember();
  look.spots.splice(spotIndex, 1);
  updateControls();
  updatePreview();
};
$('#done').onclick = () => { $('#paper-panel').open = false; };

function moveSpot(x, y) {
  const current = look.spots[spotIndex];
  current.x = Math.min(1, Math.max(0, x));
  current.y = Math.min(1, Math.max(0, y));
  showSpot();
  updatePreview();
}
spot.onpointerdown = e => {
  e.stopPropagation();
  spot.setPointerCapture(e.pointerId);
  remember();
  const { x, y } = look.spots[spotIndex];
  spot.onpointermove = move => moveSpot(x + (move.clientX - e.clientX) / frame.clientWidth, y + (move.clientY - e.clientY) / frame.clientHeight);
  spot.onlostpointercapture = () => { spot.onpointermove = null; };
};
spot.onkeydown = e => {
  if (!e.key.startsWith('Arrow')) return;
  e.preventDefault();
  if (!e.repeat) remember();
  const { x, y } = look.spots[spotIndex];
  moveSpot(x + ((e.key === 'ArrowRight') - (e.key === 'ArrowLeft')) * 0.01,
    y + ((e.key === 'ArrowDown') - (e.key === 'ArrowUp')) * 0.01);
};

function layout() {
  if (!preview) return;
  const inset = innerWidth <= 800 ? 32 : 50;
  const scale = zoom * Math.min((stage.clientWidth - inset) / preview.width, stage.clientHeight / preview.height);
  const w = Math.round(preview.width * scale), h = Math.round(preview.height * scale);
  const bound = (v, max) => Math.sign(v) * Math.max(0, Math.min(Math.abs(v), max / 2));
  panX = bound(panX, w - stage.clientWidth);
  panY = bound(panY, h - stage.clientHeight);
  Object.assign(frame.style, { width: `${w}px`, height: `${h}px`, transform: `translate(${panX}px,${panY}px)`, cursor: zoom > 1 ? 'grab' : 'auto' });
  $('#fit').textContent = zoom === 1 ? 'Fit' : pct(zoom);
  $('#smaller').disabled = zoom <= 0.5;
  $('#larger').disabled = zoom >= 4;
  showSpot();
}

function setZoom(n) {
  zoom = Math.abs(n - 1) < 0.001 ? 1 : Math.max(0.5, Math.min(4, n));
  if (zoom === 1) panX = panY = 0;
  layout();
}

new ResizeObserver(layout).observe(stage);
$('#fit').onclick = () => setZoom(1);
$('#larger').onclick = () => setZoom(zoom * Math.SQRT2);
$('#smaller').onclick = () => setZoom(zoom / Math.SQRT2);
frame.onpointerdown = event => {
  if (zoom <= 1 || frame.classList.contains('comparing')) return;
  frame.setPointerCapture(event.pointerId);
  const x = event.clientX - panX, y = event.clientY - panY;
  frame.onpointermove = e => { panX = e.clientX - x; panY = e.clientY - y; layout(); };
  frame.onlostpointercapture = () => { frame.onpointermove = null; };
};

function compare(on) {
  frame.classList.toggle('comparing', on);
  $('#compare').setAttribute('aria-pressed', on);
  if (on) {
    $('#wipe').value = 50;
    $('#wipe').oninput();
  }
}
$('#wipe').oninput = () => frame.style.setProperty('--wipe', `${$('#wipe').value}%`);
$('#compare').onclick = () => compare(!frame.classList.contains('comparing'));
$('#expand-view').onclick = () => {
  const expanded = document.body.classList.toggle('expanded');
  const button = $('#expand-view');
  button.setAttribute('aria-label', expanded ? 'Collapse preview' : 'Expand preview');
  button.title = `${button.getAttribute('aria-label')} (F)`;
  button.querySelector('use').setAttribute('href', expanded ? '#collapse' : '#expand');
};
// Check how the control got focus before pressing Space changes :focus-visible.
// Keep keyboard activation after Tab, but allow a peek after clicking a stock.
let keyboardButton;
document.addEventListener('focusin', e => {
  keyboardButton = e.target.matches(':is(button, summary):focus-visible') ? e.target : null;
});
window.onkeydown = e => {
  if ($('dialog[open]') || e.target.matches('select')) return;
  const key = e.key.toLowerCase();
  if (e.metaKey || e.ctrlKey) {
    if (key === 'z') { e.preventDefault(); $(e.shiftKey ? '#forward' : '#back').click(); }
    return;
  }
  if (key === ' ' && e.target !== keyboardButton && !e.target.matches('input[type=checkbox]')) {
    e.preventDefault();
    frame.classList.add('original');
  }
  if (e.repeat) return;
  if (key === 'c') $('#compare').click();
  if (key === 'f' || (key === 'escape' && document.body.classList.contains('expanded'))) $('#expand-view').click();
};
window.onkeyup = e => { if (e.key === ' ') frame.classList.remove('original'); };
window.onblur = () => frame.classList.remove('original');

$('#open').onclick = () => $('#picker').click();
$('#picker').onchange = e => {
  if (e.target.files.length) openPhoto(e.target.files[0]);
  e.target.value = '';
};
window.addEventListener('paste', e => {
  const file = [...e.clipboardData.files].find(f => f.type.startsWith('image/'));
  if (file && !$('dialog[open]')) openPhoto(file);
});
window.ondragover = e => {
  e.preventDefault();
  if (!$('dialog[open]') && e.dataTransfer.types.includes('Files')) $('#drop').hidden = false;
};
window.ondragleave = e => { if (!e.relatedTarget) $('#drop').hidden = true; };
window.ondrop = e => {
  e.preventDefault();
  $('#drop').hidden = true;
  if (!$('dialog[open]') && e.dataTransfer.files.length) openPhoto(e.dataTransfer.files[0]);
};

$('#about').onclick = () => {
  $('#renderer').textContent = develop?.backend === 'webgpu' ? 'WebGPU' : 'WebAssembly';
  $('#credits').showModal();
};
for (const button of document.querySelectorAll('.close')) button.onclick = () => button.closest('dialog').close();
let exportId = 0;
save.onclose = () => {
  exportId++;
  URL.revokeObjectURL(proof.src);
  proof.removeAttribute('src');
  $('#save-as').onclick = null;
};
$('#export').onclick = async () => {
  const id = ++exportId;
  const cancelled = () => id !== exportId;
  const name = `${$('#name').textContent.replace(/\.[^.]+$/, '')} - ${film.name}.jpg`;
  const note = $('#export-note'), bar = $('progress');
  proof.hidden = download.hidden = $('#save-as').hidden = true;
  bar.hidden = false;
  bar.value = 0;
  $('#filename').textContent = name;
  $('#resolution').textContent = sizes(source);
  note.textContent = 'Developing at full resolution…';
  save.showModal();
  try {
    const result = source === preview && rendered ? rendered : await develop(source, calibrate(pack, film, look), {
      priority: 0, cancelled, progress: fraction => { bar.value = fraction; },
    });
    if (cancelled()) return;
    const jpg = await new Promise(resolve => result.toBlob(resolve, 'image/jpeg', 0.95));
    if (cancelled()) return;
    if (!jpg) throw Error('Could not encode this JPG. Try a smaller photo.');
    proof.src = download.href = URL.createObjectURL(jpg);
    download.download = name;
    proof.hidden = download.hidden = false;
    note.textContent = 'You can also save the preview with a right-click or long press.';
    if ('showSaveFilePicker' in window && window.top === window) {
      $('#save-as').hidden = false;
      $('#save-as').onclick = async () => {
        try {
          const handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'JPEG', accept: { 'image/jpeg': ['.jpg'] } }] });
          const file = await handle.createWritable();
          await file.write(jpg);
          await file.close();
          note.textContent = `Saved ${handle.name}`;
        } catch (err) {
          if (err.name !== 'AbortError') note.textContent = 'Save as failed. Use Download JPG instead.';
        }
      };
    }
  } catch (err) {
    if (!cancelled()) note.textContent = `Export failed. ${err.message}`;
  } finally { if (!cancelled()) bar.hidden = true; }
};

try {
  [pack, develop] = await Promise.all([fetch('data/films.json').then(response => response.json()), startLab()]);
  film = pack.films.find(f => f.id === order[0]);
  makeControls();
  makeStrip();
  await openPhoto();
  arrows();
} catch (err) {
  console.error(err);
  notice('Filmroom could not load. Check that WebAssembly is enabled and reload the page.', true);
}
