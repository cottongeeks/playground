#!/bin/sh
# Rebuilds the browser module from the same Blood sources the command-line tool uses, after the
# tests pass, then packs an offline single-file copy of the page.
set -eu
cd "$(dirname "$0")/.."
blood test
blood build gridlock --cdylib --target wasm32-unknown-unknown -o web/gridlock.wasm
node ../standalone.mjs web/index.html web/gridlock.wasm web/gridlock-standalone.html
