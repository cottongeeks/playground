import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calibrate } from './calibrate.mjs';
import { createRenderer, margin } from './wasm.mjs';

const pack = JSON.parse(readFileSync(new URL('../data/films.json', import.meta.url)));
const render = createRenderer(new WebAssembly.Module(readFileSync(new URL('../filmroom.wasm', import.meta.url))));
const params = (id, settings) => calibrate(pack, pack.films.find(f => f.id === id), settings);

// Independent flat-patch references from Bloom Pack.params and the two
// wavelength integrals in double precision. Allow one code value of rounding.
for (const [stock, warm, blue] of [
  ['kodak_gold_200', [182, 75, 41], [0, 75, 142]],
  ['kodak_portra_400', [171, 83, 49], [0, 82, 136]],
  ['fujifilm_velvia_100', [187, 84, 15], [0, 52, 184]],
  ['kodak_vision3_500t', [163, 91, 51], [0, 61, 104]],
  ['hp5_plus', [69, 69, 69], [147, 147, 147]],
]) {
  for (const [input, expected] of [[[164, 87, 54], warm], [[12, 66, 178], blue]]) {
    const result = render(params(stock, { grain: 0 }), Uint8Array.of(...input, 211), 1, 1);
    assert.ok(expected.every((v, c) => Math.abs(result[c] - v) <= 1), `${stock}: ${result}`);
    assert.equal(result[3], 211);
  }
}

assert.equal(pack.films.length, 25);
for (const film of pack.films) {
  const p = calibrate(pack, film, { grain: 0 });
  const mid = render(p, Uint8Array.of(119, 119, 119, 255), 1, 1);
  assert.ok(Math.abs(0.2126 * mid[0] + 0.7152 * mid[1] + 0.0722 * mid[2] - 119) < 3, film.id);
  const input = Uint8Array.of(211, 30, 64, 255, 4, 38, 144, 128);
  assert.deepEqual(render(calibrate(pack, film, { intensity: 0 }), input.slice(), 2, 1), input);
}

// Grain, local exposure and blur must line up when the worker changes strips.
const width = 311, height = 193, row = width * 4;
const raw = Uint8Array.from({ length: row * height }, (_, i) => (i * 31 + (i >> 5)) % 256);
const p = params('kodak_vision3_500t_noremjet', { diffuse: 0.5, edges: -1, grain: 2 });
const whole = render(p, raw.slice(), width, height);
const pad = margin(p, width), start = 90, end = 110;
const strip = render(p, raw.slice((start - pad) * row, (end + pad) * row), width, height, start - pad);
assert.ok(whole.subarray(start * row, end * row).every((v, i) => Math.abs(v - strip[pad * row + i]) <= 1));

for (const id of ['kodak_gold_200', 'fujifilm_velvia_100']) {
  const spots = [{ x: 0.25, y: 0.5, r: 0.15, ev: 1 }, { x: 0.75, y: 0.5, r: 0.15, ev: -1 }];
  const image = render(params(id, { grain: 0, spots }), new Uint8Array(row).fill(119), width, 1);
  assert.ok(image[4 * 78] > image[4 * 155] + 10 && image[4 * 233] < image[4 * 155] - 10);
}
console.log('Filmroom: stock response, intensity, tiled rendering and local exposure passed.');
