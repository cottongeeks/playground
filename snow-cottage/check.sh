#!/usr/bin/env bash
# snow-cottage: every gate on src/wasm32/snow.hex, the committed snow.wasm, the JS twin and the page.
# Exits non-zero on the first failure. Needs zero (>= 0.20.0), jq and node on PATH, and `npm ci` run.
#   ./check.sh          all gates
#   ./check.sh --bake   also render the vgpu materials headless, which fails if any tile does not tile
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.zerolang/bin:$PATH"

HEX=src/wasm32/snow.hex
WASM=snow.wasm
T=wasm32-browser

step() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
# expect <label> <jq boolean filter> <json>: fail unless the filter is true for the json.
expect() {
  if ! jq -e "$2" >/dev/null <<<"$3"; then
    printf '%s\n' "$3" | head -c 2000 >&2
    fail "$1 (expected $2)"
  fi
  printf 'ok  %s\n' "$1"
}

step "hex source: fmt, lint-offsets, lint"
expect "fmt --check" '.ok and .changed == false' "$(zero fmt --target $T --file $HEX --check)"
expect "lint-offsets" '.ok and (.problems | length) == 0' "$(zero lint-offsets --target $T --file $HEX)"
expect "lint" '.ok and (.problems | length) == 0' "$(zero lint --target $T --file $HEX)"

step "pack -> $WASM (must match the committed bytes)"
before=$(sha256sum $WASM | cut -d' ' -f1)
out=$(zero pack --file $HEX --out $WASM --no-compact)
expect "pack gaps == 0" '.ok and .gaps == 0' "$out"
sha=$(jq -r .sha256 <<<"$out")
[ "$sha" = "sha256:$(sha256sum $WASM | cut -d' ' -f1)" ] || fail "packed sha256 mismatch"
[ "$sha" = "sha256:$before" ] || fail "snow.hex packs to different bytes than the committed snow.wasm"
printf 'ok  %s bytes, %s\n' "$(jq .bytes <<<"$out")" "$sha"

step "validate-wasm --require-padded"
out=$(zero validate-wasm --wasm $WASM --target $T --require-padded || true)
expect "valid, padded, zero imports, 6 functions, SIMD, fixed memory" \
  '.ok and .facts.allPaddedSizes and .facts.imports == 0 and .facts.definedFuncs == 6 and .facts.usesSimd and .facts.usesMemoryGrow == false' "$out"

step "verify-wasm-leaf (browser and kernel profiles)"
for profile in "" "--profile zerolang-wasm32-kernel-v1"; do
  # shellcheck disable=SC2086
  out=$(zero verify-wasm-leaf --wasm $WASM --target $T $profile || true)
  expect "verified ${profile:-browser profile}, every loop bounded" '.ok and .code == "verified" and .facts.loops == .facts.boundedLoops' "$out"
done
jq -c '.facts | {loops, boundedLoops, memoryOps, instructions, calls, writesMemory, memoryBytes}' <<<"$out"

step "trace hand-worked cases on zero's interpreter"
# Addresses: GROUND 0x10000 = 65536, SNOW 0x50000 = 327680, cell (i, j) at + ((j << 8) + i) * 4.
# SMOKE Y 0xa0200 = 655872, SMOKE AGE 0xa0600 = 656896. Floats are little-endian f32 bytes.
trace() { zero trace --wasm $WASM --no-memory-events --max-steps 1 "$@"; }
# height: GROUND(0,0) = 1.0 and its neighbours 0, so (0,0) reads 1.0 and (0.5, 0) reads the midpoint.
expect "height(0, 0) = 1.0" '.ok and .values[0].hex == "0x3f800000"' "$(trace --invoke height --arg f32:0 --arg f32:0 --mem-write 65536:0000803f)"
expect "height(0.5, 0) = 0.5" '.ok and .values[0].hex == "0x3f000000"' "$(trace --invoke height --arg f32:0.5 --arg f32:0 --mem-write 65536:0000803f)"
# stamp: a round print of radius 2 cells at (100, 100) dents the 9 cells with r^2 < 1, that is
# offsets with dx^2 + dz^2 < 4. The centre loses depth 0.1 (0.4 -> 0.3); cell (102, 101) has
# r^2 = 1.25, so it gains depth * rim * 4 (r^2 - 1)(2 - r^2) = 0.1 * 0.25 * 0.75 = 0.01875.
STAMP=(--invoke stamp --arg f32:100 --arg f32:100 --arg f32:1 --arg f32:0 --arg f32:2 --arg f32:2 --arg f32:0.1 --arg f32:0.25)
expect "stamp dents 9 cells, centre 0.4 -> 0.3" '.ok and .values[0].dec == "9" and .memDumpHex == "9a99993e"' \
  "$(trace "${STAMP[@]}" --mem-write 430480:cdcccc3e --mem-dump 430480:4)"
expect "stamp heaps the rim: (102, 101) 0 -> 0.01875" '.ok and .memDumpHex == "9a99993c"' "$(trace "${STAMP[@]}" --mem-dump 431512:4)"
# settle: talus 4 allows every step, so nothing slides, and fall 1 fills each cell to cap 0.5.
expect "settle refills to cap with no transfers" '.ok and .values[0].dec == "0" and .memDumpHex == "0000003f"' \
  "$(trace --invoke settle --arg i32:20 --arg i32:1 --arg f32:0.25 --arg f32:4 --arg f32:1 --arg f32:0.5 --mem-dump 348180:4)"
# settle: 1.0 of snow on cell (10, 10) in row 10, talus 0.5, k 0.05: it slides west (from i = 9),
# then east and south (from i = 10); each moved amount is under talus, so nothing slides again.
expect "settle slumps a heap in 3 transfers" '.ok and .values[0].dec == "3"' \
  "$(trace --invoke settle --arg i32:10 --arg i32:1 --arg f32:0.05 --arg f32:0.5 --arg f32:0 --arg f32:0 --mem-write 337960:0000803f)"
# smoke: a puff of age 5.99 reaches 6 after dt 0.05, so it respawns at the chimney (y = oy = 3) with age 0.04.
SMOKE=(--invoke smoke --arg f32:0.05 --arg f32:1 --arg f32:0 --arg f32:0 --arg f32:2 --arg f32:3 --arg f32:4 --mem-write 656896:14aebf40)
expect "smoke respawns an old puff at the chimney" '.ok and .memDumpHex == "00004040"' "$(trace "${SMOKE[@]}" --mem-dump 655872:4)"
expect "smoke keeps the leftover age" '.ok and .memDumpHex == "00d7233d"' "$(trace "${SMOKE[@]}" --mem-dump 656896:4)"

step "node --test (V8 runs snow.wasm against the JS twin, bit for bit)"
node --test tests/

if [ "${1:-}" = "--bake" ]; then
  step "render the vgpu materials (each must tile exactly)"
  node materials/bake.mjs
fi

step "build the page: one offline HTML file"
out=$(node web/build.mjs)
printf '%s\n' "$out"
page=snow-cottage.html
bytes=$(wc -c <$page)
[ "$bytes" -lt 409600 ] || fail "$page is $bytes bytes, over 400 KB"
printf 'ok  %s bytes, under 400 KB\n' "$bytes"
grep -q 'AGFzbQ' $page || fail "$page does not carry the wasm module"
# Prepared vgpu shaders: the renderer, the texture bake and the 13 materials.
[ "$(grep -o 'sourceChecksum:"' $page | wc -l)" -eq 15 ] || fail "$page does not carry all 15 prepared shaders"
if grep -Eo '(src|href)="[a-z]+:|https?://|fetch\(' $page | grep -v 'data:' | head -1 | grep -q .; then fail "$page loads something from outside itself"; fi
printf 'ok  carries snow.wasm and 15 prepared shaders, loads nothing else\n'

printf '\nall checks passed\n'
