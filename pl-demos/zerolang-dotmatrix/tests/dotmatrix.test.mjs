// dotmatrix engine tests: load the committed dotmatrix.wasm in Node's V8 and compare every
// export against an independent plain-JS reference written from intent.md (not from the hex).
// Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const WASM_PATH = fileURLToPath(new URL("../dotmatrix.wasm", import.meta.url));

const PAL = 0x000100;
const BAYER = 0x000200;
const KERNELS = 0x000300;
const IN = 0x010000;
const OUT = 0x110000;
const MAX_SIDE = 512;

// ---------- independent reference ----------

const BAYER_M = [
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21],
];

// [dx, dy, weight] taps and the right shift that divides by the weight total.
const KERNEL_TAPS = [
  { name: "floyd-steinberg", shift: 4, taps: [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]] },
  { name: "atkinson", shift: 3, taps: [[1, 0, 1], [2, 0, 1], [-1, 1, 1], [0, 1, 1], [1, 1, 1], [0, 2, 1]] },
  { name: "sierra-lite", shift: 2, taps: [[1, 0, 2], [-1, 1, 1], [0, 1, 1]] },
  { name: "burkes", shift: 5, taps: [[1, 0, 8], [2, 0, 4], [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2]] },
];

function refLuma(r, g, b) {
  // i32 arithmetic: products and sum wrap modulo 2^32, then a logical shift right by 8.
  return ((Math.imul(77, r) + Math.imul(150, g) + Math.imul(29, b)) >>> 0) >>> 8;
}

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function clampLevels(n) {
  const u = n >>> 0;
  return u < 2 ? 2 : u > 16 ? 16 : u;
}

function refQuant(v, n) {
  const c = clampByte(v | 0);
  const levels = clampLevels(n);
  return Math.floor((c * (levels - 1) + 127) / 255);
}

function refDither(input, wIn, hIn, modeIn, levelsIn, palette) {
  const w = Math.min(wIn >>> 0, MAX_SIDE);
  const h = Math.min(hIn >>> 0, MAX_SIDE);
  if (w === 0 || h === 0) return { count: 0, out: null };
  const levels = clampLevels(levelsIn);
  const n1 = levels - 1;
  const mode = modeIn | 0;
  const value = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    value[i] = refLuma(input[4 * i], input[4 * i + 1], input[4 * i + 2]);
  }
  const out = new Uint32Array(w * h);
  const kernel = KERNEL_TAPS[(mode - 2) & 3];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = value[y * w + x];
      let idx;
      if (mode === 0) {
        idx = refQuant(v, levels);
      } else if (mode === 1) {
        const threshold = BAYER_M[y & 7][x & 7] * 4 + 2;
        idx = Math.floor((v * n1 + threshold) / 255);
      } else {
        const c = clampByte(v);
        idx = refQuant(c, levels);
        const q = Math.floor((idx * 255) / n1);
        const err = c - q;
        for (const [dx, dy, weight] of kernel.taps) {
          const nx = x + dx;
          const ny = y + dy;
          // Error that would land outside the image is dropped.
          if (nx >= 0 && nx < w && ny < h) value[ny * w + nx] += (err * weight) >> kernel.shift;
        }
      }
      out[y * w + x] = palette[idx];
    }
  }
  return { count: w * h, out };
}

// ---------- harness ----------

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function load() {
  const bytes = readFileSync(WASM_PATH);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports;
}

function makeImage(rand, w, h) {
  // Mix a diagonal gradient with noise so every kernel sees both smooth and busy regions.
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      const g = Math.floor((255 * (x + y)) / Math.max(1, w + h - 2));
      const noisy = rand() < 0.5;
      px[i] = noisy ? Math.floor(rand() * 256) : g;
      px[i + 1] = noisy ? Math.floor(rand() * 256) : g;
      px[i + 2] = noisy ? Math.floor(rand() * 256) : 255 - g;
      px[i + 3] = Math.floor(rand() * 256);
    }
  }
  return px;
}

function makePalette(rand) {
  const pal = new Uint32Array(16);
  for (let i = 0; i < 16; i++) pal[i] = Math.floor(rand() * 4294967296) >>> 0;
  return pal;
}

function runCase(ex, rand, w, h, mode, levels, label) {
  const mem = new Uint8Array(ex.memory.buffer);
  const cw = Math.min(w >>> 0, MAX_SIDE);
  const ch = Math.min(h >>> 0, MAX_SIDE);
  const img = makeImage(rand, cw, ch);
  const pal = makePalette(rand);
  mem.set(img, IN);
  new Uint32Array(ex.memory.buffer, PAL, 16).set(pal);
  // Poison OUT so a pixel the engine forgets to write cannot pass by accident.
  mem.fill(0xa5, OUT, OUT + cw * ch * 4);
  const got = ex.dither(w, h, mode, levels) >>> 0;
  const ref = refDither(img, w, h, mode, levels, pal);
  assert.equal(got, ref.count, `${label}: return value`);
  if (ref.out === null) return;
  const out = new Uint32Array(ex.memory.buffer, OUT, cw * ch);
  for (let i = 0; i < cw * ch; i++) {
    if (out[i] !== ref.out[i]) {
      assert.fail(
        `${label}: pixel ${i} (x=${i % cw}, y=${Math.floor(i / cw)}) got 0x${out[i].toString(16)} want 0x${ref.out[i].toString(16)}`,
      );
    }
  }
  // The engine never writes IN.
  assert.deepEqual(mem.subarray(IN, IN + img.length), img, `${label}: IN unchanged`);
}

const ex = await load();
const BAYER_BYTES = new Uint8Array(ex.memory.buffer).slice(BAYER, BAYER + 64);
const KERNEL_BYTES = new Uint8Array(ex.memory.buffer).slice(KERNELS, KERNELS + 128);

test("module shape: zero imports, 80-page memory, three function exports", () => {
  const mod = new WebAssembly.Module(readFileSync(WASM_PATH));
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  assert.deepEqual(
    WebAssembly.Module.exports(mod).map((e) => `${e.name}:${e.kind}`),
    ["memory:memory", "luma:function", "quant:function", "dither:function"],
  );
  assert.equal(ex.memory.buffer.byteLength, 80 * 65536);
  assert.throws(() => ex.memory.grow(1), RangeError);
});

test("data segments: BAYER thresholds are 4 M + 2 and kernel records match the spec", () => {
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) assert.equal(BAYER_BYTES[y * 8 + x], BAYER_M[y][x] * 4 + 2);
  }
  for (let k = 0; k < 4; k++) {
    const rec = KERNEL_BYTES.subarray(k * 32, k * 32 + 32);
    const { shift, taps } = KERNEL_TAPS[k];
    assert.equal(rec[0], taps.length, `kernel ${k} count`);
    assert.equal(rec[1], shift, `kernel ${k} shift`);
    assert.equal(rec[2] | rec[3], 0);
    for (let e = 0; e < 7; e++) {
      const at = 4 + 4 * e;
      if (e < taps.length) {
        const [dx, dy, wt] = taps[e];
        assert.deepEqual([(rec[at] << 24) >> 24, rec[at + 1], rec[at + 2], rec[at + 3]], [dx, dy, wt, 0]);
      } else {
        assert.deepEqual([...rec.subarray(at, at + 4)], [0, 0, 0, 0]);
      }
    }
  }
});

test("luma: gray identity for every byte and the formula on random and edge inputs", () => {
  for (let v = 0; v <= 255; v++) assert.equal(ex.luma(v, v, v), v, `luma(${v},${v},${v})`);
  assert.equal(ex.luma(255, 255, 255), 255);
  assert.equal(ex.luma(0, 0, 0), 0);
  const rand = mulberry32(7);
  let max = 0;
  for (let n = 0; n < 20000; n++) {
    const r = Math.floor(rand() * 256);
    const g = Math.floor(rand() * 256);
    const b = Math.floor(rand() * 256);
    const got = ex.luma(r, g, b);
    assert.equal(got, refLuma(r, g, b));
    if (got > max) max = got;
  }
  assert.ok(max <= 255);
  // Outside the byte domain the result is the wrapped i32 formula (documented, not clamped).
  for (const [r, g, b] of [[-1, 0, 0], [256, 256, 256], [0x7fffffff, 1, 2], [-1000, 99999, 12345]]) {
    assert.equal(ex.luma(r, g, b) >>> 0, refLuma(r, g, b), `luma(${r},${g},${b})`);
  }
});

test("quant: bounds for edge values and every n", () => {
  const edges = [-1000, -1, 0, 1, 127, 128, 254, 255, 256, 99999, -2147483648, 2147483647];
  const ns = [-1, 0, 1, 2, 3, 4, 8, 15, 16, 17, 255, 1 << 30];
  for (const v of edges) {
    for (const n of ns) {
      const got = ex.quant(v, n);
      assert.equal(got, refQuant(v, n), `quant(${v},${n})`);
      assert.ok(got >= 0 && got <= 15, `quant(${v},${n}) <= 15`);
      const levels = clampLevels(n);
      assert.ok(got <= levels - 1, `quant(${v},${n}) <= levels-1`);
      if (n >= 2 && n <= 16) assert.ok(got <= n - 1);
    }
  }
  for (let n = 2; n <= 16; n++) {
    assert.equal(ex.quant(-1000, n), 0);
    assert.equal(ex.quant(-1, n), 0);
    assert.equal(ex.quant(0, n), 0);
    assert.equal(ex.quant(255, n), n - 1);
    assert.equal(ex.quant(256, n), n - 1);
    assert.equal(ex.quant(99999, n), n - 1);
    for (let v = 0; v <= 255; v++) assert.equal(ex.quant(v, n), refQuant(v, n));
  }
  assert.equal(ex.quant(127, 2), 0);
  assert.equal(ex.quant(128, 2), 1);
});

const SIZES = [
  [1, 1],
  [2, 3],
  [3, 2],
  [7, 5],
  [8, 8],
  [31, 17],
  [64, 64],
  [129, 77],
  [1, 300],
  [300, 1],
  [512, 512],
];
const MODES = [0, 1, 2, 3, 4, 5];
const LEVELS = [2, 3, 4, 16];

test("dither: every mode and level against the reference across sizes", () => {
  const rand = mulberry32(0x0d07);
  let cases = 0;
  for (const [w, h] of SIZES) {
    for (const mode of MODES) {
      for (const levels of LEVELS) {
        runCase(ex, rand, w, h, mode, levels, `${w}x${h} mode ${mode} levels ${levels}`);
        cases++;
      }
    }
  }
  assert.equal(cases, SIZES.length * MODES.length * LEVELS.length);
});

test("dither: sizes above 512 clamp to 512 and return the clamped pixel count", () => {
  const rand = mulberry32(42);
  for (const mode of MODES) {
    runCase(ex, rand, 600, 520, mode, 4, `600x520 mode ${mode}`);
  }
  runCase(ex, rand, 513, 3, 2, 2, "513x3");
  runCase(ex, rand, 3, 4096, 5, 16, "3x4096");
  runCase(ex, rand, -1, 2, 1, 3, "(-1 as u32)x2");
  assert.equal(ex.dither(100000, 100000, 0, 2), 512 * 512);
});

test("dither: empty images return 0 and leave OUT untouched", () => {
  const mem = new Uint8Array(ex.memory.buffer);
  mem.fill(0x5a, OUT, OUT + 64);
  for (const [w, h] of [[0, 0], [0, 10], [10, 0], [0, 600]]) {
    assert.equal(ex.dither(w, h, 2, 4), 0);
  }
  assert.ok(mem.subarray(OUT, OUT + 64).every((b) => b === 0x5a));
});

test("dither: out-of-range levels clamp to [2, 16]; other modes select kernel (mode - 2) & 3", () => {
  const rand = mulberry32(99);
  for (const levels of [0, 1, 17, 255, -1]) {
    for (const mode of [0, 1, 2, 5]) runCase(ex, rand, 37, 23, mode, levels, `levels ${levels} mode ${mode}`);
  }
  for (const mode of [6, 7, 8, 9, -1, -2, 1000]) runCase(ex, rand, 41, 19, mode, 4, `mode ${mode}`);
});

test("dither: never changes the BAYER and KERNELS tables", () => {
  const mem = new Uint8Array(ex.memory.buffer);
  assert.deepEqual(mem.slice(BAYER, BAYER + 64), BAYER_BYTES);
  assert.deepEqual(mem.slice(KERNELS, KERNELS + 128), KERNEL_BYTES);
});
