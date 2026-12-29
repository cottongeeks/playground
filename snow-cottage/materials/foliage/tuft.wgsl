// Swiss stone pine shoot, seen from the side: a short twig rising from the bottom centre with long,
// soft needles in bundles of five fanning up and out, blue-green with a pale line of stomata.
import { simplex2d } from "@vgpu/wgsl-std/noise/simplex";
import { fill, rnd, seg } from "../lib/sprite.wgsl";

const PX: f32 = 1.0 / 256.0;

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let p = at;
  var a = 0.0;
  var col = vec3f(0.1, 0.18, 0.15);
  let t0 = vec2f(0.5, 0.98);
  let t1 = vec2f(0.51, 0.5);
  let tw = seg(p, t0, t1);
  let twig = fill(tw.d - mix(3.0, 1.5, tw.t) * PX, PX);
  col = mix(col, mix(vec3f(0.3, 0.2, 0.12), vec3f(0.38, 0.3, 0.2), tw.t), twig);
  a = twig;
  for (var k = 0; k < 170; k++) {
    let r = rnd(k, 51u);
    let r2 = rnd(k, 52u);
    let f = f32(k) / 170.0;
    let o = mix(t0, t1, 0.12 + 0.88 * f);
    // Lower needles spread wide; those near the top point up.
    let spread = mix(1.25, 0.35, f) * (r.x * 2.0 - 1.0);
    let dir = vec2f(sin(spread), -cos(spread));
    let len = mix(0.32, 0.44, r.y) * mix(1.0, 0.75, f);
    let bend = vec2f(dir.y, -dir.x) * (r2.x - 0.5) * 0.06;
    let e = o + dir * len + bend;
    let s = seg(p, o, e);
    let width = mix(1.3, 0.45, s.t) * PX;
    let needle = fill(s.d - width, PX * 0.9);
    if (needle > 0.0) {
      let stomata = smoothstep(0.5, 0.0, s.d / max(width, 1e-4)) * 0.25;
      var c = mix(vec3f(0.08, 0.17, 0.14), vec3f(0.2, 0.33, 0.28), s.t) * (0.8 + 0.4 * r2.y);
      c = mix(c, vec3f(0.62, 0.7, 0.68), stomata);
      col = mix(col, c, needle);
      a = max(a, needle);
    }
  }
  let grain = simplex2d(p * 50.0) * 0.06;
  return vec4f(col * (1.0 + grain), a);
}
