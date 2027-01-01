// npm run test:upstream
// The C-only compiler must behave like the official FTLC release it came from:
// the same program bytes for every example, probe and Meadow program, and the
// same diagnostics for broken code. Needs the network.
import assert from 'node:assert/strict';
import { compileSource } from '../src/compile.js';
import { installedCompiler, localSources, meadowPrograms, pins, sha256, upstreamCompiler } from './lib.mjs';

const light = await installedCompiler();
const official = await upstreamCompiler();
const outcome = async (compiler, source) => {
  try {
    const { bytes } = await compileSource(compiler, source);
    return 'wasm ' + sha256(bytes);
  } catch (error) {
    return 'error ' + error.message;
  }
};
const broken = [
  { name: 'missing brace', source: 'int frame(int x, int y, int key, int ms) {\n  return 0;\n' },
  { name: 'unknown name', source: 'int frame(void) { return nope; }\n' },
  { name: 'no frame', source: 'int main(void) { return 0; }\n' },
];
const programs = [...(await localSources()), ...broken, ...(await meadowPrograms())];
let same = 0;
for (const { name, source } of programs) {
  const [a, b] = await Promise.all([outcome(light, source), outcome(official, source)]);
  assert.equal(a, b, `${name}: the C-only compiler differs from upstream FTLC ${pins.version}`);
  if (!broken.some((p) => p.name === name)) assert.match(a, /^wasm /, `${name} did not compile: ${a}`);
  same++;
}
console.log(`${same} programs give identical results with the C-only and the official FTLC ${pins.version} compilers.`);
