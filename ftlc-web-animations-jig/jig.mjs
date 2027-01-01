// Build C animations into self-contained HTML pages.
//   node jig.mjs examples/*.c          writes output/<name>.html for each file
//   node jig.mjs pond.c -o pond.html   writes one page to a chosen path
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPage } from './src/page.js';

const args = process.argv.slice(2);
const at = args.indexOf('-o');
const output = at >= 0 ? args.splice(at, 2)[1] : null;
if (!args.length || args.some((a) => !/\.(c|meadow)$/i.test(a)) || (output && (args.length > 1 || !/\.html$/i.test(output)))) {
  console.error('Usage: node jig.mjs program.c [more.c ...]\n       node jig.mjs program.c -o page.html');
  process.exit(2);
}
const compiler = await WebAssembly.compile(await readFile(new URL('compiler/ftlc.wasm', import.meta.url)));
for (const input of args) {
  const path = output ?? join(fileURLToPath(new URL('output', import.meta.url)), basename(input).replace(/\.(c|meadow)$/i, '.html'));
  try {
    const { html, size } = await buildPage(compiler, await readFile(input, 'utf8'), basename(input));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, html);
    console.log(`${input} → ${size.toLocaleString()} bytes of Wasm → ${path} (${Buffer.byteLength(html).toLocaleString()} bytes)`);
  } catch (error) {
    console.error(`${input}: ${error.message}`);
    process.exitCode = 1;
  }
}
