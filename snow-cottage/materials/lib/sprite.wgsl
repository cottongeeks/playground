// Helpers for foliage sprites: cards cut out by their alpha, which do not tile. uv (0, 0) is the
// top left of the image and v grows downward, as WebGPU samples it.
import { pcg2d, unitFloat } from "@vgpu/wgsl-std/hash";

export fn rnd(i: i32, seed: u32) -> vec2f {
  let h = pcg2d(vec2u(bitcast<u32>(i), seed * 7919u + 17u));
  return vec2f(unitFloat(h.x), unitFloat(h.y));
}

export struct Seg {
  d: f32,
  t: f32,
}

// Distance from p to the segment a-b, and how far along it the nearest point is (t in [0, 1]).
export fn seg(p: vec2f, a: vec2f, b: vec2f) -> Seg {
  let pa = p - a;
  let ba = b - a;
  let t = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return Seg(length(pa - ba * t), t);
}

// Signed distance to an ellipse centred at c with semi-axes r along unit axis x and its normal:
// negative inside. Approximate, but exact on the axes, which is all a soft edge needs.
export fn ellipse(p: vec2f, c: vec2f, x: vec2f, r: vec2f) -> f32 {
  let q = p - c;
  let l = vec2f(dot(q, x), x.x * q.y - x.y * q.x) / r;
  return (length(l) - 1.0) * min(r.x, r.y);
}

// Coverage of a soft edge `px` wide: 1 inside (d < 0), 0 outside.
export fn fill(d: f32, px: f32) -> f32 {
  return clamp(0.5 - d / px, 0.0, 1.0);
}
