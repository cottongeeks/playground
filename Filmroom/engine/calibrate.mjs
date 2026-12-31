// Bloom's Film Lab model, recalculated once per edit, in double precision.
// See README for provenance. Tables are layer-major (R, G, B), 380–780 nm.
const W = 41, N = 128, step = 7 / (N - 1), stop = 0.30103, grey = 0.184;
const channels = [0, 1, 2];
const table = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const sum = a => a.reduce((x, y) => x + y, 0);
const dot = (a, b) => sum(a.map((v, i) => v * b[i]));
const mul = (m, v) => m.map(row => dot(row, v));
const mix = (a, b, t) => a + t * (b - a);
const clip = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const logAt = i => (i % N) * step - 3;

export const defaults = {
  intensity: 1, exposure: 0, warmth: 0, tint: 0, grain: 1, fade: 0, halation: 1,
  contrast: 1, bright: 0, colour: 1, push: 0, meter: 0, bleach: 0, diffuse: 0,
  cross: false, light: 0, filter: '', paper: '', format: 36, edges: 0, tone: 0, split: 0,
  spots: [],
};

function sample(curves, layer, x) {
  const pos = clip((x + 3) / step, 0, 126.999), i = Math.floor(pos);
  const k = layer * N + i;
  return mix(curves[k], curves[k + 1], pos - i);
}

// A push changes development as well as metering. Borrow the measured change
// of a related emulsion when a manufacturer's curve isn't available.
function develop(pack, film, push, cross) {
  let curves = film.curves;
  if (push && film.slide) {
    curves = curves.map((_, i) => {
      const c = Math.floor(i / N);
      const d = sample(curves, c, logAt(i) * (1 + 0.04 * push) + 0.9 * push * stop);
      return d * (1 - 0.05 * push * (d / curves[c * N]) ** 3);
    });
  } else if (push) {
    const ref = film.dev?.length > 1 ? film : pack.films.find(f => f.id === (film.mono ? 'trix_400' : 'kodak_portra_800'));
    const { dev, devs } = ref;
    const pull = push < dev[0], x = clip(pull ? -push : push, dev[0], dev.at(-1));
    const k = dev.findIndex((v, j) => j > 0 && v >= x) - 1;
    const t = (x - dev[k]) / (dev[k + 1] - dev[k]);
    let previous = 0;
    curves = curves.map((base, i) => {
      const offset = k * curves.length + i;
      const delta = mix(devs[offset], devs[offset + curves.length], t) - ref.curves[i];
      previous = Math.max(i % N ? previous : 0, base + (pull ? -0.5 : 1) * delta);
      return previous;
    });
  }
  if (!cross) return curves;
  return curves.map((d, i) => Math.max(0, curves[i - i % N] - d) * [0.92, 1.18, 1.07][Math.floor(i / N)]);
}

// A split print uses two exposures. Invert each grade to find the exposure
// required for a density, then combine their contributions in linear light.
function splitGrade(papers, balance, shift) {
  const [soft, hard] = ['mg00', 'mg5'].map(id => papers.find(q => q.id === id).curves);
  const max = Math.min(soft[N - 1], hard[N - 1]) * 0.999, min = Math.min(soft[0], hard[0]);
  function inverse(a, d) {
    let i = 0;
    while (i < N - 2 && a[i + 1] < d) i++;
    const rise = a[i + 1] - a[i];
    return logAt(i) + step * (rise > 1e-6 ? clip((d - a[i]) / rise, 0, 1) : 1);
  }
  const xs = table(240, i => {
    const d = max * i / 239;
    return -Math.log10(Math.min(1, 1 - balance) * 10 ** (shift - inverse(soft, d))
      + Math.min(1, 1 + balance) * 10 ** -inverse(hard, d));
  });
  return table(3 * N, i => Math.max(min, interpolate(xs, logAt(i)) * max / 239));
}

function interpolate(axis, x) {
  let i = 0;
  while (i < axis.length - 2 && axis[i + 1] < x) i++;
  return i + clip((x - axis[i]) / (axis[i + 1] - axis[i] || 1), 0, 1);
}

function transmit(stock, density) {
  return stock.base.map((base, w) => 10 ** -(base + sum(density.map((d, c) => d * stock.dye[c * W + w]))));
}

// Convert the viewing illuminant to linear sRGB by Bradford adaptation to D65.
function viewer(pack, stock) {
  const lamp = stock.view === 'K75P' ? pack.projector : pack.d50;
  const xyz = channels.map(c => lamp.map((v, w) => v * pack.cmf[c * W + w]));
  const bradford = [[0.8951, 0.2664, -0.1614], [-0.7502, 1.7135, 0.0367], [0.0389, -0.0685, 1.0296]];
  const inverse = [[0.9869929, -0.1470543, 0.1599627], [0.4323053, 0.5183603, 0.0492912], [-0.0085287, 0.0400428, 0.9684867]];
  const rgb = [[3.2409699, -1.5373832, -0.4986108], [-0.9692436, 1.8759675, 0.0415551], [0.0556301, -0.203977, 1.0569715]];
  const white = mul(bradford, xyz.map(sum));
  const gain = mul(bradford, [0.95047, 1, 1.08883]).map((v, c) => v / white[c]);
  const bands = lamp.map((_, w) => {
    const cones = mul(bradford, xyz.map(row => row[w]));
    return mul(rgb, mul(inverse, cones.map((v, c) => v * gain[c])));
  });
  const view = channels.map(c => bands.map(b => b[c]));
  const scale = Math.max(...mul(view, transmit(stock, [0, 0, 0])));
  return view.map(row => row.map(v => v / scale));
}

// Adjust the three printer lights until a neutral negative prints as 18.4% grey.
function printerLights(paper, view) {
  const lights = [0, 0, 0];
  const read = x => mul(view, transmit(paper, x.map((v, c) => sample(paper.curves, c, v))));
  for (let iter = 0; iter < 40; iter++) {
    const rgb = read(lights), error = rgb.map(v => grey - v);
    if (Math.max(...error.map(Math.abs)) < 1e-9) break;
    const slope = channels.map(c => {
      const up = read(lights.map((v, j) => v + (j === c || paper.mono ? 0.001 : 0)));
      return up.map((v, j) => (v - rgb[j]) * 1000);
    });
    if (paper.mono) {
      lights.fill(lights[0] + clip(error[1] / (slope[0][1] - 1e-6), -0.2, 0.2));
      if (Math.abs(error[1]) < 1e-9) break;
    } else {
      for (const c of channels) {
        const a = slope[(c + 1) % 3], b = slope[(c + 2) % 3];
        const normal = channels.map(i => a[(i + 1) % 3] * b[(i + 2) % 3] - b[(i + 1) % 3] * a[(i + 2) % 3]);
        const det = dot(normal, slope[c]);
        if (Math.abs(det) < 1e-10) return lights;
        lights[c] += clip(dot(normal, error) / det, -0.2, 0.2);
      }
    }
  }
  return lights;
}

function exposureMatrix(pack, film, look) {
  const lamp = film.light === 'T' ? pack.tungsten : pack.d55;
  const scene = [lamp, pack.d55, null, pack.tungsten][look.light] ?? table(W, w => {
    const um = 0.38 + 0.01 * w;
    return um ** -5 / Math.expm1(14388 / (7500 * um));
  });
  const filter = pack.filters.find(f => f.id === look.filter && f.mono === film.mono);
  const light = filter ? scene.map((v, w) => v * filter.t[w]) : scene;
  const weights = channels.flatMap(c => {
    const sensitivity = channels.map(k => table(W, w => film.sens[c * W + w] * pack.primaries[k * W + w]));
    const metered = sum(mul(sensitivity, lamp));
    return mul(sensitivity, light).map(v => v / metered);
  });
  const wb = [0.45 * look.warmth, -0.3 * look.tint, -0.55 * look.warmth];
  return weights.map((v, i) => v * 3 / sum(weights) * 2 ** (look.exposure + wb[i % 3]));
}

export function calibrate(pack, film, options = {}) {
  const look = { ...defaults, ...options };
  const cross = look.cross && film.slide && film.id !== 'kodak_kodachrome_64';
  const slide = film.slide && !cross;
  const stock = { ...film, curves: develop(pack, film, look.push, cross) };
  const paper = { ...(pack.papers.find(p => p.id === look.paper && p.mono === film.mono)
    ?? pack.papers.find(p => p.id === film.paper) ?? pack.papers[0]) };
  if (paper.id === 'mgsplit') paper.curves = splitGrade(pack.papers, look.split, paper.shift);
  const shown = slide ? stock : paper;
  if (!film.mono && look.bleach) shown.dye = shown.dye.map(v => v + 0.44 * look.bleach / 3);
  const view = viewer(pack, shown);
  let shift = look.meter - look.push;
  if (slide) {
    let lo = -5, hi = 3;
    for (let i = 0; i < 34; i++) {
      const mid = (lo + hi) / 2;
      const d = channels.map(c => sample(stock.curves, c, mid * stop));
      if (dot([0.2126, 0.7152, 0.0722], mul(view, transmit(stock, d))) < grey) lo = mid;
      else hi = mid;
    }
    shift = (lo + hi) / 2;
  }

  // Preserve Bloom's parameter offsets for direct comparison with Pack.params.
  const p = new Float32Array(1822);
  p.set(exposureMatrix(pack, film, look).map(x => x * 2 ** shift));
  p.set([+slide, +film.mono, 1.55, 1.03], 9);
  p.set([-3, step, -3, step], 22);
  p.set([look.tone, look.contrast, (slide ? 1 : -1) * look.bright * stop], 29);
  p.set(film.halo.map(v => Math.min(0.9, v * look.halation)), 38);
  p[41] = film.halo_um;
  p.set(film.rms.map(v => v * (1 + look.push * 0.1) * look.grain / 1000), 42);
  const spots = look.spots.slice(0, 8);
  p.set([film.cloud, look.format * 1000, film.mono ? 2 : +slide, film.soft, 25, 7,
    look.diffuse * 0.5, look.edges * stop, spots.length, look.intensity, look.fade], 45);
  p.set(spots.flatMap(s => [s.x, s.y, s.r, s.ev * stop]), 1790);

  // Remove the neutral-axis contribution of interlayer inhibition from the
  // measured curves before applying the spatial inhibitor field in Wasm.
  const inhibit = stock.curves.map((v, i) => slide ? stock.curves[i - i % N] - v : v);
  const held = table(N, i => channels.map(c => inhibit[c * N + i]));
  const coupling = [[0.1, 0.26, 0.08], [0.2, 0.1, 0.2], [0.06, 0.26, 0.1]];
  const offsets = coupling.map(row => mul(held, row));
  let strength = film.mono ? 0 : look.colour * (slide ? 0.45 : 1);
  for (const row of offsets) {
    for (let i = 1; i < N; i++) {
      const rise = row[i] - row[i - 1];
      if (rise * strength > 0.85 * step) strength = 0.85 * step / rise;
    }
  }
  p.set(coupling.flat().map(v => v * strength), 13);
  p.set(inhibit, 64);
  const free = offsets.flatMap((row, c) => {
    const xs = row.map((v, i) => logAt(i) - strength * v);
    return table(N, i => sample(stock.curves, c, interpolate(xs, logAt(i)) * step - 3));
  });
  p.set(free, 448);
  p.set(stock.base, 1216);
  p.set(stock.dye, 1257);
  p.set(view.flat(), 1667);
  if (!slide) {
    const x = shift * stop;
    const amounts = channels.map(c => sample(inhibit, c, x));
    const density = coupling.map((row, c) => sample(free, c, x - strength * dot(row, amounts)));
    const negative = transmit(stock, density);
    p.set(printerLights(paper, view), 26);
    p.set(paper.curves, 832);
    p.set(channels.flatMap(c => {
      const light = pack.enlarger.map((v, w) => v * paper.sens[c * W + w]);
      const metered = dot(negative, light);
      return light.map(v => v / metered);
    }), 1380);
    p.set(paper.base, 1503);
    p.set(paper.dye, 1544);
  }
  return p;
}
