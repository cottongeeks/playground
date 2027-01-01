// Offline checks of the compiler, the compile step and the generated pages.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { WASI, File, OpenFile, PreopenDirectory, ConsoleStdout } from '@bjorn3/browser_wasi_shim';
import { compileSource } from '../src/compile.js';
import { buildPage } from '../src/page.js';
import { installedCompiler, localSources, pins, root, sha256 } from './lib.mjs';

const compiler = await installedCompiler();
const read = (path) => readFile(new URL(path, root), 'utf8');

test('the installed compiler is the pinned C-only build', async () => {
  const bytes = await readFile(new URL('compiler/ftlc.wasm', root));
  assert.equal(sha256(bytes), pins.releases[pins.version].compiler);
});

test('the compiler refuses C++ and still preprocesses C', async () => {
  const run = (name, text) => {
    let log = '';
    const out = new ConsoleStdout((b) => (log += new TextDecoder().decode(b)));
    const dir = new PreopenDirectory('.', new Map([[name, new File(new TextEncoder().encode(text))]]));
    const wasi = new WASI(['ftlc', name, '-o', 'out.wasm'], ['PWD=.', 'FTLC_NOCACHE=1', 'FTLC_LIBIMAGE='], [new OpenFile(new File([])), out, out, dir]);
    return WebAssembly.instantiate(compiler, { wasi_snapshot_preview1: wasi.wasiImport }).then((i) => {
      let status;
      try {
        status = wasi.start(i);
      } catch (error) {
        status = error.message;
      }
      return { status, log, output: dir.dir.contents.get('out.wasm')?.data.length };
    });
  };
  const cxx = await run('p.cpp', '#include <vector>\nint main() { std::vector<int> v{1}; return v[0]; }\n');
  assert.notEqual(cxx.status, 0);
  assert.match(cxx.log, /meadow requires c input/);
  const c = await run('p.c', '#include <stdio.h>\n#define TWICE(x) ((x) * 2)\nint main(void) { printf("%d", TWICE(21)); return 0; }\n');
  assert.equal(c.status, 0, c.log);
  assert.ok(c.output > 0);
});

test('live values compile to zeroed globals with little-endian initial bytes', async () => {
  const { bytes, values } = await compileSource(
    compiler,
    '// live values\nint petals = -7;\ndouble pitch = 330.5;\nchar title[8] = "Zima";\n#include <meadow.h>\nint frame(void) { return petals; }\n',
  );
  assert.deepEqual(values.map((v) => Array.from(v)), [[249, 255, 255, 255], Array.from(new Uint8Array(new Float64Array([330.5]).buffer)), [90, 105, 109, 97]]);
  const exports = WebAssembly.Module.exports(await WebAssembly.compile(bytes)).map((e) => e.name);
  assert.ok(exports.includes('meadow_field') && exports.includes('frame') && exports.includes('meadow_flush'));
});

test('diagnostics name the file and explain a missing brace', async () => {
  await assert.rejects(compileSource(compiler, 'int frame(int x, int y, int key, int ms) {\n  return 0;\n', 'card.c'), (error) => {
    assert.match(error.message, /^check the end of your code for a missing closing brace/);
    assert.match(error.message, /card\.c:\d+/);
    return true;
  });
  await assert.rejects(compileSource(compiler, 'int main(void) { return 0; }\n'), /no function 'frame' is defined/);
});

test('the probes and examples import every Meadow host function', async () => {
  const header = (await read('src/meadow.h')) + (await read('src/canvas.h'));
  const declared = new Set([...header.matchAll(/M_IMPORT\((\w+)\);|import_name\("(\w+)"\)/g)].map((m) => m[1] ?? m[2]));
  const used = new Set();
  for (const { source } of await localSources()) {
    const { bytes } = await compileSource(compiler, source);
    for (const entry of WebAssembly.Module.imports(await WebAssembly.compile(bytes)))
      if (entry.module === 'meadow') used.add(entry.name);
  }
  assert.equal(declared.size, 52);
  assert.deepEqual([...declared].filter((name) => !used.has(name)), []);
});

test('output/ holds the current page for every example, with nothing loaded from outside', async () => {
  const examples = (await readdir(new URL('examples', root))).filter((f) => f.endsWith('.c')).sort();
  const pages = (await readdir(new URL('output', root))).filter((f) => f.endsWith('.html')).sort();
  assert.deepEqual(pages, examples.map((f) => f.replace(/\.c$/, '.html')));
  for (const file of examples) {
    const { html } = await buildPage(compiler, await read(`examples/${file}`), file);
    const saved = await read(`output/${file.replace(/\.c$/, '.html')}`);
    assert.ok(saved === html, `output/${file.replace(/\.c$/, '.html')} is stale. Run npm run build.`);
    // Every script is inline and the markup and styles reference nothing by URL.
    const markup = html.replace(/(<(script|template)[^>]*>)[\s\S]*?<\/\2>/g, '$1');
    assert.ok(!/<script[^>]+src=|<link[\s>]|<img[\s>]|<iframe|@import|url\(|https?:/i.test(markup), `${file}: external reference`);
  }
});
