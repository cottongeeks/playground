# snow-cottage: technical notes

One offline HTML page: snow physics in hand-written wasm (`src/wasm32/snow.hex`), vgpu-baked
materials (`materials/`), a WebGL2 renderer with a CPU fallback, and Web Audio, all in `web/src/`, bundled by
`web/build.mjs` into `snow-cottage.html` (git-ignored).

## Commands

| Command | Result |
| --- | --- |
| `npm ci` | Install esbuild, pngjs and vgpu |
| `./check.sh` | Every gate on the module, the twin and the page. Needs `zero` >= 0.20.0 (`export PATH="$HOME/.zerolang/bin:$PATH"`) and `jq` |
| `npm test` | Only the differential tests (V8 runs `snow.wasm` against the JS twin) |
| `npm run build` | `snow-cottage.html`; `node web/build.mjs --dev dev.html` writes an unminified copy with a source map |
| `npm run bake` | Re-renders the eight materials and five foliage cards on the CPU, checks each material tiles exactly, and rewrites `materials/atlas-*.webp`. Ignore the Vulkan warnings |

## The wasm module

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
  simulated grid and the far mountains; `render.js` draws; `shaders.js` holds the GLSL;
  `cpu.js` draws the same scene without a GPU; `audio.js` the sound; `main.js` input, wind,
  snowballs and the frame loop.
- Material layer order is `LAYERS` in `materials/bake.mjs`, then `FOLIAGE` from layer 12; both
  renderers and the `L` enum in `meshes.js` depend on it. A new layer needs a colour in both: a
  shader branch, and in `cpu.js` an atlas layer or a case in `relight`.
- `cpu.js` lights vertices once per change of light and then only transforms, fogs and fills
  triangles, so keep per-pixel work out of its triangle loop. Its far mountain is a coarser
  `buildFar` mesh.
- `createAudio(context)` takes an optional context. Pass an `OfflineAudioContext` to render the
  soundscape to a buffer when checking it.

## Checking it visually

- Orbs have no GPU, so Chromium renders through SwiftShader at several seconds a frame, and each
  frame advances the simulation by at most 0.05 s. Wait for slow things in simulated time, not
  wall time, and use URL parameters instead of the buttons, whose fades take 2.5 simulated seconds.
- `?t=day|sunset|night` sets the time of day, `?view=x,z,yaw,pitch` places the walker,
  `?physics=js` forces the JS twin, `?render=cpu` the CPU renderer, and `?scale=N` pins the
  resolution scale. `window.summit` exposes `physics`, `renderer`, `player`, `setMode`,
  `throwAt([x, y, z])` for scripted walks and throws, and `capture()`, which resolves to a PNG data
  URL of the next frame.
- Screenshot tools time out on SwiftShader's slow frames; save `await summit.capture()` instead.
  The CPU renderer runs at about 50 ms a frame in an orb, so it is the quick way to check a view.
