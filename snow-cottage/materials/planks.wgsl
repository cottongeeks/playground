// Four vertical boards with gaps between them, grain running up the board, two nails per board.
// Neutral weathered wood; the runtime tints it (the door is painted red, the porch stays bare).
import { rand2, tfbm, tnoise } from "./lib/tile.wgsl";

struct Bake { offset: vec2f }
@group(0) @binding(0) var<uniform> bake: Bake;

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let uv = at + bake.offset;
  let x = uv.x * 4.0;
  let board = i32(floor(x)) % 4;
  let bx = fract(x);
  let r = rand2(vec2i(board, 0), 21u);
  let grain = tfbm(vec2f(uv.x * 24.0 + r.x * 5.0, uv.y * 2.0), vec2i(24, 2), 4, 22u);
  let fine = tnoise(vec2f(uv.x * 96.0, uv.y * 8.0), vec2i(96, 8), 23u);
  let gap = smoothstep(0.035, 0.0, bx) + smoothstep(0.965, 1.0, bx);
  let edge = smoothstep(0.12, 0.0, bx) * 0.3 + smoothstep(0.88, 1.0, bx) * 0.3;
  var nail = 0.0;
  for (var k = 0; k < 2; k++) {
    let ny = select(0.18, 0.72, k == 1) + (r.y - 0.5) * 0.04;
    let d = length(vec2f((bx - 0.5) * 0.25, fract(uv.y) - ny) * vec2f(4.0, 1.0));
    nail = max(nail, smoothstep(0.022, 0.012, d));
  }
  var albedo = vec3f(0.56, 0.42, 0.29) * (0.82 + 0.3 * r.x);
  albedo *= 0.86 + grain * 0.24 + fine * 0.06;
  albedo = mix(albedo, vec3f(0.1, 0.07, 0.05), clamp(gap, 0.0, 1.0));
  albedo = mix(albedo, vec3f(0.2, 0.2, 0.22), nail);
  let h = clamp(0.7 + grain * 0.12 + fine * 0.03 - edge - gap * 0.6 + nail * 0.1, 0.0, 1.0);
  return vec4f(albedo, h);
}
