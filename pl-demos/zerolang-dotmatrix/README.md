# dotmatrix

A Game Boy Camera for any photo, whose engine is 1,082 bytes of WebAssembly that nobody compiled.
Every instruction and both lookup tables were typed by hand as hex, and
[zerolang](https://zerolang.ai)'s `zero` tool proved every loop ends and every memory access stays
in bounds before a byte ran. Pick a photo or the live camera, then a palette and one of six dithers:
threshold, Bayer 8x8, Floyd–Steinberg, Atkinson, Sierra Lite, or Burkes.

![The DMG palette with Floyd–Steinberg dithering at 256×224](docs/screenshot.png)

Open `index.html` from any static server. The engine's source is
[`src/wasm32/dotmatrix.hex`](src/wasm32/dotmatrix.hex), one instruction per line.

```sh
python3 -m http.server 8000      # then open http://localhost:8000/
./check.sh                       # every gate: fmt, lint, pack, validate, verify, trace, prove, tests, mutants
node --test tests/               # differential tests against a plain JS reference in V8
./demo-refusals.sh               # plant bugs in temp copies and watch which gate catches each one
node ../standalone.mjs index.html dotmatrix.wasm dotmatrix-standalone.html hex-src=src/wasm32/dotmatrix.hex
```

`check.sh` needs `zero` 0.18.2 or newer (`curl -fsSL https://zerolang.ai/install.sh | sh`), `z3`,
`jq` and Node.

## What each gate proves

| Gate | Command | Result |
| --- | --- | --- |
| Framing | `zero fmt --check`, `zero lint`, `zero lint-offsets` | every ruler offset and comment matches its bytes |
| Packing | `zero pack` | 1,082 bytes copied as framed, 0 gaps |
| Validity | `zero validate-wasm --require-padded` | 3 functions, 0 imports, padded fixed slots |
| Safety | `zero verify-wasm-leaf` | 5 of 5 loops bounded, 14 memory accesses proved in bounds |
| Correctness | `zero --experimental=prove prove` | 5 SMT proofs: luma ≤ 255, exact luma, gray stays gray, quant ≤ 15, quant ≤ levels − 1 |
| Behavior | `node --test tests/` | output matches an independent JS reference for 6 modes × 4 level counts × 11 sizes |

`demo-refusals.sh` plants four small bugs in temporary copies. Raising luma's blue weight from 29
to 31 still validates and verifies, but `prove` refutes `luma ≤ 255` with the counterexample
(255, 255, 247). Disabling the `& 15` mask on the palette index, or deleting it outright, makes
`verify-wasm-leaf` refuse with `memory-out-of-bounds` at the palette load. Changing 29 to 30 survives the bound proof, because
77 + 150 + 30 = 257 still shifts to at most 255, and only the exact-formula proof catches it.

See [`intent.md`](intent.md) for the full contract and memory map.
