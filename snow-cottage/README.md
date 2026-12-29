# snow-cottage

A log cottage on a snowy summit above a sea of cloud, in one 309 KB HTML file. Walk around and your
boots press prints into the snow, throw snowballs that dig craters or shake the snow off a spruce,
and turn day into sunset and into a night with an aurora. The snow physics is 3,464 bytes of
WebAssembly typed by hand as hex and checked by [zerolang](https://zerolang.ai). The materials were
baked with [vgpu](https://www.npmjs.com/package/vgpu), and every sound is synthesized live. There
are no image or audio files, no game engine, and nothing is fetched.

It follows the method of [Small sea](https://small-sea-theta.vercel.app), a miniature beach in a
240 KB page: raw wasm physics checked with zerolang, vgpu materials, a WebGL2 renderer written for
the page with a CPU renderer for machines without a GPU, and Web Audio noise layers that follow the
physics.

| Day | Sunset | Night |
| --- | --- | --- |
| ![The cottage at midday, smoke drifting from the chimney](docs/day.webp) | ![Sunset over the sea of cloud, peaks standing out of it](docs/sunset.webp) | ![Night: lit windows, the lantern, an aurora and stars](docs/night.webp) |

Without a GPU, the CPU draws the same summit at a third of the resolution:

![The cottage at midday as the CPU renderer draws it](docs/cpu.webp)

```sh
npm ci
npm run build          # snow-cottage.html: open it in any browser, no server needed
./check.sh             # every gate: fmt, lint, pack, validate, verify, traces, tests, build
npm run bake           # re-bake the materials (CPU is fine) and check that each tiles
```

`check.sh` needs `zero` 0.20.0 or newer (`curl -fsSL https://zerolang.ai/install.sh | sh`), `jq`
and Node 20 or newer.

## Controls

| Input | Does |
| --- | --- |
| W A S D, or the arrow keys | walk and turn |
| tap the snow | walk there |
| drag | look around |
| double-tap, or space | throw a snowball |
| 1 2 3, or the buttons | day, sunset, night |

Sound starts off; the speaker button turns it on. `?t=night` opens at night, `?physics=js` runs
the JS twin instead of the wasm module, and `?render=cpu` draws on the CPU even when there is a GPU.

## What runs where

| Part | How |
| --- | --- |
| Snowpack, falling snow, chimney smoke | [`src/wasm32/snow.hex`](src/wasm32/snow.hex), hand-written wasm32 with f32x4 SIMD for the 4,096 flakes; [`intent.md`](intent.md) is its contract |
| Fallback | [`web/src/physics.js`](web/src/physics.js), a JS twin that matches the module bit for bit |
| Materials | eight tiling WGSL effects in [`materials/`](materials/): snow, logs, planks, stone, shingles, rock, bark, needles, baked by vgpu into two 256 × 2048 WebP atlases; and five plant cards in [`materials/foliage/`](materials/foliage/): spruce bough, grass blades, heath, Christmas rose and pine tuft, baked with their alpha into a third |
| Rendering | WebGL2 with a sun or moon shadow map, wrapped snow lighting with ice glints, bump from the height atlas, plants as alpha-tested cards with alpha to coverage, crags on the far peaks, and an aurora |
| No GPU | [`web/src/cpu.js`](web/src/cpu.js) rasterizes the same scene in JavaScript at about a third of the screen's resolution, when WebGL2 is missing, fails, or loses its context: vertex lighting with a shadow map, textures from the same atlases, plant cutouts, the sky, cloud sea, aurora, snow and smoke |
| Sound | Web Audio: one pink-noise loop through filters for wind rumble, howl, whistle, blowing snow, boughs and the stove, plus synthesized boot crunches, crackles, snowball hits, timber creaks, alpine choughs and a boreal owl |

The snowpack is a 256 × 256 grid at 10 cm. Each step presses an ellipse into it, a snowball digs a
crater with a rim, and snow slides back wherever a step is steeper than about 37 degrees. Falling
snow slowly fills your tracks again, faster at night when it snows harder.

## What each gate proves

| Gate | Command | Result |
| --- | --- | --- |
| Framing | `zero fmt --check`, `zero lint`, `zero lint-offsets` | every ruler offset and comment matches its bytes |
| Packing | `zero pack` | 3,464 bytes copied as framed, 0 gaps, the same bytes as the committed `snow.wasm` |
| Validation | `zero validate-wasm --require-padded` | zero imports, 6 functions, fixed memory, SIMD |
| Static verification | `zero verify-wasm-leaf`, browser and kernel profiles | all 6 loops bounded, all 50 memory accesses in bounds |
| Interpreter | `zero trace` | hand-worked values for `height`, `stamp`, `settle` and `smoke` |
| Differential | `node --test tests/` | V8 runs the module against the JS twin bit for bit, on random and hostile arguments, plus conservation and convergence properties |
| Page | `npm run build` | one file under 320 KB that carries the module and the three atlases and loads nothing else |

`zero prove` does not model floating point, so the formulas have no SMT proofs; the traces and the
differential tests stand in for them.
