// Alpine granite: grey with black and white grains, thin joints, and patches of yellow and rust lichen.
import { tfbm, tnoise, tvoronoi } from "./lib/tile.wgsl";

struct Bake { offset: vec2f }
@group(0) @binding(0) var<uniform> bake: Bake;

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let uv = at + bake.offset;
  let body = tfbm(uv * 4.0, vec2i(4, 4), 5, 51u);
  let grain = tnoise(uv * 128.0, vec2i(128, 128), 52u);
  let grain2 = tnoise(uv * 96.0 + 0.37, vec2i(96, 96), 53u);
  let joints = tvoronoi(uv * 3.0 + body * 0.15, vec2i(3, 3), 54u, 0.9);
  // Only some cell walls open into joints, so the rock does not read as paving.
  let joint = smoothstep(0.04, 0.0, joints.next - joints.near) * smoothstep(0.0, 0.3, tfbm(uv * 5.0 + 0.6, vec2i(5, 5), 3, 57u));
  let lichenField = tfbm(uv * 6.0, vec2i(6, 6), 4, 55u);
  let lichen = smoothstep(0.25, 0.4, lichenField);
  let rust = smoothstep(0.3, 0.45, tfbm(uv * 5.0 + 0.21, vec2i(5, 5), 3, 56u));
  var albedo = vec3f(0.47, 0.47, 0.48) * (0.82 + body * 0.3);
  albedo = mix(albedo, vec3f(0.12, 0.12, 0.13), smoothstep(0.45, 0.65, grain) * 0.7);
  albedo = mix(albedo, vec3f(0.85, 0.84, 0.82), smoothstep(0.5, 0.7, grain2) * 0.6);
  albedo = mix(albedo, vec3f(0.66, 0.62, 0.3), lichen * 0.55);
  albedo = mix(albedo, vec3f(0.62, 0.34, 0.16), rust * (1.0 - lichen) * 0.45);
  albedo = mix(albedo, vec3f(0.16, 0.16, 0.17), joint * 0.8);
  let h = clamp(0.55 + body * 0.3 + grain * 0.03 - joint * 0.4 + lichen * 0.03, 0.0, 1.0);
  return vec4f(albedo, h);
}
