// Spruce bough for the branch cards, seen from above: a twig from the trunk (u = 0) to its tip
// (u = 1), side twigs on alternate sides that curve toward the tip, and short stiff needles all round
// each twig, leaning forward. A is coverage. Colour under the transparent parts is the needles' own,
// so mipmaps do not darken the edges.
import { simplex2d } from "@vgpu/wgsl-std/noise/simplex";
import { Seg, rnd, seg } from "../lib/sprite.wgsl";

const PX: f32 = 1.0 / 256.0;

// The needles round one twig of length len: strokes reach out ln on either side, leaning toward
// the tip. Returns (coverage, how far out along its needle the point is).
fn brush(s: Seg, len: f32, ln: f32, seed: u32) -> vec2f {
  if (s.t <= 0.0) { return vec2f(0.0); }
  let reach = ln * mix(0.45, 1.0, smoothstep(1.0, 0.7, s.t));
  if (s.t >= 1.0) {
    // A bud at the tip.
    return vec2f(clamp(1.0 - (s.d - 0.6 * reach) / (1.5 * PX), 0.0, 1.0), 0.9);
  }
  if (s.d > reach * 1.05) { return vec2f(0.0); }
  let spacing = 2.1 * PX;
  let u = (s.t * len - s.d * 0.6) / spacing;
  let k = floor(u);
  let r = rnd(i32(k) + i32(seed) * 4096, seed);
  let hl = reach * (0.65 + 0.35 * r.x);
  let across = abs(fract(u) - 0.5) * spacing * 0.86;
  let width = mix(0.75, 0.3, s.d / hl) * PX;
  let c = clamp(1.0 - (across - width) / PX, 0.0, 1.0) * clamp((hl - s.d) / (1.2 * PX), 0.0, 1.0);
  return vec2f(c * (0.75 + 0.25 * r.y), s.d / hl);
}

struct Mix {
  a: f32,
  col: vec3f,
}

fn add(m: Mix, cov: f32, col: vec3f) -> Mix {
  return Mix(m.a + cov * (1.0 - m.a), mix(m.col, col, cov * (1.0 - m.a * 0.5)));
}

fn needleColor(out: f32, seed: f32, tip: f32) -> vec3f {
  let base = vec3f(0.06, 0.13, 0.1);
  let lit = mix(vec3f(0.13, 0.24, 0.18), vec3f(0.2, 0.31, 0.17), tip);
  var c = mix(base, lit, smoothstep(0.0, 0.9, out)) * (0.85 + 0.3 * seed);
  // An occasional needle has browned.
  if (seed > 0.94) { c = mix(c, vec3f(0.36, 0.26, 0.12), 0.7); }
  return c;
}

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let p = at;
  let grain = simplex2d(p * 40.0) * 0.5 + 0.5;
  var m = Mix(0.0, vec3f(0.08, 0.15, 0.11));
  // The main twig bends a little; draw it as two segments.
  let a0 = vec2f(0.0, 0.5);
  let a1 = vec2f(0.52, 0.488);
  let a2 = vec2f(0.985, 0.512);
  var twig = 0.0;
  for (var k = 0; k < 24; k++) {
    let xb = 0.1 + f32(k) * 0.036;
    if (xb > 0.9) { break; }
    let side = select(-1.0, 1.0, k % 2 == 0);
    let r = rnd(k, 5u);
    let w = 0.4 * smoothstep(0.02, 0.3, xb) * pow(1.0 - xb, 0.55);
    let ang = 0.95 + (r.x - 0.5) * 0.3;
    let len = w / sin(ang) * (0.85 + 0.3 * r.y);
    let start = vec2f(xb, mix(0.5, 0.49, xb / 0.52));
    let d1 = vec2f(cos(ang), side * sin(ang));
    let mid = start + d1 * len * 0.55;
    let d2 = vec2f(cos(ang * 0.55), side * sin(ang * 0.55));
    let end = mid + d2 * len * 0.45;
    let s1 = seg(p, start, mid);
    let s2 = seg(p, mid, end);
    // One brush along the bent twig: t runs over both halves.
    var s = s1;
    if (s2.d < s1.d) { s = Seg(s2.d, 0.55 + 0.45 * s2.t); } else { s = Seg(s1.d, 0.55 * s1.t); }
    let b = brush(s, len, 0.05, u32(k) + 11u);
    m = add(m, b.x, needleColor(b.y, rnd(i32(s.t * 60.0) + k * 97, 9u).x, smoothstep(0.6, 1.0, s.t)));
    twig = max(twig, clamp(1.0 - (s.d - 0.7 * PX) / PX, 0.0, 1.0) * step(s.t, 0.97));
  }
  let m1 = seg(p, a0, a1);
  let m2 = seg(p, a1, a2);
  var sm = Seg(m1.d, 0.52 * m1.t);
  if (m2.d < m1.d) { sm = Seg(m2.d, 0.52 + 0.48 * m2.t); }
  let mb = brush(sm, 0.985, 0.058 * smoothstep(0.02, 0.2, sm.t), 3u);
  m = add(m, mb.x, needleColor(mb.y, rnd(i32(sm.t * 200.0), 4u).x, smoothstep(0.7, 1.0, sm.t)));
  twig = max(twig, clamp(1.0 - (sm.d - mix(2.2, 0.8, sm.t) * PX) / PX, 0.0, 1.0) * step(sm.t, 0.98));
  // Twigs show through between the needles, brown and darker near the trunk.
  let bark = mix(vec3f(0.22, 0.13, 0.07), vec3f(0.42, 0.27, 0.13), grain);
  let col = mix(m.col, bark, twig * (1.0 - m.a * 0.6));
  return vec4f(col, max(m.a, twig));
}
