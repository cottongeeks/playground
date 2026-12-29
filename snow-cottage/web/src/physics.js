// The snow physics: the hand-written wasm module (src/wasm32/snow.hex) and a plain JS twin of it.
// Both follow intent.md and share one memory layout, so the page can read flakes, smoke and the
// snowpack straight out of memory either way. The twin rounds every step to f32 with Math.fround,
// in the module's operation order, so the two agree bit for bit (tests/physics.test.mjs checks it).

export const GRID = 256;
export const FLAKES = 4096;
export const PUFFS = 128;
export const BYTES = 12 * 65536;
const GROUND = 0x10000, SNOW = 0x50000;
const FX = 0x90000, FY = 0x94000, FZ = 0x98000, FP = 0x9c000;
const SX = 0xa0000, SY = 0xa0200, SZ = 0xa0400, SAGE = 0xa0600, SSEED = 0xa0800;

function views(buffer) {
  const f32 = (at, n) => new Float32Array(buffer, at, n);
  return {
    buffer,
    ground: f32(GROUND, GRID * GRID),
    snow: f32(SNOW, GRID * GRID),
    flakeX: f32(FX, FLAKES), flakeY: f32(FY, FLAKES), flakeZ: f32(FZ, FLAKES), flakeSeed: f32(FP, FLAKES),
    smokeX: f32(SX, PUFFS), smokeY: f32(SY, PUFFS), smokeZ: f32(SZ, PUFFS),
    smokeAge: f32(SAGE, PUFFS), smokeSeed: f32(SSEED, PUFFS),
  };
}

// Instantiates the module, or the JS twin when WebAssembly (or SIMD) is unavailable.
export async function createPhysics(wasmBytes) {
  try {
    const { instance } = await WebAssembly.instantiate(wasmBytes, {});
    const e = instance.exports;
    return {
      kind: "wasm",
      ...views(e.memory.buffer),
      height: e.height, stamp: e.stamp, settle: e.settle, flakes: e.flakes, smoke: e.smoke,
    };
  } catch {
    return jsPhysics(new ArrayBuffer(BYTES));
  }
}

const f = Math.fround;
const C = {
  edge: f(254.999), half: f(0.5), one: f(1), two: f(2), three: f(3), four: f(4), oneHalf: f(1.5), max: f(24),
  tenth: f(0.1), big: f(10000), wind: f(20),
  s73: f(7.3), s13: f(13), s03: f(0.3), s131: f(1.31), s037: f(0.37), s06: f(0.6), s04: f(0.4), s035: f(0.35),
  s008: f(0.08), s055: f(0.55), s065: f(0.65), inv22: f(1 / 22), s22: f(22), inv13: f(1 / 13),
  six: f(6), s713: f(7.13), s0317: f(0.317), s014: f(0.14), s37: f(3.7), s07: f(0.7), s007: f(0.07),
  s045: f(0.45), s015: f(0.15), five: f(5), s006: f(0.06), s005: f(0.05), m08: f(-0.8),
};

// i32.trunc_sat_f32_s
function truncSat(x) {
  if (Number.isNaN(x)) return 0;
  if (x >= 2147483647) return 2147483647;
  if (x <= -2147483648) return -2147483648;
  return Math.trunc(x);
}
// v >= lo ? min(v, hi) : fallback, the module's clamp; NaN takes the fallback
const clamp = (v, lo, hi, fallback) => {
  const m = Math.min(v, hi);
  return v >= lo ? m : fallback;
};
// osc(x) = 1 - 2 u u (3 - 2 u), u = 2 |fract(x) - 0.5|
function osc(x) {
  const u = f(Math.abs(f(f(x - Math.floor(x)) - C.half)) * C.two);
  return f(f(f(f(u * u) * f(C.three - f(u * C.two))) * -2) + C.one);
}

export function jsPhysics(buffer) {
  const v = views(buffer);
  const G = v.ground, S = v.snow;
  const surface = (idx) => f(G[idx & 0xffff] + S[idx & 0xffff]);

  function height(gx, gz) {
    gx = clamp(f(gx), 0, C.edge, 0);
    gz = clamp(f(gz), 0, C.edge, 0);
    const idx = (truncSat(gz) << 8) + truncSat(gx);
    const fx = f(gx - Math.floor(gx)), fz = f(gz - Math.floor(gz));
    const h00 = surface(idx), h10 = surface(idx + 1), h01 = surface(idx + 256), h11 = surface(idx + 257);
    const top = f(h00 + f(f(h10 - h00) * fx));
    const bot = f(h01 + f(f(h11 - h01) * fx));
    return f(top + f(f(bot - top) * fz));
  }

  function stamp(cx, cz, dx, dz, a, b, depth, rim) {
    [cx, cz, dx, dz] = [f(cx), f(cz), f(dx), f(dz)];
    a = clamp(f(a), C.half, C.max, C.half);
    b = clamp(f(b), C.half, C.max, C.half);
    depth = clamp(f(depth), 0, C.two, 0);
    rim = clamp(f(rim), 0, C.one, 0);
    const R = f(Math.max(a, b) * C.oneHalf);
    const cl = (x) => Math.min(Math.max(x, 1), 254);
    const i0 = cl(truncSat(f(cx - R)));
    const i1 = cl(truncSat(f(f(cx + R) + C.one))) + 1;
    const j0 = cl(truncSat(f(cz - R)));
    const j1 = cl(truncSat(f(f(cz + R) + C.one))) + 1;
    let count = 0;
    if (j0 >= j1 || i0 >= i1) return 0;
    for (let j = j0; j < j1; j++) {
      for (let i = i0; i < i1; i++) {
        const px = f(i - cx), pz = f(j - cz);
        const u = f(f(f(px * dx) + f(pz * dz)) / a);
        const w2 = f(f(f(pz * dx) - f(px * dz)) / b);
        const r2 = f(f(u * u) + f(w2 * w2));
        const p = ((j << 8) + i) & 0xffff;
        if (r2 < C.one) {
          const w = Math.min(f(f(C.one - r2) * C.three), C.one);
          S[p] = Math.max(f(S[p] - f(depth * w)), 0);
          count++;
        } else if (r2 < C.two) {
          const w = f(f(f(r2 - C.one) * f(C.two - r2)) * C.four);
          S[p] = f(S[p] + f(f(depth * rim) * w));
        }
      }
    }
    return count;
  }

  function pair(p, q, k, talus) {
    p = (p & 0x3fffc) >> 2;
    q = (q & 0x3fffc) >> 2;
    const d = f(f(G[p] + S[p]) - f(G[q] + S[q]));
    let m = f(f(Math.abs(d) - talus) * k);
    if (!(m > 0)) return 0;
    if (d < 0) [p, q] = [q, p];
    const sf = S[p];
    m = Math.min(sf, m);
    S[p] = f(sf - m);
    S[q] = f(S[q] + m);
    return 1;
  }

  function settle(j0, rows, k, talus, fall, cap) {
    j0 |= 0; rows |= 0;
    k = clamp(f(k), 0, C.half, 0);
    talus = clamp(f(talus), 0, C.four, 0);
    fall = clamp(f(fall), 0, C.one, 0);
    cap = clamp(f(cap), 0, C.four, 0);
    rows = (rows >>> 0) < 253 ? rows : 253;
    let j = Math.min(Math.max(j0, 1), 253);
    const j1 = Math.min(j + rows, 254);
    let count = 0;
    for (; j < j1; j++) {
      for (let i = 1; i < 254; i++) {
        const idx = (j << 8) + i;
        let h = surface(idx);
        if (Math.abs(f(h - surface(idx + 1))) > talus) {
          count += pair(idx << 2, (idx + 1) << 2, k, talus);
          h = surface(idx);
        }
        if (Math.abs(f(h - surface(idx + 256))) > talus) {
          count += pair(idx << 2, (idx + 256) << 2, k, talus);
        }
        const p = idx & 0xffff, s = S[p];
        if (s < cap) S[p] = f(s + f(f(cap - s) * fall));
      }
    }
    return count;
  }

  function flakes(dt, t, wx, wz, cx, cy, cz) {
    dt = clamp(f(dt), 0, C.tenth, 0);
    t = clamp(f(t), 0, C.big, 0);
    wx = clamp(f(wx), -C.wind, C.wind, 0);
    wz = clamp(f(wz), -C.wind, C.wind, 0);
    cx = clamp(f(cx), -C.big, C.big, 0);
    cy = f(clamp(f(cy), -C.big, C.big, 0) + C.oneHalf);
    cz = clamp(f(cz), -C.big, C.big, 0);
    const wrap = (x, c, inv, period) => {
      const r = f(x - c);
      return f(f(r - f(Math.floor(f(f(r * inv) + C.half)) * period)) + c);
    };
    for (let n = 0; n < FLAKES; n++) {
      const p = v.flakeSeed[n];
      const sp = f(f(p * C.s73) - Math.floor(f(p * C.s73)));
      const ph1 = f(f(p * C.s13) + f(t * f(C.s03 + f(sp * C.half))));
      const ph2 = f(f(ph1 * C.s131) + C.s037);
      const o1 = osc(ph1), o2 = osc(ph2);
      const catchWind = f(C.s06 + f(sp * C.s04));
      const x = f(v.flakeX[n] + f(f(f(wx * catchWind) + f(o1 * C.s035)) * dt));
      const z = f(v.flakeZ[n] + f(f(f(wz * catchWind) + f(o2 * C.s035)) * dt));
      const y = f(v.flakeY[n] + f(f(f(f(o1 * C.s008) - C.s055) - f(sp * C.s065)) * dt));
      v.flakeX[n] = wrap(x, cx, C.inv22, C.s22);
      v.flakeZ[n] = wrap(z, cz, C.inv22, C.s22);
      v.flakeY[n] = wrap(y, cy, C.inv13, C.s13);
    }
  }

  function smoke(dt, t, wx, wz, ox, oy, oz) {
    dt = clamp(f(dt), 0, C.tenth, 0);
    t = clamp(f(t), 0, C.big, 0);
    wx = clamp(f(wx), -C.wind, C.wind, 0);
    wz = clamp(f(wz), -C.wind, C.wind, 0);
    ox = clamp(f(ox), -C.big, C.big, 0);
    oy = clamp(f(oy), -C.big, C.big, 0);
    oz = clamp(f(oz), -C.big, C.big, 0);
    for (let n = 0; n < PUFFS; n++) {
      let a = f(v.smokeAge[n] + dt);
      let s = v.smokeSeed[n];
      if (!(a < C.six)) {
        a = f(a - C.six);
        a = a < C.six ? a : 0;
        const s2 = f(f(s * C.s713) + C.s0317);
        s = f(s2 - Math.floor(s2));
        v.smokeX[n] = f(ox + f(f(s - C.half) * C.s014));
        v.smokeY[n] = oy;
        const s3 = f(s * C.s37);
        v.smokeZ[n] = f(oz + f(f(f(s3 - Math.floor(s3)) - C.half) * C.s014));
      } else {
        const rise = f(f(C.half / f(C.one + f(a * C.s07))) + C.s007);
        const drift = Math.min(f(f(a * C.s045) + C.s015), C.one);
        const wander = f(osc(f(f(s * C.five) + f(t * C.s035))) * f(f(a * C.s006) + C.s005));
        v.smokeX[n] = f(v.smokeX[n] + f(f(f(wx * drift) + wander) * dt));
        v.smokeY[n] = f(v.smokeY[n] + f(rise * dt));
        v.smokeZ[n] = f(v.smokeZ[n] + f(f(f(wz * drift) + f(wander * C.m08)) * dt));
      }
      v.smokeAge[n] = a;
      v.smokeSeed[n] = s;
    }
  }

  return { kind: "js", ...v, height, stamp, settle, flakes, smoke };
}
