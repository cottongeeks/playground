// Every pass of the summit in one module: sky, far mountains, the simulated snowpack, the static
// scene (cottage, trees, plants), the sea of cloud, sprites, and the two shadow passes. gpu.js picks
// the entry points for each draw. Radiance is linear; finish() tone maps it for the screen.
//
// Textures: tex holds the materials vgpu painted at load (gpu.js), 256 x 256 with mipmaps:
//   layers 0-7   albedo (sRGB) and height in a: snow, logs, planks, stone, shingles, rock, bark, needles
//   layers 8-15  the same materials' tangent-space normal in xy and height in z
//   layers 16-20 foliage cards, albedo (sRGB) and coverage in a: bough, blades, heath, rose, tuft
// Depth is reversed (1 near, 0 at infinity), so one float depth buffer covers 5 cm to the horizon.

// Layer choice and foliage cut-outs branch per fragment, but neighbouring pixels on one triangle
// always take the same branch, so the implicit derivatives there are well defined.
diagnostic(off, derivative_uniformity);

struct U {
  viewProj: mat4x4f,
  view: mat4x4f,
  proj: mat4x4f,
  shadowMat: mat4x4f,
  eye: vec3f, time: f32,
  sunDir: vec3f, fogDen: f32,
  sunCol: vec3f, exposure: f32,
  zenith: vec3f, night: f32,
  horizon: vec3f, glow: f32,
  bounce: vec3f, px: f32, // px: pixels per metre at one metre away
  lampCol: vec3f, cloudY: f32,
  wind: vec3f, tanX: f32, // wind x, z in m/s and gust 0..1 in y; tanX, tanY: half the view's extent
  camRight: vec3f, tanY: f32,
  camUp: vec3f,
  camFwd: vec3f,
  lamp: array<vec4f, 5>, // windows (w = 1, facing lampDir) and the lantern (w = 0, all round)
  lampDir: array<vec4f, 5>,
}
// Per sprite batch: what it draws (0 flakes, 1 spray, 2 smoke, 3 window halos, 4 held snowball),
// its colour, and where its instances start in parts.
struct Sprites { color: vec3f, mode: u32, base: u32 }

@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<uniform> sp: Sprites;
@group(0) @binding(2) var tex: texture_2d_array<f32>;
@group(0) @binding(3) var smp: sampler;
@group(0) @binding(4) var shadowMap: texture_depth_2d;
@group(0) @binding(5) var shadowSmp: sampler_comparison;
@group(0) @binding(6) var<storage, read> ground: array<vec2f>; // per cell: ground height, undisturbed snow depth
@group(0) @binding(7) var<storage, read> snow: array<f32>; // per cell: snow depth now, from the physics memory
@group(0) @binding(8) var<storage, read> pts: array<f32>; // the physics memory from the flakes on: flakes, then smoke
@group(0) @binding(9) var<storage, read> parts: array<f32>; // x, y, z, size, alpha per sprite, from main.js

const FLAKES: u32 = 4096u;
const SMOKE: u32 = 16384u; // first smoke float in pts
const PUFFS: u32 = 128u;

// ---- shared lighting ----

fn hash13(q: vec3f) -> f32 {
  var p = fract(q * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
fn linear(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
fn albedoAt(uv: vec2f, layer: i32) -> vec3f { return linear(textureSample(tex, smp, uv, layer).rgb); }
fn heightAt(uv: vec2f, layer: i32) -> f32 { return textureSample(tex, smp, uv, layer).a; }
fn noiseTex(uv: vec2f) -> f32 { return heightAt(uv, 0); }
// Value noise in [0, 1] with full range, for the aurora.
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let a = hash13(vec3f(i, 1.0));
  let b = hash13(vec3f(i + vec2f(1.0, 0.0), 1.0));
  let c = hash13(vec3f(i + vec2f(0.0, 1.0), 1.0));
  let d = hash13(vec3f(i + vec2f(1.0, 1.0), 1.0));
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}
fn skyColor(d: vec3f) -> vec3f {
  let h = max(d.y, 0.0);
  var c = mix(u.horizon, u.zenith, pow(h, 0.55));
  let s = max(dot(d, u.sunDir), 0.0);
  c += u.sunCol * (0.035 * pow(s, 5.0) + 0.1 * pow(s, 48.0)) * (1.0 - u.night * 0.85);
  return c;
}
// Four taps of the sun's (or moon's) depth map round the point.
fn shadowAt(p: vec3f, n: vec3f) -> f32 {
  let s = u.shadowMat * vec4f(p + n * 0.05, 1.0);
  let c = vec2f(s.x * 0.5 + 0.5, 0.5 - s.y * 0.5);
  if (c.x <= 0.0 || c.y <= 0.0 || c.x >= 1.0 || c.y >= 1.0 || s.z >= 1.0) { return 1.0; }
  let t = 1.6 / 2048.0;
  let z = s.z - 0.0003;
  var v = textureSampleCompareLevel(shadowMap, shadowSmp, c + vec2f(-0.7, -0.4) * t, z);
  v += textureSampleCompareLevel(shadowMap, shadowSmp, c + vec2f(0.4, -0.7) * t, z);
  v += textureSampleCompareLevel(shadowMap, shadowSmp, c + vec2f(0.7, 0.4) * t, z);
  v += textureSampleCompareLevel(shadowMap, shadowSmp, c + vec2f(-0.4, 0.7) * t, z);
  return v * 0.25;
}
fn ambient(n: vec3f) -> vec3f { return mix(u.bounce, mix(u.horizon, u.zenith, 0.6), n.y * 0.5 + 0.5); }
// Warm light from the windows and the lantern.
fn lamps(p: vec3f, n: vec3f) -> vec3f {
  var sum = vec3f(0.0);
  for (var i = 0; i < 5; i++) {
    let d = u.lamp[i].xyz - p;
    let l2 = dot(d, d);
    let dir = d * inverseSqrt(l2);
    var face = 1.0;
    if (u.lamp[i].w > 0.5) { face = clamp(dot(-dir, u.lampDir[i].xyz) * 1.6 + 0.05, 0.0, 1.0); }
    sum += (max(dot(n, dir), 0.0) * 0.85 + 0.15) * face / (0.25 + l2);
  }
  return sum * u.lampCol * u.glow;
}
fn fog(c: vec3f, p: vec3f) -> vec3f {
  let v = p - u.eye;
  let d = length(v);
  let dir = v / d;
  let k = d * u.fogDen;
  let f = 1.0 - exp(-0.25 * k - k * k);
  return mix(c, skyColor(normalize(vec3f(dir.x, max(dir.y, 0.0) * 0.4 + 0.01, dir.z))), f);
}
// ACES filmic tone map, then gamma.
fn finish(c0: vec3f) -> vec3f {
  let c = c0 * u.exposure;
  let t = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  return pow(clamp(t, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2));
}
fn bumpN(layer: i32, uv: vec2f, k: f32) -> vec3f {
  let t = (textureSample(tex, smp, uv, layer + 8).xy * 2.0 - 1.0) * k;
  return vec3f(t, sqrt(max(1.0 - dot(t, t), 0.01)));
}
// Sun glints off single ice crystals: a few cells in four catch the sun at a random tilt.
fn glint(p: vec3f, n: vec3f, V: vec3f) -> f32 {
  let cell = floor(p * 46.0);
  let h = hash13(cell);
  let rn = normalize(n + (vec3f(hash13(cell + 7.1), hash13(cell + 3.7), hash13(cell + 1.3)) - 0.5) * 1.1);
  return step(0.72, h) * pow(max(dot(rn, normalize(u.sunDir + V)), 0.0), 700.0) * smoothstep(28.0, 2.0, distance(p, u.eye));
}
// Snow: soft wrapped diffuse that lets light into the shadow side, blue sky fill, glints, and lamp light.
fn shadeSnow(p: vec3f, n: vec3f, albedo: vec3f, sh: f32, sparkle: f32) -> vec3f {
  let V = normalize(u.eye - p);
  let wrap = clamp((dot(n, u.sunDir) + 0.25) / 1.25, 0.0, 1.0);
  var c = albedo * (u.sunCol * wrap * sh + ambient(n) * 1.05);
  c += u.sunCol * sh * sparkle * glint(p, n, V) * 9.0;
  return c + albedo * lamps(p, n);
}
fn shade(p: vec3f, n: vec3f, albedo: vec3f, sh: f32, spec: f32) -> vec3f {
  let V = normalize(u.eye - p);
  let ndl = max(dot(n, u.sunDir), 0.0);
  let H = normalize(u.sunDir + V);
  var c = albedo * (u.sunCol * ndl * sh + ambient(n));
  c += u.sunCol * sh * spec * pow(max(dot(n, H), 0.0), 40.0) * ndl;
  return c + albedo * lamps(p, n);
}
// Foliage cards (layers 12 and up) cut out by their coverage. Returns the needles' coverage and,
// where the card faces up, the snow lying on it in clumps that follow the soft outline of the
// needles. Mipmaps average coverage away, so it is raised with the mip level. tint gets the colour.
fn cutout(layer: f32, uv: vec2f, p: vec3f, up: f32, snowy: f32, tint: ptr<function, vec4f>) -> vec2f {
  let l = i32(layer + 0.5) + 4;
  *tint = textureSample(tex, smp, uv, l);
  let tc = uv * 256.0;
  let lod = 0.5 * log2(max(max(dot(dpdx(tc), dpdx(tc)), dot(dpdy(tc), dpdy(tc))), 1.0));
  let a = (*tint).a * (1.0 + lod * 0.3);
  let blob = textureSampleBias(tex, smp, uv, l, 3.0).a;
  let n = heightAt(p.xz * 1.3 + p.y * 0.7, 0);
  var s = 0.0;
  if (snowy > 0.0 && up > 0.2) {
    s = snowy * smoothstep(0.2, 0.75, up) * smoothstep(0.4, 0.56, n + up * 0.3 - 0.16) * smoothstep(0.1, 0.28, blob);
  }
  return vec2f(a, s);
}

// ---- sky: gradient, sun or moon, and at night stars, the Milky Way and an aurora ----

struct SkyOut { @builtin(position) pos: vec4f, @location(0) ndc: vec2f }
@vertex fn vs_sky(@builtin(vertex_index) vi: u32) -> SkyOut {
  let c = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u)) * 2.0 - 1.0;
  return SkyOut(vec4f(c, 0.0, 1.0), c);
}
@fragment fn fs_sky(in: SkyOut) -> @location(0) vec4f {
  let d = normalize(u.camFwd + in.ndc.x * u.tanX * u.camRight + in.ndc.y * u.tanY * u.camUp);
  var c = skyColor(d);
  let sd = dot(d, u.sunDir);
  c += u.sunCol * smoothstep(0.99975, 0.9999, sd) * 30.0 * (1.0 - u.night);
  // Thin high cirrus by day.
  let q = d.xz / (max(d.y, 0.0) + 0.12);
  let ci = smoothstep(0.55, 0.85, noiseTex(q * 0.11 + vec2f(u.time * 0.002, 0.0)) * 0.7 + noiseTex(q * 0.37) * 0.3);
  if (d.y > 0.0) { c = mix(c, u.sunCol * 0.18 + u.horizon * 0.8, ci * 0.5 * (1.0 - u.night) * smoothstep(0.0, 0.2, d.y)); }
  let mare = noiseTex(d.xz * 40.0);
  let dust = noiseTex(d.xz * 3.0 + d.y);
  if (u.night > 0.0) {
    let up = smoothstep(-0.02, 0.2, d.y);
    // Moon.
    let md = smoothstep(0.99965, 0.9998, sd);
    c += vec3f(0.85, 0.9, 1.0) * md * (2.2 + mare) * u.night;
    c += vec3f(0.25, 0.3, 0.45) * pow(max(sd, 0.0), 300.0) * 0.4 * u.night;
    // Stars, twinkling.
    let s = d * 300.0;
    let h = hash13(floor(s));
    let star = step(0.9972, h) * smoothstep(0.45, 0.0, length(fract(s) - 0.5));
    let tw = 0.65 + 0.35 * sin(u.time * (2.0 + h * 5.0) + h * 80.0);
    c += vec3f(0.9, 0.93, 1.0) * star * tw * (0.6 + 3.0 * fract(h * 911.0)) * up * u.night * 0.6;
    // Milky Way: a faint band of dust across the sky.
    let band = exp(-pow(dot(d, normalize(vec3f(0.4, 0.55, -0.73))) * 3.2, 2.0));
    c += vec3f(0.05, 0.055, 0.075) * band * (0.4 + dust) * up * u.night * 0.5;
    // Aurora: a band of folded curtains across the northern sky (-z), sampled at rising heights so
    // each fold streaks upward, green at its foot and violet at its top.
    if (d.y > 0.01) {
      var a = vec3f(0.0);
      // A per-pixel offset between the sampled heights hides the steps between them.
      let jitter = hash13(vec3f(floor(in.pos.xy), 3.0));
      for (var k = 0; k < 12; k++) {
        let fk = (f32(k) + jitter) / 12.0;
        let p = d.xz / d.y * (1.0 + fk * 0.8);
        let fold = vnoise(vec2f(p.x * 0.35 + u.time * 0.03, 0.5)) * 2.4 + vnoise(vec2f(p.x * 1.1 - u.time * 0.05, 3.5)) * 0.6;
        let line = abs(p.y + 2.6 + fold);
        let rays = vnoise(vec2f(p.x * 9.0 + fold * 3.0, u.time * 0.25)) * 0.85 + 0.3;
        let curtain = exp(-line * line * 2.0) * rays * rays * 1.3;
        a += curtain * mix(vec3f(0.15, 1.0, 0.5), vec3f(0.6, 0.2, 0.9), fk * fk) * (1.0 - fk * 0.75);
      }
      c += a * 0.03 * smoothstep(0.01, 0.12, d.y) * u.night;
    }
  }
  return vec4f(finish(c), 1.0);
}

// ---- far mountains: snow on ledges and gentle slopes, rock on the faces ----

struct FarOut { @builtin(position) pos: vec4f, @location(0) world: vec3f, @location(1) nrm: vec3f }
@vertex fn vs_far(@location(0) pos: vec3f, @location(1) nrm: vec3f) -> FarOut {
  return FarOut(u.viewProj * vec4f(pos, 1.0), pos, nrm);
}
// The rock normal maps, projected along each axis and blended by the normal: crags and cracks at a
// scale the mesh is too coarse to carry.
fn crag(uv: vec2f) -> vec2f {
  return textureSample(tex, smp, uv / 95.0, 13).xy * 2.0 - 1.0 + (textureSample(tex, smp, uv / 31.0, 14).xy - 0.5);
}
fn crags(p: vec3f, n0: vec3f, k: f32) -> vec3f {
  var w = n0 * n0;
  w *= w;
  w /= dot(w, vec3f(1.0));
  let gx = crag(p.zy);
  let gy = crag(p.xz);
  let gz = crag(p.xy);
  return normalize(n0 + k * (w.x * vec3f(0.0, gx.y, gx.x) + w.y * vec3f(gy.x, 0.0, gy.y) + w.z * vec3f(gz.x, gz.y, 0.0)));
}
@fragment fn fs_far(in: FarOut) -> @location(0) vec4f {
  let p = in.world;
  let n0 = normalize(in.nrm);
  let n = crags(p, n0, 1.4 * smoothstep(60.0, 300.0, distance(p, u.eye)));
  let broad = noiseTex(p.xz / 61.0);
  // Snow holds on ledges and in gullies, and thins on the steep faces.
  let snowM = smoothstep(0.58, 0.72, n.y + (broad - 0.5) * 0.45 + (noiseTex(p.xz / 9.0) - 0.5) * 0.15);
  let steep = 1.0 - abs(n0.y);
  let side = vec2f(p.x * 0.7 + p.z * 0.7, p.y) / 7.0;
  var rockA = mix(albedoAt(p.xz / 7.0, 5), albedoAt(side, 5), steep);
  // Strata: bands of paler and darker rock that follow the height, bent by the broad noise.
  let strata = 0.5 + 0.5 * sin(p.y * 0.11 + broad * 7.0) * sin(p.y * 0.043 + 1.3);
  rockA *= mix(0.4, 0.78, broad) * mix(0.82, 1.12, strata) * vec3f(0.95, 0.92, 0.9);
  let snowA = albedoAt(p.xz / 2.5, 0);
  let sh = shadowAt(p, n);
  let c = mix(shade(p, n, rockA, sh, 0.05), shadeSnow(p, n, snowA, sh, 0.0), snowM);
  return vec4f(finish(fog(c, p)), 1.0);
}

// ---- the simulated snowpack: heights straight from the physics memory ----

struct GridOut { @builtin(position) pos: vec4f, @location(0) world: vec3f, @location(1) nrm: vec3f, @location(2) snow: f32, @location(3) trod: f32 }
fn surf(c: vec2i) -> f32 {
  let q = clamp(c, vec2i(0), vec2i(255));
  let k = q.y * 256 + q.x;
  return ground[k].x + snow[k];
}
// cell: i, j, and 1 for the skirt that hangs from the border to hide any gap with the far mesh.
@vertex fn vs_grid(@location(0) cell: vec3f) -> GridOut {
  let c = vec2i(cell.xy);
  let k = c.y * 256 + c.x;
  let g = ground[k];
  let s = snow[k];
  let dx = surf(c + vec2i(1, 0)) - surf(c - vec2i(1, 0));
  let dz = surf(c + vec2i(0, 1)) - surf(c - vec2i(0, 1));
  let p = vec3f((cell.x - 127.5) * 0.1, g.x + s - cell.z * 1.2, (cell.y - 127.5) * 0.1);
  return GridOut(u.viewProj * vec4f(p, 1.0), p, normalize(vec3f(-dx, 0.2, -dz)), s, g.y - s);
}
@fragment fn fs_grid(in: GridOut) -> @location(0) vec4f {
  let p = in.world;
  let n = normalize(in.nrm);
  let uvS = p.xz / 2.5;
  let uvR = p.xz / 2.0;
  let hs = heightAt(uvS, 0);
  let rockM = 1.0 - smoothstep(0.015, 0.09, in.snow + (hs - 0.5) * 0.05);
  let trod = smoothstep(0.012, 0.07, in.trod) * (1.0 - rockM);
  // Wind-scoured ground is mostly a mat of dead grass over the soil; rock shows where it is steep.
  let mat = heightAt(p.xz / 3.1, 0);
  let rocky = smoothstep(0.2, 0.45, 1.0 - n.y + (mat - 0.5) * 0.5);
  let groundN = mix(bumpN(7, p.xz * 0.9, 1.0), bumpN(5, uvR, 1.0), rocky);
  let tn = mix(bumpN(0, uvS, 0.7 - trod * 0.5), groundN, rockM);
  let N = normalize(n * tn.z + vec3f(tn.x, 0.0, tn.y));
  let snowA = albedoAt(uvS, 0) * mix(vec3f(1.0), vec3f(0.8, 0.86, 0.95), trod);
  let straw = heightAt(p.xz * 0.9, 7);
  let moss = heightAt(p.xz / 1.3, 5);
  var turf = mix(vec3f(0.2, 0.15, 0.09), vec3f(0.55, 0.44, 0.27), smoothstep(0.2, 0.8, mat * 0.5 + straw * 0.8 - 0.15));
  turf = mix(turf, vec3f(0.26, 0.29, 0.15), smoothstep(0.55, 0.7, moss) * 0.6);
  let rockA = mix(turf, albedoAt(uvR, 5) * 0.8, rocky);
  let sh = shadowAt(p, n);
  let c = mix(shadeSnow(p, N, snowA, sh, 1.0 - trod * 0.85), shade(p, N, rockA, sh, 0.05), rockM);
  return vec4f(finish(fog(c, p)), 1.0);
}

// ---- the static scene built in meshes.js ----
// info: layer (0-7 tiling materials, 8 log end, 9 glass, 10 flat colour, 11 ice, 12-16 foliage),
// how much snow lies on it, how much it sways in the wind, and how much it glows at night.

struct StaticIn { @location(0) pos: vec3f, @location(1) nrm: vec3f, @location(2) uv: vec2f, @location(3) tint: vec3f, @location(4) info: vec4f }
struct StaticOut { @builtin(position) pos: vec4f, @location(0) world: vec3f, @location(1) nrm: vec3f, @location(2) uv: vec2f, @location(3) tint: vec3f, @location(4) info: vec4f }
@vertex fn vs_static(in: StaticIn) -> StaticOut {
  var p = in.pos;
  let s = in.info.z;
  if (s > 0.0) {
    let ph = dot(floor(in.pos.xz * 0.4), vec2f(1.7, 2.3));
    let slow = sin(u.time * 1.1 + ph) * 0.6 + sin(u.time * 2.3 + ph * 1.3) * 0.4;
    let flutter = sin(u.time * 7.0 + dot(in.pos.xz, vec2f(13.0, 17.0))) * 0.25;
    let w = u.wind.xz * (0.012 + 0.02 * u.wind.y);
    p.x += (w.x * (1.0 + slow * 0.5) + 0.7 * (slow + flutter) * (0.015 + 0.03 * u.wind.y)) * s;
    p.z += (w.y * (1.0 + slow * 0.5) + 0.4 * (slow + flutter) * (0.015 + 0.03 * u.wind.y)) * s;
  }
  return StaticOut(u.viewProj * vec4f(p, 1.0), p, in.nrm, in.uv, in.tint, in.info);
}
// Bends the normal by a tangent-space normal, with the tangent frame from screen derivatives.
fn perturb(N: vec3f, p: vec3f, uv: vec2f, tn: vec3f) -> vec3f {
  let dp1 = dpdx(p);
  let dp2 = dpdy(p);
  let du1 = dpdx(uv);
  let du2 = dpdy(uv);
  let a = cross(dp2, N);
  let b = cross(N, dp1);
  let T = a * du1.x + b * du2.x;
  let B = a * du1.y + b * du2.y;
  let m = max(dot(T, T), dot(B, B));
  if (m < 1e-20) { return N; }
  let inv = inverseSqrt(m);
  return normalize(T * inv * tn.x + B * inv * tn.y + N * tn.z);
}
@fragment fn fs_static(in: StaticOut) -> @location(0) vec4f {
  let p = in.world;
  let V = normalize(u.eye - p);
  var g = normalize(in.nrm);
  if (dot(g, V) < 0.0) { g = -g; }
  let layer = in.info.x;
  var albedo = in.tint;
  var n = g;
  var emit = vec3f(0.0);
  var spec = 0.03;
  var alpha = 1.0;
  var leafSnow = -1.0;
  if (layer > 11.5) {
    var tint: vec4f;
    let cov = cutout(layer, in.uv, p, g.y, in.info.y, &tint);
    var a = max(cov.x, cov.y);
    // Sharpen the edge to about a pixel, so alpha to coverage gives crisp, antialiased needles.
    a = (a - 0.5) / max(fwidth(a), 1e-4) + 0.5;
    if (a < 0.02) { discard; }
    alpha = clamp(a, 0.0, 1.0);
    albedo *= linear(tint.rgb);
    leafSnow = clamp(cov.y * 1.6 - cov.x * 0.2, 0.0, 1.0);
    if (layer > 14.5 && layer < 15.5) { spec = 0.06; }
  } else if (layer < 7.5) {
    let l = i32(layer + 0.5);
    albedo *= albedoAt(in.uv, l);
    n = perturb(g, p, in.uv, bumpN(l, in.uv, 1.0));
  } else if (layer < 8.5) {
    // Log end: growth rings, a dark bark rim and a couple of drying cracks.
    let r = length(in.uv);
    let an = atan2(in.uv.y, in.uv.x);
    let ring = sin(r * 34.0 + sin(an * 3.0 + r * 5.0) * 0.8) * 0.5 + 0.5;
    albedo = mix(vec3f(0.55, 0.38, 0.22), vec3f(0.8, 0.62, 0.4), ring) * mix(1.0, 0.7, r);
    let crack = smoothstep(0.035, 0.0, abs(sin(an * 1.5 + 0.7))) * step(0.15, r);
    albedo *= 1.0 - crack * 0.6;
    if (r > 0.88) { albedo = vec3f(0.22, 0.15, 0.1); }
  } else if (layer < 9.5) {
    // Window glass: sky reflection by day, warm firelight from inside at night.
    albedo = vec3f(0.03, 0.035, 0.045);
    let fres = 0.08 + 0.6 * pow(1.0 - max(dot(g, V), 0.0), 4.0);
    emit = skyColor(reflect(-V, g)) * fres;
    let flick = 0.85 + 0.1 * sin(u.time * 8.3 + p.x * 3.0) * sin(u.time * 5.1 + p.z * 2.0);
    emit += vec3f(1.0, 0.5, 0.18) * u.glow * 1.6 * flick * (0.6 + 0.4 * smoothstep(0.6, 0.0, fract(p.y * 1.1)));
  } else if (layer > 10.5) {
    albedo = vec3f(0.6, 0.74, 0.88);
    spec = 0.9;
    emit = skyColor(reflect(-V, g)) * 0.25;
  } else {
    emit = in.tint * in.info.w * u.glow * 4.0;
  }
  // Snow lies on upward faces, in clumps, wherever the surface takes it.
  let hs = noiseTex(p.xz * 0.9 + vec2f(p.y * 0.37));
  var cover = in.info.y * smoothstep(0.5, 0.78, g.y + (hs - 0.5) * 0.9);
  let sn = albedoAt(p.xz / 1.5, 0);
  let sh = shadowAt(p, g);
  var c = shade(p, n, albedo, sh, spec);
  if (leafSnow >= 0.0) {
    // Thin needles and petals let the sun through from behind.
    c += albedo * u.sunCol * max(dot(-g, u.sunDir), 0.0) * 0.5 * sh;
    c = mix(c, shadeSnow(p, normalize(g + vec3f(0.0, 0.4, 0.0)), sn, sh, 0.5), leafSnow);
    cover = 0.0;
  }
  if (cover > 0.0) { c = mix(c, shadeSnow(p, normalize(g + vec3f(0.0, 0.3, 0.0)), sn, sh, 0.6), cover); }
  return vec4f(finish(fog(c + emit, p)), alpha);
}

// ---- shadow passes: depth only, seen from the sun or moon ----

@fragment fn fs_shadow_static(in: StaticOut) -> @location(0) vec4f {
  if (in.info.x > 11.5) {
    var tint: vec4f;
    let cov = cutout(in.info.x, in.uv, in.world, abs(normalize(in.nrm).y), in.info.y, &tint);
    if (max(cov.x, cov.y) < 0.5) { discard; }
  }
  return vec4f(1.0);
}
@fragment fn fs_shadow() -> @location(0) vec4f { return vec4f(1.0); }

// ---- the sea of cloud filling the valleys far below, with the distant peaks standing out of it ----

const QUAD = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));

struct CloudOut { @builtin(position) pos: vec4f, @location(0) world: vec3f }
@vertex fn vs_cloud(@builtin(vertex_index) vi: u32) -> CloudOut {
  let c = QUAD[vi];
  let p = vec3f(c.x * 14000.0, u.cloudY, c.y * 14000.0);
  return CloudOut(u.viewProj * vec4f(p, 1.0), p);
}
@fragment fn fs_cloud(in: CloudOut) -> @location(0) vec4f {
  let uv = in.world.xz / 2300.0 + vec2f(u.time * 0.0012, u.time * 0.0005);
  var d = noiseTex(uv) * 0.45 + noiseTex(uv * 2.7 + 0.31) * 0.3 + noiseTex(uv * 8.3 + 0.77) * 0.25;
  d = clamp((d - 0.3) * 2.2, 0.0, 1.0);
  let e = 1.0 / 900.0;
  let dx = noiseTex(uv * 2.7 + vec2f(e, 0.0)) - noiseTex(uv * 2.7 - vec2f(e, 0.0));
  let dz = noiseTex(uv * 2.7 + vec2f(0.0, e)) - noiseTex(uv * 2.7 - vec2f(0.0, e));
  let n = normalize(vec3f(-dx * 6.0, 1.0, -dz * 6.0));
  let a = smoothstep(0.05, 0.35, d);
  // Billow tops catch the sun; the troughs between them sink into blue shade.
  let lit = clamp(dot(n, u.sunDir) * 0.7 + 0.45, 0.0, 1.0);
  let c = u.sunCol * lit * (0.2 + 0.55 * d) * (0.35 + u.sunDir.y) + ambient(n) * (0.55 + 0.6 * d);
  return vec4f(finish(fog(c, in.world)), 1.0) * a;
}

// ---- camera-facing sprites ----

struct SpriteOut { @builtin(position) pos: vec4f, @location(0) c: vec2f, @location(1) a: f32, @location(2) seed: f32, @location(3) world: vec3f }
@vertex fn vs_sprite(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SpriteOut {
  var p: vec3f;
  var size: f32;
  var alpha: f32;
  var seed = 0.0;
  var spin = 0.0;
  if (sp.mode == 0u) {
    p = vec3f(pts[ii], pts[FLAKES + ii], pts[2u * FLAKES + ii]);
    seed = pts[3u * FLAKES + ii];
    size = 0.008 + 0.011 * fract(seed * 7.31);
    alpha = 1.0;
  } else if (sp.mode == 2u) {
    let o = SMOKE + ii;
    p = vec3f(pts[o], pts[o + PUFFS], pts[o + 2u * PUFFS]);
    let age = pts[o + 3u * PUFFS];
    seed = pts[o + 4u * PUFFS];
    size = 0.1 + age * 0.15;
    alpha = smoothstep(0.0, 0.4, age) * pow(max(1.0 - age / 6.0, 0.0), 1.5) * 0.5;
    spin = seed * 6.283 + age * 0.25;
  } else {
    let o = (sp.base + ii) * 5u;
    p = vec3f(parts[o], parts[o + 1u], parts[o + 2u]);
    size = parts[o + 3u];
    alpha = parts[o + 4u];
  }
  var vp = u.view * vec4f(p, 1.0);
  let depth = -vp.z;
  if (sp.mode <= 1u) {
    // Keep far flakes at least 1.5 pixels wide and dim them instead, so they do not shimmer.
    let px = size * u.px / max(depth, 0.01);
    let grow = max(1.5 / max(px, 1e-4), 1.0);
    size *= grow;
    alpha *= 1.0 / (grow * grow) * smoothstep(0.15, 0.6, depth);
  }
  let corner = QUAD[vi];
  let r = mat2x2f(cos(spin), sin(spin), -sin(spin), cos(spin)) * corner;
  vp.x += r.x * size;
  vp.y += r.y * size;
  return SpriteOut(u.proj * vp, corner, alpha, seed, p);
}
@fragment fn fs_sprite(in: SpriteOut) -> @location(0) vec4f {
  let r2 = dot(in.c, in.c);
  if (r2 > 1.0) { discard; }
  let puff = noiseTex(in.c * 0.45 + vec2f(in.seed * 7.0, in.seed * 3.0)) * 0.6 + noiseTex(in.c * 1.3 + in.seed * 5.0) * 0.4;
  let lumpy = noiseTex(in.c * 0.4 + 0.2);
  if (sp.mode == 3u) { return vec4f(sp.color * exp(-r2 * 5.0) * in.a, 0.0); }
  if (sp.mode == 4u) {
    let n = normalize(u.camRight * in.c.x + u.camUp * in.c.y + normalize(u.eye - in.world) * sqrt(1.0 - r2));
    return vec4f(finish(shadeSnow(in.world, n, vec3f(0.92) * (0.9 + lumpy * 0.15), 1.0, 0.0)), 1.0);
  }
  var a: f32;
  var col = sp.color;
  if (sp.mode == 2u) {
    a = smoothstep(1.0, 0.0, r2) * smoothstep(0.25, 0.65, puff + (1.0 - r2) * 0.25) * in.a;
    col *= 0.85 + puff * 0.3;
  } else {
    a = smoothstep(1.0, 0.15, r2) * in.a;
  }
  return vec4f(finish(col) * a, a);
}
