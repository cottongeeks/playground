// Finishes the material texture array after vgpu has painted each material into it (gpu.js):
// bump derives the normal layers 8-15 from the height of layers 0-7, and down box-filters one mip
// level into the next. src and dst are views of different layers or levels of the same texture.
@group(0) @binding(0) var src: texture_2d_array<f32>;
@group(0) @binding(1) var dst: texture_storage_2d_array<rgba8unorm, write>;

// How strongly each material's height bends its normals (snow, logs, planks, stone, shingles, rock, bark, needles).
const BUMP = array<f32, 8>(2.5, 3.5, 3.0, 7.0, 6.0, 5.0, 7.0, 4.0);

// Central differences that wrap within the tile, so the normals tile exactly as the heights do.
// Writes the normal in xy and the height in z.
@compute @workgroup_size(8, 8) fn bump(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy);
  let l = i32(id.z);
  var k = BUMP;
  let h = textureLoad(src, p, l, 0).a;
  let dx = (textureLoad(src, (p + vec2i(1, 0)) & vec2i(255), l, 0).a - textureLoad(src, (p - vec2i(1, 0)) & vec2i(255), l, 0).a) * k[id.z];
  let dy = (textureLoad(src, (p + vec2i(0, 1)) & vec2i(255), l, 0).a - textureLoad(src, (p - vec2i(0, 1)) & vec2i(255), l, 0).a) * k[id.z];
  let n = normalize(vec3f(-dx, -dy, 1.0));
  textureStore(dst, p, l, vec4f(n.xy * 0.5 + 0.5, h, 1.0));
}

fn linear(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
fn srgb(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308)); }

// Averages each 2 x 2 block. Albedo is stored as sRGB, so it is averaged as linear light.
@compute @workgroup_size(8, 8) fn down(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(dst);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let p = vec2i(id.xy) * 2;
  let l = i32(id.z);
  let color = l < 8 || l >= 16;
  var sum = vec4f(0.0);
  for (var k = 0; k < 4; k++) {
    var c = textureLoad(src, p + vec2i(k & 1, k >> 1), l, 0);
    if (color) { c = vec4f(linear(c.rgb), c.a); }
    sum += c * 0.25;
  }
  if (color) { sum = vec4f(srgb(sum.rgb), sum.a); }
  textureStore(dst, vec2i(id.xy), l, sum);
}
