#!/bin/sh
set -eu
cd "$(dirname "$0")"
blood check
blood build filmroom --release --opt 3 --emit cdylib --target wasm32-unknown-unknown -o ../filmroom.wasm
node test.mjs
