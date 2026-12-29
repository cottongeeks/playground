// Wind-packed snow: long sastrugi ripples, soft drifts and fine grain. Blue-white, a little bluer in the hollows.
import { tfbm, tnoise } from "./lib/tile.wgsl";

struct Bake { offset: vec2f }
@group(0) @binding(0) var<uniform> bake: Bake;

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let uv = at + bake.offset;
  let drift = tfbm(uv * vec2f(3.0, 3.0), vec2i(3, 3), 4, 1u);
  let ripple = tnoise(uv * vec2f(5.0, 16.0) + vec2f(drift * 1.5, 0.0), vec2i(5, 16), 2u);
  let grain = tnoise(uv * 64.0, vec2i(64, 64), 3u) * 0.5 + tnoise(uv * 128.0, vec2i(128, 128), 4u) * 0.5;
  let h = clamp(0.5 + drift * 0.28 + ripple * 0.12 + grain * 0.06, 0.0, 1.0);
  let hollow = smoothstep(0.62, 0.3, h);
  let albedo = mix(vec3f(0.955, 0.965, 0.985), vec3f(0.86, 0.9, 0.97), hollow) + grain * 0.012;
  return vec4f(albedo, h);
}
