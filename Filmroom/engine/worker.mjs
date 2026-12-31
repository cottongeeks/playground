import { createRenderer } from './wasm.mjs';

let module, render;
self.onmessage = ({ data }) => {
  if (data instanceof WebAssembly.Module) {
    module = data;
    return;
  }
  try {
    render ??= createRenderer(module);
    const { params, image, height, top } = data;
    render(params, image.data, image.width, height, top);
    postMessage({ image }, [image.data.buffer]);
  } catch (err) {
    render = null; // A trapped Wasm instance cannot be reused.
    postMessage({ error: err.message });
  }
};
