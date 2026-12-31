import { canvas, startLab } from './lab.mjs';
import { calibrate } from './calibrate.mjs';
import { difference } from './benchmark.mjs';

// Run in a browser. Compare the actual worker and shader outputs before the
// JPEG encoder can hide differences in grain, exposure or tile boundaries.
const pack = await (await fetch(new URL('../data/films.json', import.meta.url))).json();
const photo = new Image();
photo.src = new URL('../coast.jpg', import.meta.url);
await photo.decode();
const gpu = await startLab('webgpu');
let cpu;
try {
  cpu = await startLab('wasm');
  const cases = pack.films.map(f => [f.id]);
  cases.push(
    ['kodak_portra_400', { intensity: 0 }],
    ['fujifilm_velvia_100', { cross: true, fade: 0.2, grain: 0 }],
    ['hp5_plus', { paper: 'mgsplit', split: 0.76, tone: 0.5 }],
    ['kodak_ultramax_400', {}, 5000, 143], // Dye cloud at the 0.25 px threshold.
    ['kodak_vision3_500t_noremjet', {
      grain: 2, halation: 3, diffuse: 0.43, edges: -1.5, format: 24,
      spots: [{ x: 0.482, y: 0.515, r: 0.071, ev: 1.75 }],
    }, 2011, 1849], // The exposure spot crosses both tile boundaries.
  );
  for (const [id, look, width = 317, height = 219] of cases) {
    const source = canvas(width, height);
    source.getContext('2d', { willReadFrequently: true }).drawImage(photo, 0, 0, width, height);
    const params = calibrate(pack, pack.films.find(f => f.id === id), look);
    const reference = await cpu(source, params);
    const output = await gpu(source, params);
    const { mean, max } = difference(reference, output);
    if (max > 3 || mean > 0.01 || (look?.intensity === 0 && difference(source, output).changed)) {
      throw Error(`${id} ${width}×${height}: RGB deviation max ${max}, mean ${mean}`);
    }
    source.width = reference.width = output.width = 0;
  }
  console.log(`Filmroom: ${cases.length} WebGPU / Wasm comparisons passed.`);
} finally {
  cpu?.close();
  gpu.close();
}
