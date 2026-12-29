// The summit: where everything stands, the ground and snow the physics starts from, the far mountain,
// and what the walker and snowballs bump into. Y is up and units are metres. Grid cell (i, j) of the
// simulated snowpack sits at x = (i - 127.5) * CELL, z = (j - 127.5) * CELL, so the grid covers
// 25.5 m x 25.5 m around the origin. Past its edge the mountain is static geometry.
import { GRID } from "./physics.js";
import { fbm2, mix, noise2, random, ridged2, smoothstep } from "./math.js";

export const CELL = 0.1;
export const HALF = ((GRID - 1) * CELL) / 2; // 12.75
export const toGrid = (w) => w / CELL + (GRID - 1) / 2;
export const CAP = 0.42; // depth that falling snow refills hollows back up to
export const TALUS = 0.075; // steepest step between neighbouring cells that snow holds (about 37 degrees)

// Log centre lines of the cottage. Its door faces +z, toward where the walker starts.
export const COTTAGE = { x: -2.6, z: -3.4, w: 5.4, d: 4.2 };
export const SUMMIT = { x: 7.5, z: -7.3 }; // the summit cross, on the highest rock
const OUTCROPS = [
  { x: 7.6, z: -7.4, r: 2.4, a: 1.25 },
  { x: -10.3, z: 8.5, r: 1.7, a: 0.8 },
  { x: 10.5, z: 1.3, r: 1.5, a: 0.65 },
  { x: -3.6, z: 10.7, r: 1.2, a: 0.45 },
];

// kind: spruce, pine (Swiss stone pine) or dwarf (mountain pine scrub). r is the crown radius at the base.
export const TREES = [
  { kind: "spruce", x: -8.2, z: -8.6, h: 7.4 },
  { kind: "spruce", x: -9.9, z: -4.1, h: 5.2 },
  { kind: "spruce", x: -7.6, z: 1.6, h: 3.9 },
  { kind: "spruce", x: -10.4, z: 3.4, h: 6.1 },
  { kind: "spruce", x: 1.6, z: -9.7, h: 5.6 },
  { kind: "spruce", x: -4.3, z: -10.2, h: 6.6 },
  { kind: "spruce", x: 4.1, z: -10.4, h: 3.1 },
  { kind: "spruce", x: -10.8, z: -9.9, h: 4.4 },
  { kind: "spruce", x: -6.9, z: -6.0, h: 2.4 },
  { kind: "pine", x: 8.9, z: 4.1, h: 4.3 },
  { kind: "pine", x: -6.4, z: 7.9, h: 3.6 },
  { kind: "dwarf", x: 9.9, z: 8.2, h: 0.9 },
  { kind: "dwarf", x: 10.6, z: -2.8, h: 0.8 },
  { kind: "dwarf", x: -9.8, z: 10.2, h: 0.8 },
  { kind: "dwarf", x: 2.6, z: 10.9, h: 0.7 },
  { kind: "dwarf", x: 5.2, z: -4.6, h: 0.6 },
].map((t) => ({ ...t, r: t.kind === "spruce" ? 0.36 * t.h + 0.12 : t.kind === "pine" ? 1.2 + 0.2 * t.h : 1.3 * t.h + 0.3 }));

export const ROCKS = [
  { x: 5.6, z: 2.6, r: 0.7 }, { x: 9.3, z: -9.6, r: 1.0 }, { x: -0.9, z: 7.3, r: 0.45 },
  { x: 10.3, z: 10.1, r: 0.9 }, { x: -11.2, z: 6.3, r: 0.8 }, { x: 6.0, z: -6.0, r: 0.55 },
  { x: 8.4, z: -5.9, r: 0.65 }, { x: -1.6, z: -10.9, r: 0.6 }, { x: 11.2, z: 5.4, r: 0.5 },
  { x: 3.1, z: -2.4, r: 0.35 }, { x: -5.2, z: 3.4, r: 0.3 },
];

// The trail of orange-tipped snow poles from where the walker starts to the porch steps.
export const TRAIL = [[3.9, 8.0], [1.3, 4.3], [-1.0, 2.2]];
export const START = { x: 5.4, z: 10.6, yaw: -0.52 };
// Wind-scoured patches where the snow lies thin and grass, heath and Christmas roses show through.
export const BARE = [
  { x: 6.9, z: 8.4, r: 1.6 }, { x: 2.2, z: 9.4, r: 1.2 }, { x: 9.6, z: 6.4, r: 1.5 }, { x: -8.8, z: 6.0, r: 1.6 },
  { x: 9.8, z: -4.5, r: 1.4 }, { x: -3.2, z: 8.6, r: 1.1 }, { x: 0.3, z: -10.9, r: 1.3 }, { x: -10.6, z: -1.2, r: 1.3 },
  { x: 2.0, z: 7.0, r: 1.2 }, { x: 5.9, z: 6.4, r: 1.3 },
];
export const BLOCKSITE = { x: COTTAGE.x + COTTAGE.w / 2 + 1.5, z: COTTAGE.z + COTTAGE.d / 2 + 1.4 }; // chopping block

// Named peaks standing out of the cloud sea, placed so the start view frames them beside the
// cottage. Four arêtes run down from each top at angle rot; the faces between them are steeper.
export const PEAKS = [
  { x: -2700, z: -1750, top: 480, rot: 0.3 },
  { x: 80, z: -4300, top: 360, rot: 0.9 },
  { x: 3300, z: -2300, top: 260, rot: 0.1 },
  { x: 2600, z: 3600, top: 320, rot: 0.6 },
  { x: -3700, z: 2400, top: 230, rot: 1.2 },
];
function peakAt(p, x, z) {
  const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
  if (d > 2600) return -2000;
  const a = Math.atan2(dz, dx) - p.rot, s = Math.sin(2 * a);
  // One face is steeper than the others, and the arêtes wander a little, so no two peaks match.
  const slope = (0.62 + 0.55 * s * s) * (1 + 0.28 * Math.sin(a + p.rot * 3)) + 0.12 * noise2(x / 400, z / 400, 92);
  // Gullies and ribs down the faces, deeper further from the top.
  const ribs = 60 * (ridged2(x / 300, z / 300, 3, 93) - 0.5) * Math.min(1, d / 250);
  return p.top - d * slope + 45 * (ridged2(x / 260, z / 260, 3, 91) - 0.5) * Math.min(1, d / 150) + ribs;
}

// Smooth maximum that blends only where a and b are within k of each other.
const smax = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + (h * h * k) / 4;
};

// The rounded-square rim of the summit plateau: positive outside it.
function rim(x, z) {
  const d = Math.pow(x ** 8 + z ** 8, 1 / 8);
  const a = Math.atan2(z, x);
  return d - (12.1 + 0.45 * noise2(Math.cos(a) * 1.7 + 4, Math.sin(a) * 1.7, 41));
}

function plateau(x, z) {
  const r2 = Math.min(x * x + z * z, 196);
  let h = -0.0026 * r2 + 0.55 * fbm2(x * 0.08, z * 0.08, 4, 3) + 0.045 * fbm2(x * 0.55, z * 0.55, 3, 9);
  for (const o of OUTCROPS) {
    const d = Math.hypot(x - o.x, z - o.z) / o.r;
    if (d < 1) {
      const b = 1 - d * d;
      h += o.a * b * b * (0.5 + 0.7 * ridged2(x * 0.8 + o.x, z * 0.8 - o.z, 3, 5));
    }
  }
  return h;
}

const PAD_Y = plateau(COTTAGE.x, COTTAGE.z + 0.4);
// 1 on the levelled pad under the cottage and porch, fading to 0 over 1.6 m.
function padWeight(x, z) {
  const dx = Math.max(Math.abs(x - COTTAGE.x) - (COTTAGE.w / 2 + 0.7), 0);
  const dz = Math.max(Math.abs(z - (COTTAGE.z + 0.7)) - (COTTAGE.d / 2 + 1.3), 0);
  return 1 - smoothstep(0, 1.6, Math.hypot(dx, dz));
}
export const padY = PAD_Y;

// Ground height (rock and earth, no snow) anywhere, out to the distant ranges.
export function groundAt(x, z) {
  let h = mix(plateau(x, z), PAD_Y, padWeight(x, z));
  const d = rim(x, z);
  if (d > 0) {
    const a = Math.atan2(z, x);
    // Three arêtes run down from the summit; the faces between them are steeper.
    let spur = 0;
    for (const s of [0.5, 2.6, -2.1]) {
      const da = Math.atan2(Math.sin(a - s), Math.cos(a - s));
      spur = Math.max(spur, Math.exp(-(da * da) / 0.05));
    }
    const drop = (0.15 * d * d) / (1 + 0.094 * d);
    h -= drop * (1 - 0.5 * spur);
    h += 14 * smoothstep(6, 80, d) * (ridged2(x / 46, z / 46, 4, 12) - 0.5);
    const r = Math.hypot(x, z);
    const range = -900 + 1250 * Math.pow(ridged2(x / 2100 + 3.1, z / 2100 - 1.7, 5, 77), 1.6) * smoothstep(700, 2000, r);
    h = smax(smax(h, -900 + 60 * fbm2(x / 700, z / 700, 3, 4), 60), range, 150);
    for (const p of PEAKS) h = Math.max(h, peakAt(p, x, z));
  }
  return h;
}

// Snow depth before anything disturbs it: wind drifts, a deep drift in the lee (east) of the cottage,
// shallow wells under the trees, and none inside the cottage's footprint.
export function snowAt(x, z) {
  let s = CAP + 0.14 * fbm2(x * 0.16 + 5, z * 0.16 - 2, 3, 21) + 0.04 * fbm2(x * 0.7, z * 0.7, 2, 13);
  // Sastrugi: ripples the westerly wind carves across the surface, about 1.6 m apart.
  const ph = (x * 0.92 + z * 0.38) * 3.9 + 2.5 * fbm2(x * 0.12, z * 0.12, 2, 33);
  s += 0.03 * Math.sin(ph) * (0.6 + 0.4 * fbm2(x * 0.3 + 9, z * 0.3, 2, 34));
  const lx = x - (COTTAGE.x + COTTAGE.w / 2 + 1.4), lz = z - COTTAGE.z;
  s += 0.38 * Math.exp(-(lx * lx) / 1.1 - (lz * lz) / 6);
  for (const t of TREES) {
    const d2 = ((x - t.x) ** 2 + (z - t.z) ** 2) / (t.r * t.r);
    if (d2 < 4) s -= (t.kind === "dwarf" ? 0.1 : 0.26) * Math.exp(-d2 * 2.2);
  }
  for (const p of [...BARE, ...ROCKS.map((k) => ({ x: k.x, z: k.z, r: k.r + 0.9 }))]) {
    const d2 = ((x - p.x) ** 2 + (z - p.z) ** 2) / (p.r * p.r);
    if (d2 < 6) s -= 0.34 * Math.exp(-d2) * (0.8 + 0.4 * fbm2(x * 1.3, z * 1.3, 2, 44));
  }
  // Wind scours the rim of the plateau down to a crust, so grass shows through there.
  s -= 0.3 * smoothstep(-3.5, -0.8, rim(x, z));
  if (Math.abs(x - COTTAGE.x) < COTTAGE.w / 2 && Math.abs(z - COTTAGE.z) < COTTAGE.d / 2) s = 0;
  // The porch and its steps are swept.
  const px = Math.abs(x - (COTTAGE.x - 0.075)), pz = z - (COTTAGE.z + COTTAGE.d / 2);
  if (px < 1.75 && pz > 0 && pz < 2.25) s = Math.min(s, 0.06 + 0.3 * smoothstep(1.2, 1.75, px));
  return Math.max(0, s);
}

// Things the walker cannot walk through: circles, and boxes given by their x and z ranges.
export const BLOCK = {
  circles: [
    ...TREES.map((t) => ({ x: t.x, z: t.z, r: t.kind === "dwarf" ? t.r * 0.8 : t.kind === "pine" ? 0.5 : Math.max(0.5, t.r * 0.45) })),
    ...ROCKS.map((r) => ({ x: r.x, z: r.z, r: r.r + 0.2 })),
    { x: SUMMIT.x, z: SUMMIT.z, r: 0.7 },
    { x: BLOCKSITE.x, z: BLOCKSITE.z, r: 0.45 },
  ],
  boxes: [
    // walls, porch and steps, woodpile
    { x0: COTTAGE.x - COTTAGE.w / 2 - 0.5, x1: COTTAGE.x + COTTAGE.w / 2 + 0.5, z0: COTTAGE.z - COTTAGE.d / 2 - 0.5, z1: COTTAGE.z + COTTAGE.d / 2 + 0.3 },
    { x0: COTTAGE.x - 2.2, x1: COTTAGE.x + 1.4, z0: COTTAGE.z + COTTAGE.d / 2, z1: COTTAGE.z + COTTAGE.d / 2 + 2.05 },
    { x0: COTTAGE.x + COTTAGE.w / 2, x1: COTTAGE.x + COTTAGE.w / 2 + 1.0, z0: COTTAGE.z - 1.9, z1: COTTAGE.z + 2.1 },
  ],
};

// Pushes a walker of radius rad at (x, z) out of everything it overlaps and back inside the rim.
export function collide(x, z, rad = 0.3) {
  for (const c of BLOCK.circles) {
    const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), m = c.r + rad;
    if (d < m && d > 1e-6) { x = c.x + (dx / d) * m; z = c.z + (dz / d) * m; }
  }
  for (const b of BLOCK.boxes) {
    const x0 = b.x0 - rad, x1 = b.x1 + rad, z0 = b.z0 - rad, z1 = b.z1 + rad;
    if (x > x0 && x < x1 && z > z0 && z < z1) {
      const push = [x - x0, x1 - x, z - z0, z1 - z];
      const k = push.indexOf(Math.min(...push));
      if (k === 0) x = x0; else if (k === 1) x = x1; else if (k === 2) z = z0; else z = z1;
    }
  }
  // Stay a metre inside the rim, and inside the simulated grid.
  for (let n = 0; n < 4 && rim(x, z) > -1.0; n++) { x *= 0.99; z *= 0.99; }
  const lim = HALF - 1.2;
  return [Math.max(-lim, Math.min(lim, x)), Math.max(-lim, Math.min(lim, z))];
}

// Fills the physics grid with ground and snow, presses a hare's track into it, and lets it settle.
// Returns the undisturbed snow depth per cell, which the renderer compares against to shade
// trodden snow.
export function seedSnowpack(phys) {
  for (let j = 0; j < GRID; j++)
    for (let i = 0; i < GRID; i++) {
      const x = (i - 127.5) * CELL, z = (j - 127.5) * CELL, k = j * GRID + i;
      phys.ground[k] = groundAt(x, z);
      phys.snow[k] = snowAt(x, z);
    }
  // Snow slides off the outcrops before anyone arrives.
  for (let pass = 0; pass < 80; pass++) phys.settle(1, 253, 0.3, TALUS, 0, CAP);
  const undisturbed = new Float32Array(phys.snow);
  // A mountain hare bounded across the plateau in the night: hind feet land side by side ahead of the front feet.
  const rnd = random(19);
  let x = 11.0, z = 4.6, a = 2.55;
  for (let g = 0; g < 18; g++) {
    a += (rnd() - 0.5) * 0.5 + 0.03;
    const fx = Math.cos(a), fz = Math.sin(a), sx = -fz, sz = fx;
    const print = (ox, oz, len, depth) =>
      phys.stamp(toGrid(x + ox), toGrid(z + oz), fx, fz, len, 0.55, depth, 0.2);
    print(fx * 0.32 + sx * 0.08, fz * 0.32 + sz * 0.08, 1.4, 0.07);
    print(fx * 0.32 - sx * 0.08, fz * 0.32 - sz * 0.08, 1.4, 0.07);
    print(fx * 0.05, fz * 0.05, 0.75, 0.05);
    print(-fx * 0.12 + sx * 0.02, -fz * 0.12 + sz * 0.02, 0.75, 0.05);
    x += fx * (1.0 + rnd() * 0.5);
    z += fz * (1.0 + rnd() * 0.5);
    [x, z] = collide(x, z, 0.4);
  }
  for (let pass = 0; pass < 2; pass++) phys.settle(1, 253, 0.25, TALUS, 0, CAP);
  return undisturbed;
}
