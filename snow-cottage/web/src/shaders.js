// GLSL ES 3.0 for every pass. Material layers follow LAYERS in materials/bake.mjs; uBump holds each
// layer's tangent-space normal in xy and its height in z, derived from the vgpu height atlas at load.

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler2DShadow;
`;

// Lighting shared by every fragment shader. Radiance is linear; finish() tone maps to sRGB.
const COMMON = `
uniform vec3 uEye, uSunDir, uSunCol, uZenith, uHorizon, uBounce, uLampCol;
uniform float uFogDen, uExposure, uTime, uNight, uGlow;
uniform vec4 uLamp[5];
uniform vec3 uLampDir[5];
uniform mat4 uShadowMat;
uniform sampler2DArray uAlbedo, uBump;
uniform sampler2DShadow uShadow;
out vec4 outColor;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float noiseTex(vec2 uv) { return texture(uBump, vec3(uv, 0.0)).z; }
// Value noise in [0, 1] with full range, for the aurora.
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  float a = hash13(vec3(i, 1.0)), b = hash13(vec3(i + vec2(1.0, 0.0), 1.0));
  float c = hash13(vec3(i + vec2(0.0, 1.0), 1.0)), d = hash13(vec3(i + vec2(1.0, 1.0), 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
vec3 skyColor(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(uHorizon, uZenith, pow(h, 0.55));
  float s = max(dot(d, uSunDir), 0.0);
  c += uSunCol * (0.035 * pow(s, 5.0) + 0.1 * pow(s, 48.0)) * (1.0 - uNight * 0.85);
  return c;
}
float shadowAt(vec3 p, vec3 n) {
  vec4 s = uShadowMat * vec4(p + n * 0.05, 1.0);
  vec3 c = s.xyz * 0.5 + 0.5;
  if (c.x <= 0.0 || c.y <= 0.0 || c.x >= 1.0 || c.y >= 1.0 || c.z >= 1.0) return 1.0;
  float t = 1.6 / 2048.0, z = c.z - 0.0006, v = 0.0;
  v += texture(uShadow, vec3(c.xy + vec2(-0.7, -0.4) * t, z));
  v += texture(uShadow, vec3(c.xy + vec2(0.4, -0.7) * t, z));
  v += texture(uShadow, vec3(c.xy + vec2(0.7, 0.4) * t, z));
  v += texture(uShadow, vec3(c.xy + vec2(-0.4, 0.7) * t, z));
  return v * 0.25;
}
vec3 ambient(vec3 n) { return mix(uBounce, mix(uHorizon, uZenith, 0.6), n.y * 0.5 + 0.5); }
// Warm light from the windows (which face uLampDir) and the lantern (w = 0: all round).
vec3 lamps(vec3 p, vec3 n) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 5; i++) {
    vec3 d = uLamp[i].xyz - p;
    float l2 = dot(d, d);
    vec3 dir = d * inversesqrt(l2);
    float face = uLamp[i].w > 0.5 ? clamp(dot(-dir, uLampDir[i]) * 1.6 + 0.05, 0.0, 1.0) : 1.0;
    sum += (max(dot(n, dir), 0.0) * 0.85 + 0.15) * face / (0.25 + l2);
  }
  return sum * uLampCol * uGlow;
}
vec3 fog(vec3 c, vec3 p) {
  vec3 v = p - uEye;
  float d = length(v);
  vec3 dir = v / d;
  float k = d * uFogDen;
  float f = 1.0 - exp(-0.25 * k - k * k);
  return mix(c, skyColor(normalize(vec3(dir.x, max(dir.y, 0.0) * 0.4 + 0.01, dir.z))), f);
}
vec3 finish(vec3 c) {
  c *= uExposure;
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}
vec3 bumpN(float layer, vec2 uv, float k) {
  vec2 t = (texture(uBump, vec3(uv, layer)).xy * 2.0 - 1.0) * k;
  return vec3(t, sqrt(max(1.0 - dot(t, t), 0.01)));
}
// Sun glints off single ice crystals: a few cells in four catch the sun at a random tilt.
float glint(vec3 p, vec3 n, vec3 V) {
  vec3 cell = floor(p * 46.0);
  float h = hash13(cell);
  vec3 rn = normalize(n + (vec3(hash13(cell + 7.1), hash13(cell + 3.7), hash13(cell + 1.3)) - 0.5) * 1.1);
  return step(0.72, h) * pow(max(dot(rn, normalize(uSunDir + V)), 0.0), 700.0) * smoothstep(28.0, 2.0, distance(p, uEye));
}
// Snow: soft wrapped diffuse that lets light into the shadow side, blue sky fill, glints, and lamp light.
vec3 shadeSnow(vec3 p, vec3 n, vec3 albedo, float sh, float sparkle) {
  vec3 V = normalize(uEye - p);
  float wrap = clamp((dot(n, uSunDir) + 0.25) / 1.25, 0.0, 1.0);
  vec3 c = albedo * (uSunCol * wrap * sh + ambient(n) * 1.05);
  c += uSunCol * sh * sparkle * glint(p, n, V) * 9.0;
  return c + albedo * lamps(p, n);
}
vec3 shade(vec3 p, vec3 n, vec3 albedo, float sh, float spec) {
  vec3 V = normalize(uEye - p);
  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 H = normalize(uSunDir + V);
  vec3 c = albedo * (uSunCol * ndl * sh + ambient(n));
  c += uSunCol * sh * spec * pow(max(dot(n, H), 0.0), 40.0) * ndl;
  return c + albedo * lamps(p, n);
}
`;

// Foliage cards (layers 12 and up) cut out by the foliage atlas. Returns the needles' coverage and,
// where the card faces up (up = its normal's y), the snow lying on it in clumps that follow the soft
// outline of the needles. Mipmaps average coverage away, so it is raised with the mip level.
const CUTOUT = `
uniform sampler2DArray uFoliage;
vec2 cutout(float layer, vec2 uv, vec3 p, float up, float snowy, out vec4 tex) {
  tex = texture(uFoliage, vec3(uv, layer - 12.0));
  vec2 tc = uv * 256.0;
  float lod = 0.5 * log2(max(max(dot(dFdx(tc), dFdx(tc)), dot(dFdy(tc), dFdy(tc))), 1.0));
  float a = tex.a * (1.0 + lod * 0.3);
  float snow = 0.0;
  if (snowy > 0.0 && up > 0.2) {
    float blob = texture(uFoliage, vec3(uv, layer - 12.0), 3.0).a;
    float n = texture(uBump, vec3(p.xz * 1.3 + p.y * 0.7, 0.0)).z;
    snow = snowy * smoothstep(0.2, 0.75, up) * smoothstep(0.4, 0.56, n + up * 0.3 - 0.16) * smoothstep(0.1, 0.28, blob);
  }
  return vec2(a, snow);
}
`;

// Sky: gradient, sun or moon, and at night stars and an aurora.
export const sky = {
  vs: `${HEAD}
in vec2 aCorner;
out vec2 vNdc;
void main() { vNdc = aCorner; gl_Position = vec4(aCorner, 0.9999, 1.0); }`,
  fs: `${HEAD}${COMMON}
in vec2 vNdc;
uniform mat4 uInvViewProj;
void main() {
  vec4 q = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec3 d = normalize(q.xyz / q.w - uEye);
  vec3 c = skyColor(d);
  float sd = dot(d, uSunDir);
  c += uSunCol * smoothstep(0.99975, 0.9999, sd) * 30.0 * (1.0 - uNight);
  // Thin high cirrus by day.
  if (d.y > 0.0) {
    vec2 p = d.xz / (d.y + 0.12);
    float ci = smoothstep(0.55, 0.85, noiseTex(p * 0.11 + vec2(uTime * 0.002, 0.0)) * 0.7 + noiseTex(p * 0.37) * 0.3);
    c = mix(c, uSunCol * 0.18 + uHorizon * 0.8, ci * 0.5 * (1.0 - uNight) * smoothstep(0.0, 0.2, d.y));
  }
  if (uNight > 0.0) {
    float up = smoothstep(-0.02, 0.2, d.y);
    // Moon.
    float md = smoothstep(0.99965, 0.9998, sd);
    float mare = noiseTex(d.xz * 40.0);
    c += vec3(0.85, 0.9, 1.0) * md * (2.2 + mare) * uNight;
    c += vec3(0.25, 0.3, 0.45) * pow(max(sd, 0.0), 300.0) * 0.4 * uNight;
    // Stars, twinkling.
    vec3 sp = d * 300.0;
    vec3 cell = floor(sp);
    float h = hash13(cell);
    float star = step(0.9972, h) * smoothstep(0.45, 0.0, length(fract(sp) - 0.5));
    float tw = 0.65 + 0.35 * sin(uTime * (2.0 + h * 5.0) + h * 80.0);
    c += vec3(0.9, 0.93, 1.0) * star * tw * (0.6 + 3.0 * fract(h * 911.0)) * up * uNight * 0.6;
    // Milky Way: a faint band of dust across the sky.
    float band = exp(-pow(dot(d, normalize(vec3(0.4, 0.55, -0.73))) * 3.2, 2.0));
    c += vec3(0.05, 0.055, 0.075) * band * (0.4 + noiseTex(d.xz * 3.0 + d.y)) * up * uNight * 0.5;
    // Aurora: a band of folded curtains across the northern sky (-z), sampled at rising heights so
    // each fold streaks upward, green at its foot and violet at its top.
    if (d.y > 0.01) {
      vec3 a = vec3(0.0);
      // A per-pixel offset between the sampled heights hides the steps between them.
      float jitter = hash13(vec3(floor(gl_FragCoord.xy), 3.0));
      for (int k = 0; k < 12; k++) {
        float fk = (float(k) + jitter) / 12.0, hgt = 1.0 + fk * 0.8;
        vec2 p = d.xz / d.y * hgt;
        float fold = vnoise(vec2(p.x * 0.35 + uTime * 0.03, 0.5)) * 2.4 + vnoise(vec2(p.x * 1.1 - uTime * 0.05, 3.5)) * 0.6;
        float line = abs(p.y + 2.6 + fold);
        float rays = vnoise(vec2(p.x * 9.0 + fold * 3.0, uTime * 0.25)) * 0.85 + 0.3;
        float curtain = exp(-line * line * 2.0) * rays * rays * 1.3;
        a += curtain * mix(vec3(0.15, 1.0, 0.5), vec3(0.6, 0.2, 0.9), fk * fk) * (1.0 - fk * 0.75);
      }
      c += a * 0.03 * smoothstep(0.01, 0.12, d.y) * uNight;
    }
  }
  outColor = vec4(finish(c), 1.0);
}`,
};

// The far mountain: snow on ledges and gentle slopes, rock on the faces.
export const far = {
  vs: `${HEAD}
in vec3 aPos, aNrm;
uniform mat4 uViewProj;
out vec3 vPos, vNrm;
void main() { vPos = aPos; vNrm = aNrm; gl_Position = uViewProj * vec4(aPos, 1.0); }`,
  fs: `${HEAD}${COMMON}
in vec3 vPos, vNrm;
// The rock height maps' slopes, projected along each axis and blended by the normal: crags and cracks
// at a scale the mesh is too coarse to carry.
vec3 crags(vec3 p, vec3 n0, float k) {
  vec3 w = n0 * n0; w *= w; w /= dot(w, vec3(1.0));
  vec2 gx = texture(uBump, vec3(p.zy / 95.0, 5.0)).xy * 2.0 - 1.0 + (texture(uBump, vec3(p.zy / 31.0, 6.0)).xy - 0.5);
  vec2 gy = texture(uBump, vec3(p.xz / 95.0, 5.0)).xy * 2.0 - 1.0 + (texture(uBump, vec3(p.xz / 31.0, 6.0)).xy - 0.5);
  vec2 gz = texture(uBump, vec3(p.xy / 95.0, 5.0)).xy * 2.0 - 1.0 + (texture(uBump, vec3(p.xy / 31.0, 6.0)).xy - 0.5);
  return normalize(n0 + k * (w.x * vec3(0.0, gx.y, gx.x) + w.y * vec3(gy.x, 0.0, gy.y) + w.z * vec3(gz.x, gz.y, 0.0)));
}
void main() {
  vec3 n0 = normalize(vNrm);
  float dist = distance(vPos, uEye);
  vec3 n = crags(vPos, n0, 1.4 * smoothstep(60.0, 300.0, dist));
  float macro = noiseTex(vPos.xz / 61.0);
  // Snow holds on ledges and in gullies, and thins on the steep faces.
  float snowM = smoothstep(0.58, 0.72, n.y + (macro - 0.5) * 0.45 + (noiseTex(vPos.xz / 9.0) - 0.5) * 0.15);
  float steep = 1.0 - abs(n0.y);
  vec2 side = vec2(vPos.x * 0.7 + vPos.z * 0.7, vPos.y) / 7.0;
  vec3 rockA = mix(texture(uAlbedo, vec3(vPos.xz / 7.0, 5.0)).rgb, texture(uAlbedo, vec3(side, 5.0)).rgb, steep);
  // Strata: bands of paler and darker rock that follow the height, bent by the macro noise.
  float strata = 0.5 + 0.5 * sin(vPos.y * 0.11 + macro * 7.0) * sin(vPos.y * 0.043 + 1.3);
  rockA *= mix(0.4, 0.78, macro) * mix(0.82, 1.12, strata) * vec3(0.95, 0.92, 0.9);
  vec3 snowA = texture(uAlbedo, vec3(vPos.xz / 2.5, 0.0)).rgb;
  float sh = shadowAt(vPos, n);
  vec3 c = snowM > 0.0 ? shadeSnow(vPos, n, snowA, sh, 0.0) : vec3(0.0);
  c = mix(shade(vPos, n, rockA, sh, 0.05), c, snowM);
  outColor = vec4(finish(fog(c, vPos)), 1.0);
}`,
};

// The simulated snowpack: heights straight from the physics memory (ground + snow per cell).
export const grid = {
  vs: `${HEAD}
in vec3 aCell;
uniform mat4 uViewProj;
uniform sampler2D uGround; // r: ground, g: undisturbed snow depth
uniform sampler2D uSnowTex; // r: snow depth now
out vec3 vPos, vNrm;
out float vSnow, vTrod;
float surf(ivec2 c) {
  c = clamp(c, ivec2(0), ivec2(255));
  return texelFetch(uGround, c, 0).r + texelFetch(uSnowTex, c, 0).r;
}
void main() {
  ivec2 c = ivec2(aCell.xy);
  vec2 g = texelFetch(uGround, c, 0).rg;
  float s = texelFetch(uSnowTex, c, 0).r;
  float dx = surf(c + ivec2(1, 0)) - surf(c - ivec2(1, 0));
  float dz = surf(c + ivec2(0, 1)) - surf(c - ivec2(0, 1));
  vNrm = normalize(vec3(-dx, 0.2, -dz));
  vSnow = s;
  vTrod = g.g - s;
  vPos = vec3((aCell.x - 127.5) * 0.1, g.r + s - aCell.z * 1.2, (aCell.y - 127.5) * 0.1);
  gl_Position = uViewProj * vec4(vPos, 1.0);
}`,
  fs: `${HEAD}${COMMON}
in vec3 vPos, vNrm;
in float vSnow, vTrod;
void main() {
  vec3 n = normalize(vNrm);
  vec2 uvS = vPos.xz / 2.5, uvR = vPos.xz / 2.0;
  float hs = texture(uBump, vec3(uvS, 0.0)).z;
  float rockM = 1.0 - smoothstep(0.015, 0.09, vSnow + (hs - 0.5) * 0.05);
  float trod = smoothstep(0.012, 0.07, vTrod) * (1.0 - rockM);
  // Wind-scoured ground is mostly a mat of dead grass over the soil; rock shows where it is steep.
  float mat = texture(uBump, vec3(vPos.xz / 3.1, 0.0)).z;
  float rocky = smoothstep(0.2, 0.45, 1.0 - n.y + (mat - 0.5) * 0.5);
  vec3 groundN = mix(bumpN(7.0, vPos.xz * 0.9, 1.0), bumpN(5.0, uvR, 1.0), rocky);
  vec3 tn = mix(bumpN(0.0, uvS, 0.7 - trod * 0.5), groundN, rockM);
  vec3 N = normalize(n * tn.z + vec3(tn.x, 0.0, tn.y));
  vec3 snowA = texture(uAlbedo, vec3(uvS, 0.0)).rgb * mix(vec3(1.0), vec3(0.8, 0.86, 0.95), trod);
  float straw = texture(uBump, vec3(vPos.xz * 0.9, 7.0)).z;
  float moss = texture(uBump, vec3(vPos.xz / 1.3, 5.0)).z;
  vec3 turf = mix(vec3(0.2, 0.15, 0.09), vec3(0.55, 0.44, 0.27), smoothstep(0.2, 0.8, mat * 0.5 + straw * 0.8 - 0.15));
  turf = mix(turf, vec3(0.26, 0.29, 0.15), smoothstep(0.55, 0.7, moss) * 0.6);
  vec3 rockA = mix(turf, texture(uAlbedo, vec3(uvR, 5.0)).rgb * 0.8, rocky);
  float sh = shadowAt(vPos, n);
  vec3 c = mix(shadeSnow(vPos, N, snowA, sh, 1.0 - trod * 0.85), shade(vPos, N, rockA, sh, 0.05), rockM);
  outColor = vec4(finish(fog(c, vPos)), 1.0);
}`,
};

// Everything built in meshes.js: textured layers 0-7, then log ends, glass, flat colour and ice.
const STATIC_VS = `${HEAD}
in vec3 aPos, aNrm, aTint;
in vec2 aUv;
in vec4 aInfo; // layer, snowy, sway, glow
uniform mat4 uViewProj;
uniform float uTime;
uniform vec3 uWind; // x, z: wind in m/s; y: gust 0..1
out vec3 vPos, vNrm, vTint;
out vec2 vUv;
out vec4 vInfo;
void main() {
  vec3 p = aPos;
  float s = aInfo.z;
  if (s > 0.0) {
    float ph = dot(floor(aPos.xz * 0.4), vec2(1.7, 2.3));
    float slow = sin(uTime * 1.1 + ph) * 0.6 + sin(uTime * 2.3 + ph * 1.3) * 0.4;
    float flutter = sin(uTime * 7.0 + dot(aPos.xz, vec2(13.0, 17.0))) * 0.25;
    vec2 w = uWind.xz * (0.012 + 0.02 * uWind.y);
    p.xz += (w * (1.0 + slow * 0.5) + vec2(0.7, 0.4) * (slow + flutter) * (0.015 + 0.03 * uWind.y)) * s;
  }
  vPos = p; vNrm = aNrm; vUv = aUv; vTint = aTint; vInfo = aInfo;
  gl_Position = uViewProj * vec4(p, 1.0);
}`;

export const statics = {
  vs: STATIC_VS,
  fs: `${HEAD}${COMMON}${CUTOUT}
in vec3 vPos, vNrm, vTint;
in vec2 vUv;
in vec4 vInfo;
uniform float uA2C; // 1 when the canvas is multisampled and alpha to coverage is on
vec3 perturb(vec3 N, vec3 p, vec2 uv, vec3 tn) {
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  vec2 du1 = dFdx(uv), du2 = dFdy(uv);
  vec3 a = cross(dp2, N), b = cross(N, dp1);
  vec3 T = a * du1.x + b * du2.x, B = a * du1.y + b * du2.y;
  float m = max(dot(T, T), dot(B, B));
  if (m < 1e-20) return N;
  float inv = inversesqrt(m);
  return normalize(T * inv * tn.x + B * inv * tn.y + N * tn.z);
}
void main() {
  vec3 V = normalize(uEye - vPos);
  vec3 g = normalize(vNrm);
  if (dot(g, V) < 0.0) g = -g;
  float layer = vInfo.x;
  vec3 albedo = vTint, n = g, emit = vec3(0.0);
  float spec = 0.03, alpha = 1.0, leafSnow = -1.0;
  if (layer > 11.5) {
    vec4 tex;
    vec2 cov = cutout(layer, vUv, vPos, g.y, vInfo.y, tex);
    float a = max(cov.x, cov.y);
    // Sharpen the edge to about a pixel, so alpha to coverage gives crisp, antialiased needles.
    a = (a - 0.5) / max(fwidth(a), 1e-4) + 0.5;
    if (a < (uA2C > 0.5 ? 0.02 : 0.5)) discard;
    alpha = clamp(a, 0.0, 1.0);
    albedo *= tex.rgb;
    leafSnow = clamp(cov.y * 1.6 - cov.x * 0.2, 0.0, 1.0);
    spec = layer > 14.5 && layer < 15.5 ? 0.06 : 0.03;
  } else if (layer < 7.5) {
    albedo *= texture(uAlbedo, vec3(vUv, layer)).rgb;
    n = perturb(g, vPos, vUv, bumpN(layer, vUv, 1.0));
  } else if (layer < 8.5) {
    // Log end: growth rings, a dark bark rim and a couple of drying cracks.
    float r = length(vUv), a = atan(vUv.y, vUv.x);
    float ring = sin(r * 34.0 + sin(a * 3.0 + r * 5.0) * 0.8) * 0.5 + 0.5;
    albedo = mix(vec3(0.55, 0.38, 0.22), vec3(0.8, 0.62, 0.4), ring) * mix(1.0, 0.7, r);
    float crack = smoothstep(0.035, 0.0, abs(sin(a * 1.5 + 0.7)) ) * step(0.15, r);
    albedo *= 1.0 - crack * 0.6;
    if (r > 0.88) albedo = vec3(0.22, 0.15, 0.1);
  } else if (layer < 9.5) {
    // Window glass: sky reflection by day, warm firelight from inside at night.
    albedo = vec3(0.03, 0.035, 0.045);
    float fres = 0.08 + 0.6 * pow(1.0 - max(dot(g, V), 0.0), 4.0);
    emit = skyColor(reflect(-V, g)) * fres;
    float flick = 0.85 + 0.1 * sin(uTime * 8.3 + vPos.x * 3.0) * sin(uTime * 5.1 + vPos.z * 2.0);
    emit += vec3(1.0, 0.5, 0.18) * uGlow * 1.6 * flick * (0.6 + 0.4 * smoothstep(0.6, 0.0, fract(vPos.y * 1.1)));
  } else if (layer > 10.5) {
    albedo = vec3(0.6, 0.74, 0.88);
    spec = 0.9;
    emit = skyColor(reflect(-V, g)) * 0.25;
  }
  emit += vTint * vInfo.w * uGlow * 4.0 * step(layer, 10.5) * step(9.5, layer);
  // Snow lies on upward faces, in clumps, wherever the surface takes it.
  float hs = noiseTex(vPos.xz * 0.9 + vec2(vPos.y * 0.37));
  float cover = vInfo.y * smoothstep(0.5, 0.78, g.y + (hs - 0.5) * 0.9);
  float sh = shadowAt(vPos, g);
  vec3 c = shade(vPos, n, albedo, sh, spec);
  if (leafSnow >= 0.0) {
    // Thin needles and petals let the sun through from behind.
    c += albedo * uSunCol * max(dot(-g, uSunDir), 0.0) * 0.5 * sh;
    vec3 sn = texture(uAlbedo, vec3(vPos.xz / 1.5, 0.0)).rgb;
    c = mix(c, shadeSnow(vPos, normalize(g + vec3(0.0, 0.4, 0.0)), sn, sh, 0.5), leafSnow);
    cover = 0.0;
  }
  if (cover > 0.0) {
    vec3 sn = texture(uAlbedo, vec3(vPos.xz / 1.5, 0.0)).rgb;
    c = mix(c, shadeSnow(vPos, normalize(g + vec3(0.0, 0.3, 0.0)), sn, sh, 0.6), cover);
  }
  c += emit;
  outColor = vec4(finish(fog(c, vPos)), alpha);
}`,
};

// Depth only, from the sun or moon.
export const shadowStatic = {
  vs: STATIC_VS,
  fs: `${HEAD}uniform sampler2DArray uBump;${CUTOUT}
in vec3 vPos, vNrm, vTint;
in vec2 vUv;
in vec4 vInfo;
out vec4 o;
void main() {
  if (vInfo.x > 11.5) {
    vec4 tex;
    vec2 cov = cutout(vInfo.x, vUv, vPos, abs(normalize(vNrm).y), vInfo.y, tex);
    if (max(cov.x, cov.y) < 0.5) discard;
  }
  o = vec4(1.0);
}`,
};
export const shadowGrid = { vs: grid.vs, fs: `${HEAD}out vec4 o; void main() { o = vec4(1.0); }` };

// The sea of cloud filling the valleys far below, with the distant peaks standing out of it.
export const clouds = {
  vs: `${HEAD}
in vec2 aCorner;
uniform mat4 uViewProj;
uniform float uCloudY;
out vec3 vPos;
void main() { vPos = vec3(aCorner.x * 14000.0, uCloudY, aCorner.y * 14000.0); gl_Position = uViewProj * vec4(vPos, 1.0); }`,
  fs: `${HEAD}${COMMON}
in vec3 vPos;
void main() {
  vec2 uv = vPos.xz / 2300.0 + vec2(uTime * 0.0012, uTime * 0.0005);
  float d = noiseTex(uv) * 0.45 + noiseTex(uv * 2.7 + 0.31) * 0.3 + noiseTex(uv * 8.3 + 0.77) * 0.25;
  d = clamp((d - 0.3) * 2.2, 0.0, 1.0);
  float e = 1.0 / 900.0;
  float dx = noiseTex(uv * 2.7 + vec2(e, 0.0)) - noiseTex(uv * 2.7 - vec2(e, 0.0));
  float dz = noiseTex(uv * 2.7 + vec2(0.0, e)) - noiseTex(uv * 2.7 - vec2(0.0, e));
  vec3 n = normalize(vec3(-dx * 6.0, 1.0, -dz * 6.0));
  float a = smoothstep(0.05, 0.35, d);
  // Billow tops catch the sun; the troughs between them sink into blue shade.
  float lit = clamp(dot(n, uSunDir) * 0.7 + 0.45, 0.0, 1.0);
  vec3 c = uSunCol * lit * (0.2 + 0.55 * d) * (0.35 + uSunDir.y) + ambient(n) * (0.55 + 0.6 * d);
  outColor = vec4(finish(fog(c, vPos)), 1.0) * a;
}`,
};

// Camera-facing quads: falling snow (mode 0), spray and snowballs in flight (1), chimney smoke (2),
// window halos (3, additive) and the snowball you hold (4, a lit sphere).
export const sprites = {
  vs: `${HEAD}
in vec2 aCorner;
in float aX, aY, aZ, aW, aV;
uniform mat4 uView, uProj;
uniform int uMode;
uniform float uPx; // pixels per metre at one metre away
out vec2 vC;
out float vA, vSeed;
out vec3 vPosW;
void main() {
  vec3 p = vec3(aX, aY, aZ);
  float size = aW, alpha = aV;
  vSeed = 0.0;
  if (uMode == 0) { size = 0.008 + 0.011 * fract(aW * 7.31); alpha = 1.0; vSeed = aW; }
  if (uMode == 2) {
    float age = aW;
    size = 0.1 + age * 0.15;
    alpha = smoothstep(0.0, 0.4, age) * pow(max(1.0 - age / 6.0, 0.0), 1.5) * 0.5;
    vSeed = aV;
  }
  vec4 vp = uView * vec4(p, 1.0);
  float depth = -vp.z;
  if (uMode <= 1) {
    // Keep far flakes at least 1.5 pixels wide and dim them instead, so they do not shimmer.
    float px = size * uPx / max(depth, 0.01);
    float grow = max(1.5 / max(px, 1e-4), 1.0);
    size *= grow;
    alpha *= 1.0 / (grow * grow) * smoothstep(0.15, 0.6, depth);
  }
  vec2 c = aCorner;
  if (uMode == 2) {
    float a = vSeed * 6.283 + aW * 0.25;
    c = mat2(cos(a), sin(a), -sin(a), cos(a)) * c;
  }
  vp.xy += c * size;
  gl_Position = uProj * vp;
  vC = aCorner;
  vA = alpha;
  vPosW = p;
}`,
  fs: `${HEAD}${COMMON}
in vec2 vC;
in float vA, vSeed;
in vec3 vPosW;
uniform int uMode;
uniform vec3 uColor, uCamRight, uCamUp;
void main() {
  float r2 = dot(vC, vC);
  if (r2 > 1.0) discard;
  if (uMode == 3) { outColor = vec4(uColor * exp(-r2 * 5.0) * vA, 0.0); return; }
  if (uMode == 4) {
    vec3 n = normalize(uCamRight * vC.x + uCamUp * vC.y + normalize(uEye - vPosW) * sqrt(1.0 - r2));
    float lumpy = noiseTex(vC * 0.4 + 0.2);
    vec3 c = shadeSnow(vPosW, n, vec3(0.92) * (0.9 + lumpy * 0.15), 1.0, 0.0);
    outColor = vec4(finish(c), 1.0);
    return;
  }
  float a;
  vec3 col = uColor;
  if (uMode == 2) {
    float puff = noiseTex(vC * 0.45 + vec2(vSeed * 7.0, vSeed * 3.0)) * 0.6 + noiseTex(vC * 1.3 + vSeed * 5.0) * 0.4;
    a = smoothstep(1.0, 0.0, r2) * smoothstep(0.25, 0.65, puff + (1.0 - r2) * 0.25) * vA;
    col *= 0.85 + puff * 0.3;
  } else {
    a = smoothstep(1.0, 0.15, r2) * vA;
  }
  outColor = vec4(finish(col) * a, a);
}`,
};
