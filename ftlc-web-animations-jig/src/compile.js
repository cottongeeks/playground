// C source to a program module, the way Meadow's viewer and offline checker do it.
// Ported from Karan Ganesan's https://meadow.page/meadow-check.mjs, so the same
// compiler produces the same program bytes as Meadow. The MIT notice at the top of
// that file covers the FTLC compiler it bundles; Meadow states no license for its
// own code, including meadow.h and canvas.h.
import { WASI, File, OpenFile, PreopenDirectory, ConsoleStdout, wasi as defs } from '@bjorn3/browser_wasi_shim';
import { readFileSync } from 'node:fs';

const meadow = readFileSync(new URL('./meadow.h', import.meta.url));
const canvas = readFileSync(new URL('./canvas.h', import.meta.url));

const encoder = new TextEncoder();

// Meadow's fix for the shim's filestat layout: eight consecutive 64-bit fields.
defs.Filestat.prototype.write_bytes = function (view, address) {
  [this.dev, this.ino, BigInt(this.filetype), this.nlink || 1n, this.size, this.atim, this.mtim, this.ctim].forEach(
    (field, index) => view.setBigUint64(address + index * 8, field, true),
  );
};

export function sourceBytes(source) {
  if (source.length > 4194304) throw Error('source must be between 1 byte and 4 mib');
  if (/[\ud800-\udfff]/u.test(source)) throw Error('use complete unicode characters in the source');
  const bytes = encoder.encode(source);
  if (!source.length || bytes.length > 4194304) throw Error('source must be between 1 byte and 4 mib');
  if (source.includes('\0')) throw Error('use plain c source without null bytes');
  return bytes;
}

const integer = /^int ([a-zA-Z_]\w*) = (-?(?:0|[1-9]\d{0,9}));$/;
const decimal = /^(float|double) ([a-zA-Z_]\w*) = (-?(?:0|[1-9]\d{0,6})\.\d{1,7});$/;
const string = /^char ([a-zA-Z_]\w*)\[([1-9]\d{0,3})\] = "([^"\\\r\n]*)";$/;

// "// live values" on line one: up to 16 simple globals whose initial values the
// viewer writes into memory, so the compiled module does not depend on them.
export function liveValues(source) {
  const fields = [];
  const values = [];
  if (!source.startsWith('// live values\n') || source.includes('meadow_field'))
    return { code: source, fields, values };
  let offset = 15;
  let code = source.slice(0, offset);
  while (fields.length < 16) {
    const end = source.indexOf('\n', offset);
    if (end < 0 || end - offset > 4096) break;
    const line = source.slice(offset, end);
    const number = integer.exec(line);
    const real = decimal.exec(line);
    const text = string.exec(line);
    if (number && +number[2] >= -0x80000000 && +number[2] <= 0x7fffffff) {
      const bytes = new Uint8Array(4);
      new DataView(bytes.buffer).setInt32(0, +number[2], true);
      fields.push({ name: number[1], type: 'int' });
      values.push(bytes);
      code += 'int ' + number[1] + ' = 0;\n';
    } else if (real) {
      const [, type, name, literal] = real;
      const bytes = new Uint8Array(type === 'float' ? 4 : 8);
      const view = new DataView(bytes.buffer);
      if (type === 'float') view.setFloat32(0, +literal, true);
      else view.setFloat64(0, +literal, true);
      fields.push({ name, type });
      values.push(bytes);
      code += type + ' ' + name + ' = 0.0;\n';
    } else if (text) {
      const bytes = encoder.encode(text[3]);
      if (bytes.length >= +text[2]) break;
      fields.push({ name: text[1], type: 'char' });
      values.push(bytes);
      code += 'char ' + text[1] + '[' + text[2] + '] = "";\n';
    } else break;
    offset = end + 1;
  }
  return { code: code + source.slice(offset), fields, values };
}

// compiler is a compiled WebAssembly.Module of FTLC (wasm32-wasi).
export async function compileSource(compiler, source, filename = 'program.c') {
  const { code, fields, values } = liveValues(source);
  const program = new File(sourceBytes(code), { readonly: true });
  let helper = '';
  if (fields.length) {
    for (const { type, name } of fields)
      helper += 'extern ' + type + ' ' + name + (type === 'char' ? '[]' : '') + ';\n';
    helper += 'void *meadow_field(int meadow_field_index) { switch (meadow_field_index) {\n';
    fields.forEach(({ name }, i) => (helper += 'case ' + i + ': return &' + name + ';\n'));
    helper += 'default: return 0; } }\n';
  }
  helper += '#include <stdio.h>\nvoid meadow_flush(void) { fflush(stdout); }';
  const output = new File(new Uint8Array());
  const workspace = new PreopenDirectory(
    '.',
    new Map([
      ['program.c', program],
      ['meadow.h', new File(meadow, { readonly: true })],
      ['canvas.h', new File(canvas, { readonly: true })],
      ['flush.c', new File(encoder.encode(helper), { readonly: true })],
      ['app.wasm', output],
    ]),
  );
  let diagnostic = '';
  const capture = () =>
    ConsoleStdout.lineBuffered((line) => {
      diagnostic = (diagnostic + line.replace(/\x1b\[[0-9;]*m/g, '') + '\n').slice(0, 6e4);
    });
  const wasi = new WASI(
    [
      'ftlc',
      '-std=c23',
      '-Os',
      '-I.',
      '-mexec-model=reactor',
      'program.c',
      'flush.c',
      '-o',
      'app.wasm',
      '-Wl,--export=frame,--export=meadow_flush,--max-memory=67108864' +
        (fields.length ? ',--export=meadow_field' : ''),
    ],
    ['PWD=.', 'FTLC_NOCACHE=1', 'FTLC_LIBIMAGE='],
    [new OpenFile(new File(new Uint8Array(), { readonly: true })), capture(), capture(), workspace],
    { debug: false },
  );
  const instance = await WebAssembly.instantiate(compiler, { wasi_snapshot_preview1: wasi.wasiImport });
  const status = wasi.start({ exports: instance.exports });
  const file = workspace.dir.contents.get('app.wasm');
  if (status || !(file instanceof File) || !file.data.length) {
    const parts = diagnostic.split(/^(?=\S.*?: (?:warning|error|fatal error): )/m);
    const mild = (part) => /^\S.*?: (warning|error|fatal error): /.exec(part)?.[1] === 'warning';
    let message = [...parts.filter((part) => !mild(part)), ...parts.filter(mild)].join('').trim().slice(0, 6e3);
    if (
      /^program\.c:\d+:1: error: use of undeclared identifier '__ftl_tu_end'\n +note: \d+ follow-on/.test(message) &&
      !code.includes('__ftl_tu_end')
    )
      message = 'check the end of your code for a missing closing brace or an unfinished statement\n' + message;
    throw Error((message || 'ftlc could not compile this program').replaceAll('program.c', filename));
  }
  const bytes = Uint8Array.from(file.data);
  const module = await WebAssembly.compile(bytes);
  if (!WebAssembly.Module.exports(module).some((e) => e.kind === 'function' && e.name === 'frame'))
    throw Error('expected a public frame function');
  return { bytes, values };
}
