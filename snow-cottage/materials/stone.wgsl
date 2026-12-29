// Fieldstone masonry for the chimney and the foundation: rounded stones of mixed tones in pale lime mortar.
import { tfbm, tnoise, tvoronoi } from "./lib/tile.wgsl";

struct Bake { offset: vec2f }
@group(0) @binding(0) var<uniform> bake: Bake;

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let uv = at + bake.offset;
  let warp = vec2f(tfbm(uv * 4.0, vec2i(4, 4), 3, 31u), tfbm(uv * 4.0 + 0.5, vec2i(4, 4), 3, 32u)) * 0.07;
  let c = tvoronoi((uv + warp) * vec2f(5.0, 6.0), vec2i(5, 6), 33u, 0.85);
  let seam = c.next - c.near;
  let stone = smoothstep(0.05, 0.2, seam);
  let dome = smoothstep(0.0, 0.45, seam);
  let speck = tnoise(uv * 96.0, vec2i(96, 96), 34u);
  let mottle = tfbm(uv * 8.0, vec2i(8, 8), 4, 35u);
  let tones = array<vec3f, 4>(vec3f(0.56, 0.55, 0.53), vec3f(0.62, 0.53, 0.42), vec3f(0.4, 0.39, 0.38), vec3f(0.5, 0.47, 0.44));
  let tone = tones[u32(c.id.x * 3.999)];
  var albedo = tone * (0.85 + mottle * 0.25 + speck * 0.06);
  let mortar = vec3f(0.7, 0.68, 0.63) * (0.9 + speck * 0.1);
  albedo = mix(mortar, albedo, stone);
  let h = clamp(0.18 + dome * 0.62 + mottle * 0.1 + speck * 0.03, 0.0, 1.0);
  return vec4f(albedo, h);
}
