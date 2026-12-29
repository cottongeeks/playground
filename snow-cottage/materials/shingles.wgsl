// Cedar shakes for the roof: six courses, each shake overlapping the course below, rows offset by half a shake.
import { rand2, tfbm, tnoise } from "./lib/tile.wgsl";

struct Bake { offset: vec2f }
@group(0) @binding(0) var<uniform> bake: Bake;

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let uv = at + bake.offset;
  let y = uv.y * 6.0;
  let row = i32(floor(y)) % 6;
  let ry = fract(y);
  let x = uv.x * 5.0 + select(0.0, 0.5, (row & 1) == 1);
  let shake = i32(floor(x));
  let sx = fract(x);
  let r = rand2(vec2i(((shake % 5) + 5) % 5, row), 41u);
  let grain = tfbm(vec2f(uv.x * 40.0, uv.y * 6.0), vec2i(40, 6), 4, 42u);
  let fine = tnoise(vec2f(uv.x * 160.0, uv.y * 24.0), vec2i(160, 24), 43u);
  let gap = smoothstep(0.04, 0.0, sx) + smoothstep(0.96, 1.0, sx);
  // The butt of each shake (ry near 1, the lower edge) stands proud; the course above shades its top.
  let lift = smoothstep(0.0, 1.0, ry);
  let shade = smoothstep(0.25, 0.0, ry);
  var albedo = vec3f(0.36, 0.27, 0.2) * (0.78 + 0.4 * r.x);
  albedo *= 0.86 + grain * 0.24 + fine * 0.05;
  albedo = mix(albedo, vec3f(0.08, 0.06, 0.05), clamp(gap + shade * 0.6, 0.0, 1.0));
  let h = clamp(0.25 + lift * 0.55 + grain * 0.08 - gap * 0.3, 0.0, 1.0);
  return vec4f(albedo, h);
}
