// Winter heath (Erica carnea), which flowers in the Alps from midwinter, often through the snow:
// a sprig seen from the side, stems rising from the base (bottom centre) with tiny needle leaves and,
// along one side of each upper stem, rows of small pink-red bells with dark anthers at the mouth.
import { simplex2d } from "@vgpu/wgsl-std/noise/simplex";
import { fill, ellipse, rnd, seg } from "../lib/sprite.wgsl";

const PX: f32 = 1.0 / 256.0;

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let p = at;
  var a = 0.0;
  var col = vec3f(0.18, 0.24, 0.13);
  for (var s = 0; s < 6; s++) {
    let r = rnd(s, 31u);
    let lean = (f32(s) - 2.5) * 0.11 + (r.x - 0.5) * 0.08;
    let b0 = vec2f(0.5 + lean * 0.3, 0.99);
    let b1 = b0 + vec2f(lean * 0.45, -0.38);
    let b2 = b1 + vec2f(lean * 0.25 + (r.y - 0.5) * 0.06, -0.45 - r.y * 0.1);
    let s1 = seg(p, b0, b1);
    let s2 = seg(p, b1, b2);
    let along = select(0.45 + 0.55 * s2.t, 0.45 * s1.t, s1.d < s2.d);
    let d = min(s1.d, s2.d);
    // Stem, woody and brown low down.
    let stem = fill(d - mix(1.6, 0.7, along) * PX, PX);
    col = mix(col, mix(vec3f(0.3, 0.2, 0.12), vec3f(0.25, 0.3, 0.14), along), stem * (1.0 - a * 0.5));
    a = max(a, stem);
    // Needle leaves in whorls along the stem: short strokes at about 50 degrees.
    if (d < 0.028 && along > 0.08) {
      let u = (along * 90.0 - d / 0.028 * 1.2);
      let k = floor(u);
      let lr = rnd(i32(k) + s * 300, 33u);
      let leaf = fill(abs(fract(u) - 0.5) * 0.011 - 0.0026, PX) * fill(d - 0.02 * (0.6 + 0.4 * lr.x), PX);
      let green = mix(vec3f(0.1, 0.2, 0.09), vec3f(0.22, 0.33, 0.13), lr.y) * (0.7 + 0.5 * d / 0.028);
      col = mix(col, green, leaf * (1.0 - a * 0.4));
      a = max(a, leaf);
    }
    // Bells along the upper stem, all on one side, hanging slightly outward and down.
    let dir = normalize(b2 - b1);
    let side = vec2f(-dir.y, dir.x) * select(-1.0, 1.0, lean > 0.0);
    for (var k = 0; k < 12; k++) {
      let t = 0.1 + f32(k) * 0.075;
      let br = rnd(k + s * 20, 35u);
      if (br.x < 0.12) { continue; }
      let at2 = mix(b1, b2, t);
      let hang = normalize(side * 0.8 + vec2f(0.0, 0.55));
      let c = at2 + hang * 0.026;
      let size = mix(1.25, 0.8, t) * (0.85 + 0.3 * br.y);
      let e = ellipse(p, c, hang, vec2f(0.021, 0.013) * size);
      let bell = fill(e, PX);
      if (bell > 0.0) {
        let q = dot(p - c, hang) / (0.021 * size);
        let ac = dot(p - c, vec2f(-hang.y, hang.x)) / (0.013 * size);
        let shade = 0.55 + 0.45 * (1.0 - ac * ac) + 0.25 * smoothstep(0.3, -0.6, q);
        var pink = mix(vec3f(0.85, 0.22, 0.48), vec3f(0.98, 0.5, 0.7), br.y) * shade;
        // The mouth darkens, and the anthers show as a dark dot past it.
        pink = mix(pink, vec3f(0.35, 0.06, 0.14), smoothstep(0.55, 0.95, q));
        col = mix(col, pink, bell);
        a = max(a, bell);
      }
      let anther = fill(length(p - (c + hang * 0.024 * size)) - 0.0042 * size, PX);
      col = mix(col, vec3f(0.15, 0.06, 0.05), anther * (1.0 - bell));
      a = max(a, anther);
    }
  }
  let grain = simplex2d(p * 60.0) * 0.08;
  return vec4f(col * (1.0 + grain), a);
}
