import { canvas, startLab } from './lab.mjs';
import { calibrate } from './calibrate.mjs';

// Compare the developed pixels, not the lossy JPEGs. Read in strips so a
// 24 MP comparison doesn't need another two full-sized image buffers.
export function difference(a, b) {
  const { width, height } = a;
  if (b.width !== width || b.height !== height) throw Error('Different render sizes');
  let total = 0, max = 0, changed = 0;
  for (let y = 0; y < height; y += 128) {
    const [left, right] = [a, b].map(c => c.getContext('2d').getImageData(0, y, width, Math.min(128, height-y)).data);
    for (let i = 0; i < left.length; i++) {
      if (i % 4 === 3) {
        if (left[i] !== right[i]) throw Error('Alpha mismatch');
        continue;
      }
      const delta = Math.abs(left[i] - right[i]);
      max = Math.max(max, delta);
      total += delta;
      if (delta) changed++;
    }
  }
  return { max, mean: total / (3 * width * height), changed };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[sorted.length - mid - 1]) / 2;
}

// Run from the browser console. Supply a decoded JPEG instead of the demo
// image to measure another photo. Times include transfers and GPU readback.
export async function benchmark(image, sizes = [[420, 280], [1600, 1066], [3024, 4032], [6000, 4000]]) {
  if (!image) {
    image = new Image();
    image.src = new URL('../coast.jpg', import.meta.url);
    await image.decode();
  }
  const pack = await (await fetch(new URL('../data/films.json', import.meta.url))).json();
  const film = pack.films.find(f => f.id === 'kodak_gold_200');
  const params = calibrate(pack, film);
  const gpu = await startLab('webgpu');
  const { vendor, architecture, isFallbackAdapter } = gpu.adapter ?? {};
  const adapter = { vendor, architecture, isFallbackAdapter };
  console.log('WebGPU adapter', adapter);
  const results = [];
  let wasm;
  try {
    wasm = await startLab('wasm');
    for (const [width, height] of sizes) {
      const source = canvas(width, height);
      const ctx = source.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, width, height);
      const exporting = Math.max(width, height) > 1600;
      const options = exporting ? { progress() {} } : {};
      const runs = exporting ? 3 : 7;
      const times = { webgpu: [], wasm: [] };
      const pair = {};
      // One unmeasured warm-up per backend and size. Alternate who goes first.
      for (let n = 0; n <= runs; n++) {
        for (const render of n % 2 ? [wasm, gpu] : [gpu, wasm]) {
          const start = performance.now();
          const output = await render(source, params, options);
          const elapsed = performance.now() - start;
          if (n) times[render.backend].push(elapsed);
          if (n === runs) pair[render.backend] = output;
          else output.width = 0;
        }
      }
      const delta = difference(pair.wasm, pair.webgpu);
      const row = { width, height, wasmMs: median(times.wasm), gpuMs: median(times.webgpu), ...delta };
      row.speedup = row.wasmMs / row.gpuMs;
      if (exporting) {
        times.jpeg = [];
        for (let n = 0; n < runs; n++) {
          const start = performance.now();
          const jpg = await new Promise(resolve => pair.webgpu.toBlob(resolve, 'image/jpeg', 0.95));
          if (!jpg || jpg.type !== 'image/jpeg') throw Error('JPEG encoding failed');
          times.jpeg.push(performance.now() - start);
        }
        row.jpegMs = median(times.jpeg);
      }
      console.table([row]);
      results.push({ ...row, times });
      source.width = pair.wasm.width = pair.webgpu.width = 0;
    }
  } finally {
    gpu.close();
    wasm?.close();
  }
  return { adapter, film: film.name, results };
}
