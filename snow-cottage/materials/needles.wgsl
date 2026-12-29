// Fir foliage seen from outside a branch tier: overlapping sprays of short needles, darker deep inside.
// v runs out along the branches, u around the tree.
import { rand2, tfbm, tnoise } from "./lib/tile.wgsl";

struct Bake { offset: vec2f }
@group(0) @binding(0) var<uniform> bake: Bake;

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let uv = at + bake.offset;
  let depth = tfbm(uv * vec2f(6.0, 4.0), vec2i(6, 4), 4, 71u);
  var needle = 0.0;
  // Each 1/32 x 1/12 cell holds one twig; its needles splay out at about 50 degrees on either side.
  let cells = vec2f(32.0, 12.0);
  for (var oy = -1; oy <= 1; oy++) {
    for (var ox = -1; ox <= 1; ox++) {
      let c = vec2i(floor(uv * cells)) + vec2i(ox, oy);
      let cw = vec2i(((c.x % 32) + 32) % 32, ((c.y % 12) + 12) % 12);
      let r = rand2(cw, 72u);
      let local = uv * cells - vec2f(c) - vec2f(0.5) - (r - 0.5) * 0.6;
      let p = local * vec2f(1.0 / 32.0, 1.0 / 12.0) * vec2f(32.0, 32.0);
      let along = p.y;
      if (abs(p.x) < 0.9 && along > -0.8 && along < 1.2) {
        let side = sign(p.x + 1e-4);
        let t = fract(along * 6.0 + r.x);
        let dist = abs(abs(p.x) - t * 0.55);
        needle = max(needle, smoothstep(0.09, 0.02, dist) * (0.6 + 0.4 * r.y) * step(0.0, side * p.x));
      }
    }
  }
  let fine = tnoise(uv * vec2f(128.0, 64.0), vec2i(128, 64), 73u);
  let dark = vec3f(0.05, 0.1, 0.07);
  let lit = mix(vec3f(0.12, 0.24, 0.14), vec3f(0.2, 0.32, 0.18), smoothstep(-0.3, 0.4, depth));
  let tip = vec3f(0.26, 0.38, 0.22);
  let albedo = mix(dark, mix(lit, tip, needle * 0.45) * (0.9 + fine * 0.15), clamp(needle * 0.9 + 0.15 + depth * 0.35, 0.0, 1.0));
  let h = clamp(0.3 + needle * 0.5 + depth * 0.2, 0.0, 1.0);
  return vec4f(albedo, h);
}
