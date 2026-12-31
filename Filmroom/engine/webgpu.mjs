import { margin } from './wasm.mjs';

// Match render.blood's fixed, coordinate-indexed grain distribution, including
// the rounding of its angles. The same table serves every stock and tile.
function normalTable() {
  const values = new Float32Array(4096);
  for (let i = 0; i < 2048; i++) {
    const a = Math.imul(i, 0x7feb352d);
    const b = Math.imul(a ^ (a >>> 15), 0x846ca68b);
    const hash = (b ^ (b >>> 16)) >>> 0;
    const angle = Math.fround(Math.fround(hash) * Math.fround(2 * Math.PI / 2 ** 32));
    const radius = Math.sqrt(-2 * Math.log((i + 0.5) / 2048));
    values[i * 2] = radius * Math.cos(angle);
    values[i * 2 + 1] = radius * Math.sin(angle);
  }
  return values;
}

export async function createGPU(device) {
  const response = await fetch(new URL('./film.wgsl', import.meta.url));
  if (!response.ok) throw Error(`Film shader unavailable (${response.status})`);
  const module = device.createShaderModule({ code: await response.text() });
  const types = ['uniform', 'read-only-storage', 'storage', 'storage', 'storage', 'storage', 'storage'];
  const bindings = device.createBindGroupLayout({ entries: types.map((type, binding) => ({
    binding, visibility: GPUShaderStage.COMPUTE, buffer: { type, hasDynamicOffset: binding === 0 },
  })) });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [bindings] });
  const pipelines = {};
  await Promise.all(['expose', 'gaussian', 'box', 'scatter', 'layers', 'develop'].map(async entryPoint => {
    pipelines[entryPoint] = await device.createComputePipelineAsync({ layout, compute: { module, entryPoint } });
  }));

  const { STORAGE, COPY_SRC, COPY_DST, MAP_READ, UNIFORM } = GPUBufferUsage;
  const buffer = (size, usage) => device.createBuffer({ size, usage });
  const params = buffer((1822 + 4096) * 4, STORAGE | COPY_DST);
  device.queue.writeBuffer(params, 1822 * 4, normalTable());
  // Eight possible blurs, each at most six sweeps, and five image passes.
  // Each dispatch gets its own 256-byte aligned uniform offset in one upload.
  const commands = new ArrayBuffer(64 * 256);
  const uniforms = buffer(commands.byteLength, UNIFORM | COPY_DST);
  let layers = [], rgba, readback;
  const groups = new Map();
  function reserve(pixels) {
    if (rgba && rgba.size >= pixels * 4) return;
    groups.clear();
    for (const buf of layers) buf.destroy();
    rgba?.destroy();
    readback?.destroy();
    const size = Math.ceil(pixels / 65536) * 65536 * 4;
    rgba = buffer(size, STORAGE | COPY_SRC | COPY_DST);
    readback = buffer(size, MAP_READ | COPY_DST);
    layers = Array.from({ length: 5 }, () => buffer(size * 4, STORAGE | COPY_SRC | COPY_DST));
  }

  function group(first, second) {
    const key = first * 5 + second;
    if (!groups.has(key)) {
      const indices = [first, second, ...[0, 1, 2, 3].filter(i => i !== first && i !== second).slice(0, 2)];
      const buffers = [uniforms, params, rgba, ...indices.map(i => layers[i])];
      groups.set(key, device.createBindGroup({ layout: bindings, entries: buffers.map((buffer, binding) => ({
        binding, resource: { buffer, size: binding === 0 ? 32 : buffer.size },
      })) }));
    }
    return groups.get(key);
  }

  async function tile(image, x, y, width, height, p) {
    const w = image.width, h = image.height;
    const longest = Math.max(width, height), pitch = Math.fround(p[46] / longest);
    const bytes = image.data.byteLength;
    reserve(w * h);
    const encoder = device.createCommandEncoder();
    let offset = 0;
    function run(name, first = 0, second = 1, axis = 0, sigma = 0) {
      new Uint32Array(commands, offset, 7).set([w, h, x, y, width, height, axis]);
      new Float32Array(commands, offset + 28, 1)[0] = sigma;
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipelines[name]);
      pass.setBindGroup(0, group(first, second), [offset]);
      const step = name === 'box' ? 32 : 1;
      pass.dispatchWorkgroups(Math.ceil(w / (axis ? 8 : 8 * step)), Math.ceil(h / (axis ? 8 * step : 8)));
      pass.end();
      offset += 256;
    }
    function blur(layer, sigma) {
      // Blood compares f32 values. Round before choosing a kernel, not just
      // when uploading it, or exact thresholds can switch blur types.
      sigma = Math.fround(sigma);
      if (sigma < 0.25) return;
      const wide = sigma >= 1.5;
      for (let i = 0; i < (wide ? 3 : 1); i++) {
        run(wide ? 'box' : 'gaussian', layer, 4, 0, sigma);
        run(wide ? 'box' : 'gaussian', 4, layer, 1, sigma);
      }
    }
    function scatter(sigma, ratio, halo) {
      encoder.copyBufferToBuffer(layers[0], 0, layers[1], 0, bytes * 4);
      encoder.copyBufferToBuffer(layers[0], 0, layers[2], 0, bytes * 4);
      blur(1, sigma);
      blur(2, Math.fround(sigma) * Math.fround(ratio));
      run('scatter', 0, 1, 0, Number(halo));
    }

    run('expose');
    if (p[51] > 0) scatter(longest * Math.fround(0.004), 4, false);
    blur(0, p[48] / pitch);
    if (p[38] > 0.0005) scatter(p[41] / pitch, 2.2, true);
    run('layers');
    if (!p[10]) blur(1, p[49] / pitch);
    if (p[42] > 0) {
      const sigma = 0.32 * p[45] / pitch;
      blur(2, Math.hypot(sigma, 0.29));
      blur(3, Math.hypot(2.3 * sigma, 0.29));
    }
    run('develop');
    encoder.copyBufferToBuffer(rgba, 0, readback, 0, bytes);
    device.queue.writeBuffer(rgba, 0, image.data);
    device.queue.writeBuffer(uniforms, 0, commands, 0, offset);
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ, 0, bytes);
    image.data.set(new Uint8Array(readback.getMappedRange(0, bytes)));
    readback.unmap();
  }

  // Keep all intermediate layers on the device. A fixed tile budget avoids
  // allocating five full-size float images for a 24 MP JPEG.
  return async function render(source, output, p, { cancelled = () => false, progress }) {
    const { width, height } = source;
    const ctx = output.getContext('2d');
    const pad = margin(p, Math.max(width, height));
    const edge = Math.max(1, 1792 - 2 * pad);
    const cols = Math.ceil(width / edge), rows = Math.ceil(height / edge);
    device.queue.writeBuffer(params, 0, p);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        if (cancelled()) return null;
        const left = Math.floor(col * width / cols), right = Math.floor((col+1) * width / cols);
        const top = Math.floor(row * height / rows), bottom = Math.floor((row+1) * height / rows);
        const x = Math.max(0, left-pad), y = Math.max(0, top-pad);
        const w = Math.min(width, right+pad)-x, h = Math.min(height, bottom+pad)-y;
        const image = source.getContext('2d').getImageData(x, y, w, h);
        await tile(image, x, y, width, height, p);
        if (cancelled()) return null;
        ctx.putImageData(image, x, y, left-x, top-y, right-left, bottom-top);
        progress?.((row * cols + col + 1) / (rows * cols));
      }
    }
    return output;
  };
}
