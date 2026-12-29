// Winter grass blades, four kinds side by side, each a quarter of the image wide: straw, gold, russet
// and a grey-green one that keeps some colour under the snow. Across each blade u runs 0..1 and down
// it v runs from the tip (0) to the base (1). A cuts out the tapered, slightly bent blade.
import { simplex2d } from "@vgpu/wgsl-std/noise/simplex";
import { fill, rnd } from "../lib/sprite.wgsl";

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let kind = min(i32(floor(at.x * 4.0)), 3);
  let u = fract(at.x * 4.0);
  let v = at.y;
  let r = rnd(kind, 21u);
  var base = vec3f(0.0);
  var body = vec3f(0.0);
  var tip = vec3f(0.0);
  if (kind == 0) { base = vec3f(0.62, 0.6, 0.38); body = vec3f(0.74, 0.62, 0.4); tip = vec3f(0.52, 0.42, 0.3); }
  if (kind == 1) { base = vec3f(0.6, 0.56, 0.3); body = vec3f(0.8, 0.64, 0.32); tip = vec3f(0.6, 0.44, 0.24); }
  if (kind == 2) { base = vec3f(0.5, 0.42, 0.26); body = vec3f(0.6, 0.38, 0.22); tip = vec3f(0.4, 0.26, 0.17); }
  if (kind == 3) { base = vec3f(0.36, 0.44, 0.26); body = vec3f(0.48, 0.52, 0.34); tip = vec3f(0.56, 0.5, 0.36); }
  // The blade: full width over the lower part, tapering to a point over the top third, bent a little.
  let centre = 0.5 + 0.06 * sin(v * 3.1 + r.x * 6.0) * (1.0 - v);
  let hw = 0.43 * pow(smoothstep(0.0, 0.42, v), 0.7);
  let x = (u - centre) / max(hw, 1e-3);
  let edge = fill(abs(u - centre) - hw, 2.5 / 64.0);
  // Parallel veins and a pale midrib, a darker furrow either side of it.
  let veins = 0.5 + 0.5 * cos(x * 3.14159 * 7.0);
  let midrib = smoothstep(0.16, 0.0, abs(x));
  let furrow = smoothstep(0.1, 0.3, abs(x)) * smoothstep(0.45, 0.3, abs(x));
  let streak = simplex2d(vec2f(u * 6.0 + f32(kind) * 13.0, v * 90.0)) * 0.5 + 0.5;
  let blot = simplex2d(vec2f(u * 4.0 + f32(kind) * 7.0, v * 34.0)) * 0.5 + 0.5;
  var col = mix(base, body, smoothstep(0.95, 0.6, v));
  col = mix(col, tip, smoothstep(0.35, 0.0, v));
  col *= 0.86 + 0.14 * veins + 0.1 * midrib - 0.1 * furrow;
  col *= 0.88 + 0.24 * streak;
  // Weathered blotches, darker toward the tip, and a split, frayed tip on some kinds.
  col = mix(col, col * vec3f(0.7, 0.64, 0.58), smoothstep(0.65, 0.85, blot) * (0.25 + 0.4 * smoothstep(0.6, 0.0, v)));
  // Rime: white crystals grown along the edges of the upper blade.
  let frost = smoothstep(0.75, 0.95, abs(x)) * smoothstep(0.7, 0.15, v) * step(0.55, simplex2d(vec2f(u * 40.0, v * 160.0 + f32(kind) * 3.0)) * 0.5 + 0.5);
  col = mix(col, vec3f(0.92, 0.95, 1.0), frost * 0.85);
  let fray = select(1.0, step(0.06, abs(x - 0.1 * sin(f32(kind)))) , v < 0.08 && kind != 3);
  return vec4f(col, edge * fray);
}
