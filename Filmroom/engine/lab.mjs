import { margin } from './wasm.mjs';
import { createGPU } from './webgpu.mjs';

export function canvas(width, height) {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  return el;
}

// Explicit backends are strict so a benchmark can never time a silent fallback.
export async function startLab(mode = 'auto') {
  if (mode === 'wasm') return startWasm();
  let device, render;
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter || (mode === 'auto' && adapter.info?.isFallbackAdapter)) {
      if (mode === 'webgpu') throw Error('WebGPU is unavailable.');
      return startWasm();
    }
    device = await adapter.requestDevice();
    render = await createGPU(device);
    develop.adapter = adapter.info;
  } catch (error) {
    device?.destroy();
    if (mode === 'webgpu') throw error;
    console.warn('WebGPU initialization failed. Using Wasm.', error);
    return startWasm();
  }

  // Serialize use of the shared GPU buffers. Pending edits take precedence
  // over filmstrip thumbnails and superseded drafts never reach the device.
  const waiting = [];
  let fallback, lost;
  device.lost.then(info => { lost = Error(info.message || 'WebGPU device lost.'); });
  function develop(source, params, options = {}) {
    if (fallback) return fallback.then(cpu => cpu(source, params, options));
    return new Promise((resolve, reject) => {
      waiting.push({ source, params, options, resolve, reject });
      if (waiting.length === 1) drain();
    });
  }
  async function drain() {
    while (waiting.length) {
      const { source, params, options, resolve, reject } = waiting[0];
      try {
        if ((options.superseded ?? options.cancelled)?.()) resolve(null);
        else {
          if (lost) throw lost;
          const out = canvas(source.width, source.height);
          device.pushErrorScope('validation');
          device.pushErrorScope('out-of-memory');
          let result, errors;
          try { result = await render(source, out, params, options); }
          finally { errors = await Promise.all([device.popErrorScope(), device.popErrorScope()]); }
          if (lost || errors.some(Boolean)) throw lost || Error(errors.find(Boolean).message);
          resolve(result);
        }
      } catch (error) {
        if (mode === 'webgpu') reject(error);
        else {
          console.warn('WebGPU render failed. Retrying with Wasm.', error);
          device.destroy();
          develop.backend = 'wasm';
          fallback = startWasm();
          for (const job of waiting.splice(0)) job.resolve(develop(job.source, job.params, job.options));
          return;
        }
      }
      waiting.shift();
      waiting.sort((a, b) => (a.options.priority ?? 1) - (b.options.priority ?? 1));
    }
  }
  develop.backend = 'webgpu';
  develop.close = () => fallback ? fallback.then(cpu => cpu.close()) : device.destroy();
  return develop;
}

// Don't copy source pixels until a worker is available, especially for large
// exports with overlapping strips.
async function startWasm() {
  const response = await fetch(new URL('../filmroom.wasm', import.meta.url));
  const module = await WebAssembly.compile(await response.arrayBuffer());
  const queue = [];
  const workers = Array.from({ length: Math.min(4, navigator.hardwareConcurrency || 2) }, () => {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
    worker.postMessage(module);
    worker.onmessage = ({ data }) => {
      const job = worker.job;
      worker.job = null;
      if (data.error) job.reject(Error(data.error));
      else job.resolve(data.image);
      drain();
    };
    worker.onerror = () => {
      const error = Error('Could not start the film renderer. Reload to try again.');
      worker.job?.reject(error);
      for (const job of queue.splice(0)) job.reject(error);
    };
    return worker;
  });

  function drain() {
    for (const worker of workers) {
      if (worker.job) continue;
      while (queue.length) {
        const job = queue.shift();
        if (job.cancelled()) { job.resolve(null); continue; }
        try {
          const data = job.read();
          worker.postMessage(data, [data.image.data.buffer]);
          worker.job = job;
          break;
        } catch (error) { job.reject(error); }
      }
    }
  }

  async function process(source, params, { priority = 1, cancelled = () => false, superseded = cancelled, progress } = {}) {
    const { width, height } = source;
    const output = canvas(width, height);
    const ctx = output.getContext('2d');
    const pad = margin(params, Math.max(width, height));
    const target = progress ? 640000 : 140000;
    const count = Math.ceil(height / Math.max(2 * pad, target / width));
    let done = 0;
    const strips = Array.from({ length: count }, async (_, i) => {
      const y = Math.floor(i * height / count), end = Math.floor((i + 1) * height / count);
      const top = Math.max(0, y - pad), bottom = Math.min(height, end + pad);
      const result = await new Promise((resolve, reject) => {
        const read = () => ({ params, image: source.getContext('2d').getImageData(0, top, width, bottom - top), height, top });
        queue.push({ read, priority, resolve, reject, cancelled: superseded });
      });
      if (result && !cancelled()) {
        ctx.putImageData(result, 0, top, 0, y - top, width, end - y);
        done++;
        progress?.(done / count);
      }
    });
    queue.sort((a, b) => a.priority - b.priority);
    drain();
    await Promise.all(strips);
    return cancelled() || done !== count ? null : output;
  }
  process.backend = 'wasm';
  process.close = () => workers.forEach(worker => worker.terminate());
  return process;
}
