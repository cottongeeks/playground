// The CPU renderer, for machines without a usable GPU: it rasterizes the same scene in JavaScript into
// a small canvas the browser scales up. Vertices are lit once per time of day (sun, sky, a shadow map
// drawn from the sun, snow cover and the cottage's lamps), so each frame only transforms, fogs and fills
// them. Pixels take detail from the vgpu atlases at a mip level chosen per triangle, and foliage is cut
// out by the foliage atlas's alpha. The sky, sea of cloud, stars, aurora, snow and smoke are drawn per
// pixel or per point. draw() takes the same frame as the WebGL2 renderer and returns the same matrices.
import { FLAKES, GRID, PUFFS } from "./physics.js";
import { clamp, m4, smoothstep, v3 } from "./math.js";
import { STRIDE, buildFar } from "./meshes.js";

const NEAR = 0.05;
const SHADOW = 512;
const CLOUD_Y = -110;
const LUT_N = 4096, LUT_MAX = 16;

// Tone mapping as in the shaders (ACES fit, then gamma), as a table from radiance to an sRGB byte.
const LUT = new Uint8Array(LUT_N);
for (let i = 0; i < LUT_N; i++) {
  const c = (i / (LUT_N - 1)) * LUT_MAX, t = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  LUT[i] = Math.round(255 * Math.pow(clamp(t, 0, 1), 1 / 2.2));
}
const toByte = (x, k) => LUT[Math.min(LUT_N - 1, (x * k) | 0)];
const srgbToLinear = (c) => Math.pow(c / 255, 2.2);

// Each layer of an atlas as mip levels of detail: RGB is the texel over the layer's mean colour, times
// 128, and A is coverage. mean is the layer's linear albedo, which the vertex lighting uses.
function atlasLayers(img, count) {
  const S = 256, c = document.createElement("canvas");
  c.width = S; c.height = S * count;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const src = g.getImageData(0, 0, S, S * count).data;
  const layers = [];
  for (let l = 0; l < count; l++) {
    let base = new Float32Array(S * S * 4);
    const mean = [0, 0, 0];
    let wsum = 0;
    for (let k = 0; k < S * S; k++) {
      const o = (l * S * S + k) * 4, a = src[o + 3] / 255;
      for (let ch = 0; ch < 3; ch++) { base[k * 4 + ch] = src[o + ch]; mean[ch] += src[o + ch] * a; }
      base[k * 4 + 3] = src[o + 3];
      wsum += a;
    }
    for (let ch = 0; ch < 3; ch++) mean[ch] /= Math.max(wsum, 1);
    const mips = [];
    for (let size = S; size >= 8; size >>= 1) {
      const data = new Uint8Array(size * size * 4);
      for (let k = 0; k < size * size; k++) {
        for (let ch = 0; ch < 3; ch++) data[k * 4 + ch] = Math.min(255, (base[k * 4 + ch] / Math.max(mean[ch], 1)) * 128);
        data[k * 4 + 3] = base[k * 4 + 3];
      }
      mips.push({ size, mask: size - 1, data });
      if (size > 8) {
        const h = size >> 1, next = new Float32Array(h * h * 4);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < h; x++)
            for (let ch = 0; ch < 4; ch++) {
              const at = (yy, xx) => base[((y * 2 + yy) * size + x * 2 + xx) * 4 + ch];
              next[(y * h + x) * 4 + ch] = (at(0, 0) + at(0, 1) + at(1, 0) + at(1, 1)) / 4;
            }
        base = next;
      }
    }
    layers.push({ mips, mean: mean.map(srgbToLinear) });
  }
  return layers;
}

// Bins of triangles with their bounding boxes, so whole bins can be skipped when out of view.
function binTriangles(pos, idx, keyOf) {
  const lists = new Map();
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const key = keyOf((pos[a] + pos[b] + pos[c]) / 3, (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3, idx[t],
      Math.max(pos[a + 1], pos[b + 1], pos[c + 1]));
    if (key === null) continue;
    if (!lists.has(key)) lists.set(key, []);
    lists.get(key).push(t);
  }
  return [...lists.values()].map((tris) => {
    const out = new Uint32Array(tris.length * 3), min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
    tris.forEach((t, k) => {
      for (let j = 0; j < 3; j++) {
        const v = idx[t + j];
        out[k * 3 + j] = v;
        for (let d = 0; d < 3; d++) { min[d] = Math.min(min[d], pos[v * 3 + d]); max[d] = Math.max(max[d], pos[v * 3 + d]); }
      }
    });
    return { idx: out, min, max };
  });
}

// True when the box lies wholly outside one side of the view, or is too far for its kind of geometry.
function outside(vp, min, max) {
  let l = 0, r = 0, b = 0, t = 0, n = 0;
  for (let k = 0; k < 8; k++) {
    const x = k & 1 ? max[0] : min[0], y = k & 2 ? max[1] : min[1], z = k & 4 ? max[2] : min[2];
    const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12], cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
    const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
    if (cx < -cw) l++; if (cx > cw) r++; if (cy < -cw) b++; if (cy > cw) t++; if (cw < NEAR) n++;
  }
  return l === 8 || r === 8 || b === 8 || t === 8 || n === 8;
}

// Value noise that wraps every `size` texels, summed over four octaves, in [0, 1]. Clouds, aurora and
// snow cover sample it instead of evaluating noise per pixel.
function periodicNoise(size, seed) {
  const out = new Float32Array(size * size);
  let amp = 0.5, norm = 0;
  for (let cells = 8; cells <= 64; cells *= 2) {
    const lat = new Float32Array(cells * cells);
    for (let k = 0; k < lat.length; k++) lat[k] = (Math.sin(k * 12.9898 + seed * 78.233 + cells) * 43758.5453) % 1;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cells, fy = (y / size) * cells, ix = Math.floor(fx), iy = Math.floor(fy);
        const tx = fx - ix, ty = fy - iy, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
        const at = (i, j) => Math.abs(lat[((j % cells) * cells) + (i % cells)]);
        const v = (at(ix, iy) * (1 - sx) + at(ix + 1, iy) * sx) * (1 - sy) + (at(ix, iy + 1) * (1 - sx) + at(ix + 1, iy + 1) * sx) * sy;
        out[y * size + x] += v * amp;
      }
    norm += amp;
    amp *= 0.5;
  }
  for (let k = 0; k < out.length; k++) out[k] /= norm;
  return out;
}
const NOISE_N = 256;
function sampleNoise(tab, x, y) {
  const fx = x * NOISE_N, fy = y * NOISE_N, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
  const m = NOISE_N - 1, i0 = ix & m, i1 = (ix + 1) & m, j0 = (iy & m) * NOISE_N, j1 = ((iy + 1) & m) * NOISE_N;
  return (tab[j0 + i0] * (1 - tx) + tab[j0 + i1] * tx) * (1 - ty) + (tab[j1 + i0] * (1 - tx) + tab[j1 + i1] * tx) * ty;
}

export function createCpuRenderer(canvas, scene) {
  const g2 = canvas.getContext("2d", { alpha: false });
  if (!g2) throw new Error("This page needs a 2D canvas.");
  const albedo = atlasLayers(scene.atlasColor, 8), foliage = atlasLayers(scene.atlasFoliage, 5);
  const texOf = (layer) => (layer < 8 ? albedo[layer] : layer >= 12 && layer < 17 ? foliage[layer - 12] : null);
  const noise = periodicNoise(NOISE_N, 7);
  const phys = scene.phys;

  // ---- meshes: pos and uv per vertex, the layer of each vertex, and the lit colour ----
  function mesh(n, idx) {
    return { n, idx, pos: new Float32Array(n * 3), uv: new Float32Array(n * 2), layer: new Uint8Array(n), lit: new Float32Array(n * 3), cache: new Float32Array(n * 12), stamp: new Int32Array(n).fill(-1) };
  }
  const SV = scene.statics.vertices;
  const statics = mesh(SV.length / STRIDE, scene.statics.indices);
  const nrm = new Float32Array(statics.n * 3), tint = new Float32Array(statics.n * 3), info = new Float32Array(statics.n * 4), cover = new Float32Array(statics.n);
  for (let v = 0; v < statics.n; v++) {
    const o = v * STRIDE;
    statics.pos.set(SV.subarray(o, o + 3), v * 3);
    nrm.set(SV.subarray(o + 3, o + 6), v * 3);
    statics.uv.set(SV.subarray(o + 6, o + 8), v * 2);
    tint.set(SV.subarray(o + 8, o + 11), v * 3);
    info.set(SV.subarray(o + 11, o + 15), v * 4);
    statics.layer[v] = SV[o + 11];
    // Snow lies on upward faces, in clumps.
    const ny = SV[o + 4], up = SV[o + 11] >= 12 ? Math.abs(ny) * 0.8 : ny;
    const clump = sampleNoise(noise, SV[o] * 0.13 + SV[o + 1] * 0.05, SV[o + 2] * 0.13) - 0.5;
    cover[v] = SV[o + 12] * smoothstep(0.5, 0.78, up + clump * 0.9);
  }
  // Bins of 2.5 m; grass gets its own bins so it can be left out past a few metres.
  statics.bins = binTriangles(statics.pos, statics.idx, (x, y, z, v) => `${Math.floor(x / 2.5)},${Math.floor(z / 2.5)},${statics.layer[v] === 13 ? 1 : 0}`);
  for (const b of statics.bins) b.grass = statics.layer[b.idx[0]] === 13;

  // The snowpack at every other cell; each vertex takes the lowest of its 2 x 2 cells, so prints show.
  const GN = 129, gi = (k) => Math.min(k * 2, GRID - 1);
  const gIdx = [];
  for (let j = 0; j < GN - 1; j++)
    for (let i = 0; i < GN - 1; i++) { const a = j * GN + i; gIdx.push(a, a + GN, a + 1, a + 1, a + GN, a + GN + 1); }
  const grid = mesh(GN * GN, new Uint32Array(gIdx));
  const gShadow = new Float32Array(GN * GN), gSnow = new Float32Array(GN * GN), gTrod = new Float32Array(GN * GN);
  const updateGrid = () => {
    const G = phys.ground, S = phys.snow;
    for (let j = 0; j < GN; j++)
      for (let i = 0; i < GN; i++) {
        let h = 1e9, trod = 0;
        for (let dj = 0; dj < 2; dj++)
          for (let di = 0; di < 2; di++) {
            const k = Math.min(gi(j) + dj, GRID - 1) * GRID + Math.min(gi(i) + di, GRID - 1);
            h = Math.min(h, G[k] + S[k]);
            trod = Math.max(trod, scene.undisturbed[k] - S[k]);
          }
        const v = j * GN + i, k = gi(j) * GRID + gi(i), x = (gi(i) - 127.5) * 0.1, z = (gi(j) - 127.5) * 0.1;
        grid.pos[v * 3] = x; grid.pos[v * 3 + 1] = h; grid.pos[v * 3 + 2] = z;
        grid.uv[v * 2] = x / 2.5; grid.uv[v * 2 + 1] = z / 2.5;
        gSnow[v] = S[k]; gTrod[v] = trod;
      }
  };
  updateGrid();
  grid.bins = binTriangles(grid.pos, grid.idx, (x, y, z) => `${Math.floor(x / 3)},${Math.floor(z / 3)}`);
  for (const b of grid.bins) { b.min[1] -= 1.5; b.max[1] += 1.5; }

  // The far mountain, coarser than the GPU's. Whatever lies under the sea of cloud is left out.
  const farM = buildFar({ growth: 1.075, lines: 88, around: [-300, -150, -60, -20, 0, 20, 60, 150, 300] });
  const far = mesh(farM.vertices.length / 6, farM.indices);
  const farN = new Float32Array(far.n * 3);
  for (let v = 0; v < far.n; v++) { far.pos.set(farM.vertices.subarray(v * 6, v * 6 + 3), v * 3); farN.set(farM.vertices.subarray(v * 6 + 3, v * 6 + 6), v * 3); far.layer[v] = 255; }
  far.bins = binTriangles(far.pos, far.idx, (x, y, z, v, top) => {
    if (top < CLOUD_Y) return null;
    const r = Math.hypot(x, z);
    return r < 30 ? `n${Math.floor(x / 6)},${Math.floor(z / 6)}` : `${Math.floor(Math.atan2(z, x) * 8)},${Math.floor(Math.log2(r) * 2)}`;
  });

  // ---- light: the sun's shadow map, then every static vertex ----
  const shadowDepth = new Float32Array(SHADOW * SHADOW);
  let shadowVP = m4.identity(), shadowKey = "", lightKey = "", lastLight = -1e9;
  function shadowAt(x, y, z) {
    const vp = shadowVP;
    const sx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12], sy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13], sz = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
    const px = (sx * 0.5 + 0.5) * SHADOW - 0.5, py = (sy * 0.5 + 0.5) * SHADOW - 0.5;
    if (px < 0 || py < 0 || px >= SHADOW - 1 || py >= SHADOW - 1) return 1;
    const ix = px | 0, iy = py | 0, z0 = sz - 0.004;
    let lit = 0;
    for (let k = 0; k < 4; k++) lit += shadowDepth[(iy + (k >> 1)) * SHADOW + ix + (k & 1)] >= z0 ? 0.25 : 0;
    return lit;
  }
  function drawShadowMap(L) {
    const c = [-1, 0, -2];
    shadowVP = m4.multiply(m4.ortho(-19, 19, -19, 19, 1, 130), m4.lookAt(v3.add(c, v3.scale(L, 60)), c, Math.abs(L[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0]));
    shadowDepth.fill(1e9);
    const vp = shadowVP, T = new Float32Array(15);
    for (const m of [statics, grid]) {
      const P = m.pos, U = m.uv, idx = m.idx;
      for (let t = 0; t < idx.length; t += 3) {
        const layer = m === statics ? statics.layer[idx[t]] : 0, tex = layer >= 12 ? texOf(layer).mips[2] : null;
        for (let j = 0; j < 3; j++) {
          const v = idx[t + j], x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
          T[j * 5] = ((vp[0] * x + vp[4] * y + vp[8] * z + vp[12]) * 0.5 + 0.5) * SHADOW;
          T[j * 5 + 1] = ((vp[1] * x + vp[5] * y + vp[9] * z + vp[13]) * 0.5 + 0.5) * SHADOW;
          T[j * 5 + 2] = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
          T[j * 5 + 3] = U[v * 2]; T[j * 5 + 4] = U[v * 2 + 1];
        }
        rasterDepth(T, tex);
      }
    }
  }
  function rasterDepth(T, tex) {
    const x0 = T[0], y0 = T[1], x1 = T[5], y1 = T[6], x2 = T[10], y2 = T[11];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (area > -1e-9 && area < 1e-9) return;
    const minx = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxx = Math.min(SHADOW - 1, Math.ceil(Math.max(x0, x1, x2)));
    const miny = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxy = Math.min(SHADOW - 1, Math.ceil(Math.max(y0, y1, y2)));
    const inv = 1 / area;
    for (let y = miny; y <= maxy; y++) {
      const py = y + 0.5;
      for (let x = minx; x <= maxx; x++) {
        const px = x + 0.5;
        const l0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv, l1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv, l2 = 1 - l0 - l1;
        if (l0 < 0 || l1 < 0 || l2 < 0) continue;
        const z = l0 * T[2] + l1 * T[7] + l2 * T[12], i = y * SHADOW + x;
        if (z >= shadowDepth[i]) continue;
        if (tex) {
          const u = l0 * T[3] + l1 * T[8] + l2 * T[13], v = l0 * T[4] + l1 * T[9] + l2 * T[14];
          if (tex.data[((((v * tex.size) | 0) & tex.mask) * tex.size + (((u * tex.size) | 0) & tex.mask)) * 4 + 3] < 128) continue;
        }
        shadowDepth[i] = z;
      }
    }
  }

  // Linear radiance of each vertex of the static scene and the far mountain under light L.
  function relight(Lt) {
    const L = Lt.sunDir, mid = v3.mix(Lt.horizon, Lt.zenith, 0.6);
    const amb = (ny) => { const t = ny * 0.5 + 0.5; for (let c = 0; c < 3; c++) ambOut[c] = Lt.bounce[c] + (mid[c] - Lt.bounce[c]) * t; return ambOut; };
    const ambOut = [0, 0, 0];
    const sunKey = L.map((x) => x.toFixed(3)).join();
    if (sunKey !== shadowKey) { drawShadowMap(L); shadowKey = sunKey; }
    const lamp = scene.lamps.pos, ldir = scene.lamps.dir;
    const snowA = albedo[0].mean;
    for (let v = 0; v < statics.n; v++) {
      const o3 = v * 3, x = statics.pos[o3], y = statics.pos[o3 + 1], z = statics.pos[o3 + 2];
      const nx = nrm[o3], ny = nrm[o3 + 1], nz = nrm[o3 + 2], layer = statics.layer[v];
      const leaf = layer >= 12, d = nx * L[0] + ny * L[1] + nz * L[2];
      const sh = shadowAt(x + nx * 0.08, y + ny * 0.08, z + nz * 0.08);
      const ndl = leaf ? Math.abs(d) * 0.85 : Math.max(d, 0);
      const t = texOf(layer);
      let ar, ag, ab;
      if (t) { ar = t.mean[0]; ag = t.mean[1]; ab = t.mean[2]; }
      else if (layer === 8) { ar = 0.33; ag = 0.2; ab = 0.1; }
      else if (layer === 9) { ar = ag = ab = 0.02; }
      else if (layer === 11) { ar = 0.4; ag = 0.55; ab = 0.75; }
      else { ar = ag = ab = 1; }
      ar *= tint[o3]; ag *= tint[o3 + 1]; ab *= tint[o3 + 2];
      const A = amb(leaf ? Math.abs(ny) : ny);
      // The cottage's windows and lantern.
      let lr = 0;
      for (let k = 0; k < 5; k++) {
        const dx = lamp[k * 4] - x, dy = lamp[k * 4 + 1] - y, dz = lamp[k * 4 + 2] - z, l2 = dx * dx + dy * dy + dz * dz, il = 1 / Math.sqrt(l2);
        const face = lamp[k * 4 + 3] > 0.5 ? clamp(-(dx * ldir[k * 3] + dy * ldir[k * 3 + 1] + dz * ldir[k * 3 + 2]) * il * 1.6 + 0.05, 0, 1) : 1;
        lr += (Math.max((nx * dx + ny * dy + nz * dz) * il, 0) * 0.85 + 0.15) * face / (0.25 + l2);
      }
      lr *= Lt.glow;
      const glow = info[v * 4 + 3];
      for (let c = 0; c < 3; c++) {
        const al = c === 0 ? ar : c === 1 ? ag : ab;
        let col = al * (Lt.sunCol[c] * ndl * sh + A[c]) + al * Lt.lampCol[c] * lr;
        const cv = cover[v];
        if (cv > 0) col = col * (1 - cv) + snowA[c] * (Lt.sunCol[c] * clamp((ny * L[1] + 0.25) / 1.25, 0, 1) * sh + A[c] * 1.05 + Lt.lampCol[c] * lr) * cv;
        if (layer === 9) col += [1, 0.5, 0.18][c] * Lt.glow * 1.4 + mid[c] * 0.15;
        if (layer === 10 && glow > 0) col += tint[o3 + c] * glow * Lt.glow * 4;
        statics.lit[o3 + c] = col;
      }
    }
    // The far mountain: the mesh is too coarse for crags, so noise breaks up its snow line instead, and
    // the rock takes the shader's strata.
    const rockA = albedo[5].mean;
    for (let v = 0; v < far.n; v++) {
      const o3 = v * 3, x = far.pos[o3], y = far.pos[o3 + 1], z = far.pos[o3 + 2], ny = farN[o3 + 1];
      const d = Math.max(farN[o3] * L[0] + ny * L[1] + farN[o3 + 2] * L[2], 0);
      const n = sampleNoise(noise, x / 610, z / 610), crag = sampleNoise(noise, x / 47 + 0.3, z / 47 + 0.7) - 0.5;
      const snow = smoothstep(0.74, 0.86, ny + (n - 0.5) * 0.45 + crag * 0.6);
      const strata = 0.5 + 0.5 * Math.sin(y * 0.11 + n * 7) * Math.sin(y * 0.043 + 1.3);
      const rock = (0.4 + 0.38 * n) * (0.82 + 0.3 * strata) * (0.75 + crag * 0.6);
      const sh = Math.abs(x) < 19 && Math.abs(z) < 19 ? shadowAt(x, y, z) : 1, A = amb(ny);
      for (let c = 0; c < 3; c++) {
        const al = rockA[c] * rock * [0.95, 0.92, 0.9][c] * (1 - snow) + snowA[c] * snow;
        far.lit[o3 + c] = al * (Lt.sunCol[c] * d * sh + A[c]);
      }
    }
    for (let v = 0; v < GN * GN; v++) gShadow[v] = shadowAt(grid.pos[v * 3], grid.pos[v * 3 + 1] + 0.05, grid.pos[v * 3 + 2]);
  }

  // The snowpack's light changes as it is trodden, so it is lit every frame.
  function lightGrid(Lt) {
    const L = Lt.sunDir, mid = v3.mix(Lt.horizon, Lt.zenith, 0.6), snowA = albedo[0].mean, rockA = albedo[5].mean;
    const P = grid.pos;
    for (let j = 0; j < GN; j++)
      for (let i = 0; i < GN; i++) {
        const v = j * GN + i;
        const hx = P[(j * GN + Math.min(i + 1, GN - 1)) * 3 + 1] - P[(j * GN + Math.max(i - 1, 0)) * 3 + 1];
        const hz = P[(Math.min(j + 1, GN - 1) * GN + i) * 3 + 1] - P[(Math.max(j - 1, 0) * GN + i) * 3 + 1];
        let nx = -hx, ny = 0.4, nz = -hz;
        const il = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
        nx *= il; ny *= il; nz *= il;
        const snow = gSnow[v], trod = smoothstep(0.012, 0.07, gTrod[v]);
        const bare = 1 - smoothstep(0.015, 0.09, snow);
        const wrap = clamp(((nx * L[0] + ny * L[1] + nz * L[2]) + 0.25) / 1.25, 0, 1) * gShadow[v];
        const t = ny * 0.5 + 0.5;
        for (let c = 0; c < 3; c++) {
          const A = Lt.bounce[c] + (mid[c] - Lt.bounce[c]) * t;
          const sa = snowA[c] * (1 - trod * (c === 2 ? 0.05 : 0.18));
          const ga = c === 0 ? 0.16 : c === 1 ? 0.12 : 0.07;
          const al = sa * (1 - bare) + (ga * 0.7 + rockA[c] * 0.3) * bare;
          grid.lit[v * 3 + c] = al * (Lt.sunCol[c] * wrap + A * 1.05);
        }
      }
  }

  // ---- frame ----
  let W = 0, H = 0, scale = 0.32, fixed = false, image = null, color = null, depth = null, frameId = 0;
  function resize() {
    const w = Math.max(64, Math.round(canvas.clientWidth * scale)), h = Math.max(36, Math.round(canvas.clientHeight * scale));
    if (w === W && h === H) return;
    canvas.width = W = w; canvas.height = H = h;
    image = g2.createImageData(W, H);
    color = new Uint32Array(image.data.buffer);
    depth = new Float32Array(W * H);
  }

  let VP = null, eye = [0, 0, 0], fogDen = 0, expo = 1, fogCol = [0, 0, 0], frameLight = null;
  // Transforms, fogs and tone maps vertex v of mesh m once per frame. cache: clip x, y, w, colour bytes, u, v,
  // and when in front of the near plane the screen x, y and 1 / w.
  function vertex(m, v) {
    if (m.stamp[v] === frameId) return;
    m.stamp[v] = frameId;
    const p = m.pos, o3 = v * 3, x = p[o3], y = p[o3 + 1], z = p[o3 + 2], C = m.cache, o = v * 12;
    const cx = VP[0] * x + VP[4] * y + VP[8] * z + VP[12], cy = VP[1] * x + VP[5] * y + VP[9] * z + VP[13], cw = VP[3] * x + VP[7] * y + VP[11] * z + VP[15];
    C[o] = cx; C[o + 1] = cy; C[o + 2] = cw;
    const dx = x - eye[0], dy = y - eye[1], dz = z - eye[2], dist = Math.sqrt(dx * dx + dy * dy + dz * dz), k = dist * fogDen;
    let f = 1 - Math.exp(-0.25 * k - k * k);
    if (m === far) f = Math.max(f, clamp((CLOUD_Y + 25 - y) / 25, 0, 1));
    const lit = m.lit;
    if (f > 0.003) {
      // The fog takes the sky's colour just above the horizon in the direction of the vertex.
      const fy = Math.max(dy / dist, 0) * 0.4 + 0.01, il = 1 / Math.hypot(dx / dist, fy, dz / dist);
      skyRad(frameLight, (dx / dist) * il, fy * il, (dz / dist) * il, fogCol);
      C[o + 3] = toByte(lit[o3] * (1 - f) + fogCol[0] * f, expo);
      C[o + 4] = toByte(lit[o3 + 1] * (1 - f) + fogCol[1] * f, expo);
      C[o + 5] = toByte(lit[o3 + 2] * (1 - f) + fogCol[2] * f, expo);
    } else {
      C[o + 3] = toByte(lit[o3], expo); C[o + 4] = toByte(lit[o3 + 1], expo); C[o + 5] = toByte(lit[o3 + 2], expo);
    }
    C[o + 6] = m.uv[v * 2]; C[o + 7] = m.uv[v * 2 + 1];
    if (cw > NEAR) {
      const iw = 1 / cw;
      C[o + 8] = (cx * iw * 0.5 + 0.5) * W; C[o + 9] = (0.5 - cy * iw * 0.5) * H; C[o + 10] = iw;
    }
  }

  // T holds three screen vertices of 8 values: x, y, 1 / w, then r, g, b, u, v each times 1 / w.
  const T = new Float32Array(24), poly = new Float32Array(4 * 8), clipped = new Float32Array(4 * 8);
  function putScreen(dst, j, cx, cy, cw, r, g, b, u, v) {
    const iw = 1 / cw, o = j * 8;
    dst[o] = (cx * iw * 0.5 + 0.5) * W; dst[o + 1] = (0.5 - cy * iw * 0.5) * H; dst[o + 2] = iw;
    dst[o + 3] = r * iw; dst[o + 4] = g * iw; dst[o + 5] = b * iw; dst[o + 6] = u * iw; dst[o + 7] = v * iw;
  }
  function triangle(m, a, b, c, tex, alpha) {
    const C = m.cache, oa = a * 12, ob = b * 12, oc = c * 12;
    const wa = C[oa + 2], wb = C[ob + 2], wc = C[oc + 2];
    if (wa > NEAR && wb > NEAR && wc > NEAR) {
      const xa = C[oa + 8], xb = C[ob + 8], xc = C[oc + 8], ya = C[oa + 9], yb = C[ob + 9], yc = C[oc + 9];
      if ((xa < 0 && xb < 0 && xc < 0) || (xa > W && xb > W && xc > W) || (ya < 0 && yb < 0 && yc < 0) || (ya > H && yb > H && yc > H)) return;
      let j = 0;
      for (const o of [oa, ob, oc]) {
        const iw = C[o + 10];
        T[j] = C[o + 8]; T[j + 1] = C[o + 9]; T[j + 2] = iw;
        T[j + 3] = C[o + 3] * iw; T[j + 4] = C[o + 4] * iw; T[j + 5] = C[o + 5] * iw; T[j + 6] = C[o + 6] * iw; T[j + 7] = C[o + 7] * iw;
        j += 8;
      }
      raster(T, tex, alpha);
      return;
    }
    if (wa <= NEAR && wb <= NEAR && wc <= NEAR) return;
    // Clip against the near plane (w = NEAR) in clip space, then fan the 3 or 4 corners left.
    let n = 0;
    const src = [oa, ob, oc];
    for (let k = 0; k < 3; k++) {
      const p = src[k], q = src[(k + 1) % 3], wp = C[p + 2], wq = C[q + 2];
      if (wp > NEAR) { for (let d = 0; d < 8; d++) poly[n * 8 + d] = C[p + d]; n++; }
      if ((wp > NEAR) !== (wq > NEAR)) {
        const t = (NEAR - wp) / (wq - wp);
        for (let d = 0; d < 8; d++) poly[n * 8 + d] = C[p + d] + (C[q + d] - C[p + d]) * t;
        n++;
      }
    }
    for (let k = 0; k < n; k++) { const o = k * 8; putScreen(clipped, k, poly[o], poly[o + 1], poly[o + 2], poly[o + 3], poly[o + 4], poly[o + 5], poly[o + 6], poly[o + 7]); }
    for (let k = 1; k + 1 < n; k++) {
      T.set(clipped.subarray(0, 8), 0); T.set(clipped.subarray(k * 8, k * 8 + 8), 8); T.set(clipped.subarray((k + 1) * 8, (k + 2) * 8), 16);
      raster(T, tex, alpha);
    }
  }

  // Fills a triangle with perspective-correct colour and uv, depth tested on 1 / w (larger is nearer).
  // tex: { layers mips } picks a mip level from the triangle's texel density; alpha cuts out below half.
  function raster(T, tex, alpha) {
    const x0 = T[0], y0 = T[1], x1 = T[8], y1 = T[9], x2 = T[16], y2 = T[17];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (area > -1e-6 && area < 1e-6) return;
    const minx = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - 0.5)), maxx = Math.min(W - 1, Math.floor(Math.max(x0, x1, x2) - 0.5));
    const miny = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - 0.5)), maxy = Math.min(H - 1, Math.floor(Math.max(y0, y1, y2) - 0.5));
    if (minx > maxx || miny > maxy) return;
    let mip = null;
    if (tex) {
      // Texel area over pixel area; u, v are stored times 1 / w, so undo that per corner first.
      const u0 = T[6] / T[2], v0 = T[7] / T[2], u1 = T[14] / T[10], v1 = T[15] / T[10], u2 = T[22] / T[18], v2 = T[23] / T[18];
      const ta = Math.abs((u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0)) * 65536;
      const lod = 0.5 * Math.log2(Math.max(ta / Math.abs(area), 1));
      mip = tex.mips[Math.min(tex.mips.length - 1, Math.round(lod))];
    }
    const inv = 1 / area;
    const a0 = (y1 - y2) * inv, a1 = (y2 - y0) * inv;
    const D = depth, Cl = color;
    const sx = minx + 0.5;
    for (let y = miny; y <= maxy; y++) {
      const py = y + 0.5;
      let l0 = ((x1 - sx) * (y2 - py) - (x2 - sx) * (y1 - py)) * inv;
      let l1 = ((x2 - sx) * (y0 - py) - (x0 - sx) * (y2 - py)) * inv;
      let i = y * W + minx;
      for (let x = minx; x <= maxx; x++, i++, l0 += a0, l1 += a1) {
        const l2 = 1 - l0 - l1;
        if (l0 < 0 || l1 < 0 || l2 < 0) continue;
        const iw = l0 * T[2] + l1 * T[10] + l2 * T[18];
        if (iw <= D[i]) continue;
        const pw = 1 / iw;
        let r = (l0 * T[3] + l1 * T[11] + l2 * T[19]) * pw, g = (l0 * T[4] + l1 * T[12] + l2 * T[20]) * pw, b = (l0 * T[5] + l1 * T[13] + l2 * T[21]) * pw;
        if (mip) {
          const u = (l0 * T[6] + l1 * T[14] + l2 * T[22]) * pw, v = (l0 * T[7] + l1 * T[15] + l2 * T[23]) * pw;
          const ti = (((((v * mip.size) | 0) & mip.mask) * mip.size) + (((u * mip.size) | 0) & mip.mask)) * 4, d = mip.data;
          if (alpha && d[ti + 3] < 128) continue;
          r = (r * d[ti]) >> 7; g = (g * d[ti + 1]) >> 7; b = (b * d[ti + 2]) >> 7;
        }
        D[i] = iw;
        Cl[i] = 0xff000000 | (Math.min(b, 255) << 16) | (Math.min(g, 255) << 8) | Math.min(r, 255);
      }
    }
  }

  function drawMesh(m, near) {
    for (const bin of m.bins) {
      if (outside(VP, bin.min, bin.max)) continue;
      if (bin.grass) {
        const cx = (bin.min[0] + bin.max[0]) / 2 - eye[0], cz = (bin.min[2] + bin.max[2]) / 2 - eye[2];
        if (cx * cx + cz * cz > near * near) continue;
      }
      const idx = bin.idx;
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t], b = idx[t + 1], c = idx[t + 2];
        vertex(m, a); vertex(m, b); vertex(m, c);
        const layer = m.layer[a], tex = m === statics ? texOf(layer) : m === grid ? albedo[0] : null;
        triangle(m, a, b, c, tex, m === statics && layer >= 12);
      }
    }
  }

  // ---- sky ----
  // Linear radiance of the sky in direction d, as skyColor() in the shaders.
  function skyRad(Lt, dx, dy, dz, out) {
    const t = Math.pow(Math.max(dy, 0), 0.55), L = Lt.sunDir, Z = Lt.zenith, Hz = Lt.horizon, C = Lt.sunCol;
    const s = Math.max(dx * L[0] + dy * L[1] + dz * L[2], 0), s2 = s * s, s4 = s2 * s2, s16 = s4 * s4 * s4 * s4;
    const sun = (0.035 * s4 * s + 0.1 * s16 * s16 * s16) * (1 - Lt.night * 0.85);
    out[0] = Hz[0] + (Z[0] - Hz[0]) * t + C[0] * sun;
    out[1] = Hz[1] + (Z[1] - Hz[1]) * t + C[1] * sun;
    out[2] = Hz[2] + (Z[2] - Hz[2]) * t + C[2] * sun;
    return s;
  }
  const BAND = v3.norm([0.4, 0.55, -0.73]);
  // Each sky pixel: gradient and sun by day with thin cirrus; the moon, the Milky Way and the aurora by night.
  function skyPixel(Lt, time, dx, dy, dz, out) {
    const sd = skyRad(Lt, dx, dy, dz, out), night = Lt.night;
    if (sd > 0.99975 && night < 1) { const k = smoothstep(0.99975, 0.9999, sd) * 30 * (1 - night); for (let c = 0; c < 3; c++) out[c] += Lt.sunCol[c] * k; }
    if (dy > 0 && night < 1) {
      const px = dx / (dy + 0.12), pz = dz / (dy + 0.12);
      const ci = smoothstep(0.55, 0.85, sampleNoise(noise, px * 0.11 + time * 0.002, pz * 0.11) * 0.7 + sampleNoise(noise, px * 0.37, pz * 0.37) * 0.3);
      const k = ci * 0.5 * (1 - night) * smoothstep(0, 0.2, dy);
      for (let c = 0; c < 3; c++) out[c] += (Lt.sunCol[c] * 0.18 + Lt.horizon[c] * 0.8 - out[c]) * k;
    }
    if (night > 0) {
      const up = smoothstep(-0.02, 0.2, dy);
      if (sd > 0.99965) { const md = smoothstep(0.99965, 0.9998, sd) * (2.2 + sampleNoise(noise, dx * 4, dz * 4)) * night; out[0] += 0.85 * md; out[1] += 0.9 * md; out[2] += md; }
      if (sd > 0.95) { const halo = Math.pow(sd, 300) * 0.4 * night; out[0] += 0.25 * halo; out[1] += 0.3 * halo; out[2] += 0.45 * halo; }
      const bd = (dx * BAND[0] + dy * BAND[1] + dz * BAND[2]) * 3.2, band = Math.exp(-bd * bd) * (0.4 + sampleNoise(noise, dx * 0.3 + dy * 0.1, dz * 0.3)) * up * night * 0.5;
      out[0] += 0.05 * band; out[1] += 0.055 * band; out[2] += 0.075 * band;
      if (dy > 0.01) {
        // Folded curtains across the northern sky, sampled at five heights so each fold streaks upward.
        let ar = 0, ag = 0, ab = 0;
        for (let k = 0; k < 5; k++) {
          const fk = (k + 0.5) / 5, hgt = 1 + fk * 0.8, ppx = (dx / dy) * hgt, ppz = (dz / dy) * hgt;
          const fold = sampleNoise(noise, (ppx * 0.35 + time * 0.03) / 8, 0.1) * 2.4 + sampleNoise(noise, (ppx * 1.1 - time * 0.05) / 8, 0.4) * 0.6;
          const line = Math.abs(ppz + 2.6 + fold), rays = sampleNoise(noise, (ppx * 9 + fold * 3) / 8, time * 0.03) * 0.85 + 0.3;
          const curtain = Math.exp(-line * line * 2) * rays * rays * 1.3 * (1 - fk * 0.75), q = fk * fk;
          ar += curtain * (0.15 + 0.45 * q); ag += curtain * (1 - 0.8 * q); ab += curtain * (0.5 + 0.4 * q);
        }
        const k = 0.03 * smoothstep(0.01, 0.12, dy) * night * 1.6;
        out[0] += ar * k; out[1] += ag * k; out[2] += ab * k;
      }
    }
  }

  // Stars as points, so they stay sharp at any resolution: direction, brightness and twinkle phase.
  const STARS = 1400, stars = new Float32Array(STARS * 5);
  for (let n = 0, seed = 11; n < STARS; n++) {
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const y = rnd() * 1.02 - 0.02, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - y * y);
    stars.set([Math.cos(a) * r, y, Math.sin(a) * r, 0.3 + 2.2 * rnd() ** 3, rnd() * 80], n * 5);
  }

  // ---- blending into the frame, in output colour as the GPU blends ----
  function blendPx(i, r, g, b, a) {
    const c = color[i], k = 1 - a;
    color[i] = 0xff000000 | (Math.min(255, (((c >> 16) & 255) * k + b * a) | 0) << 16) | (Math.min(255, (((c >> 8) & 255) * k + g * a) | 0) << 8) | Math.min(255, ((c & 255) * k + r * a) | 0);
  }
  function addPx(i, r, g, b) {
    const c = color[i];
    color[i] = 0xff000000 | (Math.min(255, ((c >> 16) & 255) + b) << 16) | (Math.min(255, ((c >> 8) & 255) + g) << 8) | Math.min(255, (c & 255) + r);
  }
  // Projects a world point: screen x, y and view depth into P, or false when behind the eye.
  const P = new Float32Array(3);
  function project(x, y, z) {
    const cw = VP[3] * x + VP[7] * y + VP[11] * z + VP[15];
    if (cw < NEAR) return false;
    P[0] = ((VP[0] * x + VP[4] * y + VP[8] * z + VP[12]) / cw * 0.5 + 0.5) * W;
    P[1] = (0.5 - (VP[1] * x + VP[5] * y + VP[9] * z + VP[13]) / cw * 0.5) * H;
    P[2] = cw;
    return P[0] > -40 && P[0] < W + 40 && P[1] > -40 && P[1] < H + 40;
  }
  // A round sprite of radius rad pixels behind nothing nearer; shade(r2, u, v) returns alpha and sets rgb.
  const rgb = [0, 0, 0];
  function disc(cx, cy, rad, depthW, shade, additive) {
    const iw = 1 / depthW, x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(W - 1, Math.ceil(cx + rad));
    const y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(H - 1, Math.ceil(cy + rad)), ir = 1 / rad;
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const u = (x + 0.5 - cx) * ir, v = (cy - y - 0.5) * ir, r2 = u * u + v * v, i = y * W + x;
        if (r2 > 1 || depth[i] > iw) continue;
        const a = shade(r2, u, v);
        if (a <= 0.002) continue;
        if (additive) addPx(i, rgb[0] * a, rgb[1] * a, rgb[2] * a); else blendPx(i, rgb[0], rgb[1], rgb[2], a);
      }
  }
  // Snowflakes and spray: a soft dot at least about a pixel across, dimmed rather than shrunk.
  function speck(x, y, z, size, alpha, col) {
    if (!project(x, y, z)) return;
    const rad = (size * pxPerM) / P[2];
    if (rad < 0.7) {
      const ix = P[0] | 0, iy = P[1] | 0;
      if (ix < 0 || iy < 0 || ix >= W || iy >= H || depth[iy * W + ix] > 1 / P[2]) return;
      blendPx(iy * W + ix, col[0], col[1], col[2], Math.min(1, alpha * rad * rad * 2.2) * smoothstep(0.15, 0.6, P[2]));
      return;
    }
    rgb[0] = col[0]; rgb[1] = col[1]; rgb[2] = col[2];
    const fade = alpha * smoothstep(0.15, 0.6, P[2]);
    disc(P[0], P[1], rad, P[2], (r2) => smoothstep(1, 0.15, r2) * fade, false);
  }

  let pxPerM = 1;
  const sky = [0, 0, 0], tmp = [0, 0, 0];
  function draw(f) {
    resize();
    frameId++;
    const Lt = f.light;
    frameLight = Lt;
    // Relight the scene when the light changes, at most every half second while it fades.
    const key = [Lt.sunDir, Lt.sunCol, Lt.zenith, Lt.horizon, Lt.bounce].flat().concat(Lt.glow).map((x) => x.toFixed(3)).join();
    const now = performance.now();
    if (key !== lightKey && now - lastLight > 500) { relight(Lt); lightKey = key; lastLight = now; }
    updateGrid();
    lightGrid(Lt);

    const aspect = W / H, fwd = [Math.sin(f.yaw) * Math.cos(f.pitch), Math.sin(f.pitch), -Math.cos(f.yaw) * Math.cos(f.pitch)];
    const view = m4.lookAt(f.eye, v3.add(f.eye, fwd), [0, 1, 0]);
    const proj = m4.perspective(f.fov, aspect, NEAR, 15000);
    VP = m4.multiply(proj, view);
    eye = f.eye;
    fogDen = Lt.fog;
    expo = (Lt.exposure * (LUT_N - 1)) / LUT_MAX;
    pxPerM = (proj[5] * H) / 2;
    depth.fill(0);

    drawMesh(far, 0);
    drawMesh(grid, 0);
    drawMesh(statics, 9);

    // Sky where nothing was drawn, and the sea of cloud wherever it lies in front of what was.
    const th = 1 / proj[5], R = [view[0], view[4], view[8]], U = [view[1], view[5], view[9]];
    const time = f.time, cloudDrift = [time * 0.0012, time * 0.0005], L = Lt.sunDir;
    for (let y = 0; y < H; y++) {
      const ny = (1 - ((y + 0.5) / H) * 2) * th;
      for (let x = 0; x < W; x++) {
        const nx = (((x + 0.5) / W) * 2 - 1) * th * aspect;
        let dx = fwd[0] + R[0] * nx + U[0] * ny, dy = fwd[1] + R[1] * nx + U[1] * ny, dz = fwd[2] + R[2] * nx + U[2] * ny;
        const il = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);
        dx *= il; dy *= il; dz *= il;
        const i = y * W + x;
        if (depth[i] === 0) {
          skyPixel(Lt, time, dx, dy, dz, sky);
          color[i] = 0xff000000 | (toByte(sky[2], expo) << 16) | (toByte(sky[1], expo) << 8) | toByte(sky[0], expo);
        }
        if (dy >= -0.002) continue;
        const t = (CLOUD_Y - eye[1]) / dy, along = t * (dx * fwd[0] + dy * fwd[1] + dz * fwd[2]);
        if (t <= 0 || depth[i] > 1 / along) continue;
        const px = eye[0] + dx * t, pz = eye[2] + dz * t, u = px / 2300 + cloudDrift[0], v = pz / 2300 + cloudDrift[1];
        let d = sampleNoise(noise, u, v) * 0.45 + sampleNoise(noise, u * 2.7 + 0.31, v * 2.7 + 0.31) * 0.3 + sampleNoise(noise, u * 8.3 + 0.77, v * 8.3 + 0.77) * 0.25;
        d = clamp((d - 0.3) * 2.2, 0, 1);
        const a = smoothstep(0.05, 0.35, d);
        if (a <= 0.004) continue;
        const e = 1 / 900, gx = sampleNoise(noise, u * 2.7 + 0.31 + e, v * 2.7 + 0.31) - sampleNoise(noise, u * 2.7 + 0.31 - e, v * 2.7 + 0.31);
        const gz = sampleNoise(noise, u * 2.7 + 0.31, v * 2.7 + 0.31 + e) - sampleNoise(noise, u * 2.7 + 0.31, v * 2.7 + 0.31 - e);
        let cnx = -gx * 6, cnz = -gz * 6;
        const cl = 1 / Math.sqrt(cnx * cnx + 1 + cnz * cnz);
        cnx *= cl; const cny = cl; cnz *= cl;
        const lit = clamp((cnx * L[0] + cny * L[1] + cnz * L[2]) * 0.7 + 0.45, 0, 1), sunK = lit * (0.2 + 0.55 * d) * (0.35 + L[1]);
        const mid = cny * 0.5 + 0.5, k = t * fogDen, fog = 1 - Math.exp(-0.25 * k - k * k);
        skyRad(Lt, dx, 0.01, dz, tmp);
        for (let c = 0; c < 3; c++) {
          const amb = Lt.bounce[c] + ((Lt.horizon[c] * 0.4 + Lt.zenith[c] * 0.6) - Lt.bounce[c]) * mid;
          const cc = Lt.sunCol[c] * sunK + amb * (0.55 + 0.6 * d);
          sky[c] = cc * (1 - fog) + tmp[c] * fog;
        }
        blendPx(i, toByte(sky[0], expo), toByte(sky[1], expo), toByte(sky[2], expo), a);
      }
    }

    // Stars on open sky.
    if (Lt.night > 0.02) {
      for (let n = 0; n < STARS; n++) {
        const o = n * 5, dx = stars[o], dy = stars[o + 1], dz = stars[o + 2];
        const cw = VP[3] * dx + VP[7] * dy + VP[11] * dz;
        if (cw <= 0) continue;
        const sx = ((VP[0] * dx + VP[4] * dy + VP[8] * dz) / cw * 0.5 + 0.5) * W, sy = (0.5 - (VP[1] * dx + VP[5] * dy + VP[9] * dz) / cw * 0.5) * H;
        const ix = sx | 0, iy = sy | 0;
        if (sx < 0 || sy < 0 || ix >= W || iy >= H || depth[iy * W + ix] !== 0) continue;
        const tw = 0.65 + 0.35 * Math.sin(time * (2 + (stars[o + 4] % 5)) + stars[o + 4]);
        const b = Math.min(255, 150 * stars[o + 3] * tw * Lt.night * smoothstep(-0.02, 0.2, dy));
        addPx(iy * W + ix, b * 0.9, b * 0.93, b);
      }
    }

    // Chimney smoke: soft, noisy puffs that grow and thin as they rise.
    const phys = scene.phys;
    const smokeCol = Lt.smoke;
    for (let n = 0; n < PUFFS; n++) {
      const age = phys.smokeAge[n], seed = phys.smokeSeed[n];
      const alpha = smoothstep(0, 0.4, age) * Math.pow(Math.max(1 - age / 6, 0), 1.5) * 0.5;
      if (alpha < 0.01 || !project(phys.smokeX[n], phys.smokeY[n], phys.smokeZ[n])) continue;
      const rad = ((0.1 + age * 0.15) * pxPerM) / P[2];
      if (rad < 0.5) continue;
      const rot = seed * 6.283 + age * 0.25, cr = Math.cos(rot), sr = Math.sin(rot);
      disc(P[0], P[1], rad, P[2], (r2, u, v) => {
        const ru = u * cr - v * sr, rv = u * sr + v * cr;
        const puff = sampleNoise(noise, ru * 0.06 + seed * 0.9, rv * 0.06 + seed * 0.4) * 0.6 + sampleNoise(noise, ru * 0.17 + seed * 0.6, rv * 0.17 + seed * 0.6) * 0.4;
        const s = 0.85 + puff * 0.3;
        rgb[0] = toByte(smokeCol[0] * s, expo); rgb[1] = toByte(smokeCol[1] * s, expo); rgb[2] = toByte(smokeCol[2] * s, expo);
        return smoothstep(1, 0, r2) * smoothstep(0.25, 0.65, puff + (1 - r2) * 0.25) * alpha;
      }, false);
    }

    // Falling snow, then the spray and snowballs in flight.
    const fc = [toByte(Lt.flake[0], expo), toByte(Lt.flake[1], expo), toByte(Lt.flake[2], expo)];
    const flakes = Math.round(FLAKES * f.snowfall);
    for (let n = 0; n < flakes; n++) speck(phys.flakeX[n], phys.flakeY[n], phys.flakeZ[n], 0.008 + 0.011 * ((phys.flakeSeed[n] * 7.31) % 1), 1, fc);
    for (let n = 0; n < Math.min(f.partCount, 1024); n++) {
      const o = n * 5;
      speck(f.parts[o], f.parts[o + 1], f.parts[o + 2], f.parts[o + 3], f.parts[o + 4], fc);
    }

    // Glow round the windows and the lantern at dusk and night, added on top.
    if (Lt.glow > 0.05) {
      const H5 = scene.halos, k = Lt.glow * 0.35 * 255;
      for (let o = 0; o < H5.length; o += 5) {
        if (!project(H5[o], H5[o + 1], H5[o + 2])) continue;
        const rad = (H5[o + 3] * pxPerM) / P[2], a = H5[o + 4];
        rgb[0] = k; rgb[1] = k * 0.55; rgb[2] = k * 0.22;
        disc(P[0], P[1], rad, P[2], (r2) => Math.exp(-r2 * 5) * a, true);
      }
    }

    // The snowball in your hand, a lit sphere.
    if (f.ball) {
      const snowA = albedo[0].mean;
      for (let o = 0; o < f.ball.length; o += 5) {
        if (!project(f.ball[o], f.ball[o + 1], f.ball[o + 2])) continue;
        const toEye = v3.norm(v3.sub(eye, [f.ball[o], f.ball[o + 1], f.ball[o + 2]]));
        disc(P[0], P[1], (f.ball[o + 3] * pxPerM) / P[2], P[2], (r2, u, v) => {
          const s = Math.sqrt(1 - r2), n = [R[0] * u + U[0] * v + toEye[0] * s, R[1] * u + U[1] * v + toEye[1] * s, R[2] * u + U[2] * v + toEye[2] * s];
          const wrap = clamp((n[0] * L[0] + n[1] * L[1] + n[2] * L[2] + 0.25) / 1.25, 0, 1), t = n[1] * 0.5 + 0.5;
          for (let c = 0; c < 3; c++) {
            const amb = Lt.bounce[c] + ((Lt.horizon[c] * 0.4 + Lt.zenith[c] * 0.6) - Lt.bounce[c]) * t;
            rgb[c] = toByte(snowA[c] * 0.95 * (Lt.sunCol[c] * wrap + amb * 1.05), expo);
          }
          return 1;
        }, false);
      }
    }

    g2.putImageData(image, 0, 0);
    return { view, nearVP: VP, width: W, height: H };
  }

  // Resolution follows the frame time: lower while frames run slow, higher when there is time to spare.
  function adapt(ms) {
    if (fixed) return;
    if (ms > 70) scale = Math.max(0.18, scale - 0.02);
    else if (ms < 35) scale = Math.min(0.5, scale + 0.01);
  }
  const fix = (s) => { scale = s; fixed = true; };
  return { kind: "cpu", draw, adapt, fix, get scale() { return scale; } };
}
