// Assemble one self-contained HTML page: the compiled program, the worker that
// runs it, the page script and the license notices for the code they contain.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { compileSource } from './compile.js';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

async function bundle(entry) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(entry, root))],
    bundle: true,
    minify: true,
    format: 'iife',
    write: false,
    loader: { '.txt': 'text' },
  });
  return result.outputFiles[0].text;
}

let runtime;
async function loadRuntime() {
  // The page ships FTLC's runtime inside the program, plus the WASI shim and QuickJS in the worker.
  const licenses = [
    'FTLC runtime and library\n' + read('compiler/FTLC-LICENSE.txt'),
    '@bjorn3/browser_wasi_shim\n' + read('node_modules/@bjorn3/browser_wasi_shim/LICENSE-MIT'),
    'quickjs-emscripten-core\n' + read('node_modules/quickjs-emscripten-core/LICENSE'),
    '@jitl/quickjs-singlefile-browser-release-sync (QuickJS)\n' +
      read('node_modules/@jitl/quickjs-singlefile-browser-release-sync/LICENSE'),
  ].join('\n\n');
  const [worker, player] = await Promise.all([bundle('src/engine.js'), bundle('src/player.js')]);
  return { worker, player, licenses, html: read('src/player.html') };
}

// compiler: a compiled WebAssembly.Module of FTLC. Returns the page and the program size.
export async function buildPage(compiler, source, filename) {
  runtime ??= await loadRuntime();
  source = source.replace(/^\ufeff/, '');
  const { bytes, values } = await compileSource(compiler, source, filename);
  const title = source.match(/^\/\/ title: (.+)$/m)?.[1].trim() || filename.replace(/\.(c|meadow)$/i, '');
  const settings = JSON.stringify({
    // Saved data belongs to this exact source, as in Meadow.
    key: createHash('sha256').update(source).digest('hex'),
    live: values.map((v) => Array.from(v)),
    shortcuts: [...(source.match(/^\/\/ shortcuts: ([mf ]+)$/m)?.[1].replaceAll(' ', '') ?? '')],
  });
  const values_ = {
    title,
    settings: settings.replaceAll('<', '\\u003c').replaceAll('&', '\\u0026'),
    program: gzipSync(bytes, { level: 9 }).toString('base64'),
    worker: runtime.worker,
    player: runtime.player,
    licenses: runtime.licenses,
  };
  // One pass, so neither C strings nor a file name can add markup.
  const html = runtime.html.replace(/@@(\w+)@@/g, (_, key) => {
    const value = values_[key];
    if (key === 'worker' || key === 'player') return value.replace(/<\/script/gi, '<\\/script');
    if (key === 'settings' || key === 'program') return value;
    return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  });
  return { html, size: bytes.length, wasm: bytes };
}
