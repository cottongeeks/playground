# Filmroom

A browser darkroom with 25 film stocks. Open a photo, drop one onto the page, or paste it. The filmstrip shows **your picture** developed on each stock. All processing happens on your device, including JPEG export. There is no upload, account or server-side image processor.

![Filmroom shows a car on the coast, with the color original on the left and the black-and-white Ilford HP5 Plus print on the right.](docs/hp5-plus.jpg)

## Try it

Serve this folder over HTTP. The compiled [WebAssembly module](filmroom.wasm), sample picture, font and film data are included, so you don't need a compiler or a package install to run it. From the repository root:

```sh
python3 -m http.server 8000 --directory Filmroom
```

Visit `http://localhost:8000` in a modern browser. WebGPU requires localhost or HTTPS. Filmroom uses the GPU for previews, the filmstrip and exports when available. If the browser has no hardware adapter, shader setup fails or the GPU disconnects, Filmroom retries with WebAssembly SIMD and up to four module workers. Click **Photos stay on your device** to check the active renderer.

Opening `index.html` directly from disk won't work. For hosting under a subpath, copy the folder intact and serve `.mjs` as JavaScript, `.wgsl` as text and `.wasm` as `application/wasm`.

Try **HP5 Plus → Paper & print → Split grade** to balance the soft and hard exposures. Add a dodge or burn spot, drag the circle over the photo and change its exposure. Or choose **Velvia 100 → Film process → Cross-process** to print a slide stock as a negative.

| Control | Action |
| --- | --- |
| C | Toggle the draggable before/after divider |
| Hold Space | Show the original |
| F / Escape | Toggle the large preview / return to the editor |
| Ctrl or Cmd + Z / Shift + Z with the same modifier | Undo / redo |
| Double-click a slider | Restore its starting value |
| Arrow keys on a selected spot | Move it in 1% steps |

The editor uses browser-decoded images such as JPEG, PNG and WebP. It works in 8-bit sRGB, flattens transparency on white and doesn't develop camera RAW files or preserve EXIF. To limit memory use, it scales images above 24 megapixels or 8,192 pixels on either side at import. **Export JPG** renders at the size shown in the editor, even when the working preview is smaller. Download before closing the tab or opening another image; edits live only in memory.

## WebGPU and Wasm benchmarks

On an Apple M4 Pro running macOS 27.0.1 and headless Chrome 159.0.8154.113, WebGPU rendered the 24 MP photo about **15× faster** than four Wasm workers. Chrome reported `apple / metal-3` with `isFallbackAdapter: false`. These measurements are for that Mac, not a phone.

| Gold 200, default settings | Wasm | WebGPU | Render speedup | JPEG encode |
| --- | ---: | ---: | ---: | ---: |
| 420 × 280 draft | 34.7 ms | 3.4 ms | 10.2× | |
| 1600 × 1066 landscape preview | 268.1 ms | 18.8 ms | 14.3× | |
| 1200 × 1600 portrait preview | 262.0 ms | 21.2 ms | 12.4× | |
| 3024 × 4032 (12.2 MP) | 1706.9 ms | 126.6 ms | 13.5× | 55.4 ms |
| 6000 × 4000 (24 MP) | 4314.3 ms | 288.2 ms | 15.0× | 160.9 ms |

The inputs were two high-quality JPEGs resized by Unsplash: [landscape](https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=6000&h=4000&q=95&fm=jpg) and [night](https://images.unsplash.com/photo-1519608487953-e999c86e7455?fit=crop&w=3024&h=4032&q=96&fm=jpg). Each engine read the same decoded sRGB canvas. Times include pixel transfers, all film passes, readback and output canvas writes. They exclude loading, decoding, calibration, compilation and screen painting. The separate encode column measures the browser's JPEG encoder at quality 0.95 on the WebGPU output. The benchmark alternates engine order after one warm-up per size and reports medians of seven preview or three full-size runs.

The largest pre-encode difference was **one step out of 255**. On the 24 MP image, 8,557 of 72 million RGB channel values differed. This compares the two Filmroom engines, not Filmroom to native Bloom.

To rerun the [benchmark](engine/benchmark.mjs), open Filmroom, let the filmstrip finish and run this in the browser console. With no arguments it resizes the bundled sample to four test sizes. To reproduce a row with another decoded image, pass `benchmark(image, [[6000, 4000]])`. The result includes the adapter and individual timings. Explicit renderer requests never silently switch to the other engine.

```js
const { benchmark } = await import('./engine/benchmark.mjs');
await benchmark();
```

Run `await import('./engine/test-webgpu.mjs')` in a fresh tab's console to compare all 25 stocks and selected process, grain, local exposure and tile-boundary cases against Wasm.

## Rebuild the Wasm filter

The build uses [Blood](https://blood-lang.org/) **0.0.28**, Clang, LLD (`wasm-ld`) and Node.js. From the repository root:

```sh
Filmroom/engine/build.sh
```

The script checks [the Blood package](engine/package.blood), compiles [render.blood](engine/render.blood) to `wasm32-unknown-unknown` and tests the resulting binary. Run `node Filmroom/engine/test.mjs` to test the included module alone. Tests cover color patches, neutral gray, zero intensity, alpha preservation, strip boundaries and local exposure.

## Use the renderer on a canvas

This example runs in an ES module served from `Filmroom/`. It changes the RGBA bytes in place and leaves alpha alone. Reuse the compiled module and renderer across edits.

```js
import { calibrate } from './engine/calibrate.mjs';
import { createRenderer } from './engine/wasm.mjs';

const pack = await (await fetch('./data/films.json')).json();
const module = await WebAssembly.compileStreaming(fetch('./filmroom.wasm'));
const render = createRenderer(module);
const film = pack.films.find(f => f.id === 'kodak_portra_400');
const params = calibrate(pack, film, { exposure: 0.25, grain: 0.8 });
const ctx = document.querySelector('canvas').getContext('2d');
const image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
render(params, image.data, image.width, image.height);
ctx.putImageData(image, 0, 0);
```

For interactive use and larger photos, use the editor's [renderer](engine/lab.mjs) instead. Reuse `develop` across edits and call `develop.close()` when done. Pass `'webgpu'` or `'wasm'` to `startLab` to force one engine for testing.

```js
import { startLab } from './engine/lab.mjs';

const develop = await startLab();
const result = await develop(sourceCanvas, params);
console.log(develop.backend); // 'webgpu' or 'wasm'
```

[Calibration](engine/calibrate.mjs) fits the film curves, light, paper and viewing transform once per edit in JavaScript. Both engines expose three layers, simulate diffusion, halation, inhibition between layers and grain, then compute transmission at 41 wavelengths from 380 to 780 nm. Negatives go through a second spectral pass for the paper. Slides are viewed directly. Intensity and fade are finishing controls.

[WebGPU](engine/webgpu.mjs) keeps intermediate float32 layers in reusable GPU buffers and runs [WGSL compute shaders](engine/film.wgsl) on overlapping tiles. Wasm workers process overlapping strips in independent memories. Both discard the overlap after blurring and generate grain in full-photo coordinates to avoid seams. WebGPU renders the full working preview during edits. Wasm shows a smaller draft first.

Bloom uses Blood for calibration and Apple's Metal for rendering. Filmroom's shaders can run through Metal on a Mac, but are independent of Bloom's shader source. WebGPU evaluates spectral transmission directly while Wasm interpolates a table. Both use approximate wide blurs and Filmroom's own deterministic noise, so don't expect a pixel-perfect match to Bloom. Grain also changes with render resolution. Some physical parameters are estimates, as described in the [Film Lab notes](https://github.com/almonk/bloom/blob/main/docs/film-lab.md).

## Credits

- [Bloom](https://github.com/almonk/bloom) by **Alasdair Monk** inspired the photographic process, stock controls and darkroom UI. Reference: [the version studied](https://github.com/almonk/bloom/tree/24007e130e431b5ac2bc28b865dccfc23188872a), including `film.blood`, `resources/film.metal` and `native/lab.m`. Filmroom includes the licensed data pack, not Bloom's application source.
- Color film and paper profiles: © 2026 **Andrea Volpato**, [spektrafilm](https://github.com/andreavolpato/spektrafilm), [CC BY-SA 4.0](data/FILM_DATA_LICENSE.txt). Bloom resampled the profiles to 10 nm and digitized black-and-white curves and Multigrade grades from Kodak and Ilford datasheets. Filmroom distributes Bloom's [films.json](data/films.json) unchanged under the same license. See [data provenance](data/CHANGELOG.txt). The profile license does not apply to photos you develop.
- The filmstrip, adjustment panel and export flow draw on the earlier [Filmroom prototype](https://filmroom-lab-7e46.halekangaroo128.chatgpt.site) and its [design conversation](https://chatgpt.com/share/6b3194e4-c538-83eb-8368-70cfad9f196f).
- [Blood](https://blood-lang.org/) by Anomaly, [MIT](engine/BLOOD-LICENSE.txt). [Inter](https://github.com/rsms/inter) by the Inter Project Authors, [SIL Open Font License 1.1](INTER-LICENSE.txt). The coastal sample image was generated for this project with Amp's Painter.

Filmroom is independent of Bloom and the film manufacturers. Stock names identify the emulsions being simulated.
