# pl-demos

Two small, usable projects that each lean on what one unusual language does best.

| Project | Language | What it shows off |
| --- | --- | --- |
| [gridlock](#gridlock) | [Blood](https://blood-lang.org) | model checking, typed effects, refinement types, WebAssembly |
| [dotmatrix](#dotmatrix) | [zerolang](https://zerolang.ai) | hand-typed machine code that a verifier and an SMT solver check before it runs |

## gridlock

A Rush Hour solver that never searches for a solution. It asks [Blood](https://blood-lang.org)'s
model checker to prove the claim "the red car never escapes". The checker walks every reachable
position breadth-first, so when the claim is false, its shortest counterexample is the shortest
solution. When the claim holds, the verdict is a proof that the puzzle has none. It runs as a
command-line tool and, compiled to WebAssembly, as a browser game: drag the cars, then press
Prove it and watch the counterexample play out.

![The browser game playing the 51-move counterexample to the hardest 6x6 puzzle](blood-gridlock/docs/screenshot.png)

Code, commands and the Blood feature tour: [`blood-gridlock/`](blood-gridlock/)

## dotmatrix

A Game Boy Camera for any photo, whose engine is 1,082 bytes of WebAssembly that nobody compiled.
Every instruction and both lookup tables were typed by hand as hex, and
[zerolang](https://zerolang.ai)'s `zero` tool proved every loop ends and every memory access stays
in bounds before a byte ran. Pick a photo or the live camera, then a palette and one of six dithers:
threshold, Bayer 8x8, Floyd–Steinberg, Atkinson, Sierra Lite, or Burkes.

![The DMG palette with Floyd–Steinberg dithering at 256×224](zerolang-dotmatrix/docs/screenshot.png)

Code, checks and the planted-bug demo: [`zerolang-dotmatrix/`](zerolang-dotmatrix/)

## Offline copies

`standalone.mjs` packs either web page and its module into one HTML file that opens from disk:

```sh
sh blood-gridlock/web/build.sh    # also writes blood-gridlock/web/gridlock-standalone.html
node standalone.mjs zerolang-dotmatrix/index.html zerolang-dotmatrix/dotmatrix.wasm \
  zerolang-dotmatrix/dotmatrix-standalone.html hex-src=zerolang-dotmatrix/src/wasm32/dotmatrix.hex
```
