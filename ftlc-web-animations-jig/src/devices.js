import { graphics } from './graphics.js';
import { compute } from './compute.js';

// Accept expressions and local bindings, never shader declarations or control flow.
const builtins = new Set(
  `abs acos asin atan atan2 ceil clamp cos cross distance dot exp exp2 floor fract inverseSqrt inversesqrt length log log2 max min mix normalize pow reflect round select sign sin smoothstep sqrt step tan trunc determinant transpose degrees radians faceForward faceforward fma ldexp quantizeToF16 refract saturate all any acosh asinh atanh cosh sinh tanh countLeadingZeros countOneBits countTrailingZeros extractBits firstLeadingBit firstTrailingBit insertBits reverseBits textureSample textureSampleLevel texture texture2D textureLod mod`.split(
    ' ',
  ),
);
const type = /^(?:[fiu]32|bool|float|int|uint|[biu]?vec[234][fiu]?|mat[234](?:x[234]f?)?)$/;
const pack = /^(un)?pack(2x16(float|snorm|unorm)|4x8(snorm|unorm))$/;
const token =
  /\s+|[a-zA-Z]\w*|0[xX][a-fA-F\d]+[iu]?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[fiuh]?|==|!=|<=|>=|<<|>>|&&|\|\||[\[\]().,;=+*/%<>!~&|^?-]|:/gy;
function validate(code, language, stage) {
  const names = new Set([
    'w',
    'h',
    'true',
    'false',
    ...(stage === 'gpu'
      ? ['x', 'y', 'i', 'a']
      : stage === 'map'
        ? ['x', 'y', 'i', 'a', 'b']
        : ['p', 'color', 'attr', 'u', 'tex', 'samp']),
  ]);
  if (/\/\*|\/\/|\+\+|--/.test(code)) return null;
  const parts = [];
  for (let i = 0; i < code.length;) {
    token.lastIndex = i;
    const t = token.exec(code)?.[0];
    if (!t) return null;
    i += t.length;
    if (!t.trim()) continue;
    if (t.length > 32 || parts.push(t) > 1024) return null;
  }
  const fn = (t) => type.test(t) || builtins.has(t) || pack.test(t);
  let bindings = 0,
    pos = 0;
  while (pos < parts.length) {
    let name;
    if (parts[pos + 2] === '=') {
      if (++bindings > 32 || (language === 'wgsl' ? parts[pos] !== 'let' : !type.test(parts[pos])))
        return null;
      name = parts[pos + 1];
      if (!/^[a-zA-Z]\w*$/.test(name) || fn(name) || names.has(name)) return null;
      pos += 3;
    }
    const start = pos,
      stack = [];
    while (pos < parts.length && parts[pos] !== ';') {
      const t = parts[pos++];
      if (pos - start > 160 || t === '=') return null;
      if (t === '(' || t === '[') stack.push(t === '(' ? ')' : ']');
      if (stack.length > 16 || ((t === ')' || t === ']') && stack.pop() !== t)) return null;
      if (
        /^[a-zA-Z]/.test(t) &&
        !names.has(t) &&
        !(fn(t) && parts[pos] === '(') &&
        !(parts[pos - 2] === '.' && /^(?:[xyzw]{1,4}|[rgba]{1,4}|[stpq]{1,4})$/.test(t))
      )
        return null;
    }
    if (pos === start || stack.length) return null;
    if (!name) return pos === parts.length ? { code, tokens: parts.length } : null;
    names.add(name);
    pos++;
  }
  return null;
}

export async function devices({ surface, buffer, copy, imports, charge, draw }) {
  let gpu = null,
    pending = false,
    ready = null,
    closed = false,
    last = 0;
  const wake = () => postMessage({ wake: true });
  function lost() {
    if (!closed && !pending && !ready) wake();
  }
  const gpuAPI =
    ['webgpu', 'gpu', 'map', 'draw_gpu', 'shade_gpu'].some((k) => imports.has(k)) &&
    !!navigator.gpu;
  if (gpuAPI) {
    const open = navigator.gpu
      .requestAdapter()
      .then((adapter) => adapter?.requestDevice())
      .catch(() => null);
    gpu = await Promise.race([
      open,
      new Promise((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
    if (gpu)
      gpu.lost.then(() => {
        gpu = null;
        lost();
      });
    else open.then((device) => device?.destroy());
  }
  function expression(ptr, lang, stage) {
    if (!ptr) return null;
    const bytes = new Uint8Array(buffer(), ptr, Math.min(4097, buffer().byteLength - ptr));
    const n = bytes.indexOf(0);
    if (n < 1) return null;
    charge(n + 1);
    const code = new TextDecoder().decode(bytes.subarray(0, n));
    // A render setter stores text. Only the subsequent draw selects a language.
    if (lang === 'render')
      return { glsl: validate(code, 'glsl', stage), wgsl: validate(code, 'wgsl', stage) };
    return validate(code, lang, stage);
  }
  function queue(job) {
    if (pending || ready || closed) return 0;
    const { width, height } = surface;
    pending = true;
    let deadline;
    const timeout = new Promise((_, reject) => {
      deadline = setTimeout(
        () => {
          closed = true;
          gpu?.destroy();
          reject(Error('Device timed out'));
        },
        last ? 3000 : 8000,
      );
    });
    Promise.race([Promise.resolve().then(job), timeout])
      .catch(() => null)
      .then((bytes) => {
        clearTimeout(deadline);
        setTimeout(
          () => {
            ready = {
              width,
              height,
              bytes: bytes && new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
            };
            last = performance.now();
            pending = false;
            wake();
          },
          Math.max(0, last + 16 - performance.now()),
        );
      });
    return 1;
  }
  const options = { surface, gpu, copy, buffer, expression, queue, lost, imports };
  const [gl, math] = await Promise.all([graphics(options), compute(options)]);
  const host = {};
  const renderEnabled = [...imports].some((k) => /^(draw|shade)_(gl2?|gpu)$/.test(k));
  // Tensor IDs belong to the optional device bridge, even before a job chooses a backend.
  const tensorEnabled =
    renderEnabled ||
    gpuAPI ||
    imports.has('webgl') ||
    imports.has('webgl2') ||
    (!!navigator.ml && ['webnn', 'nn', 'supports', 'op', 'reshape'].some((k) => imports.has(k)));
  for (const [name, fn] of Object.entries({ ...gl.host, ...math.host })) {
    const inactive =
      (name in gl.host && !name.startsWith('web') && !renderEnabled) ||
      (name === 'tensor' && !tensorEnabled);
    host[name] = (...args) => (closed || inactive ? 0 : fn(...args));
  }
  host.webgpu = () => +!!(gpu && !closed);
  host.result = (ptr, capacity) => {
    if (!ready) return 0;
    const { bytes } = ready;
    if (!bytes) {
      ready = null;
      return -1;
    }
    if (!ptr && !capacity) return bytes.length;
    if (!ptr || capacity < bytes.length) return -1;
    charge(bytes.length);
    new Uint8Array(buffer(), ptr, bytes.length).set(bytes);
    ready = null;
    return bytes.length;
  };
  function present(composite = false) {
    if (!ready) return 0;
    const { bytes, width, height } = ready;
    ready = null;
    if (
      width !== surface.width ||
      height !== surface.height ||
      bytes?.length !== width * height * 4
    )
      return -1;
    draw.rgba(new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.length), composite);
    return 1;
  }
  return {
    host,
    present,
    waiting: () => pending || !!ready,
    begin() {
      gl.begin();
      math.begin();
    },
  };
}
