// Spruce bark: thin, scaly reddish-brown plates with dark furrows and grey lichen spots. u around the trunk, v up it.
import { tfbm, tnoise, tvoronoi } from "./lib/tile.wgsl";

struct Bake { offset: vec2f }
@group(0) @binding(0) var<uniform> bake: Bake;

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let uv = at + bake.offset;
  let warp = tfbm(uv * vec2f(3.0, 2.0), vec2i(3, 2), 3, 61u) * 0.08;
  let plates = tvoronoi(vec2f(uv.x + warp, uv.y) * vec2f(8.0, 5.0), vec2i(8, 5), 62u, 0.9);
  let furrow = smoothstep(0.12, 0.0, plates.next - plates.near);
  let scale = smoothstep(0.0, 0.5, plates.next - plates.near);
  let fine = tnoise(uv * vec2f(64.0, 128.0), vec2i(64, 128), 63u);
  let lichen = smoothstep(0.35, 0.5, tfbm(uv * 6.0, vec2i(6, 6), 4, 64u));
  var albedo = vec3f(0.34, 0.22, 0.15) * (0.75 + 0.45 * plates.id.x) * (0.9 + fine * 0.15);
  albedo = mix(albedo, vec3f(0.09, 0.06, 0.05), furrow);
  albedo = mix(albedo, vec3f(0.55, 0.57, 0.5), lichen * 0.6);
  let h = clamp(0.2 + scale * 0.65 + fine * 0.05 - furrow * 0.15, 0.0, 1.0);
  return vec4f(albedo, h);
}
