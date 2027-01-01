const $ = (s) => document.querySelector(s);
const stage = $('main'),
  canvas = $('canvas'),
  display = canvas.getContext('bitmaprenderer'),
  button = $('#audio');
const workerURL = URL.createObjectURL(
  new Blob([$('#worker').textContent], { type: 'text/javascript' }),
);
const worker = new Worker(workerURL);
const reduced = matchMedia('(prefers-reduced-motion:reduce)');
const initialStill = reduced.matches;
const typing = $('#typing');
const settings = JSON.parse($('#settings').textContent);
const storageKey = 'jig:data:' + settings.key;
let width = 500,
  height = 500,
  keyboard,
  saved,
  output,
  storage = true;
try {
  const data = localStorage.getItem(storageKey);
  if (data && data.length <= 87384) saved = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
} catch {
  storage = false;
}
function dataMenu() {
  $('#data').hidden = !info.read && !info.write;
  $('#open').hidden = !info.read;
  $('#download').hidden = !info.write;
  $('#download').disabled = !output;
  $('#save').hidden = !info.read || !info.write || !storage;
  $('#save').disabled = !output || output.length > 65536;
  $('#save').textContent = saved ? 'Update saved data' : 'Save data here';
  $('#forget').hidden = !saved || !info.read;
  $('output').textContent = output
    ? `${output.length.toLocaleString()} bytes${output.length > 65536 ? ' · 64 KiB save limit' : ''}`
    : saved
      ? 'Loaded saved data'
      : 'No output yet';
}
$('#open').onclick = () => $('#file').click();
$('#file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    if (!file.size || file.size > 8388608) throw Error('Choose 1 byte to 8 MiB.');
    send({ event: 12, file: new Uint8Array(await file.arrayBuffer()) });
    $('#data').open = false;
  } catch (e) {
    $('output').textContent = e.message;
  }
};
$('#download').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([output], { type: 'application/octet-stream' }));
  a.download = 'data.bin';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};
$('#save').onclick = $('#forget').onclick = (e) => {
  const save = e.target.id === 'save';
  try {
    if (save)
      localStorage.setItem(
        storageKey,
        btoa(Array.from(output, (b) => String.fromCharCode(b)).join('')),
      );
    else localStorage.removeItem(storageKey);
    saved = save ? output : null;
    dataMenu();
    $('output').textContent = save ? 'Saved for the next run' : 'Saved data removed';
  } catch {
    $('output').textContent = 'Browser storage unavailable';
  }
};
let audio,
  next = 0,
  muted = false,
  on = false,
  info,
  extended = false,
  busy = false,
  stopped = false,
  start = 0,
  timer,
  timeout,
  sentAt;
let queue = [],
  sent = [];
const contacts = new Map();
try {
  muted = localStorage.getItem('jig-muted') === 'true';
} catch {}
function report(detail) {
  document.dispatchEvent(new CustomEvent('jig-frame', { detail }));
}
function fail(error) {
  stopped = true;
  clearTimeout(timer);
  clearTimeout(timeout);
  worker.terminate();
  audio?.close();
  button.hidden = true;
  $('pre').textContent = error;
  $('pre').hidden = false;
  report({ error });
}
function sound(value, remember = false) {
  if (remember) {
    muted = !value;
    try {
      localStorage.setItem('jig-muted', String(muted));
    } catch {}
  }
  if (value === on) return;
  if (value) {
    try {
      audio ??= new AudioContext();
      audio.resume().catch(() => sound(false));
      const context = audio;
      context.onstatechange = () => {
        if (context === audio && context.state === 'interrupted') sound(false);
      };
      setTimeout(() => {
        if (context === audio && context.state !== 'running') sound(false);
      }, 5000);
    } catch {
      button.querySelector('span').textContent = 'Audio unavailable';
      return;
    }
  } else {
    audio?.close();
    audio = null;
    next = 0;
  }
  on = value;
  button.setAttribute('aria-pressed', on);
  button.querySelector('span').textContent = on ? 'Mute sound' : muted ? 'Unmute' : 'Tap for sound';
  send({ event: extended ? 14 : 0 });
}
function play({ samples, frames, hz, channels }) {
  if (!on || next - audio.currentTime > 0.15) return;
  const buffer = audio.createBuffer(channels, frames, hz);
  for (let c = 0; c < channels; c++) {
    const out = buffer.getChannelData(c);
    for (let i = 0; i < frames; i++) out[i] = samples[i * channels + c];
  }
  const source = audio.createBufferSource();
  source.buffer = buffer;
  source.connect(audio.destination);
  const speed = next - audio.currentTime > 0.045 ? 1.015 : 1;
  source.playbackRate.value = speed;
  next = Math.max(next, audio.currentTime + 0.005);
  source.start(next);
  next += frames / hz / speed;
}
function pump(bytes) {
  if (stopped || busy || (!bytes && document.hidden)) return;
  clearTimeout(timer);
  busy = true;
  sentAt = performance.now();
  sent = queue.shift() ?? [{ ms: start ? Math.round(sentAt - start) : 0, event: 0 }];
  worker.postMessage({
    bytes,
    live: bytes && settings.live,
    saved: bytes && saved,
    events: sent,
    on,
    still: initialStill,
    stage: { w: stage.clientWidth, h: stage.clientHeight, dpr: devicePixelRatio },
  });
  timeout = setTimeout(
    () => fail('Frame took too long. Check for an infinite loop.'),
    info ? 6000 : 12000,
  );
}
// Queue one batch, as Meadow does for each of its input calls, and run batches
// in order. A lone move, hover, wheel or resize replaces the batch before it while
// that one is still waiting and holds the same kind of event for the same pointer.
function send(...inputs) {
  if (!info || stopped || !inputs.length) return;
  const ms = Math.round(performance.now() - start);
  const batch = inputs.map((input) => ({ ...input, ms }));
  const [one] = batch,
    last = queue.at(-1);
  if (
    batch.length === 1 &&
    [3, 6, 7, 11].includes(one.event) &&
    last?.length === 1 &&
    last[0].event === one.event &&
    (last[0].id ?? 0) === (one.id ?? 0)
  ) {
    if (one.event === 7) {
      one.dx += last[0].dx;
      one.dy += last[0].dy;
    }
    queue[queue.length - 1] = batch;
  } else if (queue.length < 512 || one.event >= 10) queue.push(batch);
  pump();
}
worker.onerror = (e) => fail(e.message || 'The browser could not start the drawing worker.');
worker.onmessage = ({ data }) => {
  if (data.wake) return send({ event: 13 });
  clearTimeout(timeout);
  if (data.error) return fail(data.error);
  const { image, stats, delay, speaker, pcm, change } = data;
  extended = data.extended;
  if (data.capabilities) {
    URL.revokeObjectURL(workerURL);
    info = data.capabilities;
    start = performance.now();
    dataMenu();
  }
  if (data.written) {
    const changed = output?.length !== data.written.length;
    output = data.written;
    if (changed) dataMenu();
  }
  ({ width, height, keyboard } = data);
  if (
    image &&
    (canvas.width !== image.width || canvas.height !== image.height || !canvas.style.length)
  ) {
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.style.setProperty('--ratio', image.width / image.height);
  }
  // A canvas sized to the page fills it edge to edge instead of leaving a rounding gap.
  canvas.classList.toggle(
    'fill',
    Math.abs(canvas.width / canvas.height / (stage.clientWidth / stage.clientHeight) - 1) < 0.01,
  );
  if (image) display.transferFromImageBitmap(image);
  const label = stats.labels.join(', ') || 'program canvas';
  if (canvas.ariaLabel !== label) canvas.ariaLabel = label;
  button.hidden = !info.sound || speaker?.x < 0;
  button.classList.toggle('moved', !!speaker);
  if (speaker && speaker.x >= 0) {
    const rect = canvas.getBoundingClientRect();
    button.style.cssText = `left:${rect.left + (speaker.x * rect.width) / width}px;top:${rect.top + (speaker.y * rect.height) / height}px;right:auto;transform:translate(-50%,-50%)`;
  } else if (button.style.length) button.removeAttribute('style');
  if (change !== undefined) {
    if (data.capabilities && !change) muted = true;
    else if (!document.hidden) sound(change, true);
  }
  if (pcm) play(pcm);
  report({
    stats,
    delay,
    events: sent,
    width,
    height,
    keyboard,
    initialStill,
    imports: info.imports,
    members: info.members,
    extended,
    on,
    audio: info.sound,
    pcm,
  });
  busy = false;
  if (queue.length) pump();
  else if (delay > 0 && !document.hidden)
    timer = setTimeout(
      () => pump(),
      Math.max(16, Math.min(delay, 60000)) - (performance.now() - sentAt),
    );
};
function activate(e) {
  if (info?.sound && e.isTrusted && !on) {
    if (!muted) sound(true);
    else if (button.hidden) {
      // An in-canvas play control may request sound from Wasm.
      try {
        audio ??= new AudioContext();
        audio.resume().catch(() => {});
      } catch {}
    }
  }
}
button.onclick = () => {
  sound(!on, true);
  canvas.focus({ preventScroll: true });
};
function modifiers(e) {
  return +e.shiftKey + 2 * e.ctrlKey + 4 * e.altKey + 8 * e.metaKey;
}
function point(e) {
  const r = canvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(width - 1, Math.floor(((e.clientX - r.left) * width) / r.width))),
    y: Math.max(0, Math.min(height - 1, Math.floor(((e.clientY - r.top) * height) / r.height))),
    device: e.pointerType === 'touch' ? 3 : e.pointerType === 'pen' ? 2 : 1,
    pressure: Math.round((e.pressure || 0) * 1000),
    mods: modifiers(e),
    buttons: e.buttons,
  };
}
canvas.onpointerdown = (e) => {
  $('#data').open = false;
  const { x, y } = point(e);
  const inside =
    keyboard &&
    x >= keyboard.x &&
    y >= keyboard.y &&
    x < keyboard.x + keyboard.width &&
    y < keyboard.y + keyboard.height;
  if (inside) e.preventDefault();
  (inside ? typing : canvas).focus({ preventScroll: true });
  if (!info?.drag || (!extended && !e.isPrimary) || contacts.size >= 16) return;
  activate(e);
  const slots = new Set(contacts.values());
  let id = 1;
  while (slots.has(id)) id++;
  contacts.set(e.pointerId, id);
  canvas.setPointerCapture(e.pointerId);
  send({ ...point(e), event: 2, id });
};
canvas.onclick = (e) => {
  if (info && !info.drag) {
    activate(e);
    const { x, y } = point(e);
    send({ x, y, event: 1 });
  }
};
canvas.oncontextmenu = (e) => {
  if (info?.drag) e.preventDefault();
};
// As in Meadow, moves and hovers wait for the next animation frame, keeping the
// latest one per pointer, while presses, releases, taps, keys and wheels go at once.
const moves = new Map();
let moveFrame = 0;
canvas.onpointermove = (e) => {
  const id = contacts.get(e.pointerId);
  if (!id && !(extended && !e.buttons && e.pointerType !== 'touch')) return;
  moves.set(e.pointerId, id ? { ...point(e), event: 3, id } : { ...point(e), event: 6 });
  moveFrame ||= requestAnimationFrame(() => {
    moveFrame = 0;
    const pending = [...moves.values()];
    moves.clear();
    send(...pending);
  });
};
canvas.onpointerup = canvas.onpointercancel = (e) => {
  const id = contacts.get(e.pointerId);
  if (!id) return;
  contacts.delete(e.pointerId);
  // A move still waiting for its frame goes first, in the same batch as the release.
  const move = moves.get(e.pointerId);
  moves.delete(e.pointerId);
  const end = { ...point(e), id, buttons: 0, event: e.type === 'pointerup' ? 4 : 5 };
  if (move) send(move, end);
  else send(end);
};
canvas.onwheel = (e) => {
  if (!extended || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  const scale = [1, 16, height][e.deltaMode] || 1;
  send({
    ...point(e),
    device: 0,
    pressure: 0,
    event: 7,
    dx: Math.round(e.deltaX * scale),
    dy: Math.round(e.deltaY * scale),
  });
};
// A trackpad pinch arrives as a wheel with ctrlKey but no Control key held, and
// Safari sends gesture events. Both become vertical wheel steps, as in Meadow.
let control = false,
  pinch = 0,
  gesture = 1;
addEventListener('keydown', (e) => e.key === 'Control' && (control = true), true);
addEventListener('keyup', (e) => e.key === 'Control' && (control = false), true);
function zoom(e, amount) {
  if (!extended || !info?.drag || stopped) return;
  e.preventDefault();
  const dy = Math.round((pinch += amount));
  pinch -= dy;
  if (dy) send({ ...point(e), device: 0, pressure: 0, event: 7, dx: 0, dy });
}
canvas.addEventListener('wheel', (e) => e.ctrlKey && !control && zoom(e, e.deltaY * 5), { passive: false });
if (!navigator.maxTouchPoints)
  for (const type of ['gesturestart', 'gesturechange', 'gestureend'])
    canvas.addEventListener(type, (e) => {
      const previous = type === 'gesturestart' ? e.scale : gesture;
      gesture = e.scale;
      zoom(e, Math.log(previous / e.scale) * 500);
    });
typing.onkeydown =
  typing.onkeyup =
  canvas.onkeydown =
  canvas.onkeyup =
    (e) => {
      const down = e.type === 'keydown';
      if (e.isComposing || e.keyCode === 229 || (!extended && !down)) return;
      if (
        (e.metaKey || e.ctrlKey || e.altKey) &&
        !(keyboard && ['ArrowLeft', 'ArrowRight', 'Backspace', 'Delete', 'a'].includes(e.key))
      )
        return;
      const key =
        {
          Enter: 13,
          Backspace: 8,
          Escape: 27,
          Delete: 127,
          ArrowLeft: -1,
          ArrowUp: -2,
          ArrowRight: -3,
          ArrowDown: -4,
        }[e.key] || ([...e.key].length === 1 ? e.key.codePointAt(0) : 0);
      if (key) {
        e.preventDefault();
        if (down) activate(e);
        send({ event: down ? 8 : 9, key, mods: modifiers(e), repeat: +e.repeat });
      }
    };
// Typed or pasted text is one batch of up to 256 key presses.
function text(value) {
  const keys = Array.from(value.replace(/\r\n?/g, '\n')).slice(0, 256);
  send(...keys.map((c) => ({ event: 8, key: c === '\n' ? 13 : c.codePointAt(0), text: true })));
}
typing.onpaste = canvas.onpaste = (e) => {
  e.preventDefault();
  text(e.clipboardData.getData('text/plain'));
};
typing.onbeforeinput = (e) => {
  if (e.isComposing) return;
  if (e.inputType === 'deleteContentBackward' || e.inputType === 'deleteContentForward') {
    e.preventDefault();
    text(e.inputType === 'deleteContentBackward' ? '\b' : '\x7f');
  }
};
typing.oninput = typing.oncompositionend = (e) => {
  if (e.isComposing) return;
  if (typing.value) text(typing.value);
  typing.value = '';
};
typing.onblur = canvas.onblur = (e) => {
  if (e.relatedTarget === typing || e.relatedTarget === canvas) return;
  contacts.clear();
  if (extended) send({ event: 10 });
};
new ResizeObserver(() => {
  if (info) send({ event: extended ? 11 : 0 });
}).observe(stage);
document.onvisibilitychange = () => {
  if (document.hidden) {
    clearTimeout(timer);
    sound(false);
  } else if (info) pump();
};
window.onpagehide = () => sound(false);
// Opt-in page shortcuts from a "// shortcuts: m f" comment, for programs that
// ignore keys: M mutes or unmutes, F toggles fullscreen.
if (settings.shortcuts.length)
  addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const key = e.key.toLowerCase();
      if (!settings.shortcuts.includes(key)) return;
      e.stopPropagation();
      if (e.repeat) return;
      if (key === 'm' && info?.sound) sound(!on, true);
      if (key === 'f' && document.fullscreenEnabled) {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      }
    },
    true,
  );
window.onload = async () => {
  const packed = Uint8Array.from(atob($('#program').textContent), (c) => c.charCodeAt(0));
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
  pump(new Uint8Array(await new Response(stream).arrayBuffer()));
};
