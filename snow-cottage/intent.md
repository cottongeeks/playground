# Intent: snow

## Purpose

Simulate the snow on a mountain summit for a browser page: the snowpack you walk and throw snowballs
into, the snow falling around you, and the smoke from the cottage chimney.

The engine is a single WebAssembly module (`wasm32-browser`, profile `zerolang-wasm32-browser-v1`,
zero imports, 128-bit SIMD in `flakes`). Every byte of `snow.wasm` comes verbatim from
`src/wasm32/snow.hex`, written by hand with no compiler, assembler or code generator.
`web/src/physics.js` holds a plain JS twin of the module that follows this file operation by
operation, rounding to f32 at each step, so the two agree bit for bit. The page uses the twin when
WebAssembly is missing.

## Users

- The page (`web/src/main.js`), which writes the ground and the first snowpack into memory, calls the
  functions once per frame, and reads flakes, smoke and the snowpack straight out of memory
- Developers and agents who check the module with `zero` (format, lint, validate, static
  verification, interpreter traces) and with V8 (`node --test`)

## Interface

The module exports one memory and five functions. Every function clamps every argument first, so
NaN, infinities and out-of-range values are safe; the clamp ranges are listed with each function.
`v >= lo ? min(v, hi) : fallback` is the clamp, so NaN takes the fallback.

| Export | Signature | Behavior |
| --- | --- | --- |
| `memory` | 12 pages (768 KiB), `min = max = 12` | Fixed linear memory, never grows |
| `height` | `(gx, gz: f32) -> f32` | Ground plus snow at grid coordinates, bilinear |
| `stamp` | `(cx, cz, dx, dz, a, b, depth, rim: f32) -> i32` | Presses an oriented ellipse into the snow, heaps a rim; returns cells dented |
| `settle` | `(j0, rows: i32, k, talus, fall, cap: f32) -> i32` | Slumps steps steeper than `talus` in a band of rows, refills hollows; returns transfers |
| `flakes` | `(dt, t, wx, wz, cx, cy, cz: f32)` | Moves 4096 flakes, four at a time, and wraps them around the camera |
| `smoke` | `(dt, t, wx, wz, ox, oy, oz: f32)` | Moves 128 smoke puffs up from the chimney and respawns old ones |

### Memory map

| Address | Name | Size | Written by | Contents |
| --- | --- | --- | --- | --- |
| `0x010000` | GROUND | 256 KiB | caller | 256 x 256 f32 ground heights in metres, cell `(i, j)` at index `(j << 8) + i` |
| `0x050000` | SNOW | 256 KiB | caller, `stamp`, `settle` | 256 x 256 f32 snow depths in metres, same indexing |
| `0x090000` | FLAKE X | 16 KiB | caller, `flakes` | 4096 f32 |
| `0x094000` | FLAKE Y | 16 KiB | caller, `flakes` | 4096 f32 |
| `0x098000` | FLAKE Z | 16 KiB | caller, `flakes` | 4096 f32 |
| `0x09c000` | FLAKE P | 16 KiB | caller | 4096 f32 seeds in `[0, 1)`; never written by the module |
| `0x0a0000` | SMOKE X, Y, Z | 3 x 512 B | caller, `smoke` | 128 f32 each, at `0x0a0000`, `0x0a0200`, `0x0a0400` |
| `0x0a0600` | SMOKE AGE | 512 B | caller, `smoke` | 128 f32 ages in seconds |
| `0x0a0800` | SMOKE SEED | 512 B | caller, `smoke` | 128 f32 seeds in `[0, 1)` |

Bytes `0x000000..0x00ffff` and `0x0a0a00..0x0bffff` are unused. Every dynamic address is
`(index & MASK) << k` plus a constant memarg offset. For in-range inputs the masks never change the
value; they let the verifier bound every access.

The page maps cell `(i, j)` to world `x = (i - 127.5) * 0.1`, `z = (j - 127.5) * 0.1` metres, so the
grid covers 25.5 m square. The module itself has no notion of metres beyond `dt` and the wind.

## Behavior

### `height(gx, gz)`

- `gx` and `gz` clamp to `[0, 254.999]`, fallback 0, so negative and NaN read cell 0.
- `idx = (trunc gz << 8) + trunc gx`; with `fx`, `fz` the fractions and `h = GROUND + SNOW` at each
  corner, the result is `top + (bot - top) fz` where `top = h00 + (h10 - h00) fx` and
  `bot = h01 + (h11 - h01) fx`.
- At grid points it returns `GROUND + SNOW` of that cell exactly.

### `stamp(cx, cz, dx, dz, a, b, depth, rim)`

A boot print, a snowball crater or a landing clump. `(dx, dz)` is the unit direction of the long
axis, `a` and `b` the semi-axes in cells.

- `a` and `b` clamp to `[0.5, 24]` (fallback 0.5), `depth` to `[0, 2]` (fallback 0), `rim` to
  `[0, 1]` (fallback 0). `cx`, `cz`, `dx`, `dz` are not clamped; NaN there changes no cell.
- It visits cells within `R = 1.5 max(a, b)` of the centre, with `i` and `j` limited to `[1, 254]`,
  so the border rows and columns are never written.
- For each cell, `u = ((i - cx) dx + (j - cz) dz) / a`, `w = ((j - cz) dx - (i - cx) dz) / b`,
  `r2 = u u + w w`.
  - `r2 < 1`: `SNOW = max(SNOW - depth min(3 (1 - r2), 1), 0)`, and the cell counts.
  - `1 <= r2 < 2`: `SNOW += depth rim 4 (r2 - 1)(2 - r2)`, a rim that peaks at `r2 = 1.5`.
- Returns the number of cells with `r2 < 1`. The rim does not conserve snow: packed snow is denser.

### `settle(j0, rows, k, talus, fall, cap)`

Snow slides where a step between neighbouring cells is steeper than it holds (an angle of repose),
and falling snow slowly fills hollows. The page calls it on 32 rows a frame, so the whole grid
settles every 8 frames.

- `k` clamps to `[0, 0.5]`, `talus` to `[0, 4]`, `fall` to `[0, 1]`, `cap` to `[0, 4]`, all with
  fallback 0. `rows` (unsigned) is at most 253; rows run from `j = clamp(j0, 1, 253)` up to
  `min(j + rows, 254)`, exclusive, and columns `i` from 1 to 253.
- For each cell, first against its east neighbour, then (with its updated height) its south one:
  when `|d| > talus`, where `d` is the difference of `GROUND + SNOW`, it moves
  `min(SNOW_high, (|d| - talus) k)` from the higher cell to the lower and counts one transfer.
- Then, if `SNOW < cap`, `SNOW += (cap - SNOW) fall`.
- Returns the number of transfers.
- With `fall = 0` the total snow is unchanged up to f32 rounding and no cell goes negative.

### `flakes(dt, t, wx, wz, cx, cy, cz)`

- `dt` clamps to `[0, 0.1]`, `t` to `[0, 10000]`, `wx` and `wz` to `[-20, 20]`, `cx`, `cy`, `cz` to
  `[-10000, 10000]`, all with fallback 0.
- Each flake with seed `p` has speed `sp = fract(7.3 p)` and two wobble phases
  `ph1 = 13 p + t (0.3 + 0.5 sp)` and `ph2 = 1.31 ph1 + 0.37`. `osc(x) = 1 - 2 u u (3 - 2 u)` with
  `u = 2 |fract(x) - 0.5|` is a smooth triangle wave in `[-1, 1]`.
- It catches `0.6 + 0.4 sp` of the wind: `x += (wx catch + 0.35 osc(ph1)) dt`,
  `z += (wz catch + 0.35 osc(ph2)) dt`, `y += (0.08 osc(ph1) - 0.55 - 0.65 sp) dt`.
- Then it wraps into the box of 22 x 13 x 22 metres centred on `(cx, cy + 1.5, cz)`:
  `v = v - floor((v - c) / L + 0.5) L`. Flakes leaving one face come back through the opposite one.
- Four flakes at a time in f32x4 lanes; the result equals the scalar formula above.

### `smoke(dt, t, wx, wz, ox, oy, oz)`

- Clamps as `flakes`, with `ox`, `oy`, `oz` (the chimney mouth) to `[-10000, 10000]`.
- `age += dt`. When `age >= 6` (or NaN) the puff respawns: `age -= 6` (0 if still not below 6), the
  seed steps to `fract(7.13 s + 0.317)`, and the puff moves to
  `(ox + (s - 0.5) 0.14, oy, oz + (fract(3.7 s) - 0.5) 0.14)`.
- Otherwise it rises at `0.5 / (1 + 0.7 age) + 0.07` m/s, drifts with
  `min(0.45 age + 0.15, 1)` of the wind, and wanders sideways by
  `osc(5 s + 0.35 t) (0.06 age + 0.05)`, mirrored at `-0.8` on z.
- Ages stay in `[0, 6)`.

## Not proven

`zero prove` does not model floating point, so there are no SMT proofs of these formulas. The
static verifier proves every loop ends and every memory access is in bounds; `check.sh` traces
hand-worked cases on zero's interpreter; and `tests/` runs the module in V8 against the twin bit
for bit, on random and hostile arguments, with the properties above.
