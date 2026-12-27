# Intent: dotmatrix

## Purpose

Turn a photo into a Game Boy Camera–style picture: map each pixel's brightness to one of 2 to 16
palette colors, using a plain threshold, an 8x8 ordered Bayer pattern, or one of four
error-diffusion kernels.

The engine is a single WebAssembly module (`wasm32-browser`, profile `zerolang-wasm32-browser-v1`,
zero imports, no SIMD). Every byte of `dotmatrix.wasm` comes verbatim from
`src/wasm32/dotmatrix.hex`, written by hand with no compiler, assembler, or code generator. That
includes every instruction and both data tables.

## Users

- A browser page that writes an RGBA image and a palette into the module's memory, calls `dither`,
  and reads the result back out of the same memory
- Developers and agents who check the module with `zero` (format, lint, validate, static
  verification, interpreter traces, SMT proofs) and with V8 (`node --test`)

## Interface

The module exports one memory and three functions. Every parameter and result is an `i32`.

| Export | Signature | Behavior |
| --- | --- | --- |
| `memory` | 80 pages (5 MiB), `min = max = 80` | Fixed linear memory, never grows |
| `luma` | `(r, g, b) -> i32` | Returns `(77 r + 150 g + 29 b) >>u 8`, computed in wrapping i32 arithmetic |
| `quant` | `(v, n) -> i32` | Clamps `v` (signed) to `[0, 255]` and `n` (unsigned) to `[2, 16]`, then returns `(v (n - 1) + 127) /u 255` |
| `dither` | `(w, h, mode, levels) -> i32` | Dithers the `w x h` image in IN into OUT and returns `w * h` after clamping |

### Memory map

| Address | Name | Size | Written by | Contents |
| --- | --- | --- | --- | --- |
| `0x000100` | PAL | 64 B | caller | 16 palette colors, each a little-endian `u32` holding RGBA bytes in memory order (`r, g, b, a`) |
| `0x000200` | BAYER | 64 B | active data segment | 8x8 thresholds `t = 4 M + 2` (2..254), index `((y & 7) << 3) + (x & 7)` |
| `0x000300` | KERNELS | 128 B | active data segment | 4 records of 32 B: `[count, shift, 0, 0]`, then up to 7 entries `[dx i8, dy u8, weight u8, 0]` |
| `0x010000` | IN | 1 MiB | caller | RGBA8 input, row-major, `w` pixels per row (after clamping), at most 512x512 |
| `0x110000` | OUT | 1 MiB | `dither` | RGBA8 output, same indexing as IN, each pixel a copy of one PAL entry |
| `0x210000` | WORK | 2 MiB | `dither` | i32 cells of luminance plus diffused error, with a 2-cell zero border on every side |

Bytes `0x000000..0x0000ff`, `0x000140..0x0001ff`, `0x000240..0x0002ff`, `0x000380..0x00ffff`, and
`0x410000..0x4fffff` are unused.

## Behavior

### `luma(r, g, b)`

- For byte inputs (`0..255`) the weights sum to 256, so the result is in `0..255` and
  `luma(v, v, v) == v`.
- Inputs outside `0..255` are not clamped. The products and the sum wrap modulo 2^32 before the
  logical shift.
- Reads and writes no memory.

### `quant(v, n)`

- `v` is read as signed and clamped to `[0, 255]`. `n` is read as unsigned and clamped to `[2, 16]`.
- Returns the nearest of `n` evenly spaced levels: `(v (n - 1) + 127) /u 255`. The result is in
  `0..n - 1`, so it is always at most 15 and always a valid PAL index. For `2 <= n <= 16`,
  `quant(255, n) == n - 1` and `quant(0, n) == 0`.
- Reads and writes no memory.

### `dither(w, h, mode, levels)`

1. `w` and `h` are read as unsigned and clamped to at most 512, so a negative `i32` becomes 512. If
   either is 0 the call returns 0 and touches no memory.
2. `levels` is read as unsigned and clamped to `[2, 16]`. `n1 = levels - 1`.
3. WORK is cleared with one `memory.fill` of the whole 2 MiB region. `stride = w + 4`, and pixel
   `(x, y)` lives at cell `(y + 2) stride + (x + 2)`.
4. Pass 1: every WORK cell for a pixel is set to the `luma` of that IN pixel's `r, g, b`. Alpha is
   ignored.
5. Pass 2 visits the pixels in raster order (left to right, top to bottom). With `v` the pixel's
   WORK cell:
   - `mode == 0`, plain threshold: `idx = quant(v, levels)`.
   - `mode == 1`, ordered Bayer: `idx = (v n1 + BAYER[((y & 7) << 3) + (x & 7)]) /u 255`.
   - any other `mode`, error diffusion with kernel record `(mode - 2) & 3`: `c = clamp(v, 0, 255)`,
     `idx = quant(c, levels)`, `q = idx 255 /u n1`, `err = c - q`. Then each kernel entry adds
     `(err weight) >>s shift` to the WORK cell at `dx + dy stride` from the current cell.
   - `OUT[pixel] = PAL[idx]`, as one 32-bit store.
6. Returns `w * h` (after clamping).

| `mode` | Kernel | Entries `(dx, dy, weight)` | Divisor |
| --- | --- | --- | --- |
| 0 | none, plain threshold | | |
| 1 | none, 8x8 Bayer | | |
| 2 | Floyd–Steinberg | `(1,0,7) (-1,1,3) (0,1,5) (1,1,1)` | `>> 4` (16) |
| 3 | Atkinson | `(1,0,1) (2,0,1) (-1,1,1) (0,1,1) (1,1,1) (0,2,1)` | `>> 3` (8, only 6/8 of the error diffuses) |
| 4 | Sierra Lite | `(1,0,2) (-1,1,1) (0,1,1)` | `>> 2` (4) |
| 5 | Burkes | `(1,0,8) (2,0,4) (-2,1,2) (-1,1,4) (0,1,8) (1,1,4) (2,1,2)` | `>> 5` (32) |

Modes 6, 7, 8, ... and negative modes reuse the four kernels through `(mode - 2) & 3`. For example,
mode 6 behaves like mode 2.

### Worked example (checked by `check.sh` with `zero trace`)

Floyd–Steinberg (`mode 2`) at `levels 2` on a flat 3x2 image of gray 100:

| Pixel | `c` | `idx` | `err` | Error added to neighbours |
| --- | --- | --- | --- | --- |
| (0,0) | 100 | 0 | 100 | (1,0) +43, (0,1) +31, (1,1) +6, (-1,1) is border |
| (1,0) | 143 | 1 | -112 | (2,0) -49, (0,1) -21, (1,1) -35, (2,1) -7 |
| (2,0) | 51 | 0 | 51 | (1,1) +9, (2,1) +15, (3,0) and (3,1) are border |
| (0,1) | 110 | 0 | 110 | (1,1) +48, row 2 is border |
| (1,1) | 128 | 1 | -127 | (2,1) `-889 >>s 4 = -56` |
| (2,1) | 52 | 0 | | |

The output is `PAL[0] PAL[1] PAL[0] / PAL[0] PAL[1] PAL[0]`.

## Limits

- Images are at most 512x512. IN and OUT are exactly `512 * 512 * 4` bytes each.
- At most 16 palette colors. `quant` and the Bayer formula never produce an index above `n1 <= 15`.
- Linear memory is fixed at 80 pages, and the module never calls `memory.grow`.
- Each call clears 2 MiB of WORK, then makes two passes over the image plus up to 7 kernel taps
  per pixel. One 512x512 call takes about 1 to 4 ms in V8.

## Edge cases

- `w == 0` or `h == 0`: returns 0 and leaves OUT, WORK, and every other byte unchanged.
- `w` or `h` above 512, including negative `i32` values: clamped to 512. The caller must lay IN out
  with the clamped width.
- `levels` of 0 or 1 behaves as 2. `levels` above 16, including negative values, behaves as 16.
- Error that a kernel pushes past the left, right, or bottom edge lands in WORK's border cells,
  which are never read back.
- WORK cells can leave `0..255` as error builds up. Error diffusion clamps before it quantizes.
  Modes 0 and 1 read WORK straight after pass 1, where every value is already in `0..255`.
- The engine never writes IN, PAL, BAYER, or KERNELS. JavaScript may overwrite KERNELS, which is
  ordinary memory. A count of 0 then means no taps run, counts above 7 are masked with `& 7`, and
  every address the masks produce stays inside its region.
- Each `dither` call gives the same result whatever earlier calls left behind, because WORK is
  cleared first and every OUT pixel is written.

## Verification

- `zero validate-wasm --require-padded`: 5-byte padded LEB128 for every section size and every
  `body_size`, with fixed slots of 32 B (`luma`), 80 B (`quant`), and 640 B (`dither`) padded with
  `0x00` and closed by `0x0b`.
- `zero verify-wasm-leaf`: all 5 loops are bounded, and all 14 memory accesses are in bounds.
  Every dynamic address has the form `(index & MASK) << k` plus a constant memarg offset:
  `0x3ffff` for IN/OUT pixels, `0x7ffff` for WORK cells, `15` for PAL, `7` for the Bayer
  coordinates, and `3`/`7` for the kernel record and entry. For in-range inputs no mask changes a
  value.
- `zero --experimental=prove` (z3) proves the specs in `specs/`:
  - `luma`: result <= 255, the exact formula, and the gray identity, each with memory unchanged.
  - `quant`: result <= 15 for every input pair, the exact clamped formula, and result <= n - 1
    whenever 2 <= n <= 16.
- `tests/dotmatrix.test.mjs` runs the module in V8 against an independent JavaScript reference on
  every mode and level, on sizes from 1x1 to 512x512 and above.
- `demo-refusals.sh` plants one-byte bugs and shows which check catches each one.

## Out of scope

- Image decoding, resizing, cropping, contrast or gamma adjustment, and camera capture. The page
  does these before writing IN.
- Serpentine scanning, other color spaces, per-channel or color dithering, and alpha-aware
  compositing. Output alpha is whatever PAL holds.
- Threads, SIMD, `memory.grow`, and host imports.
- An SMT proof of `dither` itself. The prover does not model `call` without a callee summary, and
  the five loops would need invariant hints. `dither` is covered by static verification, traces,
  and differential tests instead.

## Trade-offs

- A fixed 512x512 limit and a fixed 5 MiB memory make every address statically boundable, and the
  bounds are what the verifier certifies. Larger photos are downscaled by the page first.
- WORK is cleared with one constant 2 MiB `memory.fill`: exactly the region the `0x7ffff` cell mask
  can reach. That is about twice the 1,065,024 bytes a 512x512 image uses, in exchange for a
  length that is static instead of computed.
- Integer error diffusion with an arithmetic shift rounds toward negative infinity, so results are
  bit-exact on every engine.
