import { WASI, File, OpenFile, ConsoleStdout } from '@bjorn3/browser_wasi_shim';
import { drawing } from './drawing.js';
import { devices } from './devices.js';

const surface = new OffscreenCanvas(500, 500);
let memory, frame, flush, fields, stage, pcm, on, change, speaker, raw, prepared, output, used;
let limit = 8388608,
  extended = false;
let keyboard,
  inputBytes,
  written,
  wrote,
  transferred,
  device,
  presented,
  stats,
  first = true;
function charge(n) {
  if (n < 0 || (transferred += n) > 33554432)
    throw Error('Exceeded 32 MiB of transfers in one batch');
}
function copy(ptr, n) {
  if (!ptr && n) throw Error('Missing buffer');
  charge(n);
  return new Uint8Array(memory.buffer, ptr, n).slice();
}
const draw = drawing(surface, () => memory.buffer, charge);
const functions = [];
let attempts = 0,
  compiledBytes = 0;
function leb(n) {
  return n < 128 ? [n] : [(n & 127) | 128, ...leb(n >>> 7)];
}
// A binary function body gets a single imported memory and no host functions.
function wasm(ptr, length) {
  if (!ptr || length < 2 || length > 65536) return 0;
  const body = copy(ptr, length);
  const found = functions.findIndex(
    (f) => f.body.length === length && f.body.every((b, i) => b === body[i]),
  );
  if (found >= 0) return found + 1;
  if (functions.length >= 8 || compiledBytes + length > 65536 || ++attempts > 16) return 0;
  const code = [...leb(length), ...body];
  const bytes = new Uint8Array([
    0,
    97,
    115,
    109,
    1,
    0,
    0,
    0,
    1,
    9,
    1,
    96,
    4,
    127,
    127,
    127,
    127,
    1,
    127,
    2,
    10,
    1,
    1,
    109,
    1,
    109,
    2,
    1,
    0,
    128,
    8,
    3,
    2,
    1,
    0,
    7,
    5,
    1,
    1,
    102,
    0,
    0,
    10,
    ...leb(code.length + 1),
    1,
    ...code,
  ]);
  try {
    const module = new WebAssembly.Module(bytes);
    const { f } = new WebAssembly.Instance(module, { m: { m: memory } }).exports;
    compiledBytes += length;
    return functions.push({ body, f });
  } catch {
    return 0;
  }
}
function size(w, h) {
  if (w < 1 || h < 1 || w > 4096 || h > 4096 || w * h > 8388608) return 0;
  if (surface.width !== w) surface.width = w;
  if (surface.height !== h) surface.height = h;
  return 1;
}
function fit(w, h, density = 1) {
  if (w < 0 || h < 0) return 0;
  w = Math.max(1, Math.round(Math.min(stage.w, w || Infinity) * density));
  h = Math.max(1, Math.round(Math.min(stage.h, h || Infinity) * density));
  const s = Math.min(1, 4096 / w, 4096 / h, Math.sqrt(limit / (w * h)));
  return size(Math.max(1, Math.floor(w * s)), Math.max(1, Math.floor(h * s)));
}
function audio(ptr, frames, channels, hz) {
  if (
    !on ||
    pcm ||
    !ptr ||
    ptr % 4 ||
    channels < 1 ||
    channels > 2 ||
    hz < 8000 ||
    hz > 48000 ||
    frames < 1 ||
    frames * 2 > hz
  )
    return 0;
  const samples = new Float32Array(copy(ptr, frames * channels * 4).buffer);
  for (let i = 0; i < samples.length; i++)
    samples[i] = Number.isFinite(samples[i]) ? Math.min(1, Math.max(-1, samples[i])) : 0;
  pcm = { samples, channels, hz, frames };
  return frames;
}
const host = {
  canvas: draw.canvas,
  canvas_copy: draw.canvas_copy,
  size,
  fit,
  fit_pixels: (w, h) => fit(w, h, stage.dpr),
  fit_area(n) {
    if (n < 1) return 0;
    limit = Math.min(n, 8388608);
    return 1;
  },
  width: () => surface.width,
  height: () => surface.height,
  input(field) {
    extended = true;
    return fields[field] || 0;
  },
  peek: (field) => fields[field] || 0,
  keyboard(x, y, width, height) {
    if (
      x < 0 ||
      y < 0 ||
      width < 1 ||
      height < 1 ||
      x + width > surface.width ||
      y + height > surface.height
    )
      return 0;
    keyboard = { x, y, width, height };
    return 1;
  },
  present(ptr) {
    if (raw || presented || stats.calls) return 0;
    if (!ptr) {
      const status = device.present();
      presented = status === 1;
      return status;
    }
    raw = ptr;
    return 1;
  },
  canvas_result() {
    if (raw || presented || stats.calls) return 0;
    const status = device.present(true);
    presented = status === 1;
    return status;
  },
  prepare() {
    if (!first || prepared || !used || stats.calls)
      throw Error('Prepare a drawing script once on the first frame');
    prepared = output.slice(0, used);
    used = 0;
  },
  sound: () => +on,
  speaker(x, y) {
    speaker = { x, y };
    return +on;
  },
  unmute(value) {
    if (!value || [1, 2, 8].includes(fields[0])) on = change = !!value;
    return +on;
  },
  audio,
  read(ptr, capacity) {
    if (!inputBytes) return 0;
    if (!ptr && !capacity) return inputBytes.length;
    if (!ptr || capacity < inputBytes.length) return -1;
    charge(inputBytes.length);
    new Uint8Array(memory.buffer, ptr, inputBytes.length).set(inputBytes);
    return inputBytes.length;
  },
  write(ptr, n) {
    if (!ptr || n < 1 || n > 8388608 || wrote) return 0;
    written = copy(ptr, n);
    wrote = true;
    return n;
  },
  wasm,
  call(id, ...args) {
    if (!functions[id - 1]) throw Error('Invalid meadow_call function ID');
    return functions[id - 1].f(...args);
  },
};
async function start({ bytes, still, live, saved }) {
  const module = await WebAssembly.compile(bytes);
  const imports = new Set(
    WebAssembly.Module.imports(module)
      .filter((i) => i.module === 'meadow')
      .map((i) => i.name),
  );
  inputBytes = imports.has('read') ? saved : null;
  device = await devices({ surface, buffer: () => memory.buffer, copy, charge, imports, draw });
  const stdout = new ConsoleStdout((chunk) => {
    const required = used + chunk.length;
    if (required > 33554432) throw Error('Excessive stdout');
    if (required > output.length) {
      const next = new Uint8ClampedArray(Math.max(required, output.length * 2));
      next.set(output);
      output = next;
    }
    output.set(chunk, used);
    used = required;
  });
  output = new Uint8ClampedArray(4096);
  const wasi = new WASI(
    [],
    still ? ['REDUCE_MOTION=1'] : [],
    [new OpenFile(new File([])), stdout, new ConsoleStdout(() => {})],
    { debug: false },
  );
  const bridge = { ...host, ...device.host };
  for (const name of imports) {
    const fn = bridge[name];
    if (!fn) throw Error(`Unknown Meadow import: ${name}`);
    if (name === 'canvas') continue;
    bridge[name] = (...args) => {
      const value = fn(...args);
      if (stats) stats.results[name] = value ?? 'void';
      return value;
    };
  }
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasi.wasiImport,
    meadow: bridge,
  });
  ({ memory, frame, meadow_flush: flush } = instance.exports);
  // Meadow compiles live values as zeroed globals and supplies their little-endian bytes.
  live.forEach((bytes, i) => new Uint8Array(memory.buffer).set(bytes, instance.exports.meadow_field(i)));
  wasi.initialize(instance);
  return {
    drag: frame.length === 5,
    members: draw.members,
    read: imports.has('read'),
    write: imports.has('write'),
    imports: [...imports],
    sound: ['audio', 'sound', 'speaker', 'unmute'].some((k) => imports.has(k)),
  };
}
self.onmessage = async ({ data }) => {
  try {
    stage = data.stage;
    on = data.on;
    change = undefined;
    transferred = 0;
    written = pcm = null;
    const capabilities = data.bytes ? await start(data) : null;
    let delay;
    for (let i = 0; i < data.events.length; i++) {
      const {
        event = 0,
        id = 0,
        pressure = 0,
        dx = 0,
        dy = 0,
        mods = 0,
        repeat = 0,
        device: pointerDevice = 0,
        x = -1,
        y = -1,
        key = 0,
        ms = 0,
        buttons = 0,
      } = data.events[i];
      fields = [
        event,
        id,
        pressure,
        dx,
        dy,
        mods,
        repeat,
        pointerDevice,
        x,
        y,
        key,
        ms,
        data.events.length - i - 1,
        +data.still,
      ];
      if (event === 12) inputBytes = data.events[i].file;
      raw = 0;
      wrote = presented = false;
      used = 0;
      keyboard = speaker = null;
      prepared = null;
      device.begin();
      stats = draw.begin();
      Object.assign(stats, { fields, buttons, results: {} });
      delay = frame(x, y, key, ms, buttons);
      flush();
      first = false;
      const len = surface.width * surface.height * 4;
      if (prepared) {
        if (!used || used === len || raw || stats.calls)
          throw Error('Use two drawing scripts with meadow_prepare');
        await draw.script(prepared);
        draw.scene();
      }
      if (raw) {
        charge(len);
        draw.rgba(new Uint8ClampedArray(memory.buffer, raw, len));
      } else if (used === len) draw.rgba(output.subarray(0, used));
      else if (used && (!data.events[i].text || !fields[12] || stats.calls)) {
        const result = await draw.script(output.subarray(0, used));
        if (result === 'keyboard' && !keyboard) host.keyboard(0, 0, surface.width, surface.height);
      }
    }
    const image =
      !stats.calls && !used && !raw && !presented && device.waiting() && !capabilities
        ? null
        : draw.image();
    postMessage(
      {
        capabilities,
        image,
        width: surface.width,
        height: surface.height,
        stats,
        delay,
        pcm,
        change,
        speaker,
        extended,
        keyboard,
        written,
      },
      [image, pcm?.samples.buffer, written?.buffer].filter(Boolean),
    );
  } catch (error) {
    postMessage({ error: error.message || String(error) });
  }
};
