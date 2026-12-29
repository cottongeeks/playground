// Periodic noise for tileable materials. Every lattice coordinate wraps modulo `period`, so a texture
// sampled over uv in [0, 1) with `p = uv * period` repeats without a seam. Hashing is vgpu's pcg2d.
import { pcg2d, unitFloat } from "@vgpu/wgsl-std/hash";

fn wrap(c: vec2i, period: vec2i) -> vec2u {
  return vec2u(((c % period) + period) % period);
}

fn cellHash(c: vec2i, period: vec2i, seed: u32) -> vec2f {
  let w = wrap(c, period);
  let h = pcg2d(w + vec2u(seed * 7919u, seed * 104729u));
  return vec2f(unitFloat(h.x), unitFloat(h.y));
}

fn gradient(c: vec2i, period: vec2i, seed: u32) -> vec2f {
  let a = cellHash(c, period, seed).x * 6.28318530718;
  return vec2f(cos(a), sin(a));
}

// Gradient noise in about (-1, 1).
export fn tnoise(p: vec2f, period: vec2i, seed: u32) -> f32 {
  let i = vec2i(floor(p));
  let f = p - floor(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = dot(gradient(i, period, seed), f);
  let b = dot(gradient(i + vec2i(1, 0), period, seed), f - vec2f(1.0, 0.0));
  let c = dot(gradient(i + vec2i(0, 1), period, seed), f - vec2f(0.0, 1.0));
  let d = dot(gradient(i + vec2i(1, 1), period, seed), f - vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.41421356;
}

// Fractal sum of tnoise; each octave doubles frequency and period, so the sum still tiles.
export fn tfbm(p: vec2f, period: vec2i, octaves: i32, seed: u32) -> f32 {
  var sum = 0.0;
  var amp = 0.5;
  var norm = 0.0;
  var q = p;
  var per = period;
  for (var o = 0; o < octaves; o++) {
    sum += amp * tnoise(q, per, seed + u32(o) * 31u);
    norm += amp;
    amp *= 0.5;
    q *= 2.0;
    per *= 2;
  }
  return sum / norm;
}

export struct Cell {
  near: f32,
  next: f32,
  id: vec2f,
  offset: vec2f,
}

// Voronoi cells: distance to the nearest and second-nearest feature point, that point's random id,
// and the offset from the sample to it.
export fn tvoronoi(p: vec2f, period: vec2i, seed: u32, jitter: f32) -> Cell {
  let i = vec2i(floor(p));
  let f = p - floor(p);
  var near = 9.0;
  var next = 9.0;
  var id = vec2f(0.0);
  var off = vec2f(0.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let c = i + vec2i(x, y);
      let r = cellHash(c, period, seed);
      let o = vec2f(f32(x), f32(y)) + 0.5 + (r - 0.5) * jitter - f;
      let d = length(o);
      if (d < near) {
        next = near;
        near = d;
        id = r;
        off = o;
      } else if (d < next) {
        next = d;
      }
    }
  }
  return Cell(near, next, id, off);
}

// A random number for an integer cell, without wrapping.
export fn rand2(c: vec2i, seed: u32) -> vec2f {
  let h = pcg2d(bitcast<vec2u>(c) + vec2u(seed * 7919u, seed * 104729u));
  return vec2f(unitFloat(h.x), unitFloat(h.y));
}
