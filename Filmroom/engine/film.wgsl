// Same layer tables and sRGB boundary as render.blood. origin and full are
// photo coordinates; all storage indices are local to the padded tile.
struct Tile {
    size: vec2u,
    origin: vec2u,
    full: vec2u,
    axis: u32,
    sigma: f32,
}
@group(0) @binding(0) var<uniform> tile: Tile;
@group(0) @binding(1) var<storage, read> p: array<f32>;
@group(0) @binding(2) var<storage, read_write> rgba: array<u32>;
@group(0) @binding(3) var<storage, read_write> a: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> b: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> c: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> d: array<vec4f>;

fn indexOf(xy: vec2u) -> u32 { return xy.y * tile.size.x + xy.x; }
fn triplet(at: u32) -> vec3f { return vec3f(p[at], p[at+1], p[at+2]); }
fn transform(at: u32, v: vec3f) -> vec3f {
    return vec3f(dot(triplet(at), v), dot(triplet(at+3), v), dot(triplet(at+6), v));
}

@compute @workgroup_size(8, 8)
fn expose(@builtin(global_invocation_id) id: vec3u) {
    if any(id.xy >= tile.size) { return; }
    let i = indexOf(id.xy);
    let s = unpack4x8unorm(rgba[i]).rgb;
    let linear = select(pow((s + 0.055) / 1.055, vec3f(2.4)), s / 12.92, s <= vec3f(0.04045));
    let light = 0.184 * pow(linear / (p[12] - linear) * ((p[12] - 0.184) / 0.184), vec3f(1.0 / p[11]));
    a[i] = vec4f(transform(0, light), 0);
}

// Blur passes bind the input as a and the scratch buffer as b, then swap.
fn sampleAt(base: u32, stride: u32, x: i32) -> vec4f {
    let k = clamp(x, 0, i32(tile.size[tile.axis]) - 1);
    return a[base + u32(k) * stride];
}

@compute @workgroup_size(8, 8)
fn gaussian(@builtin(global_invocation_id) id: vec3u) {
    if any(id.xy >= tile.size) { return; }
    let i = indexOf(id.xy);
    let x = id[tile.axis];
    let stride = select(1u, tile.size.x, tile.axis == 1);
    let base = i - x * stride;
    let near = exp(-0.5 / (tile.sigma * tile.sigma));
    let far = near * near * near * near;
    let l = sampleAt(base, stride, i32(x)-1) + sampleAt(base, stride, i32(x)+1);
    let r = sampleAt(base, stride, i32(x)-2) + sampleAt(base, stride, i32(x)+2);
    b[i] = (a[i] + near*l + far*r) / (1.0 + 2.0 * (near + far));
}

// Slide a box across short independent spans. A large diffusion radius then
// costs two reads per subsequent pixel, without serializing an entire row.
@compute @workgroup_size(8, 8)
fn box(@builtin(global_invocation_id) id: vec3u) {
    var xy = id.xy;
    xy[tile.axis] *= 32u;
    if any(xy >= tile.size) { return; }
    let first = xy[tile.axis];
    let stride = select(1u, tile.size.x, tile.axis == 1);
    let base = indexOf(xy) - first * stride;
    let radius = i32(tile.sigma);
    var total = vec4f(0);
    for (var j = -radius; j <= radius; j++) {
        total += sampleAt(base, stride, i32(first)+j);
    }
    let end = min(first + 32u, tile.size[tile.axis]);
    for (var x = first; x < end; x++) {
        b[base + x*stride] = total / f32(2*radius + 1);
        total += sampleAt(base, stride, i32(x)+radius+1) - sampleAt(base, stride, i32(x)-radius);
    }
}

@compute @workgroup_size(8, 8)
fn scatter(@builtin(global_invocation_id) id: vec3u) {
    if any(id.xy >= tile.size) { return; }
    let i = indexOf(id.xy);
    let halo = tile.sigma > 0.0;
    let amount = select(vec3f(p[51]), triplet(38), halo);
    let spread = mix(c[i].rgb, b[i].rgb, select(0.55, 0.65, halo));
    a[i] = vec4f(mix(a[i].rgb, spread, amount), 0);
}

fn curve(start: u32, layer: u32, x: f32) -> f32 {
    let t = clamp((x - p[22]) / p[23], 0.0, 126.999);
    let i = start + layer*128 + u32(t);
    return mix(p[i], p[i+1], fract(t));
}
fn curves(start: u32, v: vec3f) -> vec3f {
    return vec3f(curve(start, 0, v.x), curve(start, 1, v.y), curve(start, 2, v.z));
}

fn scramble(n: u32) -> u32 {
    let x = (n ^ (n >> 16u)) * 0x7feb352du;
    let y = (x ^ (x >> 15u)) * 0x846ca68bu;
    return y ^ (y >> 16u);
}
fn noise(xy: vec2u, seed: u32) -> vec4f {
    let h = scramble(xy.x + scramble(xy.y + scramble(seed)));
    let k = scramble(h);
    // The normal distribution follows the 1822 calibration floats.
    return vec4f(p[1822 + (h & 4095u)], p[1822 + (h >> 20u)],
                 p[1822 + (k & 4095u)], p[1822 + (k >> 20u)]);
}

@compute @workgroup_size(8, 8)
fn layers(@builtin(global_invocation_id) id: vec3u) {
    if any(id.xy >= tile.size) { return; }
    let i = indexOf(id.xy);
    let logs = log2(max(a[i].rgb, vec3f(1e-6)) / 0.184) * 0.30102999566;
    a[i] = vec4f(logs, 0);
    b[i] = vec4f(curves(64, logs), 0);
    let at = tile.origin + id.xy;
    c[i] = noise(at, u32(p[50]));
    d[i] = noise(at, u32(p[50]) + 101u);
}

fn granularity(v: f32) -> f32 {
    if p[47] == 2.0 { return sqrt(v + 0.02); }
    if p[47] == 1.0 { return pow(v + 0.02, 0.75); }
    if v < 0.05 { return 1.1 + 7.0*v; }
    if v < 0.10 { return 1.45 + 4.0*(v-0.05); }
    if v < 0.25 { return 1.65 - (v-0.10)/3.0; }
    if v < 0.50 { return 1.60 - 1.4*(v-0.25); }
    if v < 0.75 { return 1.25 - 0.8*(v-0.50); }
    if v < 1.0 { return 1.05 - 0.2*(v-0.75); }
    return 1.0;
}

fn localExposure(xy: vec2u, longest: f32) -> f32 {
    let point = vec2f(xy) + 0.5;
    let size = vec2f(tile.full);
    var shift = p[52] * smoothstep(0.35, 1.0, length(point / size - 0.5) * 1.41421356);
    for (var j = 1790u; j < 1790u + u32(p[53])*4u; j += 4u) {
        let dist = length(point - vec2f(p[j], p[j+1])*size) / (p[j+2] * longest);
        shift += (1.0 - smoothstep(0.35, 1.0, dist)) * p[j+3];
    }
    return shift;
}

fn bands(at: u32) -> vec3f { return vec3f(p[at], p[at+41], p[at+82]); }
fn transmit(base: u32, weights: u32, dye: vec3f) -> vec3f {
    var rgb = vec3f(0);
    for (var w = 0u; w < 41u; w++) {
        let density = p[base+w] + dot(dye, bands(base+41+w));
        rgb += exp2(-3.321928095 * density) * bands(weights+w);
    }
    return rgb;
}

const luminance = vec3f(0.2126, 0.7152, 0.0722);
fn finish(rgb: vec3f) -> vec3f {
    let y = clamp(dot(rgb, luminance), 0.0, 1.0);
    var scale = 1.0;
    for (var j = 0u; j < 3u; j++) {
        if rgb[j] < 0.0 { scale = min(scale, y / (y-rgb[j])); }
        if rgb[j] > 1.0 { scale = min(scale, (1.0-y) / (rgb[j]-y)); }
    }
    let v = clamp(y + (rgb - y) * scale, vec3f(0), vec3f(1));
    let gamma = select(1.055 * pow(v, vec3f(1.0/2.4)) - 0.055, 12.92*v, v <= vec3f(0.0031308));
    return gamma + p[55] * (0.22 - 0.30 * gamma);
}

@compute @workgroup_size(8, 8)
fn develop(@builtin(global_invocation_id) id: vec3u) {
    if any(id.xy >= tile.size) { return; }
    let i = indexOf(id.xy);
    let xy = tile.origin + id.xy;
    let longest = f32(max(tile.full.x, tile.full.y));
    let mono = p[10] > 0.5;
    let v = curves(448, a[i].rgb - transform(13, b[i].rgb));
    let grain = (c[i] + d[i]) * 0.707107;
    let z = select(0.94*grain.rgb + 0.34*grain.w, vec3f(grain.w), mono);
    let clipped = max(v, vec3f(0));
    let shape = vec3f(granularity(clipped.x), granularity(clipped.y), granularity(clipped.z));
    let density = max(v + z * shape * triplet(42) * (42.54 * longest / p[46]), vec3f(0));
    let local = localExposure(xy, longest);
    var rgb: vec3f;
    if p[9] > 0.5 {
        let slide = transmit(1216, 1667, density);
        rgb = 0.184 * pow(max(slide, vec3f(1e-6)) / 0.184, vec3f(p[30])) * exp2(3.321928095*(p[31]+local));
    } else {
        let light = transmit(1216, 1380, density);
        let logLight = log2(max(light, vec3f(1e-9))) * 0.30102999566;
        let print = curves(832, triplet(26) + p[30]*logLight + (p[31]-local));
        rgb = transmit(1503, 1667, print);
    }
    if mono {
        let y = dot(rgb, luminance);
        rgb = y * (1.0 + vec3f(0.30, 0, -0.42) * p[29] * (1.0-y));
    }
    let dither = (f32(scramble(xy.x + scramble(xy.y))) / 4294967296.0 - 0.5) / 255.0;
    let old = unpack4x8unorm(rgba[i]);
    rgba[i] = pack4x8unorm(vec4f(mix(old.rgb, finish(rgb) + dither, p[54]), old.a));
}
