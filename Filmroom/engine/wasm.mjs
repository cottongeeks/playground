// Share the compiled module, never the heap, between workers.
export function createRenderer(module) {
  const wasm = new WebAssembly.Instance(module).exports;
  wasm.__wasm_call_ctors();
  return (params, bytes, width, height, top = 0) => {
    const size = params.byteLength + bytes.byteLength;
    const p = wasm.blood_alloc(size, 16) >>> 0;
    if (!p) throw Error('Not enough memory to develop this photo.');
    const image = p + params.byteLength;
    new Float32Array(wasm.memory.buffer, p, params.length).set(params);
    new Uint8Array(wasm.memory.buffer, image, bytes.length).set(bytes);
    const ok = wasm.filmroom_render(p, params.length, image, bytes.length, width, height, top);
    // The renderer can grow memory, invalidating any earlier typed views.
    bytes.set(new Uint8Array(wasm.memory.buffer, image, bytes.length));
    wasm.blood_free(p, size);
    if (!ok) throw Error('Invalid film parameters or image dimensions.');
    return bytes;
  };
}

// Borrow the neighbouring rows touched by all successive blur kernels.
export function margin(p, longest) {
  const pixel = longest / p[46];
  const halo = p[38] > 0.0005 ? 2.2 * p[41] * pixel : 0;
  const diffusion = p[51] > 0 ? longest * 0.016 : 0;
  return 8 + Math.ceil(3 * (diffusion + halo + (p[48] + p[49]) * pixel));
}
