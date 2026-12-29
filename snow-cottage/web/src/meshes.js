// Geometry, built once at load: the cottage, trees, rocks, grass, cross and poles as one static mesh,
// the simulated snow grid, and the far mountain around it.
//
// Static vertices are 15 floats: position, normal, uv (in texture tiles), tint, then layer (which
// material, see L), snowy (how readily snow lies on its upward faces), sway (how far wind bends it)
// and glow (lit from inside at night).
import { BLOCKSITE, CELL, COTTAGE, HALF, PEAKS, ROCKS, SUMMIT, TRAIL, TREES, groundAt, padY, snowAt } from "./world.js";
import { GRID } from "./physics.js";
import { mix, noise2, random, v3 } from "./math.js";

// Layers 0-7 are the tiling materials (LAYERS in materials/bake.mjs), 12-16 the foliage cards (FOLIAGE).
export const L = {
  SNOW: 0, LOGS: 1, PLANKS: 2, STONE: 3, SHINGLES: 4, ROCK: 5, BARK: 6, NEEDLES: 7, LOGEND: 8, GLASS: 9, FLAT: 10, ICE: 11,
  BOUGH: 12, BLADES: 13, HEATH: 14, ROSE: 15, TUFT: 16,
};
export const STRIDE = 15;

class Builder {
  constructor() { this.v = []; this.idx = []; }
  get n() { return this.v.length / STRIDE; }
  vert(p, nrm, uv, m) {
    const t = m.tint || [1, 1, 1];
    this.v.push(p[0], p[1], p[2], nrm[0], nrm[1], nrm[2], uv[0], uv[1], t[0], t[1], t[2], m.layer, m.snowy || 0, m.sway || 0, m.glow || 0);
    return this.n - 1;
  }
  tri(a, b, c) { this.idx.push(a, b, c); }
  // Recomputes smooth normals for the vertices from v0 on, from the triangles from i0 on.
  smooth(v0, i0) {
    const n = new Float32Array((this.n - v0) * 3);
    for (let k = i0; k < this.idx.length; k += 3) {
      const [a, b, c] = [this.idx[k], this.idx[k + 1], this.idx[k + 2]];
      const pa = this.pos(a), fn = v3.cross(v3.sub(this.pos(b), pa), v3.sub(this.pos(c), pa));
      for (const q of [a, b, c]) for (let d = 0; d < 3; d++) n[(q - v0) * 3 + d] += fn[d];
    }
    for (let q = v0; q < this.n; q++) {
      const nn = v3.norm([n[(q - v0) * 3], n[(q - v0) * 3 + 1], n[(q - v0) * 3 + 2]]);
      for (let d = 0; d < 3; d++) this.v[q * STRIDE + 3 + d] = nn[d];
    }
  }
  pos(q) { return [this.v[q * STRIDE], this.v[q * STRIDE + 1], this.v[q * STRIDE + 2]]; }
  // Sets sway on vertices from v0 on: zero at baseY, k at baseY + height.
  sway(v0, baseY, height, k) {
    for (let q = v0; q < this.n; q++) this.v[q * STRIDE + 13] = Math.max(0, (this.v[q * STRIDE + 1] - baseY) / height) * k;
  }
}

// A rectangle from corner o along unit axes u and v, w by h metres; tile is metres per texture tile.
function plane(b, o, u, v, w, h, m, tile = 1, uv0 = [0, 0]) {
  const n = v3.norm(v3.cross(u, v));
  const p = (s, t) => v3.add(o, v3.add(v3.scale(u, s * w), v3.scale(v, t * h)));
  const q = (s, t) => b.vert(p(s, t), n, [uv0[0] + (s * w) / tile, uv0[1] + (t * h) / tile], m);
  const a = q(0, 0), c = q(1, 0), d = q(1, 1), e = q(0, 1);
  b.tri(a, c, d); b.tri(a, d, e);
}

// A box centred at c with half sizes hx, hy, hz, turned by yaw about y. side is the material of the
// four sides and bottom; top defaults to it.
function box(b, c, hx, hy, hz, yaw, side, tile = 1, top = side) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const X = [cs, 0, -sn], Y = [0, 1, 0], Z = [sn, 0, cs];
  const at = (x, y, z) => v3.add(c, v3.add(v3.scale(X, x), v3.add(v3.scale(Y, y), v3.scale(Z, z))));
  const neg = (a) => v3.scale(a, -1);
  plane(b, at(-hx, -hy, hz), X, Y, 2 * hx, 2 * hy, side, tile); // +z
  plane(b, at(hx, -hy, -hz), neg(X), Y, 2 * hx, 2 * hy, side, tile); // -z
  plane(b, at(hx, -hy, hz), neg(Z), Y, 2 * hz, 2 * hy, side, tile); // +x
  plane(b, at(-hx, -hy, -hz), Z, Y, 2 * hz, 2 * hy, side, tile); // -x
  plane(b, at(-hx, hy, hz), X, neg(Z), 2 * hx, 2 * hz, top, tile); // top
  plane(b, at(-hx, -hy, -hz), X, Z, 2 * hx, 2 * hz, side, tile); // bottom
}

// A tapered cylinder from p0 to p1. caps: draw log-end discs (rings) at both ends.
function cylinder(b, p0, p1, r0, r1, seg, m, { tile = 1, caps = null, ringJitter = 0, seed = 1 } = {}) {
  const axis = v3.sub(p1, p0), len = v3.len(axis), A = v3.norm(axis);
  const helper = Math.abs(A[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const T = v3.norm(v3.cross(A, helper)), B = v3.cross(A, T);
  const rnd = random(seed);
  const jit = Array.from({ length: seg }, () => 1 + (rnd() - 0.5) * ringJitter);
  const ring = (k, r, end) => {
    const a = (k / seg) * Math.PI * 2, j = jit[k % seg];
    const d = v3.add(v3.scale(T, Math.cos(a)), v3.scale(B, Math.sin(a)));
    return { p: v3.add(end, v3.scale(d, r * j)), d };
  };
  const circ = (Math.PI * (r0 + r1)) / tile;
  const base = b.n;
  for (let k = 0; k <= seg; k++) {
    const s = ring(k, r0, p0), e = ring(k, r1, p1);
    const slope = (r0 - r1) / len, n = v3.norm(v3.add(s.d, v3.scale(A, slope)));
    b.vert(s.p, n, [0, (k / seg) * circ], m);
    b.vert(e.p, n, [len / tile, (k / seg) * circ], m);
  }
  for (let k = 0; k < seg; k++) {
    const a = base + k * 2;
    b.tri(a, a + 2, a + 3); b.tri(a, a + 3, a + 1);
  }
  if (!caps) return;
  for (const [end, r, dir] of [[p0, r0, -1], [p1, r1, 1]]) {
    const n = v3.scale(A, dir), c = b.vert(end, n, [0, 0], caps);
    const first = b.n;
    for (let k = 0; k <= seg; k++) {
      const q = ring(k, r, end), a = (k / seg) * Math.PI * 2;
      b.vert(q.p, n, [Math.cos(a), Math.sin(a)], caps);
    }
    for (let k = 0; k < seg; k++) dir > 0 ? b.tri(c, first + k, first + k + 1) : b.tri(c, first + k + 1, first + k);
  }
}

// A rough, flat-shaded boulder from a displaced icosphere, uv projected along each face's main axis.
function icosphere(level) {
  const t = (1 + Math.sqrt(5)) / 2;
  let verts = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(v3.norm);
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let l = 0; l < level; l++) {
    const cache = new Map(), next = [];
    const mid = (a, b) => {
      const key = a < b ? a * 9999 + b : b * 9999 + a;
      if (!cache.has(key)) { cache.set(key, verts.length); verts.push(v3.norm(v3.scale(v3.add(verts[a], verts[b]), 0.5))); }
      return cache.get(key);
    };
    for (const [a, b, c] of faces) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  return { verts, faces };
}

function rock(b, c, r, seed, m, { squash = 0.7, level = 2, flat = true, lump = 0.28 } = {}) {
  const { verts, faces } = icosphere(level);
  const rnd = random(seed), ox = rnd() * 50, oz = rnd() * 50;
  const P = verts.map((d) => {
    const crag = 1 - Math.abs(noise2(d[0] * 2.6 + oz, d[2] * 2.6 - d[1] * 2.2 + ox, 6));
    const k = 1 + lump * noise2(d[0] * 1.6 + ox, d[2] * 1.6 + d[1] * 1.3 + oz, 3) + 0.08 * noise2(d[0] * 4.5 + oz, d[1] * 4.5 - d[2] * 2, 5) + crag * crag * 0.14 * lump * 3;
    return [c[0] + d[0] * r * k, c[1] + Math.max(d[1] * squash, -0.35) * r * k, c[2] + d[2] * r * k];
  });
  if (!flat) {
    const v0 = b.n, i0 = b.idx.length;
    P.forEach((p, k) => b.vert(p, verts[k], [p[0] / m.tile, p[2] / m.tile], m));
    for (const [x, y, z] of faces) b.tri(v0 + x, v0 + y, v0 + z);
    b.smooth(v0, i0);
    return;
  }
  for (const [x, y, z] of faces) {
    const [pa, pb, pc] = [P[x], P[y], P[z]];
    const n = v3.norm(v3.cross(v3.sub(pb, pa), v3.sub(pc, pa)));
    const ax = Math.abs(n[0]) > Math.abs(n[1]) && Math.abs(n[0]) > Math.abs(n[2]) ? [1, 2] : Math.abs(n[1]) > Math.abs(n[2]) ? [0, 2] : [0, 1];
    const uv = (p) => [p[ax[0]] / m.tile, p[ax[1]] / m.tile];
    b.tri(b.vert(pa, n, uv(pa), m), b.vert(pb, n, uv(pb), m), b.vert(pc, n, uv(pc), m));
  }
}

// ---- trees and plants ----
// Foliage is cut out of the vgpu foliage atlas (see FOLIAGE in materials/bake.mjs) by its alpha.

// A strip along pts: at each point two vertices, at p - side and p + side, with uv(i, 0) and uv(i, 1).
function ribbon(b, pts, sides, nrms, uv, mAt) {
  const v0 = b.n;
  pts.forEach((p, i) => {
    const m = mAt(i);
    b.vert(v3.sub(p, sides[i]), nrms[i], uv(i, 0), m);
    b.vert(v3.add(p, sides[i]), nrms[i], uv(i, 1), m);
  });
  for (let i = 0; i + 1 < pts.length; i++) { const a = v0 + i * 2; b.tri(a, a + 1, a + 3); b.tri(a, a + 3, a + 2); }
}
const shade = (m, k) => ({ ...m, tint: m.tint.map((c) => c * k) });

// A spruce bough: a card L long from o at azimuth a, rising a little then sagging under its snow,
// banked by `bank` about its own axis. The texture runs from the trunk (u = 0) to the tip.
function bough(b, o, a, L, droop, bank, m) {
  const dir = [Math.cos(a), 0, Math.sin(a)], flat = [-Math.sin(a), 0, Math.cos(a)];
  const side = v3.add(v3.scale(flat, Math.cos(bank)), [0, Math.sin(bank), 0]);
  const pts = [], sides = [], nrms = [], N = 4;
  for (let k = 0; k <= N; k++) {
    const s = k / N;
    pts.push(v3.add(o, [dir[0] * L * s, L * (0.16 * s - droop * s * s), dir[2] * L * s]));
    const along = v3.norm([dir[0], 0.16 - 2 * droop * s, dir[2]]);
    sides.push(v3.scale(side, L * 0.5));
    nrms.push(v3.norm(v3.cross(side, along)));
  }
  ribbon(b, pts, sides, nrms, (i, t) => [i / N, t], (i) => shade(m, 0.5 + 0.5 * (i / N)));
}

function spruce(b, t, seed) {
  const rnd = random(seed), y0 = groundAt(t.x, t.z) - 0.3, H = t.h, v0 = b.n;
  const hue = 0.85 + rnd() * 0.3;
  cylinder(b, [t.x, y0, t.z], [t.x, y0 + H, t.z], 0.03 * H + 0.05, 0.015, 7, { layer: L.BARK, tint: [0.9, 0.85, 0.8], snowy: 0.2 }, { tile: 0.5 });
  // A dark core of needles so the sky does not show through the middle of the crown.
  const R0 = 0.36 * H + 0.12;
  cylinder(b, [t.x, y0 + 0.7, t.z], [t.x, y0 + H - 0.2, t.z], R0 * 0.42, 0.03, 9, { layer: L.NEEDLES, tint: [0.42 * hue, 0.48 * hue, 0.44 * hue], snowy: 0.2 }, { tile: 0.6 });
  const tiers = Math.floor(H * 3.4) + 4;
  for (let k = 0; k < tiers; k++) {
    const f = k / (tiers - 1);
    const y = y0 + 0.45 + f * (H - 0.5) + (rnd() - 0.5) * 0.05;
    const R = (0.36 * H * Math.pow(1 - f, 1.05) + 0.12) * (0.9 + rnd() * 0.2);
    const n = Math.max(5, Math.min(12, Math.round(4 + R * 6)));
    const rot = rnd() * 6.28, droop = mix(0.42, 0.08, f);
    const g = hue * (0.78 + 0.32 * f + rnd() * 0.08);
    const m = { layer: L.BOUGH, tint: [0.95 * g, 1.0 * g, 0.96 * g], snowy: 1 };
    for (let j = 0; j < n; j++) {
      const a = rot + (j / n) * Math.PI * 2 + (rnd() - 0.5) * 0.35;
      const len = R * (0.85 + rnd() * 0.3);
      const o = [t.x + Math.cos(a) * 0.04, y, t.z + Math.sin(a) * 0.04];
      bough(b, o, a, len, droop * (0.8 + rnd() * 0.4), (rnd() - 0.5) * 0.5, m);
      // Big boughs carry two side branches that fill the gaps between them.
      if (len > 0.55) {
        for (const sd of [-1, 1]) {
          const at = 0.35 + rnd() * 0.15;
          const p = [o[0] + Math.cos(a) * len * at, y + len * (0.16 * at - droop * at * at) - 0.03, o[2] + Math.sin(a) * len * at];
          bough(b, p, a + sd * (0.55 + rnd() * 0.25), len * (0.5 + rnd() * 0.15), droop * 0.6, sd * 0.35, shade(m, 0.92));
        }
      }
    }
  }
  // The leader at the top, two crossed cards pointing up.
  const top = [t.x, y0 + H - 0.05, t.z];
  for (const a of [0, Math.PI / 2]) {
    const side = [Math.cos(a) * 0.12, 0, Math.sin(a) * 0.12], n = [Math.sin(a), 0, -Math.cos(a)];
    ribbon(b, [top, v3.add(top, [0, 0.45, 0])], [side, side], [n, n], (i, s) => [i * 0.9, s], () => ({ layer: L.BOUGH, tint: [hue, hue, hue], snowy: 0.3 }));
  }
  b.sway(v0, y0 + 0.5, H, 0.9);
}

// A stone pine shoot: two crossed cards of the tuft texture from c along unit dir, size metres long.
function tuft(b, c, dir, size, m) {
  const h = Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  const s1 = v3.norm(v3.cross(dir, h)), s2 = v3.norm(v3.cross(dir, s1));
  const tip = v3.add(c, v3.scale(dir, size));
  for (const sd of [s1, s2]) {
    const side = v3.scale(sd, size * 0.5), n = v3.norm(v3.cross(sd, dir));
    ribbon(b, [c, tip], [side, side], [n, n], (i, s) => [s, 1 - i], (i) => shade(m, i ? 1 : 0.6));
  }
}
const randomDir = (rnd, up) => v3.norm([rnd() - 0.5, up + rnd() * 0.6, rnd() - 0.5]);

function stonePine(b, t, seed) {
  const rnd = random(seed), y0 = groundAt(t.x, t.z) - 0.3, H = t.h, v0 = b.n;
  const bark = { layer: L.BARK, tint: [0.75, 0.68, 0.62], snowy: 0.3 };
  cylinder(b, [t.x, y0, t.z], [t.x + 0.1, y0 + H * 0.85, t.z - 0.05], 0.16, 0.05, 8, bark, { tile: 0.5 });
  // A rounded, irregular crown: clusters spread over a dome, each a dense dark core with shoots round it.
  const clusters = 14, crownR = 0.9 + 0.12 * H, crownY = y0 + H * 0.62;
  for (let k = 0; k < clusters; k++) {
    const u = (k + 0.5) / clusters, a = k * 2.39996 + rnd() * 0.5;
    const up = Math.sqrt(u), out = Math.sqrt(1 - u) * crownR * (0.8 + rnd() * 0.3);
    const c = [t.x + Math.cos(a) * out, crownY + (up - 0.35) * H * 0.55, t.z + Math.sin(a) * out];
    cylinder(b, [t.x + 0.05, c[1] - 0.45, t.z], c, 0.06, 0.03, 5, bark, { tile: 0.5 });
    const r = (0.42 + 0.22 * (1 - u)) * (0.85 + rnd() * 0.3);
    const g = 0.85 + rnd() * 0.3;
    rock(b, c, r * 0.62, seed * 7 + k, { layer: L.NEEDLES, tint: [0.6 * g, 0.68 * g, 0.62 * g], snowy: 0.8, tile: 0.8 }, { squash: 0.7, level: 2, flat: false, lump: 0.3 });
    const outward = v3.norm([Math.cos(a), 0.2, Math.sin(a)]);
    for (let s = 0; s < 9; s++) {
      const d = v3.norm(v3.add(v3.scale(outward, 0.7), randomDir(rnd, 0.6)));
      tuft(b, v3.add(c, v3.scale(d, r * 0.3)), d, r * (0.95 + rnd() * 0.4), { layer: L.TUFT, tint: [0.9 * g, g, 0.95 * g], snowy: 0.6 });
    }
  }
  b.sway(v0, y0 + 0.5, H, 0.7);
}

function dwarfPine(b, t, seed) {
  const rnd = random(seed), v0 = b.n;
  for (let k = 0; k < 5; k++) {
    const a = rnd() * 6.28, d = rnd() * t.r * 0.55;
    const x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d, y = groundAt(x, z) + 0.15;
    const g = 0.75 + rnd() * 0.3, r = t.h * (0.6 + rnd() * 0.5);
    rock(b, [x, y, z], r * 0.7, seed * 13 + k, { layer: L.NEEDLES, tint: [0.55 * g, 0.65 * g, 0.52 * g], snowy: 0.6, tile: 0.8 }, { squash: 0.5, level: 2, flat: false, lump: 0.4 });
    for (let s = 0; s < 8; s++) {
      const dir = randomDir(rnd, 0.5);
      tuft(b, [x + dir[0] * r * 0.4, y + 0.05, z + dir[2] * r * 0.4], dir, r * (0.7 + rnd() * 0.3), { layer: L.TUFT, tint: [0.85 * g, 0.95 * g, 0.8 * g], snowy: 0.5 });
    }
  }
  b.sway(v0, groundAt(t.x, t.z), 1.5, 0.25);
}

// The snow surface the plants grow through (the snowpack before anyone walks on it).
const surface = (x, z) => groundAt(x, z) + snowAt(x, z);
const nearTrail = (x, z, d) => TRAIL.some(([px, pz]) => Math.hypot(px - x, pz - z) < d);
const nearCottage = (x, z, pad) => Math.abs(x - COTTAGE.x) < COTTAGE.w / 2 + pad && Math.abs(z - COTTAGE.z - 0.6) < COTTAGE.d / 2 + pad + 0.8;

// Tussocks of dry grass where the snow lies thin: arching, textured blades from the snow line.
function grass(b, seed) {
  const rnd = random(seed);
  let placed = 0;
  for (let tries = 0; tries < 90000 && placed < 950; tries++) {
    const x = (rnd() - 0.5) * 2 * (HALF - 0.6), z = (rnd() - 0.5) * 2 * (HALF - 0.6);
    const s = snowAt(x, z);
    if (s > 0.28 || rnd() > (0.3 - s) * 6) continue;
    if (nearCottage(x, z, 1.2) || nearTrail(x, z, 1.1)) continue;
    placed++;
    const kind = rnd() < 0.15 ? 3 : Math.floor(rnd() * 3), hue = 0.85 + rnd() * 0.3;
    const blades = 10 + Math.floor(rnd() * 12), tall = 0.16 + rnd() * 0.28;
    for (let k = 0; k < blades; k++) {
      const a = rnd() * 6.28, r0 = rnd() * 0.09;
      const bx = x + Math.cos(a) * r0, bz = z + Math.sin(a) * r0, y = surface(bx, bz) - 0.03;
      // Most blades stand; some arch right over, pressed down by old snow.
      const h = tall * (0.55 + rnd() * 0.6), lean = rnd() < 0.3 ? 0.9 + rnd() * 0.5 : 0.15 + rnd() * 0.5, w = 0.007 + rnd() * 0.007;
      const out = [Math.cos(a), 0, Math.sin(a)], side = [-Math.sin(a) * w, 0, Math.cos(a) * w];
      const pts = [], sides = [], nrms = [], N = h > 0.3 && lean > 0.6 ? 3 : 2;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        // Rises, then arches over: the tip leans out and droops.
        pts.push([bx + out[0] * h * lean * t * t, y + h * (t - 0.42 * lean * t * t * t), bz + out[2] * h * lean * t * t]);
        const along = v3.norm([out[0] * 2 * lean * t, 1 - 1.26 * lean * t * t, out[2] * 2 * lean * t]);
        sides.push(side);
        nrms.push(v3.norm(v3.cross(side, along)));
      }
      const k4 = (kind === 3 || rnd() < 0.8 ? kind : Math.floor(rnd() * 3)) + 0.04;
      ribbon(b, pts, sides, nrms, (i, t) => [(k4 + t * 0.92) / 4, 1 - i / N], (i) => ({
        layer: L.BLADES, tint: [hue * mix(0.6, 1, i / N), hue * mix(0.6, 1, i / N), hue * mix(0.62, 1, i / N)], snowy: 0.3, sway: (i / N) ** 2,
      }));
    }
  }
}

// Winter heath: low cushions of crossed sprig cards, flowering pink through the thin snow.
function heath(b, seed) {
  const rnd = random(seed);
  let placed = 0;
  for (let tries = 0; tries < 20000 && placed < 40; tries++) {
    const x = (rnd() - 0.5) * 2 * (HALF - 0.8), z = (rnd() - 0.5) * 2 * (HALF - 0.8);
    if (snowAt(x, z) > 0.2 || nearCottage(x, z, 1.0) || nearTrail(x, z, 1.0)) continue;
    placed++;
    const R = 0.22 + rnd() * 0.3, sprigs = 14 + Math.floor(R * 60);
    for (let k = 0; k < sprigs; k++) {
      const a = rnd() * 6.28, d = Math.sqrt(rnd()) * R;
      const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d, y = surface(px, pz) - 0.04;
      const h = (0.17 + rnd() * 0.12) * (1 - 0.4 * d / R), yaw = rnd() * 3.14;
      const tilt = v3.norm([Math.cos(a) * 0.25 * d / R, 1, Math.sin(a) * 0.25 * d / R]);
      const g = 0.85 + rnd() * 0.3;
      for (const yy of [yaw, yaw + Math.PI / 2]) {
        const side = [Math.cos(yy) * h * 0.5, 0, Math.sin(yy) * h * 0.5], n = [-Math.sin(yy), 0, Math.cos(yy)];
        ribbon(b, [[px, y, pz], v3.add([px, y, pz], v3.scale(tilt, h))], [side, side], [n, n], (i, s) => [s, 1 - i],
          (i) => ({ layer: L.HEATH, tint: [g * (i ? 1.35 : 0.8), g * (i ? 1.2 : 0.75), g * (i ? 1.3 : 0.8)], snowy: 0.15, sway: i * 0.3 }));
      }
    }
  }
}

// A card of side size centred at c, facing n, with the atlas rectangle [u0, v0]..[u1, v1].
function facing(b, c, n, up, size, uv0, uv1, m) {
  const x = v3.norm(v3.cross(up, n)), y = v3.cross(n, x), h = size / 2;
  const q = (sx, sy, u, v) => b.vert(v3.add(c, v3.add(v3.scale(x, sx * h), v3.scale(y, sy * h))), n, [u, v], m);
  const a = q(-1, -1, uv0[0], uv1[1]), bb = q(1, -1, uv1[0], uv1[1]), cc = q(1, 1, uv1[0], uv0[1]), d = q(-1, 1, uv0[0], uv0[1]);
  b.tri(a, bb, cc); b.tri(a, cc, d);
}

// Christmas roses: a few leathery leaves and white flowers on short stalks above the snow.
export const ROSES = [
  [COTTAGE.x - 1.9, COTTAGE.z + COTTAGE.d / 2 + 0.45], [COTTAGE.x - 2.5, COTTAGE.z + COTTAGE.d / 2 + 0.9], [COTTAGE.x + 1.7, COTTAGE.z + COTTAGE.d / 2 + 0.5],
  [3.4, 8.3], [4.2, 7.6], [6.3, 9.0], [5.0, 1.9], [6.2, 3.3], [-6.6, 2.3], [-8.6, 0.9], [8.2, 5.0], [1.8, -8.6],
];
function roses(b, seed) {
  const rnd = random(seed);
  for (const [x, z] of ROSES) {
    const y = surface(x, z) - 0.02, stalkM = { layer: L.FLAT, tint: [0.3, 0.3, 0.14] };
    const leaves = 3 + Math.floor(rnd() * 3);
    for (let k = 0; k < leaves; k++) {
      const a = (k / leaves) * 6.28 + rnd(), out = [Math.cos(a), 0, Math.sin(a)];
      const top = [x + out[0] * 0.05, y + 0.05 + rnd() * 0.06, z + out[2] * 0.05];
      cylinder(b, [x, y - 0.03, z], top, 0.005, 0.004, 4, stalkM);
      // The leaf lies tilted outward, its stalk end (bottom centre of the card) at the stalk top.
      const tilt = 0.35 + rnd() * 0.4, size = 0.2 + rnd() * 0.08;
      const dirUp = v3.norm([out[0] * Math.cos(tilt), Math.sin(tilt), out[2] * Math.cos(tilt)]);
      const n = v3.norm(v3.cross([-out[2], 0, out[0]], dirUp)); // faces up
      const burnt = rnd() < 0.4 ? 0.5 : 0;
      facing(b, v3.add(top, v3.scale(dirUp, size * 0.5)), n, dirUp, size, [burnt, 0.5], [burnt + 0.5, 1], { layer: L.ROSE, tint: [1, 1, 1], snowy: 0 });
    }
    const flowers = 3 + Math.floor(rnd() * 4);
    for (let k = 0; k < flowers; k++) {
      const a = rnd() * 6.28, out = [Math.cos(a), 0, Math.sin(a)], h = 0.1 + rnd() * 0.12;
      const top = [x + out[0] * 0.07, y + h, z + out[2] * 0.07];
      cylinder(b, [x, y - 0.03, z], top, 0.004, 0.0035, 4, { layer: L.FLAT, tint: [0.42, 0.28, 0.2] });
      const n = v3.norm([out[0] * 0.75, 0.65 + rnd() * 0.3, out[2] * 0.75]);
      const old = rnd() < 0.3 ? 0.5 : 0;
      facing(b, v3.add(top, v3.scale(n, 0.008)), n, Math.abs(n[1]) > 0.98 ? [1, 0, 0] : [0, 1, 0], 0.09 + rnd() * 0.03, [old, 0], [old + 0.5, 0.5], { layer: L.ROSE, tint: [1, 1, 1], snowy: 0 });
    }
  }
}

// ---- the cottage ----
// Interlocked logs on a stone footing, a shingle roof under a thick snow cap, a stone chimney, a red
// door with a lantern, shuttered windows, a plank porch, a woodpile with a chopping block, and skis.

export const LIGHTS = []; // windows and the lantern: { p, dir (null for omni) }
export const CHIMNEY = { x: COTTAGE.x - 1.5, z: COTTAGE.z - 0.7, top: 0 };

function cottage(b) {
  const { x: cx, z: cz, w, d } = COTTAGE, hw = w / 2, hd = d / 2;
  const base = padY + 0.45, rL = 0.14, course = 0.26, courses = 9;
  const stone = { layer: L.STONE, tint: [0.95, 0.93, 0.9], snowy: 0.6 };
  box(b, [cx, padY - 0.05, cz], hw + 0.22, 0.5, hd + 0.22, 0, stone, 1.1);

  // Openings, in course numbers (inclusive) and along-wall ranges; front is +z, side is +x.
  const door = { kind: "door", a: -0.55, b: 0.4, c0: 0, c1: 7 };
  const front = [door, { kind: "window", a: -2.05, b: -1.35, c0: 3, c1: 6 }, { kind: "window", a: 1.25, b: 2.0, c0: 3, c1: 6 }];
  const east = [{ kind: "window", a: -0.6, b: 0.4, c0: 3, c1: 6 }];
  const back = [{ kind: "window", a: 0.4, b: 1.1, c0: 4, c1: 6 }];
  const rnd = random(77);
  const logM = () => { const g = 0.88 + rnd() * 0.22; return { layer: L.LOGS, tint: [g, g * 0.97, g * 0.93], snowy: 0.25 }; };
  const end = { layer: L.LOGEND, tint: [1, 1, 1], snowy: 0.3 };
  // A log along the wall from s0 to s1 (metres along it), cut where openings cross its course.
  const wallLog = (k, y, s0, s1, holes, at) => {
    let cuts = [[s0, s1]];
    for (const h of holes) {
      if (k < h.c0 || k > h.c1) continue;
      cuts = cuts.flatMap(([p, q]) => (h.b <= p || h.a >= q ? [[p, q]] : [[p, h.a], [h.b, q]].filter(([u, v]) => v - u > 0.05)));
    }
    for (const [p, q] of cuts) {
      const r = rL * (0.93 + rnd() * 0.14);
      cylinder(b, at(p, y), at(q, y), r, r * 0.97, 10, logM(), { tile: 1.2, caps: end, ringJitter: 0.05, seed: k * 31 + Math.floor(p * 10) });
    }
  };
  for (let k = 0; k < courses; k++) {
    const yl = base + rL + k * course, ys = yl + course / 2;
    wallLog(k, yl, -hw - 0.32, hw + 0.32, front, (s, y) => [cx + s, y, cz + hd]);
    wallLog(k, yl, -hw - 0.32, hw + 0.32, back, (s, y) => [cx - s, y, cz - hd]);
    wallLog(k, ys, -hd - 0.32, hd + 0.32, east, (s, y) => [cx + hw, y, cz - s]);
    wallLog(k, ys, -hd - 0.32, hd + 0.32, [], (s, y) => [cx - hw, y, cz + s]);
  }
  // The interior is never seen; a dark box keeps the openings from showing daylight through the walls.
  box(b, [cx, base + 1.3, cz], hw - 0.1, 1.3, hd - 0.1, 0, { layer: L.FLAT, tint: [0.08, 0.06, 0.05] });

  const top = base + rL + (courses - 1) * course + course / 2 + rL; // top of the highest side log
  const ridge = top + 1.45, over = 0.62, slope = 1.45 / hd;
  const eaveY = top - over * slope - 0.04;
  const planks = (g = 1) => ({ layer: L.PLANKS, tint: [0.78 * g, 0.66 * g, 0.55 * g], snowy: 0.5 });

  // Gables: vertical boards under the roof at both ends.
  for (const sx of [1, -1]) {
    const x = cx + sx * (hw + 0.12), n = [sx, 0, 0], m = planks(0.85);
    const p = [[x, top - 0.1, cz - hd - 0.2], [x, top - 0.1, cz + hd + 0.2], [x, ridge - 0.05, cz]];
    const q = p.map((pp) => b.vert(pp, n, [pp[2] / 0.6, pp[1] / 0.6], m));
    sx > 0 ? b.tri(q[0], q[2], q[1]) : b.tri(q[0], q[1], q[2]);
  }

  // Roof: a shingle slab per side, planks underneath and on the edges, and a snow pillow on top.
  const len = w + 2 * 0.62, x0 = cx - len / 2;
  const slabLen = Math.hypot(hd + over, (hd + over) * slope);
  for (const sz of [1, -1]) {
    // X runs along the ridge so that X x down points up out of the roof on both sides.
    const down = v3.norm([0, -slope, sz]);
    const X = sz > 0 ? [-1, 0, 0] : [1, 0, 0];
    const nUp = v3.norm(v3.cross(X, down));
    const o = [sz > 0 ? x0 + len : x0, ridge + 0.02, cz];
    plane(b, o, X, down, len, slabLen, { layer: L.SHINGLES, tint: [0.8, 0.72, 0.66], snowy: 0 }, 0.9);
    const under = v3.add(o, v3.scale(nUp, -0.12));
    plane(b, v3.add(under, v3.scale(X, len)), v3.scale(X, -1), down, len, slabLen, planks(0.6), 0.6);
    const eave = v3.add(o, v3.scale(down, slabLen));
    plane(b, v3.add(eave, v3.scale(nUp, -0.12)), X, nUp, len, 0.12, planks(0.7), 0.6);
    // Snow: a bumpy pillow, thinner at the ridge where wind scours it, with a cornice over the eave.
    const NX = 30, NK = 10, rs = random(sz > 0 ? 5 : 6);
    const sv0 = b.n, si0 = b.idx.length, snow = { layer: L.SNOW, tint: [1, 1, 1], snowy: 1 };
    const grid = [];
    for (let k = 0; k <= NK; k++) {
      for (let i = 0; i <= NX; i++) {
        const s = i / NX, f = k / NK;
        let th = 0.2 + 0.14 * Math.sqrt(f) + 0.05 * noise2(s * 9, f * 3 + sz * 7, 3) + (rs() - 0.5) * 0.02;
        if (i === 0 || i === NX) th *= 0.55;
        let p = v3.add(v3.add(o, v3.scale(X, s * len)), v3.scale(down, f * slabLen));
        p = v3.add(p, v3.scale(nUp, th));
        if (k === NK) p = v3.add(p, v3.add(v3.scale(down, 0.1), [0, -0.1, 0]));
        if (k === 0) p[1] += 0.06;
        grid.push(b.vert(p, nUp, [p[0] / 2.5, p[2] / 2.5], snow));
      }
    }
    const at = (i, k) => grid[k * (NX + 1) + i];
    for (let k = 0; k < NK; k++)
      for (let i = 0; i < NX; i++) {
        const a = at(i, k), c = at(i + 1, k), e = at(i + 1, k + 1), g = at(i, k + 1);
        b.tri(a, c, e); b.tri(a, e, g);
      }
    // Edges of the pillow: down to the shingles along both gables and the eave.
    const edge = (ids, toward) => {
      const bot = ids.map((q) => {
        const p = b.pos(q), pb = v3.add(p, v3.scale(nUp, -0.18));
        return b.vert(pb, toward, [pb[0] / 2.5 + pb[2] / 2.5, pb[1] / 2.5], snow);
      });
      for (let n = 0; n + 1 < ids.length; n++) { b.tri(ids[n], ids[n + 1], bot[n + 1]); b.tri(ids[n], bot[n + 1], bot[n]); }
    };
    edge(Array.from({ length: NX + 1 }, (_, i) => at(i, NK)), down);
    edge(Array.from({ length: NK + 1 }, (_, k) => at(0, k)), v3.scale(X, -1));
    edge(Array.from({ length: NK + 1 }, (_, k) => at(NX, NK - k)), X);
    b.smooth(sv0, si0);
    // Icicles along the eave, longest toward the middle, where the warm roof drips most.
    const ice = { layer: L.ICE, tint: [0.85, 0.92, 1.0], snowy: 0 };
    for (let s = 0.15; s < len - 0.15; s += 0.11 + rs() * 0.12) {
      if (rs() < 0.3) continue;
      const mid = 1 - Math.abs(s / len - 0.5) * 1.6;
      const l = (0.08 + rs() * 0.45) * (0.4 + mid);
      const p = v3.add(v3.add(eave, v3.scale(X, s)), [0, -0.1, 0]);
      cylinder(b, p, [p[0], p[1] - l, p[2] + sz * 0.01], 0.018 + l * 0.03, 0.002, 5, ice, { tile: 0.3 });
    }
  }

  // Chimney through the back slope, with a snow cap around its mouth.
  CHIMNEY.top = ridge + 0.75;
  const ch = { layer: L.STONE, tint: [0.85, 0.83, 0.8], snowy: 0.8 };
  box(b, [CHIMNEY.x, (top + CHIMNEY.top) / 2, CHIMNEY.z], 0.38, (CHIMNEY.top - top) / 2, 0.38, 0, ch, 0.9);
  box(b, [CHIMNEY.x, CHIMNEY.top + 0.04, CHIMNEY.z], 0.44, 0.06, 0.44, 0, ch, 0.9, { layer: L.SNOW, tint: [1, 1, 1], snowy: 1 });
  box(b, [CHIMNEY.x, CHIMNEY.top + 0.105, CHIMNEY.z], 0.25, 0.01, 0.25, 0, { layer: L.FLAT, tint: [0.03, 0.025, 0.02] });

  // Door, frame and lantern.
  const fz = cz + hd, doorTop = base + 8 * course + 0.02, dm = (door.a + door.b) / 2, dw = (door.b - door.a) / 2;
  const doorM = { layer: L.PLANKS, tint: [0.75, 0.32, 0.24], snowy: 0 };
  const frameM = planks(0.65), iron = { layer: L.FLAT, tint: [0.08, 0.07, 0.07] };
  box(b, [cx + dm, (base + doorTop) / 2, fz - 0.04], dw, (doorTop - base) / 2, 0.035, 0, doorM, 0.55);
  for (const s of [door.a - 0.05, door.b + 0.05]) box(b, [cx + s, (base + doorTop) / 2, fz], 0.06, (doorTop - base) / 2, 0.17, 0, frameM, 0.6);
  box(b, [cx + dm, doorTop + 0.06, fz], dw + 0.12, 0.07, 0.17, 0, frameM, 0.6);
  box(b, [cx + door.b - 0.12, base + 1.0, fz + 0.01], 0.02, 0.06, 0.03, 0, iron);
  for (const y of [base + 0.4, base + 1.6]) box(b, [cx + door.a + 0.25, y, fz + 0.005], 0.22, 0.025, 0.02, 0, iron);
  const lamp = [cx + door.b + 0.24, base + 1.75, fz + 0.3];
  box(b, [lamp[0], lamp[1] + 0.13, lamp[2] - 0.14], 0.02, 0.02, 0.15, 0, iron);
  box(b, [lamp[0], lamp[1] + 0.12, lamp[2]], 0.09, 0.02, 0.09, 0, iron, 1, { layer: L.SNOW, tint: [1, 1, 1], snowy: 1 });
  box(b, lamp, 0.065, 0.1, 0.065, 0, { layer: L.FLAT, tint: [1.0, 0.75, 0.42], glow: 1 });
  LIGHTS.push({ p: lamp, dir: null });

  // Windows: white frame, cross bars, a sill that holds snow, and green shutters folded open.
  // lift is how far this wall's courses sit above the front wall's (side walls interleave by half a course).
  const windowAt = (h, at, n, lift) => {
    const y0 = base + lift + h.c0 * course + 0.02, y1 = base + lift + (h.c1 + 1) * course - 0.02;
    const mid = (h.a + h.b) / 2, hwid = (h.b - h.a) / 2, hy = (y1 - y0) / 2, ym = (y0 + y1) / 2;
    const yaw = Math.atan2(n[0], n[2]);
    const white = { layer: L.PLANKS, tint: [0.92, 0.9, 0.86], snowy: 0.3 };
    box(b, at(mid, ym, -0.05), hwid, hy, 0.01, yaw, { layer: L.GLASS, tint: [1, 1, 1], glow: 1 });
    box(b, at(mid, ym, 0.0), 0.025, hy, 0.03, yaw, white, 0.6);
    box(b, at(mid, ym + hy * 0.15, 0.0), hwid, 0.025, 0.03, yaw, white, 0.6);
    box(b, at(h.a - 0.04, ym, 0.0), 0.05, hy + 0.06, 0.16, yaw, white, 0.6);
    box(b, at(h.b + 0.04, ym, 0.0), 0.05, hy + 0.06, 0.16, yaw, white, 0.6);
    box(b, at(mid, y1 + 0.03, 0.0), hwid + 0.09, 0.05, 0.16, yaw, white, 0.6);
    box(b, at(mid, y0 - 0.02, 0.12), hwid + 0.14, 0.035, 0.2, yaw, white, 0.6, { layer: L.SNOW, tint: [1, 1, 1], snowy: 1 });
    const shut = { layer: L.PLANKS, tint: [0.3, 0.5, 0.4], snowy: 0 };
    const sw = hwid * 0.98;
    for (const sd of [-1, 1]) box(b, at(mid + sd * (hwid + 0.1 + sw / 2), ym, 0.19), sw / 2, hy + 0.04, 0.02, yaw, shut, 0.45);
    LIGHTS.push({ p: at(mid, ym, 0.35), dir: n });
  };
  for (const h of front) if (h.kind === "window") windowAt(h, (s, y, o) => [cx + s, y, fz + o], [0, 0, 1], 0);
  for (const h of east) windowAt(h, (s, y, o) => [cx + hw + o, y, cz - s], [1, 0, 0], course / 2);
  for (const h of back) windowAt(h, (s, y, o) => [cx - s, y, cz - hd - o], [0, 0, -1], 0);

  // Porch deck on short posts, and two steps down from it.
  const deck = planks(0.9), deckY = base - 0.06;
  box(b, [cx + dm, deckY, fz + 0.85], 1.6, 0.05, 0.7, 0, deck, 0.6);
  for (const [px, pz] of [[-1.5, 0.3], [1.5, 0.3], [-1.5, 1.45], [1.5, 1.45]])
    cylinder(b, [cx + dm + px, padY - 0.2, fz + pz], [cx + dm + px, deckY, fz + pz], 0.07, 0.07, 6, logM(), { tile: 1.2 });
  box(b, [cx + dm, deckY - 0.2, fz + 1.72], 0.7, 0.04, 0.17, 0, deck, 0.6);
  box(b, [cx + dm, deckY - 0.4, fz + 2.0], 0.7, 0.04, 0.17, 0, deck, 0.6);

  // Woodpile against the east wall, ends facing out, under the eave.
  const wp = random(91);
  for (let row = 0; row < 5; row++) {
    const n = 11 - row;
    for (let k = 0; k < n; k++) {
      const r = 0.085 + wp() * 0.03;
      const z = cz - 1.5 + (k + row * 0.5) * 0.23 + (wp() - 0.5) * 0.03;
      const y = padY + 0.12 + row * 0.2 + (wp() - 0.5) * 0.02;
      const x = cx + hw + 0.3;
      cylinder(b, [x, y, z], [x + 0.46 + (wp() - 0.5) * 0.06, y + (wp() - 0.5) * 0.03, z], r, r, 7, logM(), { tile: 1.2, caps: { ...end, snowy: 0.6 }, ringJitter: 0.15, seed: row * 40 + k });
    }
  }
  // Chopping block with an axe in it, out in front of the east corner.
  const blk = [BLOCKSITE.x, groundAt(BLOCKSITE.x, BLOCKSITE.z) + 0.25, BLOCKSITE.z];
  cylinder(b, blk, [blk[0], blk[1] + 0.62, blk[2]], 0.26, 0.25, 12, logM(), { tile: 1.2, caps: { ...end, snowy: 1 }, ringJitter: 0.05 });
  cylinder(b, [blk[0] + 0.05, blk[1] + 0.66, blk[2]], [blk[0] - 0.35, blk[1] + 1.25, blk[2] + 0.1], 0.02, 0.018, 6, { layer: L.FLAT, tint: [0.5, 0.33, 0.2] });
  box(b, [blk[0] + 0.07, blk[1] + 0.66, blk[2]], 0.07, 0.05, 0.015, -0.2, { layer: L.FLAT, tint: [0.18, 0.18, 0.2] });

  // Red skis and their poles leaning on the east wall near the front corner.
  const sk = { layer: L.FLAT, tint: [0.72, 0.1, 0.07], snowy: 0.2 };
  const wallX = cx + hw + 0.15;
  for (const [z, lean] of [[cz + 1.5, 0.0], [cz + 1.66, 0.04]]) {
    const p0 = [wallX + 0.6, padY + 0.3, z], p1 = [wallX + 0.02, padY + 2.1, z + lean];
    const Y = v3.norm(v3.sub(p1, p0)), X = [0, 0, 1], Z = v3.norm(v3.cross(X, Y)), len2 = v3.len(v3.sub(p1, p0));
    const at = (x, z2) => v3.add(p0, v3.add(v3.scale(X, x), v3.scale(Z, z2)));
    plane(b, at(-0.035, 0.012), X, Y, 0.07, len2, sk, 1);
    plane(b, at(0.035, -0.012), [0, 0, -1], Y, 0.07, len2, sk, 1);
  }
  for (const z of [cz + 1.86, cz + 1.93]) cylinder(b, [wallX + 0.45, padY + 0.2, z], [wallX + 0.03, padY + 1.55, z - 0.02], 0.01, 0.01, 4, { layer: L.FLAT, tint: [0.15, 0.15, 0.17] });
}

function summitCross(b) {
  const y = groundAt(SUMMIT.x, SUMMIT.z) - 0.3;
  const wood = { layer: L.PLANKS, tint: [0.72, 0.64, 0.56], snowy: 0.7 };
  box(b, [SUMMIT.x, y + 1.75, SUMMIT.z], 0.09, 1.75, 0.09, 0.4, wood, 0.7);
  box(b, [SUMMIT.x, y + 2.65, SUMMIT.z], 0.85, 0.08, 0.08, 0.4, wood, 0.7);
  box(b, [SUMMIT.x, y + 3.55, SUMMIT.z], 0.16, 0.05, 0.16, 0.4, { layer: L.FLAT, tint: [0.4, 0.42, 0.44] }, 1, { layer: L.SNOW, tint: [1, 1, 1], snowy: 1 });
  const rnd = random(5);
  for (let k = 0; k < 9; k++) {
    const a = k * 0.7 + rnd(), d = 0.25 + rnd() * 0.35;
    const x = SUMMIT.x + Math.cos(a) * d, z = SUMMIT.z + Math.sin(a) * d;
    rock(b, [x, groundAt(x, z) + 0.05 + (k > 5 ? 0.25 : 0), z], 0.18 + rnd() * 0.14, 300 + k, { layer: L.ROCK, tint: [0.9, 0.9, 0.92], snowy: 1, tile: 1.5 }, { level: 1 });
  }
}

function poles(b) {
  const pts = [];
  for (let s = 0; s + 1 < TRAIL.length; s++) {
    const [ax, az] = TRAIL[s], [bx, bz] = TRAIL[s + 1];
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 3);
    for (let k = 0; k < n; k++) pts.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  pts.forEach(([x, z], k) => {
    const y = groundAt(x, z) - 0.2, side = k % 2 ? 0.8 : -0.8;
    const px = x + side * 0.7, pz = z - side * 0.4, tip = y + 1.95;
    cylinder(b, [px, y, pz], [px, tip - 0.4, pz], 0.025, 0.022, 6, { layer: L.FLAT, tint: [0.42, 0.3, 0.2] });
    cylinder(b, [px, tip - 0.4, pz], [px, tip, pz], 0.022, 0.02, 6, { layer: L.FLAT, tint: [0.95, 0.32, 0.06] }, { caps: { layer: L.FLAT, tint: [0.95, 0.32, 0.06], snowy: 1 } });
  });
}

export function buildStatic() {
  const b = new Builder();
  cottage(b);
  summitCross(b);
  poles(b);
  TREES.forEach((t, k) => (t.kind === "spruce" ? spruce : t.kind === "pine" ? stonePine : dwarfPine)(b, t, 100 + k));
  ROCKS.forEach((r, k) => {
    const y = groundAt(r.x, r.z) + r.r * 0.1;
    rock(b, [r.x, y, r.z], r.r, 200 + k, { layer: L.ROCK, tint: [0.92, 0.92, 0.95], snowy: 1, tile: 2 }, { level: 3, flat: false });
  });
  grass(b, 9);
  heath(b, 10);
  roses(b, 11);
  return { vertices: new Float32Array(b.v), indices: new Uint32Array(b.idx) };
}

// The simulated grid: one vertex per cell (i, j, skirt). The vertex shader reads heights from the
// ground and snow textures. A skirt hangs a metre down from the border to hide any gap with the far mesh.
export function buildGrid() {
  const N = GRID, verts = [], idx = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) verts.push(i, j, 0);
  for (let j = 0; j < N - 1; j++)
    for (let i = 0; i < N - 1; i++) {
      const a = j * N + i;
      idx.push(a, a + N, a + 1, a + 1, a + N, a + N + 1);
    }
  const border = [];
  for (let i = 0; i < N - 1; i++) border.push([i, 0]);
  for (let j = 0; j < N - 1; j++) border.push([N - 1, j]);
  for (let i = N - 1; i > 0; i--) border.push([i, N - 1]);
  for (let j = N - 1; j > 0; j--) border.push([0, j]);
  const s0 = verts.length / 3;
  for (const [i, j] of border) verts.push(i, j, 1);
  for (let k = 0; k < border.length; k++) {
    const k1 = (k + 1) % border.length;
    const a = border[k][1] * N + border[k][0], b = border[k1][1] * N + border[k1][0];
    idx.push(a, b, s0 + k1, a, s0 + k1, s0 + k);
  }
  return { vertices: new Float32Array(verts), indices: new Uint32Array(idx) };
}

// The far mountain and the ranges around it, out to about 10 km, as a grid with the simulated square
// cut out. Lines along each axis meet the grid's border every 15 cells so the two share vertices;
// spacing then grows by 4% per line outward, and extra lines run through each named peak's top.
// The CPU renderer asks for a coarser mesh: fewer lines (growth, lines) and fewer round the peaks.
export function buildFar({ growth = 1.04, lines = 150, around = [-420, -280, -180, -110, -60, -25, 0, 25, 60, 110, 180, 280, 420] } = {}) {
  const inner = [];
  for (let k = 0; k <= 17; k++) inner.push(-HALF + k * 15 * CELL);
  const outer = [];
  let c = HALF, s = 1.2;
  for (let k = 0; k < lines; k++) { c += s; s *= growth; outer.push(c); }
  // Extra lines through and around each named peak (around), so its arêtes and faces keep their shape.
  const side = (key) => {
    const extra = PEAKS.flatMap((p) => around.map((o) => p[key] + o));
    const pos = [...outer, ...extra.filter((v) => v > 0)].sort((a, b) => a - b);
    const neg = [...outer.map((v) => -v), ...extra.filter((v) => v < 0)].sort((a, b) => a - b);
    return { pos, neg };
  };
  const ax = side("x"), az = side("z");
  const xs = [...ax.neg, ...inner, ...ax.pos], zs = [...az.neg, ...inner, ...az.pos];
  const nx = xs.length, nz = zs.length, H = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const x = xs[i], z = zs[j];
      const inside = Math.abs(x) <= HALF + 1e-6 && Math.abs(z) <= HALF + 1e-6;
      const fade = inside ? 1 : 1 - Math.min(1, Math.max(0, (Math.max(Math.abs(x), Math.abs(z)) - 20) / 20));
      H[j * nx + i] = groundAt(x, z) + (fade > 0 ? snowAt(x, z) * fade : 0);
    }
  const verts = new Float32Array(nx * nz * 6), idx = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, nx - 1), j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, nz - 1);
      const dx = (H[j * nx + i1] - H[j * nx + i0]) / (xs[i1] - xs[i0]);
      const dz = (H[j1 * nx + i] - H[j0 * nx + i]) / (zs[j1] - zs[j0]);
      const nn = v3.norm([-dx, 1, -dz]), o = (j * nx + i) * 6;
      verts.set([xs[i], H[j * nx + i], zs[j], nn[0], nn[1], nn[2]], o);
    }
  const loX = ax.neg.length, hiX = loX + inner.length - 1, loZ = az.neg.length, hiZ = loZ + inner.length - 1;
  for (let j = 0; j < nz - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      if (i >= loX && i < hiX && j >= loZ && j < hiZ) continue;
      const a = j * nx + i;
      idx.push(a, a + nx, a + 1, a + 1, a + nx, a + nx + 1);
    }
  return { vertices: verts, indices: new Uint32Array(idx) };
}
