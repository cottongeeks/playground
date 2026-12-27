#!/usr/bin/env bash
# dotmatrix: plant small bugs in temp copies of the hex source and show which zero check catches
# each one. Nothing here touches the project files; every mutant lives in a mktemp directory.
# Exits non-zero if any planted bug is NOT caught (or if a check that should still pass fails).
set -euo pipefail
cd "$(dirname "$0")"
export PATH="$HOME/.zerolang/bin:$PATH"

HEX=src/wasm32/dotmatrix.hex
T=wasm32-browser
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
expect() { # <label> <jq boolean filter> <json>
  if ! jq -e "$2" >/dev/null <<<"$3"; then
    printf '%s\n' "$3" | head -c 2000 >&2
    fail "$1 (expected $2)"
  fi
  printf 'ok  %s\n' "$1"
}
# mutate <name> <sed program>: write $TMP/<name>.hex and require that exactly one source line changed.
mutate() {
  sed "$2" "$HEX" >"$TMP/$1.hex"
  local changed
  changed=$(diff "$HEX" "$TMP/$1.hex" | grep -c '^>' || true)
  [ "$changed" = 1 ] || fail "$1: expected exactly one changed line, got $changed"
  diff "$HEX" "$TMP/$1.hex" | sed 's/^/    /' || true
}
# build <name>: the mutant must still pass every structural check (fmt, lint, pack, validate, verify).
build_clean() {
  local m=$TMP/$1
  expect "$1: fmt --check" '.ok' "$(zero fmt --target $T --file "$m.hex" --check)"
  expect "$1: lint" '.ok' "$(zero lint --target $T --file "$m.hex")"
  expect "$1: pack" '.ok and .gaps == 0' "$(zero pack --file "$m.hex" --out "$m.wasm" --no-compact)"
  expect "$1: validate-wasm" '.ok' "$(zero validate-wasm --wasm "$m.wasm" --target $T --require-padded)"
  expect "$1: verify-wasm-leaf" '.ok' "$(zero verify-wasm-leaf --wasm "$m.wasm" --target $T)"
}
prove_luma() { # <name> <spec> -> receipt json on stdout (prove exits 1 on REFUTED)
  zero --experimental=prove prove --target wasm32 --wasm "$TMP/$1.wasm" --func luma \
    --spec "specs/$2.spec.json" --solver z3 --no-cache || true
}
# rgb_of <receipt>: decode the counterexample's three i32 parameters (w0_local0..2) as decimals.
rgb_of() {
  local hexes
  hexes=$(jq -r '[.counterexample.assignments[] | select(.name | test("^w0_local[0-2]$")) | .value | sub("#x"; "0x")] | join(" ")' <<<"$1")
  # shellcheck disable=SC2086
  printf 'r=%d g=%d b=%d' $hexes
}
white() { zero trace --wasm "$TMP/$1.wasm" --invoke luma --arg i32:255 --arg i32:255 --arg i32:255 --no-memory-events | jq -r '.values[0].dec'; }

printf '\n== mutant A: luma blue weight 29 -> 31 (one byte: 41 1d -> 41 1f)\n'
mutate luma31 '/; i32.const 29 (blue weight/{s/: 41 1d /: 41 1f /;s/i32.const 29 (blue weight; 77 + 150 + 29 = 256)/i32.const 31 (blue weight; 77 + 150 + 31 = 258)/;}'
build_clean luma31
w=$(white luma31); [ "$w" = 256 ] || fail "luma31 white = $w, want 256"
printf 'ok  luma31: zero trace luma(255,255,255) = %s\n' "$w"
r=$(prove_luma luma31 luma)
expect "luma31 vs specs/luma.spec.json (result <= 255): REFUTED" '.verdict == "REFUTED" and .code == "prove-refuted"' "$r"
printf '    counterexample (%s): %s\n' "$(jq -r .counterexample.vc_name <<<"$r")" "$(rgb_of "$r")"
r=$(prove_luma luma31 luma-gray)
expect "luma31 vs specs/luma-gray.spec.json: REFUTED" '.verdict == "REFUTED"' "$r"
printf '    counterexample: %s\n' "$(rgb_of "$r")"

printf '\n== mutant B: luma blue weight 29 -> 30 (one byte: 41 1d -> 41 1e)\n'
# 77 + 150 + 30 = 257 and 257 * 255 = 65535 < 65536, so white still maps to 255: the bound and
# gray-identity proofs survive this mutant. Only the exact-formula spec rules it out.
mutate luma30 '/; i32.const 29 (blue weight/{s/: 41 1d /: 41 1e /;s/i32.const 29 (blue weight; 77 + 150 + 29 = 256)/i32.const 30 (blue weight; 77 + 150 + 30 = 257)/;}'
build_clean luma30
w=$(white luma30); [ "$w" = 255 ] || fail "luma30 white = $w, want 255"
printf 'ok  luma30: zero trace luma(255,255,255) = %s (still in range)\n' "$w"
expect "luma30 vs specs/luma.spec.json (result <= 255): PROVED, the bound alone misses it" '.verdict == "PROVED"' "$(prove_luma luma30 luma)"
expect "luma30 vs specs/luma-gray.spec.json: PROVED, (257 v) >> 8 == v for v <= 255" '.verdict == "PROVED"' "$(prove_luma luma30 luma-gray)"
r=$(prove_luma luma30 luma-exact)
expect "luma30 vs specs/luma-exact.spec.json: REFUTED" '.verdict == "REFUTED" and .code == "prove-refuted"' "$r"
printf '    counterexample: %s\n' "$(rgb_of "$r")"

printf '\n== mutant C: palette mask & 15 -> & -1 (one byte: 41 0f -> 41 7f)\n'
mutate nomask '/; i32.const 15 (palette mask/{s/: 41 0f /: 41 7f /;s/i32.const 15 (palette mask; quant already returns idx <= 15)/i32.const -1 (palette mask disabled: and with all ones)/;}'
expect "nomask: fmt --check" '.ok' "$(zero fmt --target $T --file "$TMP/nomask.hex" --check)"
expect "nomask: lint" '.ok' "$(zero lint --target $T --file "$TMP/nomask.hex")"
expect "nomask: pack" '.ok and .gaps == 0' "$(zero pack --file "$TMP/nomask.hex" --out "$TMP/nomask.wasm" --no-compact)"
expect "nomask: validate-wasm (still valid WebAssembly)" '.ok' "$(zero validate-wasm --wasm "$TMP/nomask.wasm" --target $T --require-padded)"
v=$(zero verify-wasm-leaf --wasm "$TMP/nomask.wasm" --target $T || true)
expect "nomask: verify-wasm-leaf REFUSES" '.ok == false and .code == "memory-out-of-bounds" and .violatedInvariant == "memory-bounds"' "$v"
jq -c '{code, message, funcIndex: .leaf.funcIndex, offset, bytesHex, violatedInvariant}' <<<"$v" | sed 's/^/    /'

printf '\n== mutant D: palette mask deleted (41 0f 71 removed, 3 slack bytes added so the slot stays 640 B)\n'
sed -e '/; i32.const 15 (palette mask/{N;d;}' \
    -e 's/^\(....: 00 00 00 00 00 00 00 00 00 00 00 00\)\( *\); slack (44 B unreachable in total)/\1 00 00 00\2; slack (47 B unreachable in total)/' \
    "$HEX" >"$TMP/delmask.hex"
[ "$(diff "$HEX" "$TMP/delmask.hex" | grep -c '^<')" = 3 ] || fail "delmask: expected 2 deleted lines + 1 slack line"
expect "delmask: fmt --fix-sizes (rulers recomputed, sizes unchanged)" '.ok' "$(zero fmt --target $T --fix-sizes --file "$TMP/delmask.hex")"
expect "delmask: pack" '.ok and .gaps == 0' "$(zero pack --file "$TMP/delmask.hex" --out "$TMP/delmask.wasm" --no-compact)"
zero pack --file "$HEX" --out "$TMP/base.wasm" >/dev/null
[ "$(stat -c %s "$TMP/base.wasm")" = "$(stat -c %s "$TMP/delmask.wasm")" ] || fail "delmask: module size changed"
data_at=$((16#$(grep '; data section' "$HEX" | cut -c1-4)))
last_diff=$( (cmp -l "$TMP/base.wasm" "$TMP/delmask.wasm" || true) | tail -1 | awk '{print $1 - 1}')
[ "$last_diff" -lt "$data_at" ] || fail "delmask: bytes outside the dither slot moved"
printf 'ok  delmask: same size, last differing byte 0x%x is inside the dither slot (data section at 0x%x)\n' "$last_diff" "$data_at"
v=$(zero verify-wasm-leaf --wasm "$TMP/delmask.wasm" --target $T || true)
expect "delmask: verify-wasm-leaf REFUSES" '.ok == false and .code == "memory-out-of-bounds"' "$v"
jq -c '{code, message, funcIndex: .leaf.funcIndex, offset, bytesHex, violatedInvariant}' <<<"$v" | sed 's/^/    /'

printf '\nall planted bugs caught\n'
