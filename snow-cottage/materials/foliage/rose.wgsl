// Christmas rose (Helleborus niger), the "snow rose" that flowers through the snow in the eastern
// Alps from December. Four quarters: top left a fresh flower seen from above, top right an older one
// turning pink, bottom left and bottom right its dark, leathery leaves, each of seven toothed leaflets
// fanning from the stalk (bottom centre of the quarter).
import { simplex2d } from "@vgpu/wgsl-std/noise/simplex";
import { ellipse, fill, rnd, seg } from "../lib/sprite.wgsl";

const PX: f32 = 2.0 / 256.0; // one pixel in quarter coordinates (-1..1 across 128 pixels)

fn flower(q: vec2f, age: f32, seed: u32) -> vec4f {
  var a = 0.0;
  var col = vec3f(0.9, 0.9, 0.86);
  let r = length(q);
  let ang = atan2(q.y, q.x);
  let turn = rnd(0, seed).x * 6.28;
  // Five broad petals, each overlapping the next; a soft shadow where one lies over another.
  for (var k = 0; k < 5; k++) {
    let th = turn + f32(k) * 1.2566;
    let dir = vec2f(cos(th), sin(th));
    let pr = rnd(k, seed + 1u);
    let e = ellipse(q, dir * 0.47, dir, vec2f(0.5, 0.42) * (0.92 + 0.12 * pr.x));
    let petal = fill(e, PX);
    if (petal > 0.0) {
      let along = clamp(dot(q, dir) / 0.95, 0.0, 1.0);
      let across = dot(q, vec2f(-dir.y, dir.x));
      let veins = 0.5 + 0.5 * cos(atan2(across, max(along, 0.05)) * 26.0);
      var c = vec3f(0.97, 0.97, 0.93) * (0.93 + 0.07 * veins);
      c = mix(c, vec3f(0.78, 0.86, 0.66), smoothstep(0.35, 0.0, along) * 0.6);
      c = mix(c, vec3f(0.93, 0.62, 0.7), (smoothstep(0.3, 1.0, along) * 0.25 + 0.6 * age) * (0.7 + 0.3 * pr.y));
      c *= 1.0 - 0.18 * smoothstep(0.08, 0.0, -e) * a;
      col = mix(col, c, petal);
      a = max(a, petal);
    }
  }
  // Stamens: a ring of fine filaments with golden anthers round green carpels.
  let fil = smoothstep(0.35, 0.0, abs(fract(ang * 9.5) - 0.5)) * step(r, 0.33) * step(0.1, r);
  col = mix(col, vec3f(0.95, 0.88, 0.55), fil * 0.6);
  let ring = fill(abs(r - 0.3) - 0.035 - 0.02 * (0.5 + 0.5 * sin(ang * 23.0)), PX);
  col = mix(col, mix(vec3f(0.98, 0.78, 0.16), vec3f(0.78, 0.55, 0.12), age), ring);
  let heart = fill(r - 0.12, PX);
  col = mix(col, vec3f(0.45, 0.62, 0.28), heart);
  return vec4f(col, a);
}

fn leaf(q: vec2f, seed: u32, burn: f32) -> vec4f {
  var a = 0.0;
  var col = vec3f(0.1, 0.19, 0.09);
  let origin = vec2f(0.0, 0.82);
  // The stalk below the leaflets.
  let st = seg(q, vec2f(0.0, 1.0), origin);
  let stalk = fill(st.d - 0.03, PX);
  col = mix(col, vec3f(0.22, 0.28, 0.12), stalk);
  a = stalk;
  for (var k = 0; k < 7; k++) {
    let pr = rnd(k, seed);
    let th = -1.5708 + (f32(k) - 3.0) * 0.4 + (pr.x - 0.5) * 0.12;
    let dir = vec2f(cos(th), sin(th));
    let len = (1.6 - abs(f32(k) - 3.0) * 0.17) * (0.9 + 0.15 * pr.y);
    let rel = q - origin;
    let along = dot(rel, dir) / len;
    let across = dot(rel, vec2f(-dir.y, dir.x));
    // Narrow at the base, widest past the middle, pointed, with teeth toward the tip.
    let w = 0.2 * sin(clamp(along, 0.0, 1.0) * 3.14159) * (0.4 + 0.6 * smoothstep(0.0, 0.5, along));
    let teeth = 0.012 * smoothstep(0.45, 0.8, along) * abs(fract(along * 26.0) - 0.5) * 2.0;
    let inside = fill(abs(across) - w + teeth, PX) * step(0.02, along) * step(along, 1.0);
    if (inside > 0.0) {
      let x = across / max(w, 1e-3);
      let midrib = smoothstep(0.12, 0.0, abs(x));
      let veins = smoothstep(0.85, 1.0, cos((along * 9.0 - abs(x) * 2.2) * 3.14159)) * (1.0 - midrib);
      let gloss = smoothstep(0.2, 0.9, x) * 0.12;
      var c = vec3f(0.09, 0.2, 0.08) * (0.85 + 0.3 * pr.y) + gloss;
      c = mix(c, vec3f(0.3, 0.4, 0.16), midrib * 0.8 + veins * 0.3);
      // Frost-burnt brown at the tips and teeth.
      c = mix(c, vec3f(0.34, 0.24, 0.12), smoothstep(0.75, 1.0, along) * burn);
      col = mix(col, c, inside);
      a = max(a, inside);
    }
  }
  return vec4f(col, a);
}

@fragment fn fs_main(@location(0) at: vec2f) -> @location(0) vec4f {
  let quarter = vec2i(floor(at * 2.0));
  let q = fract(at * 2.0) * 2.0 - 1.0;
  var o = vec4f(0.0);
  if (quarter.y == 0) {
    o = flower(q * 1.08, select(0.0, 0.7, quarter.x == 1), select(41u, 43u, quarter.x == 1));
  } else {
    o = leaf(q * 1.04, select(45u, 47u, quarter.x == 1), select(0.25, 0.8, quarter.x == 1));
  }
  let grain = simplex2d(at * 70.0) * 0.05;
  return vec4f(o.rgb * (1.0 + grain), o.a);
}
