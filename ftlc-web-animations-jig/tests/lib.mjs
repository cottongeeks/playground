// Shared helpers for the tests. Downloads are cached in node_modules/.cache/jig.
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { brotliDecompressSync } from 'node:zlib';

export const root = new URL('../', import.meta.url);
export const pins = JSON.parse(await readFile(new URL('compiler/ftlc.json', root), 'utf8'));
const cache = new URL('node_modules/.cache/jig/', root);
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function download(url, name, digest) {
  await mkdir(cache, { recursive: true });
  const path = new URL(name, cache);
  try {
    const bytes = await readFile(path);
    if (!digest || sha256(bytes) === digest) return bytes;
  } catch {}
  const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw Error(`${url}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digest && sha256(bytes) !== digest) throw Error(`${name} does not match its pinned SHA-256`);
  await writeFile(path, bytes);
  return bytes;
}

export const installedCompiler = async () =>
  WebAssembly.compile(await readFile(new URL('compiler/ftlc.wasm', root)));

export async function upstreamCompiler(version = pins.version) {
  const digest = pins.releases[version].upstream;
  const url = `https://github.com/rysana-os/ftlc/releases/download/${version}/ftlc-wasm32-wasi.wasm`;
  return WebAssembly.compile(await download(url, `ftlc-${version}-wasm32-wasi.wasm`, digest));
}

// The C programs in this project: examples and small API probes.
export async function localSources() {
  const list = [];
  for (const dir of ['examples', 'tests/cases'])
    for (const file of (await readdir(new URL(dir, root))).sort())
      if (file.endsWith('.c')) list.push({ name: `${dir}/${file}`, source: await readFile(new URL(`${dir}/${file}`, root), 'utf8') });
  return list;
}

// Meadow's offline checker holds its headers and its brotli-compressed compiler
// as data. Read them as text and never run the downloaded JavaScript.
export async function meadowChecker() {
  const response = await fetch('https://meadow.page/meadow-check.mjs', { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw Error(`meadow-check.mjs: HTTP ${response.status}`);
  const text = await response.text();
  const literal = (name) => {
    const match = text.match(new RegExp(`var ${name} = ("(?:[^"\\\\]|\\\\.)*");`));
    if (!match) throw Error(`Meadow changed its checker: cannot find ${name}`);
    return JSON.parse(match[1]);
  };
  const compiler = text.match(/function compilerBase64\(\)\s*\{\s*return "([A-Za-z0-9+/=]+)"/);
  if (!compiler) throw Error('Meadow changed its checker: cannot find the compiler');
  return {
    digest: sha256(text),
    meadow: literal('meadow_default'),
    canvas: literal('canvas_default'),
    compiler: brotliDecompressSync(Buffer.from(compiler[1], 'base64')),
  };
}

// Every complete program from Meadow: the gallery and the C blocks in its agent skill.
export async function meadowPrograms() {
  const get = async (url) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error(`${url}: HTTP ${response.status}`);
    return response;
  };
  const { examples } = await (await get('https://meadow.page/examples.json')).json();
  const programs = [];
  for (let i = 0; i < examples.length; i += 8) {
    const batch = await Promise.all(
      examples.slice(i, i + 8).map(async (id) => (await get(`https://meadow.page/examples/${id}.json`)).json()),
    );
    batch.forEach((e, j) => programs.push({ name: `examples/${examples[i + j]}`, source: e.source }));
  }
  // The skill, reference, guides and makers, as listed in llms.txt.
  const index = await (await get('https://meadow.page/llms.txt')).text();
  const docs = [...new Set(index.match(/https:\/\/meadow\.page\/[a-z0-9/.-]*\.md/g))].filter((u) => !u.includes('/examples/'));
  const seen = new Set(programs.map((p) => p.source));
  for (const url of docs) {
    const text = await (await get(url)).text();
    let n = 0;
    for (const [, source] of text.matchAll(/```c\n([\s\S]*?)```/g)) {
      n++;
      if (!/\bint frame\s*\(/.test(source) || seen.has(source)) continue;
      seen.add(source);
      programs.push({ name: `${url.slice(19)} block ${n}`, source });
    }
  }
  return programs;
}

// Chromium for the browser tests: $CHROME, the orb's agent-browser Chrome, or Playwright's channel.
export function chromePath() {
  if (process.env.CHROME) return process.env.CHROME;
  const dir = `${process.env.HOME}/.agent-browser/browsers`;
  try {
    const found = readdirSync(dir).filter((d) => d.startsWith('chrome-')).sort().at(-1);
    if (found) return `${dir}/${found}/chrome`;
  } catch {}
  return undefined;
}
