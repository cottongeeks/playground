// Hand-hewn pine logs, weathered toward silver. u runs along the log, v around it. Grain follows u;
// drying cracks (checks) run along the log; a few knots.
import { tfbm, tnoise, tvoronoi } from "./lib/tile.wgsl";

struct Bake { offset: vec2f }
@group(0) @binding(0) var<uniform> bake: Bake;

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let uv = at + bake.offset;
  let warp = tfbm(uv * vec2f(2.0, 4.0), vec2i(2, 4), 3, 11u);
  let grain = tfbm(vec2f(uv.x * 2.0, uv.y * 40.0 + warp * 3.0), vec2i(2, 40), 4, 12u);
  let fine = tnoise(vec2f(uv.x * 8.0, uv.y * 160.0), vec2i(8, 160), 13u);
  // Checks open along the grain: a contour of noise stretched 12 times along the log, only where a second field allows.
  let checkLine = abs(tnoise(vec2f(uv.x * 1.0, uv.y * 12.0 + warp * 0.8), vec2i(1, 12), 14u));
  let crack = smoothstep(0.05, 0.0, checkLine) * smoothstep(0.05, 0.35, tnoise(uv * vec2f(3.0, 2.0), vec2i(3, 2), 15u));
  let knot = tvoronoi(uv * vec2f(3.0, 2.0), vec2i(3, 2), 16u, 0.8);
  let knotCore = smoothstep(0.16, 0.05, knot.near) * step(0.55, knot.id.x);
  let knotRing = smoothstep(0.3, 0.12, knot.near) * step(0.55, knot.id.x) * (0.5 + 0.5 * sin(knot.near * 90.0));
  let weather = smoothstep(-0.3, 0.5, tfbm(uv * vec2f(4.0, 3.0), vec2i(4, 3), 4, 17u));
  var albedo = mix(vec3f(0.47, 0.33, 0.21), vec3f(0.55, 0.5, 0.44), weather * 0.75);
  albedo *= 0.88 + grain * 0.22 + fine * 0.05;
  albedo = mix(albedo, vec3f(0.24, 0.15, 0.09), knotCore * 0.85 + knotRing * 0.25);
  albedo = mix(albedo, vec3f(0.12, 0.08, 0.05), crack);
  let h = clamp(0.62 + grain * 0.14 + fine * 0.04 - crack * 0.5 + knotCore * 0.08, 0.0, 1.0);
  return vec4f(albedo, h);
}
