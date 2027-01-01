# ftlc-web-animations-jig: technical notes

Builds Meadow-compatible C23 programs into chrome-free, self-contained HTML pages. `README.md` is for a general audience. Keep build, test and maintenance detail here and update it when a workflow changes.

## Layout

| Path | What it is |
| --- | --- |
| `jig.mjs` | CLI. `node jig.mjs a.c b.c` writes `output/a.html`, `output/b.html`. `-o page.html` for one file |
| `src/compile.js` | C to program wasm, ported line for line from `compileSource` and `liveValues` in https://meadow.page/meadow-check.mjs: the same files, arguments, environment, live-value rewriting, `flush.c` helper, diagnostics ordering and WASI filestat fix. Node only |
| `src/page.js` | Bundles `src/engine.js` (worker) and `src/player.js` (page) with esbuild, gzips the program, fills `src/player.html` |
| `src/meadow.h`, `src/canvas.h` | Meadow's headers, byte for byte. Never edit them by hand |
| `src/engine.js`, `drawing.js`, `graphics.js`, `compute.js`, `devices.js`, `bindings.txt` | The host side of every import in the headers: Canvas 2D bridge, QuickJS for printed scripts, raw pixels, audio, data, WebGL, WebGL 2, WebGPU, WebNN, `meadow_wasm` |
| `src/player.js`, `src/player.html` | The page: input, audio, data menu, errors. No title, frame or menu. `// title:` sets `<title>`, `// shortcuts: m f` opts into page-level M (mute) and F (fullscreen) |
| `compiler/` | `ftlc.wasm` (the C-only FTLC, committed so builds work on any OS), `ftlc.json` (pins), `rebuild.sh`, `meadow.patch`, `libimage_embed.cpp`, `FTLC-LICENSE.txt` |
| `examples/*.c` → `output/*.html` | Each example's page is committed. `npm test` fails when one is stale |
| `tests/` | See below. `tests/cases/*.c` are small API probes, one or more per host function |
| `docs/koi.webp` | README animation, see "Record the README animation" |

## Commands

| Command | Result |
| --- | --- |
| `npm ci` | esbuild, the WASI shim, QuickJS, Binaryen 134 (`wasm-opt`), playwright-core |
| `npm run build` | Rebuild every page in `output/`. Commit them with the source change |
| `npm test` | Offline: compiler pin, C-only guard, live values, diagnostics, header import coverage, current pages with no external references, and browser playback of every page from `file://` with the network off (`tests/browser.test.mjs`) |
| `npm run test:upstream` | Network: every example, probe, broken program and Meadow program compiled with `compiler/ftlc.wasm` and with the official `ftlc-wasm32-wasi.wasm` of the pinned release. Program bytes and errors must be identical |
| `npm run test:meadow` | Network: headers equal today's `meadow-check.mjs`; every example plays in the live Meadow viewer; every Meadow gallery, skill and reference program plays its first frame here; 72 paired runs against the live viewer at meadow.page. Run one step with `-- headers`, `-- examples`, `-- gallery`, `-- cards`, `-- graphics` or `-- math`, or a group plus case names |
| `npm run compiler` | Rebuild the pinned compiler from source and check its digest (x86-64 Linux, about 5 minutes) |

Browser tests use `$CHROME`, else the orb's agent-browser Chrome in `~/.agent-browser/browsers`, else Playwright's default. `graphics` launches SwiftShader WebGL, `math` launches software Vulkan WebGPU with WebNN enabled. Check the printed `caps` line before trusting a device match: two missing backends agree without running a shader. Rerun a single case with `npm run test:meadow -- cards keys` before debugging a difference, then compare the event order on both sides with a `MutationObserver` on the canvas `aria-label`.

## The compiler recipe

`compiler/rebuild.sh [version] [--install]` ports the byte-exact recipe that reproduced Meadow's FTLC 0.5.9 compiler (`0543db18…`). `bash compiler/rebuild.sh 0.5.9` still reproduces it; keep that working. The script:

1. Downloads `checksums.txt`, the source tarball and `ftlc-x64-linux` for the release and checks each against the manifest and against `compiler/ftlc.json` when the version is pinned.
2. Builds the stock Linux→wasm32-wasi cross compiler with the host compiler, then builds the unmodified wasm compiler and requires it to equal the release's `ftlc-wasm32-wasi.wasm`. This proves the build environment before anything changes.
3. Applies `meadow.patch`: the parser's `cxx()` calls `Ftl::fatal("meadow requires c input")` when it meets C++ and returns `false`, so C++ branches fold away while preprocessing still works (an early driver check behaves differently); the embedded prelude keeps only `//@section-c*` sections, before sizing and hashing, matching what `lex_prelude` reads for C (`names.starts_with("-c")`, which also covers 0.6.1's `-cr` sections).
4. Replaces the pre-parsed library image with `libimage_embed.cpp`: a zero-length image backed by one zero byte, keeping the original lookup code. Returning a null pointer instead changes code.
5. Cross compiles with `FTLC_LIBIMAGE=''`: empty, not unset, so the compiler parses its library from source and static initialization matches. `-Os -s`.
6. Runs `wasm-opt` from the `binaryen` npm package with `--mvp-features` plus bulk memory, SIMD, exception handling, nontrapping float-to-int, multivalue, sign extension, reference types, mutable globals and tail calls, `--strip-debug -O1 --shrink-level=1`. Not `--all-features`: that enables compact imports, which some browsers reject. npm `binaryen@134.0.0` gives the same bytes as the GitHub `version_134.a` binary.

| Release | Stock wasm | C-only | SHA-256 of C-only |
| --- | ---: | ---: | --- |
| 0.6.1 (current) | 26,853,549 | 8,785,013 | `4d18232b…` |
| 0.5.9 (Meadow) | 25,342,269 | 8,506,690 | `0543db18…` |

A newer release never hashes like an older one. Its correctness check is `npm run test:upstream`.

### Move to a new FTLC release

1. `npm ci`, then `bash compiler/rebuild.sh X.Y.Z` on x86-64 Linux.
2. If the stock build differs from the official wasm, stop: the host compiler or flags changed upstream. Read the release notes and `docs/build.md` in the source.
3. If `patch --fuzz=0` fails, port each hunk by meaning. Find the parser's language-mode accessor (`grep -n "bool cxx()" src/front/parser_impl.h`), the prelude embedding in `src/tools/embed.h` (`library_source(... "prelude" ...)`), the C section selection in `lex_prelude` in `src/driver/main.cpp`, and the generated `libimage_embed.cpp` format in `src/tools/mkimage.cpp` (the stub must declare `lib_image`, `lib_image_size` and `lib_image_layout = layout_hash`). Regenerate the patch with `diff -u` from a pristine copy.
4. `bash compiler/rebuild.sh X.Y.Z --install` copies `ftlc.wasm`, writes `FTLC-LICENSE.txt` from the source and pins the new digests first in `ftlc.json`.
5. `npm run test:upstream`, `npm run build`, `npm test`, `npm run test:meadow`. Commit the compiler, pins, license and pages together.

To move to a new Binaryen, change `binaryen` in both `package.json` and `ftlc.json`, then rebuild. The C-only digest changes, so re-pin with `--install` and rerun the upstream test.

## Meadow compatibility

- When Meadow changes its headers, `npm run test:meadow -- headers` fails. Update `src/meadow.h` and `src/canvas.h` from the checker's `meadow_default` and `canvas_default` literals (read as text, never executed), implement any new import in `src/engine.js` or `src/devices.js`, add a probe to `tests/cases/` and a group entry in `tests/meadow-live.mjs`.
- `compileSource` in `src/compile.js` must stay in step with the checker's. Compare it after any Meadow update.
- Meadow's programs are fetched by the tests and never committed. Meadow publishes no license for its code. The headers and the compile step are copied for compatibility; check with the owner before widening that.
- `src/player.js` batches input the way Meadow's viewer does (reimplemented from reading its published site bundles), because programs see it through `M_MORE` and event order. Each input call is one batch and batches run one at a time. Moves and hovers wait for the next animation frame, keeping the latest per pointer, and a waiting move goes in the same batch as its release. A lone move, hover, wheel or resize replaces the queued batch before it when that holds the same event for the same pointer, and wheel deltas add up. Typed or pasted text is one batch. Taps, presses, releases, keys and wheels go at once. Wheel events carry no device or pressure. A trackpad pinch (ctrl without a held Control key) and Safari gesture events become vertical wheel steps. Sending moves at once, or merging queued batches into one, makes `keys`, `motion` and `batch` differ from Meadow.
- The player keeps the DOM the paired tests rely on: `canvas[aria-label]`, `pre[role=alert]`, `#audio`, `details#data > summary` and the Data button texts.

## Examples

Each example is a single C file that Meadow itself could run. Titles come from `// title:`. Keep sources original or generated for this project: `koi.c` and `winter-bells.c` embed paintings generated for this project with an image model, packed into C strings, and all sound is synthesized. `bloom.c` is the one exception: Meadow's gallery program, ported unchanged at the owner's request with credit in the file and the README. Port no other Meadow programs without asking the owner. Add a browser test for every new example that exercises its input and checks an observable result (label, pixels or audio blocks).

## Record the README animation

Record `output/koi.html` at 960 × 540 with Playwright's `recordVideo` (link Playwright's ffmpeg path to the system ffmpeg if it asks to download one), tap the water once after two seconds, then cut five seconds around the tap:

```sh
ffmpeg -ss 1.4 -t 5 -i page.webm -vf "fps=15,scale=800:-1:flags=lanczos" -c:v libwebp_anim -loop 0 -quality 72 -compression_level 6 docs/koi.webp
```

Check the frames with `magick docs/koi.webp -coalesce frame%02d.png`: calm water, one ripple that spreads and fades, fish moving.
