#!/usr/bin/env bash
# dotmatrix: every gate on src/wasm32/dotmatrix.hex and the committed dotmatrix.wasm.
# Exits non-zero on the first failure. Needs zero (>= 0.18.2), z3, jq, and node on PATH.
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.zerolang/bin:$PATH"

HEX=src/wasm32/dotmatrix.hex
WASM=dotmatrix.wasm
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

step "pack -> $WASM"
out=$(zero pack --file $HEX --out $WASM --no-compact)
expect "pack gaps == 0" '.ok and .gaps == 0' "$out"
sha=$(jq -r .sha256 <<<"$out")
[ "$sha" = "sha256:$(sha256sum $WASM | cut -d' ' -f1)" ] || fail "packed sha256 mismatch"
printf 'ok  %s bytes, %s\n' "$(jq .bytes <<<"$out")" "$sha"

step "validate-wasm --require-padded"
out=$(zero validate-wasm --wasm $WASM --target $T --require-padded || true)
expect "valid, padded, zero imports, 3 functions" \
  '.ok and .facts.allPaddedSizes and .facts.imports == 0 and .facts.definedFuncs == 3 and .facts.usesMemoryGrow == false' "$out"

step "verify-wasm-leaf"
out=$(zero verify-wasm-leaf --wasm $WASM --target $T || true)
expect "verified, every loop bounded" '.ok and .code == "verified" and .facts.loops == .facts.boundedLoops' "$out"
jq -c '.facts | {loops, boundedLoops, memoryOps, instructions, calls, writesMemory, memoryBytes}' <<<"$out"

step "trace luma and quant on the interpreter"
trace_val() { zero trace --wasm $WASM --no-memory-events --max-steps 1 "$@" | jq -r '.values[0].dec'; }
check_val() { local want=$1; shift; local got; got=$(trace_val "$@"); [ "$got" = "$want" ] || fail "trace $* = $got, want $want"; printf 'ok  trace %s -> %s\n' "$*" "$got"; }
check_val 255 --invoke luma --arg i32:255 --arg i32:255 --arg i32:255
check_val 0   --invoke luma --arg i32:0 --arg i32:0 --arg i32:0
check_val 123 --invoke luma --arg i32:10 --arg i32:200 --arg i32:30
check_val 128 --invoke luma --arg i32:128 --arg i32:128 --arg i32:128
check_val 0   --invoke quant --arg i32:-1000 --arg i32:4
check_val 0   --invoke quant --arg i32:127 --arg i32:2
check_val 1   --invoke quant --arg i32:128 --arg i32:2
check_val 15  --invoke quant --arg i32:99999 --arg i32:1000
check_val 3   --invoke quant --arg i32:255 --arg i32:4

step "trace dither on tiny images (--mem-write IN/PAL, --mem-dump OUT)"
# PAL = 0x100 (256), IN = 0x10000 (65536), OUT = 0x110000 (1114112); colors are RGBA bytes in memory order.
BW=000000ffffffffff                          # PAL[0] black, PAL[1] white
GB=0f380fff306230ff8bac0fff9bbc0fff          # 4-shade Game Boy green palette
check_dither() { # <label> <want-count> <want-out-hex> <w> <h> <mode> <levels> <pal-hex> <in-hex>
  local label=$1 want_n=$2 want_hex=$3 w=$4 h=$5 mode=$6 levels=$7 pal=$8 in=$9
  local n=$(( w * h * 4 ))
  local out
  out=$(zero trace --wasm $WASM --invoke dither --arg i32:$w --arg i32:$h --arg i32:$mode --arg i32:$levels \
    --mem-write 256:$pal --mem-write 65536:$in --mem-dump 1114112:$n --no-memory-events --max-steps 1)
  expect "$label" ".ok and .values[0].dec == \"$want_n\" and .memDumpHex == \"$want_hex\"" "$out"
}
# mode 0 threshold, levels 2: luma 10, 200, 100, 140 -> 0, 1, 0, 1
check_dither "dither 2x2 mode 0 levels 2" 4 000000ffffffffff000000ffffffffff 2 2 0 2 $BW \
  0a0a0affc8c8c8ff646464ff8c8c8cff
# mode 1 Bayer, levels 4, flat gray 128: idx = (384 + t) / 255 -> 1 where t < 126, else 2
check_dither "dither 4x2 mode 1 levels 4" 8 \
  306230ff8bac0fff306230ff8bac0fff8bac0fff306230ff8bac0fff306230ff 4 2 1 4 $GB \
  808080ff808080ff808080ff808080ff808080ff808080ff808080ff808080ff
# mode 2 Floyd-Steinberg, levels 2, flat gray 100 (worked by hand in intent.md): 0 1 0 / 0 1 0
check_dither "dither 3x2 mode 2 levels 2" 6 000000ffffffffff000000ff000000ffffffffff000000ff 3 2 2 2 $BW \
  646464ff646464ff646464ff646464ff646464ff646464ff
# empty image returns 0 and leaves a sentinel in OUT untouched
out=$(zero trace --wasm $WASM --invoke dither --arg i32:0 --arg i32:5 --arg i32:2 --arg i32:4 \
  --mem-write 1114112:a5a5a5a5a5a5a5a5 --mem-dump 1114112:8 --no-memory-events --max-steps 1)
expect "dither 0x5 returns 0, OUT untouched" '.ok and .values[0].dec == "0" and .memDumpHex == "a5a5a5a5a5a5a5a5"' "$out"

step "SMT proofs (zero --experimental=prove, z3)"
prove() { # <func> <spec>
  local out
  out=$(zero --experimental=prove prove --target wasm32 --wasm $WASM --func "$1" --spec "specs/$2.spec.json" --solver z3 --no-cache) || true
  expect "prove $1 specs/$2.spec.json PROVED" '.verdict == "PROVED"' "$out"
}
for s in luma luma-exact luma-gray quant quant-levels; do
  zero --experimental=prove spec-check --spec "specs/$s.spec.json" --target wasm32 >/dev/null || fail "spec-check $s"
done
prove luma luma
prove luma luma-exact
prove luma luma-gray
prove quant quant
prove quant quant-levels

step "node --test (V8 vs independent JS reference)"
node --test tests/

step "planted bugs must be caught (demo-refusals.sh)"
./demo-refusals.sh

printf '\nall checks passed\n'
