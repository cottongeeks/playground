// snow.wasm in V8 against the JS twin in web/src/physics.js, bit for bit, plus properties
// from intent.md that hold whichever implementation runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BYTES, FLAKES, GRID, PUFFS, jsPhysics } from "../web/src/physics.js";

const bytes = readFileSync(new URL("../snow.wasm", import.meta.url));

function rng(seed) {
  return () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
}

async function twins(seed = 7) {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const e = instance.exports;
  const wasmMem = new Uint8Array(e.memory.buffer);
  assert.equal(wasmMem.length, BYTES);
  const js = jsPhysics(new ArrayBuffer(BYTES));
  const r = rng(seed);
  // A bumpy summit with a snowpack that has holes and heaps in it.
  for (let j = 0; j < GRID; j++)
    for (let i = 0; i < GRID; i++) {
      const k = j * GRID + i;
      js.ground[k] = Math.sin(i * 0.05) * 0.4 + Math.cos(j * 0.07) * 0.3 + r() * 0.02;
      js.snow[k] = r() < 0.05 ? r() * 1.2 : 0.3 + r() * 0.1;
    }
  for (let n = 0; n < FLAKES; n++) {
    js.flakeX[n] = (r() - 0.5) * 30; js.flakeY[n] = r() * 14; js.flakeZ[n] = (r() - 0.5) * 30; js.flakeSeed[n] = r();
  }
  for (let n = 0; n < PUFFS; n++) {
    js.smokeX[n] = r(); js.smokeY[n] = 5 + r(); js.smokeZ[n] = r(); js.smokeAge[n] = r() * 6; js.smokeSeed[n] = r();
  }
  wasmMem.set(new Uint8Array(js.buffer));
  const jsMem = new Uint8Array(js.buffer);
  const same = (label) => {
    const a = new Uint32Array(e.memory.buffer), b = new Uint32Array(js.buffer);
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) assert.fail(`${label}: memory differs at byte 0x${(i * 4).toString(16)}: wasm ${a[i].toString(16)} js ${b[i].toString(16)}`);
    }
  };
  return { e, js, r, same, wasmMem, jsMem };
}

const odd = [NaN, Infinity, -Infinity, -0, 0, 1e30, -1e30, 3.4e38, 1e-40];
const bits = (x) => { const b = new Float32Array([x]); return new Uint32Array(b.buffer)[0]; };

test("height: same bits as the twin, and exact at grid points", async () => {
  const { e, js, r } = await twins(11);
  for (let n = 0; n < 4000; n++) {
    const gx = n < 81 ? odd[n % 9] : (r() - 0.1) * 280, gz = n < 81 ? odd[Math.floor(n / 9)] : (r() - 0.1) * 280;
    assert.equal(bits(e.height(gx, gz)), bits(js.height(gx, gz)), `height(${gx}, ${gz})`);
  }
  for (const [i, j] of [[0, 0], [17, 200], [254, 254], [128, 3]]) {
    const k = j * GRID + i;
    assert.equal(e.height(i, j), Math.fround(js.ground[k] + js.snow[k]));
  }
  // Out of range and NaN read the nearest edge: negative and NaN read cell 0, beyond 254.999 the last cell pair.
  assert.equal(e.height(-5, NaN), e.height(0, 0));
});

test("stamp: same bits and counts as the twin, for footprints, craters and hostile arguments", async () => {
  const { e, js, r, same } = await twins(23);
  for (let n = 0; n < 400; n++) {
    let args;
    if (n % 5 === 4) args = Array.from({ length: 8 }, () => (r() < 0.5 ? odd[Math.floor(r() * 9)] : (r() - 0.3) * 300));
    else {
      const t = r() * Math.PI * 2;
      args = [r() * 270 - 8, r() * 270 - 8, Math.cos(t), Math.sin(t), 0.3 + r() * 6, 0.3 + r() * 4, r() * 0.3, r() * 0.5];
    }
    assert.equal(e.stamp(...args), js.stamp(...args), `stamp(${args})`);
  }
  same("after 400 stamps");
});

test("settle: same bits and counts as the twin across bands, refills and hostile arguments", async () => {
  const { e, js, r, same } = await twins(5);
  for (let n = 0; n < 60; n++) {
    const args = n % 6 === 5
      ? [Math.floor((r() - 0.5) * 2e9), Math.floor((r() - 0.5) * 2e9), odd[n % 9], odd[(n + 3) % 9], odd[(n + 5) % 9], odd[(n + 7) % 9]]
      : [Math.floor(r() * 260) - 3, Math.floor(r() * 80), r() * 0.6, r() * 0.1, r() * 0.05, 0.2 + r() * 0.4];
    assert.equal(e.settle(...args), js.settle(...args), `settle(${args})`);
  }
  same("after 60 settle passes");
});

test("flakes and smoke: same bits as the twin over many frames", async () => {
  const { e, js, r, same } = await twins(99);
  for (let n = 0; n < 50; n++) {
    const a = n % 10 === 9
      ? Array.from({ length: 7 }, (_, k) => odd[(n + k) % 9])
      : [r() * 0.05, n * 0.033 + r(), (r() - 0.5) * 6, (r() - 0.5) * 6, (r() - 0.5) * 20, r() * 3, (r() - 0.5) * 20];
    e.flakes(...a); js.flakes(...a);
    e.smoke(...a); js.smoke(...a);
  }
  same("after 50 frames");
});

test("snow only moves: with no refill, settle keeps the total and never leaves a cell negative", async () => {
  const { e, js } = await twins(3);
  const snow = new Float32Array(e.memory.buffer, 0x50000, GRID * GRID);
  const total = () => snow.reduce((s, v) => s + v, 0);
  const before = total();
  let moved = 0;
  for (let n = 0; n < 40; n++) moved += e.settle(1, 253, 0.25, 0.06, 0, 0.4);
  assert.ok(moved > 1000, `expected the heaps to slump, moved ${moved}`);
  assert.ok(Math.abs(total() - before) < 1e-3 * before, `total ${before} -> ${total()}`);
  assert.ok(snow.every((v) => v >= 0));
  void js;
});

test("slumping converges: no interior step stays far past talus", async () => {
  const { e } = await twins(4);
  const g = new Float32Array(e.memory.buffer, 0x10000, GRID * GRID), s = new Float32Array(e.memory.buffer, 0x50000, GRID * GRID);
  g.fill(0); s.fill(0.3);
  for (let j = 100; j < 110; j++) for (let i = 100; i < 110; i++) s[j * GRID + i] = 2; // a 1.7 m heap
  for (let n = 0; n < 1500; n++) e.settle(1, 253, 0.25, 0.06, 0, 0.4);
  let worst = 0;
  for (let j = 1; j < 253; j++)
    for (let i = 1; i < 253; i++) {
      const k = j * GRID + i;
      worst = Math.max(worst, Math.abs(s[k] - s[k + 1]), Math.abs(s[k] - s[k + GRID]));
    }
  assert.ok(worst < 0.06 + 0.01, `steepest step ${worst}`);
});

test("stamp: a footprint dents inside, heaps a rim, and leaves the edge rows and far cells alone", async () => {
  const { e } = await twins(1);
  const s = new Float32Array(e.memory.buffer, 0x50000, GRID * GRID);
  s.fill(0.4);
  const base = Math.fround(0.4);
  // A 2 x 0.8 cell boot pointing along +x at (60, 70).
  const dented = e.stamp(60, 70, 1, 0, 2, 0.8, 0.14, 0.3);
  assert.ok(dented >= 3 && dented <= 8, `dented ${dented}`);
  assert.ok(Math.abs(s[70 * GRID + 60] - 0.26) < 1e-6, "centre drops by the full depth");
  assert.ok(s[71 * GRID + 61] > base, "the rim beside the boot rises (r2 = 1.81)");
  assert.equal(s[70 * GRID + 66], base);
  assert.equal(s[75 * GRID + 60], base);
  // A crater that overlaps the border changes nothing in row and column 0 and 255.
  e.stamp(0, 255, 1, 0, 6, 6, 0.3, 0.5);
  for (let k = 0; k < GRID; k++) {
    assert.equal(s[k], base); assert.equal(s[255 * GRID + k], base);
    assert.equal(s[k * GRID], base); assert.equal(s[k * GRID + 255], base);
  }
});

test("flakes stay in the box around the camera; smoke ages stay in [0, 6)", async () => {
  const { e, js } = await twins(8);
  const x = new Float32Array(e.memory.buffer, 0x90000, FLAKES), y = new Float32Array(e.memory.buffer, 0x94000, FLAKES);
  const z = new Float32Array(e.memory.buffer, 0x98000, FLAKES), age = new Float32Array(e.memory.buffer, 0xa0600, PUFFS);
  for (let n = 0; n < 30; n++) {
    e.flakes(0.033, n * 0.033, 3, -2, 40, 2, -15);
    e.smoke(0.033, n * 0.033, 3, -2, 1, 4, 1);
  }
  for (let n = 0; n < FLAKES; n++) {
    assert.ok(Math.abs(x[n] - 40) <= 11.001 && Math.abs(z[n] + 15) <= 11.001, `flake ${n} at ${x[n]}, ${z[n]}`);
    assert.ok(y[n] >= 3.5 - 6.501 && y[n] <= 3.5 + 6.501, `flake ${n} y ${y[n]}`);
  }
  assert.ok(age.every((a) => a >= 0 && a < 6));
  void js;
});
