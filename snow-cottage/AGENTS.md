# snow-cottage: technical notes

One offline HTML page: snow physics in hand-written wasm (`src/wasm32/snow.hex`), WGSL materials
(`materials/`) that vgpu paints at load, a vgpu WebGPU renderer (`web/src/gpu.js`, `scene.wgsl`,
`bake.wgsl`), and Web Audio, bundled by `web/build.mjs` into `snow-cottage.html` (git-ignored).
There is no WebGL or CPU fallback: the page needs WebGPU.

`README.md` is for a curious general audience: what the page is, how to run it, the controls. Keep
technical detail here.

## Commands

| Command | Result |
| --- | --- |
| `npm ci` | Install esbuild, pngjs and vgpu |
| `./check.sh` | Every gate on the module, the twin and the page. Needs `zero` >= 0.20.0 (`export PATH="$HOME/.zerolang/bin:$PATH"`) and `jq` |
| `npm test` | Only the differential tests (V8 runs `snow.wasm` against the JS twin) |
| `npm run build` | `snow-cottage.html`; `node web/build.mjs --dev dev.html` writes an unminified copy with a source map |
| `npm run bake` | Renders the eight materials and five foliage cards headless, checks each material tiles exactly and each card keeps its shape, and writes `materials/out/sheet.png` to look at. The page does not use its output. Ignore the Vulkan warnings |

## What each gate proves

| Gate | Command | Result |
| --- | --- | --- |
| Framing | `zero fmt --check`, `zero lint`, `zero lint-offsets` | every ruler offset and comment matches its bytes |
| Packing | `zero pack` | 3,464 bytes, 0 gaps, the same bytes as the committed `snow.wasm` |
| Validation | `zero validate-wasm --require-padded` | zero imports, 6 functions, fixed memory, SIMD |
| Static verification | `zero verify-wasm-leaf`, browser and kernel profiles | all 6 loops bounded, all 50 memory accesses in bounds |
| Interpreter | `zero trace` | hand-worked values for `height`, `stamp`, `settle` and `smoke` |
| Differential | `node --test tests/` | V8 runs the module against the JS twin bit for bit, on random and hostile arguments, plus conservation and convergence properties |
| Page | `npm run build` | one file under 400 KB that carries the module and the 15 prepared shaders and loads nothing else |

`zero prove` does not model floating point, so the formulas have no SMT proofs; the traces and the
differential tests stand in for them.

## The wasm module

- Exports `height`, `stamp` (boot prints and craters, an ellipse with a heaped rim), `settle`
  (snow slides wherever a step between cells is steeper than `TALUS`, about 37 degrees, and
  falling snow refills hollows up to `CAP`), `flakes` (4,096 flakes in f32x4 SIMD) and `smoke`
  (128 puffs). The snowpack is a 256 x 256 grid at 10 cm; `main.js` settles one band of 32 rows a
  frame. Memory layout: top of `web/src/physics.js`.

- `snow.hex` is the source and `snow.wasm` is packed from it; never edit the `.wasm`. `check.sh`
  fails if the hex packs to bytes other than the committed `snow.wasm`, so pack and commit both.
- After editing the hex, run `zero fmt --target wasm32-browser --fix-sizes --require-padded --file src/wasm32/snow.hex`
  to fill in the `0000:` offsets and `??` size bytes, then `zero pack --file src/wasm32/snow.hex --out snow.wasm --no-compact`.
- The verifier rejects signed loop guards (`loop-wrap-unsafe`): count with exclusive ends and
  `i32.lt_u` or `i32.ge_u`. Mask every dynamic index (`& MASK`, then shift) so it can bound accesses.
- A comment that starts `; locals: ...` parses as a label. Write `; locals are ...`.
- `intent.md` is the module's contract and `web/src/physics.js` its JS twin. Change all three
  together: the twin must follow the module's operation order and round with `Math.fround` at
  every step, or the bit-for-bit tests fail.
- `zero prove` does not model floats; there are no SMT specs here.

## The page

- Y is up, metres. Grid cell `(i, j)` is at `x = (i - 127.5) * 0.1`, `z = (j - 127.5) * 0.1`
  (`toGrid` in `web/src/world.js`). Everything placed in the scene lives in `world.js`.
- `world.js` builds the ground and the first snowpack; `meshes.js` the cottage, trees, rocks, the
  simulated grid and the far mountains; `gpu.js` creates the GPU resources and draws each frame;
  `scene.wgsl` holds every pass; `audio.js` the sound; `main.js` input, wind, snowballs and the
  frame loop. `physics.js` is the wasm loader plus the JS twin, which only the tests run.
- `build.mjs` prepares every `.wgsl` import for vgpu in Node (imports inlined, comments stripped),
  so the page carries no WGSL parser. `scene.wgsl` declares all bindings once and every draw sets
  them all; a shadow caster binds a stand-in for the shadow map it draws into.
- Mesh layers (`L` in `meshes.js`): 0-7 the tiling materials in `MATERIALS` order, 8 log end,
  9 glass, 10 flat, 11 ice, 12-16 foliage in `FOLIAGE` order (`gpu.js`). The texture array holds
  materials in layers 0-7, their normals in 8-15 and foliage in 16-20, so a new material shifts
  those offsets in `scene.wgsl` and `bake.wgsl`. Keep `LAYERS` and `FOLIAGE` in `bake.mjs` in step.
- WGSL rejects implicit derivatives in non-uniform control flow; `scene.wgsl` turns that
  diagnostic off because its branches follow per-triangle layers. Vertex shaders must use
  `textureSampleLevel` or storage buffers.
- Each frame (`gpu.js`): the snowpack, and the flakes and smoke as one block, are written from the
  wasm memory into read-only storage buffers that the vertex shaders index; nothing is converted
  in JS. The sun's 2048 x 2048 shadow map is redrawn only when the sun direction changes. One pass
  on an MSAA surface then draws sky, far mountains, snowpack, statics (alpha to coverage for the
  foliage cards), the cloud sea at y = -110, and sprite batches (smoke, flakes, spray, window
  halos, the held snowball). Depth is reversed `depth32float` with the far plane at infinity, so
  draws compare `greater-equal` and the pass clears depth to 0.
- `main.js` keeps at most one frame waiting on the GPU (it waits on the previous frame's `done`
  before requesting the next), so a slow GPU drops frames instead of building up lag.
- At load `gpu.js` renders each material effect into a 256 x 256 target, copies it into its
  layer, then `bake.wgsl` derives the normals and box-filters 9 mip levels (sRGB layers averaged
  as linear light). Albedo is stored as sRGB in `rgba8unorm`, so shaders decode it with
  `linear()`.
- Sound (`audio.js`): one pink-noise loop through filters for wind rumble, howl, whistle, blowing
  snow, boughs and the stove, plus synthesized boot crunches, crackles, snowball hits, timber
  creaks, alpine choughs and a boreal owl. `main.js` feeds it wind, snowfall and distances every
  0.1 s. It starts off; the graph is built on the first press of the sound button.
  `createAudio(context)` takes an optional context; pass an `OfflineAudioContext` to render the
  soundscape to a buffer when checking it.

## Checking it visually

- Orbs have no GPU. Headless Chromium gets WebGPU through SwiftShader only in a secure context
  (`http://localhost:<port>`, not `127.0.0.1`) with agent-browser's `--webgpu` flag and
  `--args "--headless=new"`, and takes seconds per frame; use a small viewport. Each frame advances the
  simulation by at most 0.05 s, so wait in simulated time and use URL parameters instead of the
  buttons, whose fades take 2.5 simulated seconds.
- `?t=day|sunset|night` sets the time of day, `?view=x,z,yaw,pitch` places the walker, and
  `?scale=N` the resolution scale. `window.summit` exposes `player`, `setMode`, `throwAt([x, y, z])`
  for scripted walks and throws, `frames` (a frame counter, for measuring frame rate), and
  `capture()`, which resolves to a PNG data URL of the next frame.
- In the orb, screenshots and `canvas.toDataURL` hang on a WebGPU canvas; `capture()` reads the
  frame back through vgpu instead. A CDP `eval` that awaits it times out, so start it, store the
  result on `window`, and read that in a later `eval`.
- For a real GPU, start a Mac satellite: its Chrome gets the Apple GPU through WebGPU, and the page
  ran there at 60 fps at 2560 x 1106 with 4x MSAA. Drive it over CDP (`--remote-debugging-port`),
  with the page served on `localhost`.

## The README animation

`docs/summit.webp` is a 27 s recording made on a Mac satellite: Chrome at 1280 x 720, the canvas
(`captureStream(60)`) and the Web Audio output recorded together by `MediaRecorder`. To tap the
audio, patch `AudioNode.prototype.connect` to also feed a `MediaStreamDestination` before pressing
the sound button. The script walks toward the cottage, sets sunset, throws onto the roof, sets
night and tilts the view up. Convert it with `ffmpeg -vf fps=8,scale=800:-2` to PNG frames, then
`img2webp -loop 0 -kmin 0 -kmax 1 -lossy -q 50 -m 4 -d 125` (about 4.7 MB). Keep every frame a
keyframe: frame diffs, from ffmpeg's `libwebp_anim` or `img2webp` without `-kmax 1`, leave blocks in
the aurora and the night sky.
