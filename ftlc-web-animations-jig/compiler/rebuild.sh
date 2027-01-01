#!/usr/bin/env bash
# Rebuild the C-only FTLC compiler from a public release. See AGENTS.md.
#
#   bash compiler/rebuild.sh                  rebuild the pinned version and check it
#   bash compiler/rebuild.sh 0.5.9            reproduce Meadow's compiler byte for byte
#   bash compiler/rebuild.sh 0.6.2 --install  build a new release and pin it
#
# Needs x86-64 Linux, bash, curl, tar, gzip, patch, GNU coreutils and `npm ci`
# (for Binaryen's wasm-opt). It works in a fresh ftlc-build.* directory under
# $TMPDIR and never reads the installed compiler.
set -euo pipefail
here=$(dirname "$(realpath "$0")")
root=$(dirname "$here")
pins=$here/ftlc.json
pin() { node -e 'const p=require(process.argv[1]),r=p.releases[process.argv[2]];const v=process.argv[3]?r?.[process.argv[3]]:p[process.argv[2]];process.stdout.write(v==null?"":String(v))' "$pins" "$@"; }

version=${1:-$(pin version)}
install=${2:-}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "usage: rebuild.sh [version] [--install]" >&2; exit 2; }
[[ -z $install || $install == --install ]] || { echo "usage: rebuild.sh [version] [--install]" >&2; exit 2; }
[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || { echo 'The recipe needs x86-64 Linux.' >&2; exit 1; }

wasm_opt=$root/node_modules/.bin/wasm-opt
[[ -x $wasm_opt ]] || { echo 'Run npm ci first. The recipe uses Binaryen from package.json.' >&2; exit 1; }
want=$(pin binaryen)
"$wasm_opt" --version | grep -q "version ${want%%.*} " || { echo "Expected Binaryen $want" >&2; exit 1; }

work=$(mktemp -d "${TMPDIR:-/tmp}/ftlc-build.XXXXXXXX")
echo "Building FTLC $version in $work"
cd "$work"
release=https://github.com/rysana-os/ftlc/releases/download/$version
curl -fsSL "$release/checksums.txt" -o checksums.txt
curl -fsSL "$release/ftlc-$version-src.tar.gz" -o source.tar.gz
curl -fsSL "$release/ftlc-x64-linux" -o host

# Every input must match the release manifest, and the pins when this version has them.
sum() { awk -v f="$1" '$2 == f || $2 == "*" f { print $1 }' checksums.txt; }
check() { # file, manifest name, pin name
  local got expected pinned
  got=$(sha256sum "$1" | cut -d' ' -f1)
  expected=$(sum "$2")
  pinned=$(pin "$version" "$3")
  [[ -n $expected && $got == "$expected" ]] || { echo "$2 does not match checksums.txt" >&2; exit 1; }
  [[ -z $pinned || $got == "$pinned" ]] || { echo "$2 does not match compiler/ftlc.json" >&2; exit 1; }
  echo "$2: $got"
}
check source.tar.gz "ftlc-$version-src.tar.gz" source
check host ftlc-x64-linux host
upstream=$(sum ftlc-wasm32-wasi.wasm)
[[ -n $upstream ]] || { echo 'The release has no wasm32-wasi compiler to compare against.' >&2; exit 1; }
pinned=$(pin "$version" upstream)
[[ -z $pinned || $upstream == "$pinned" ]] || { echo 'Upstream wasm digest changed' >&2; exit 1; }

tar xzf source.tar.gz
chmod +x host
cd "ftlc-$version"
unset FTLC_LIBIMAGE
export FTLC_NOCACHE=1
flags=(-std=c++23 -DFTL_ARCH_WASM32 -DFTL_OS_WASI -Isrc)
gen=build/gen/wasm32-wasi
mkdir build

echo 'Building the stock cross compiler'
../host -std=c++23 -O3 src/tools/mkembed.cpp -o build/mkembed
build/mkembed src "$gen" wasm32-wasi
../host "${flags[@]}" -O3 -I"$gen" src/tools/mkimage.cpp -o build/mkimage
build/mkimage "$gen/libimage.bin" "$gen/libimage_embed.cpp"
../host "${flags[@]}" -O3 -I"$gen" src/unity.cpp -static -o build/cross

echo 'Checking that the unmodified build equals the official ftlc-wasm32-wasi.wasm'
build/cross "${flags[@]}" -I"$gen" -O3 src/unity.cpp -o ../control.wasm
echo "$upstream  ../control.wasm" | sha256sum -c

echo 'Building the C-only variant'
# 1. The parser rejects C++ when it checks its language mode, so C++ branches fold away.
# 2. The embedded prelude keeps only the //@section-c* parts that lex_prelude reads for C.
patch --batch --fuzz=0 -p1 < "$here/meadow.patch"
../host -std=c++23 -O3 src/tools/mkembed.cpp -o build/mkembed-light
build/mkembed-light src build/light wasm32-wasi
# 3. An empty pre-parsed library image, with the original image lookup left alone.
cp "$here/libimage_embed.cpp" build/light/
# 4. Empty, not unset: the cross compiler then parses its own library from source.
FTLC_LIBIMAGE='' build/cross "${flags[@]}" -Ibuild/light -Os -s src/unity.cpp -o ../raw.wasm
cd "$work"
# Explicit features: --all-features also enables compact imports, which some browsers reject.
"$wasm_opt" --mvp-features --enable-bulk-memory --enable-simd --enable-exception-handling \
  --enable-nontrapping-float-to-int --enable-multivalue --enable-sign-ext --enable-reference-types \
  --enable-mutable-globals --enable-tail-call --strip-debug -O1 --shrink-level=1 raw.wasm -o ftlc.wasm
wc -c control.wasm raw.wasm ftlc.wasm
digest=$(sha256sum ftlc.wasm | cut -d' ' -f1)
expected=$(pin "$version" compiler)
if [[ -n $expected ]]; then
  echo "$expected  ftlc.wasm" | sha256sum -c
else
  echo "New C-only compiler for $version: $digest"
fi

if [[ $install == --install ]]; then
  cp ftlc.wasm "$here/ftlc.wasm"
  { tar -xzOf source.tar.gz "ftlc-$version/LICENSE"; echo; tar -xzOf source.tar.gz "ftlc-$version/docs/apache-2.0.txt"; } > "$here/FTLC-LICENSE.txt"
  node -e '
    const fs = require("fs"), [file, version, source, host, upstream, compiler] = process.argv.slice(1);
    const pins = JSON.parse(fs.readFileSync(file, "utf8"));
    pins.version = version;
    const { [version]: old, ...rest } = pins.releases;
    pins.releases = { [version]: { source, host, upstream, compiler }, ...rest };
    fs.writeFileSync(file, JSON.stringify(pins, null, 2) + "\n");
  ' "$pins" "$version" "$(sha256sum source.tar.gz | cut -d' ' -f1)" "$(sha256sum host | cut -d' ' -f1)" "$upstream" "$digest"
  echo "Installed compiler/ftlc.wasm for FTLC $version. Next: npm run test:upstream && npm test"
else
  echo "Built $work/ftlc.wasm"
fi
