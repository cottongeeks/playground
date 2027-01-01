import variant from '@jitl/quickjs-singlefile-browser-release-sync';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import bindings from './bindings.txt';

const methods = new Set(
  'save restore reset isContextLost getContextAttributes scale translate rotate transform setTransform resetTransform getTransform beginPath closePath moveTo lineTo rect roundRect arc arcTo ellipse quadraticCurveTo bezierCurveTo fill stroke clip isPointInPath isPointInStroke fillRect strokeRect clearRect fillText strokeText measureText createLinearGradient createRadialGradient createConicGradient addColorStop setLineDash getLineDash putImageData getImageData createImageData drawImage createPattern addPath'.split(
    ' ',
  ),
);
const styles = new Set(
  'font fillStyle strokeStyle textAlign textBaseline direction lang fontKerning fontStretch fontVariantCaps letterSpacing wordSpacing textRendering lineWidth lineCap lineJoin miterLimit lineDashOffset globalAlpha globalCompositeOperation imageSmoothingEnabled imageSmoothingQuality shadowBlur shadowColor shadowOffsetX shadowOffsetY filter'.split(
    ' ',
  ),
);
const readOnly = new Set(
  'width height a b c d e f actualBoundingBoxLeft actualBoundingBoxRight actualBoundingBoxAscent actualBoundingBoxDescent fontBoundingBoxAscent fontBoundingBoxDescent hangingBaseline alphabeticBaseline ideographicBaseline emHeightAscent emHeightDescent'.split(
    ' ',
  ),
);
const decoder = new TextDecoder();
let quickJS;

// Direct calls and printed drawing scripts use the same operation table. Only
// integer handles cross either VM boundary. The table is reset on every frame.
export function drawing(surface, getMemory, charge) {
  const main = surface.getContext('2d');
  const sharp = new OffscreenCanvas(1, 1);
  const scratch = new OffscreenCanvas(1, 1);
  let pen, scale, slots, patterns, paths, geometry, scriptBytes;
  const costs = new WeakMap();
  const layers = new Map();
  const depth = new WeakMap();
  let refs, stats, layerCount, pixels, started;
  function scene() {
    started = false;
    pen = main;
    scale = 1;
    pen.reset();
    pen.font = '16px Allo, sans-serif';
    refs = [pen];
    slots = new Set();
    stats.labels = [];
    stats.points = [];
  }
  function begin() {
    layerCount = layers.size;
    patterns = paths = geometry = scriptBytes = 0;
    pixels = Array.from(layers.values()).reduce((n, c) => n + c.width * c.height, 0);
    stats = { calls: 0, operations: {}, path: 'canvas.h' };
    scene();
    return stats;
  }
  // C sees logical coordinates even when small 2D drawings use a 2x bitmap.
  function prepareCanvas() {
    if (started || stats.path === 'RGBA') return;
    started = true;
    if (
      surface.width * surface.height <= 524288 &&
      Math.max(surface.width, surface.height) <= 2048
    ) {
      scale = 2;
      if (sharp.width !== surface.width * 2) sharp.width = surface.width * 2;
      if (sharp.height !== surface.height * 2) sharp.height = surface.height * 2;
      refs[0] = pen = sharp.getContext('2d');
      pen.reset();
      pen.scale(2, 2);
    }
    pen.font = '16px Allo, sans-serif';
  }
  function call(target, op, args) {
    if (++stats.calls > 32768 || args.length > 32) throw Error('Canvas operation limit exceeded');
    const obj = refs[target];
    if (!obj) throw Error('Canvas handle expired');
    if (op === 'has')
      return (
        args[0] === 'label' ||
        (args[0] in obj &&
          (methods.has(args[0]) || styles.has(args[0]) || readOnly.has(args[0])))
      );
    if (op === 'label' || op === 'fillText' || op === 'strokeText') {
      if (obj === pen && stats.labels.length < 128) {
        const { x, y } = pen.getTransform().transformPoint({ x: args[1], y: args[2] });
        if (Number.isFinite(x + y)) {
          stats.labels.push(String(args[0]).slice(0, 256));
          stats.points.push({ x: x / scale, y: y / scale });
        }
      }
      if (op === 'label') return;
    }
    if (op === 'OffscreenCanvas') {
      const [w, h, id] = args;
      let layer = layers.get(id);
      if (layer) pixels -= layer.width * layer.height;
      if (
        !Number.isInteger(w) ||
        !Number.isInteger(h) ||
        w < 1 ||
        h < 1 ||
        w > 4096 ||
        h > 4096 ||
        (!layer && ++layerCount > 8) ||
        (pixels += w * h) > 8388608
      )
        throw Error('Invalid canvas dimensions or layer limit');
      if (id !== undefined) {
        if (!Number.isInteger(id) || id < 0 || id >= 8 || slots.has(id))
          throw Error('Use each layer slot 0–7 once');
        slots.add(id);
      }
      if (!layer || layer.width !== w || layer.height !== h) {
        layer = new OffscreenCanvas(w, h);
        if (id !== undefined) layers.set(id, layer);
      } else {
        // Clear paths and styles without clearing the retained pixels.
        const ctx = layer.getContext('2d');
        for (let n = depth.get(ctx); n > 0; n--) ctx.restore();
        ctx.restore();
        ctx.beginPath();
      }
      const ctx = layer.getContext('2d');
      depth.set(ctx, 0);
      ctx.save();
      return ctx;
    }
    if (op === 'Path2D') {
      const cost = costs.get(args[0]) ?? String(args[0] ?? '').length;
      if (++paths > 1024 || (geometry += cost) > 262144) throw Error('Path limit exceeded');
      const path = new Path2D(...args);
      costs.set(path, cost);
      return path;
    }
    if (methods.has(op)) {
      if (obj instanceof Path2D) {
        const cost = 1 + (op === 'addPath' ? costs.get(args[0]) || 0 : 0);
        if ((geometry += cost) > 262144) throw Error('Path geometry limit exceeded');
        costs.set(obj, costs.get(obj) + cost);
      }
      if (op === 'createPattern' && ++patterns > 64) throw Error('Pattern limit exceeded');
      if (obj === pen && scale !== 1) {
        if (op === 'putImageData') {
          const [image, x, y, ...dirty] = args;
          const { width, height } = image;
          scratch.width = width * 2;
          scratch.height = height * 2;
          const pixels = scratch.getContext('2d');
          pixels.putImageData(image, 0, 0);
          pixels.imageSmoothingEnabled = false;
          pixels.drawImage(scratch, 0, 0, width, height, 0, 0, width * 2, height * 2);
          return pen.putImageData(
            pixels.getImageData(0, 0, width * 2, height * 2),
            x * 2,
            y * 2,
            ...dirty.map((n) => 2 * n),
          );
        }
        if (op === 'getTransform')
          return new DOMMatrix().scale(1 / scale).multiply(pen.getTransform());
        if (op === 'resetTransform' || op === 'reset' || op === 'setTransform') {
          pen[op](...args);
          pen.setTransform(new DOMMatrix().scale(scale).multiply(pen.getTransform()));
          return;
        }
        if (op === 'isPointInPath' || op === 'isPointInStroke') {
          const i = args[0] instanceof Path2D ? 1 : 0;
          args[i] *= scale;
          args[i + 1] *= scale;
        }
      }
      if (depth.has(obj)) {
        if (op === 'save') depth.set(obj, depth.get(obj) + 1);
        if (op === 'restore') {
          if (!depth.get(obj)) return;
          depth.set(obj, depth.get(obj) - 1);
        }
      }
      if (op === 'drawImage' || op === 'createPattern') args[0] = args[0].canvas;
      if (op === 'getImageData' || op === 'createImageData') {
        const [w, h] = args.slice(op === 'getImageData' ? 2 : 0);
        if (!(
          Number.isInteger(w) &&
          Number.isInteger(h) &&
          w > 0 &&
          h > 0 &&
          w <= 4096 &&
          h <= 4096 &&
          w * h <= 65536
        ))
          throw Error('Use strips of up to 65,536 pixels');
        args.length = op === 'getImageData' ? 4 : 2;
        if (op === 'getImageData' && obj === pen && scale === 2) {
          scratch.width = w;
          scratch.height = h;
          const pixels = scratch.getContext('2d');
          pixels.drawImage(sharp, args[0] * 2, args[1] * 2, w * 2, h * 2, 0, 0, w, h);
          return pixels.getImageData(0, 0, w, h);
        }
      }
      return obj[op](...args);
    }
    if (styles.has(op)) {
      if (!args.length) return obj[op];
      if (op === 'filter' && (/url/i.test(args[0]) || /[^a-z0-9\s().%\-]/i.test(args[0]))) return;
      if (op in obj) obj[op] = args[0];
      return;
    }
    if (op === 'width' || op === 'height')
      return obj === pen ? surface[op] : (obj[op] ?? obj.canvas?.[op]);
    if (readOnly.has(op) && !args.length) return obj[op];
    throw Error('unsupported canvas member');
  }
  function dispatch(id, op, args) {
    const result = call(id, op, args);
    stats.operations[op] = (stats.operations[op] || 0) + 1;
    return result;
  }
  function canvas(target, name, ptr, count, result) {
    prepareCanvas();
    const buffer = getMemory(),
      view = new DataView(buffer);
    function string(start, limit = 524289) {
      const data = new Uint8Array(buffer, start, Math.min(limit, buffer.byteLength - start));
      const end = data.indexOf(0);
      if (end < 0) throw Error('Invalid or oversized string');
      charge(end + 1);
      return decoder.decode(data.subarray(0, end));
    }
    if (count < 0 || count > 32) throw Error('Invalid argument count');
    charge(count * 16 + 16);
    const args = [];
    for (let i = 0; i < count; i++, ptr += 16) {
      const n = view.getFloat64(ptr, true),
        kind = view.getInt32(ptr + 8, true),
        length = view.getUint32(ptr + 12, true);
      if (kind === 0) args.push(n);
      else if (kind === 1) args.push(string(n));
      else if (kind === 2 && length <= 65536) {
        charge(length * 8);
        args.push(new Float64Array(buffer, n, length));
      } else if (kind === 3) {
        const w = length & 65535,
          h = length >>> 16;
        if (!w || !h || w > 4096 || h > 4096 || w * h > 65536)
          throw Error('Use strips of up to 65,536 pixels');
        charge(w * h * 4);
        args.push(new ImageData(new Uint8ClampedArray(buffer, n, w * h * 4), w, h));
      } else if (kind === 4) args.push(refs[n]);
      else throw Error('Invalid CanvasValue');
    }
    const value = dispatch(target, string(name, 65), args);
    if (value != null) {
      const numeric = typeof value === 'number' || typeof value === 'boolean';
      view.setFloat64(result, numeric ? Number(value) : refs.push(value) - 1, true);
      view.setInt32(result + 8, numeric ? 0 : 4, true);
    }
  }
  function canvas_copy(id, ptr, capacity) {
    const v = refs[id],
      text = typeof v === 'string';
    const bytes = text
      ? new TextEncoder().encode(v)
      : Array.isArray(v)
        ? new Uint8Array(new Float64Array(v).buffer)
        : v?.data;
    if (!bytes) return -1;
    if (!ptr && !capacity) return bytes.length;
    if (!ptr || capacity < bytes.length + Number(text)) return -1;
    charge(bytes.length + Number(text));
    const dest = new Uint8Array(getMemory(), ptr, bytes.length + Number(text));
    dest.set(bytes);
    if (text) dest[bytes.length] = 0;
    return bytes.length;
  }
  // Stdout is a function body inside a fresh QuickJS context, never page JS.
  async function script(bytes) {
    if ((scriptBytes += bytes.length) > 524288) throw Error('Drawing script exceeds 512 KiB');
    prepareCanvas();
    stats.path = 'QuickJS';
    quickJS ??= await newQuickJSWASMModuleFromVariant(variant);
    const vm = quickJS.newContext();
    vm.runtime.setMemoryLimit(32 * 1024 * 1024);
    vm.runtime.setMaxStackSize(524288);
    const deadline = performance.now() + 5000;
    vm.runtime.setInterruptHandler(() => performance.now() > deadline);
    try {
      const bridge = vm.newFunction('draw', (request) => {
        const serialized = vm.getString(request);
        if (serialized.length > 1100000) throw Error('Drawing request too large');
        const [id, op, args] = JSON.parse(serialized);
        const value = dispatch(
          id,
          op,
          args.map((a) =>
            a?.ref !== undefined
              ? refs[a.ref]
              : a?.pixels
                ? new ImageData(new Uint8ClampedArray(a.pixels), a.width, a.height)
                : a,
          ),
        );
        let out = value;
        if (value instanceof ImageData)
          out = { pixels: Array.from(value.data), width: value.width, height: value.height };
        else if (value instanceof DOMMatrix)
          out = { a: value.a, b: value.b, c: value.c, d: value.d, e: value.e, f: value.f };
        else if (op === 'measureText' || op === 'getContextAttributes') {
          out = {};
          for (const k in value) if (typeof value[k] !== 'function') out[k] = value[k];
        } else if (value && typeof value === 'object' && !Array.isArray(value))
          out = { ref: refs.push(value) - 1 };
        return vm.newString(JSON.stringify(out) ?? '');
      });
      vm.setProp(vm.global, 'draw', bridge);
      bridge.dispose();
      const code = `"use strict";\nconst methods=new Set(${JSON.stringify([...methods, 'label'])});\n${bindings}\n(function(){\n${decoder.decode(bytes)}\n})();`;
      const result = vm.unwrapResult(vm.evalCode(code, 'drawing.js'));
      try {
        return vm.typeof(result) === 'string' ? vm.getString(result) : undefined;
      } finally {
        result.dispose();
      }
    } catch (e) {
      throw Error(String(e.message || e).slice(0, 512));
    } finally {
      vm.dispose();
    }
  }
  return {
    begin,
    scene,
    members: [
      ...methods,
      ...styles,
      ...readOnly,
      'label',
      'canvas',
      'OffscreenCanvas',
      'Path2D',
      'has',
    ],
    image: () => pen.canvas.transferToImageBitmap(),
    canvas,
    canvas_copy,
    script,
    rgba(bytes, composite = false) {
      const image = new ImageData(bytes, surface.width, surface.height);
      if (composite) prepareCanvas();
      stats.path = composite ? 'Device + canvas.h' : 'RGBA';
      main.putImageData(image, 0, 0);
      if (composite && scale === 2) {
        pen.imageSmoothingEnabled = false;
        pen.drawImage(surface, 0, 0);
        pen.imageSmoothingEnabled = true;
      }
    },
  };
}
