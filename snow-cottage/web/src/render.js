// The WebGL2 renderer. Each frame it uploads the snowpack straight from the physics memory, then
// draws the sky, the far mountain and cloud sea, the snowpack, the static scene, smoke and snow.
// Far and near things are drawn with separate depth ranges so a 24-bit depth buffer covers
// 5 cm to 14 km without z-fighting.
import { FLAKES, GRID, PUFFS } from "./physics.js";
import { m4, v3 } from "./math.js";
import * as S from "./shaders.js";
import { STRIDE } from "./meshes.js";

const LAYERS = 8;
const FOLIAGE = 5;
const TILE = 256;
const SHADOW = 2048;
const CLOUD_Y = -110; // top of the sea of cloud, in metres below the summit
// How strongly each layer's height map bends its normals (snow, logs, planks, stone, shingles, rock, bark, needles).
const BUMP = [2.5, 3.5, 3.0, 7.0, 6.0, 5.0, 7.0, 4.0];

export async function createRenderer(canvas, scene) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("This page needs WebGL2.");
  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");

  function program({ vs, fs }) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + "\n" + src.split("\n").map((l, i) => `${i + 1}: ${l}`).join("\n"));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const loc = new Map();
    const u = (name) => {
      if (!loc.has(name)) loc.set(name, gl.getUniformLocation(p, name));
      return loc.get(name);
    };
    return { p, u, a: (name) => gl.getAttribLocation(p, name) };
  }
  const P = {
    sky: program(S.sky), far: program(S.far), grid: program(S.grid), statics: program(S.statics),
    shadowStatic: program(S.shadowStatic), shadowGrid: program(S.shadowGrid), clouds: program(S.clouds), sprites: program(S.sprites),
  };

  // ---- textures ----
  const texArray = (unit, data, internal, srgbImage, layers = LAYERS) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t);
    if (srgbImage) gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, internal, TILE, TILE, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, srgbImage);
    else gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, internal, TILE, TILE, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    return t;
  };
  texArray(0, null, gl.SRGB8_ALPHA8, scene.atlasColor);
  texArray(1, bumpFromHeight(scene.atlasHeight), gl.RGBA8, null);
  texArray(5, null, gl.SRGB8_ALPHA8, scene.atlasFoliage, FOLIAGE);
  const a2c = gl.getParameter(gl.SAMPLES) > 1;

  const floatTex = (unit, internal, format, data) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, GRID, GRID, 0, format, gl.FLOAT, data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const rg = new Float32Array(GRID * GRID * 2);
  for (let k = 0; k < GRID * GRID; k++) { rg[k * 2] = scene.phys.ground[k]; rg[k * 2 + 1] = scene.undisturbed[k]; }
  floatTex(2, gl.RG32F, gl.RG, rg);
  const snowTex = floatTex(3, gl.R32F, gl.RED, scene.phys.snow);

  const shadowTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE4);
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const shadowFb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // ---- geometry ----
  const buffer = (data, target = gl.ARRAY_BUFFER, usage = gl.STATIC_DRAW) => {
    const b = gl.createBuffer();
    gl.bindBuffer(target, b);
    gl.bufferData(target, data, usage);
    return b;
  };
  // attrs: [name, size, offset in floats] over an interleaved buffer of `stride` floats.
  const vao = (prog, buf, stride, attrs, indices) => {
    const v = gl.createVertexArray();
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    for (const [name, size, off] of attrs) {
      const l = prog.a(name);
      if (l < 0) continue;
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride * 4, off * 4);
    }
    if (indices) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer(indices, gl.ELEMENT_ARRAY_BUFFER));
    gl.bindVertexArray(null);
    return v;
  };
  const staticBuf = buffer(scene.statics.vertices);
  const staticIdx = buffer(scene.statics.indices, gl.ELEMENT_ARRAY_BUFFER);
  const staticAttrs = [["aPos", 3, 0], ["aNrm", 3, 3], ["aUv", 2, 6], ["aTint", 3, 8], ["aInfo", 4, 11]];
  const staticVao = (prog) => {
    const v = vao(prog, staticBuf, STRIDE, staticAttrs);
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, staticIdx);
    gl.bindVertexArray(null);
    return v;
  };
  const meshes = {
    statics: { vao: staticVao(P.statics), shadow: staticVao(P.shadowStatic), count: scene.statics.indices.length },
    grid: { count: scene.grid.indices.length },
    far: { vao: vao(P.far, buffer(scene.far.vertices), 6, [["aPos", 3, 0], ["aNrm", 3, 3]], scene.far.indices), count: scene.far.indices.length },
  };
  const gridBuf = buffer(scene.grid.vertices), gridIdx = buffer(scene.grid.indices, gl.ELEMENT_ARRAY_BUFFER);
  for (const [key, prog] of [["vao", P.grid], ["shadow", P.shadowGrid]]) {
    meshes.grid[key] = vao(prog, gridBuf, 3, [["aCell", 3, 0]]);
    gl.bindVertexArray(meshes.grid[key]);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gridIdx);
    gl.bindVertexArray(null);
  }
  const quad = buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
  const fullscreen = vao(P.sky, quad, 2, [["aCorner", 2, 0]]);
  const cloudVao = vao(P.clouds, quad, 2, [["aCorner", 2, 0]]);

  // Sprites: one quad, instanced, with x, y, z, w, v per instance from separate buffers.
  const spriteVao = (sources) => {
    const v = gl.createVertexArray();
    gl.bindVertexArray(v);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    const c = P.sprites.a("aCorner");
    gl.enableVertexAttribArray(c);
    gl.vertexAttribPointer(c, 2, gl.FLOAT, false, 0, 0);
    for (const [name, buf, stride, off] of sources) {
      const l = P.sprites.a(name);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(l);
      gl.vertexAttribPointer(l, 1, gl.FLOAT, false, stride * 4, off * 4);
      gl.vertexAttribDivisor(l, 1);
    }
    gl.bindVertexArray(null);
    return v;
  };
  const dyn = (n) => buffer(new Float32Array(n), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
  const flakeBufs = [dyn(FLAKES), dyn(FLAKES), dyn(FLAKES), dyn(FLAKES)];
  const smokeBufs = [dyn(PUFFS), dyn(PUFFS), dyn(PUFFS), dyn(PUFFS), dyn(PUFFS)];
  const MAX_PARTS = 1024;
  const partBuf = dyn(MAX_PARTS * 5);
  const sprite = {
    flakes: spriteVao(["aX", "aY", "aZ", "aW"].map((n, k) => [n, flakeBufs[k], 1, 0]).concat([["aV", flakeBufs[3], 1, 0]])),
    smoke: spriteVao(["aX", "aY", "aZ", "aW", "aV"].map((n, k) => [n, smokeBufs[k], 1, 0])),
    parts: spriteVao(["aX", "aY", "aZ", "aW", "aV"].map((n, k) => [n, partBuf, 5, k])),
  };
  // Flake seeds never change; upload them once.
  gl.bindBuffer(gl.ARRAY_BUFFER, flakeBufs[3]);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, scene.phys.flakeSeed);

  // ---- per-frame state ----
  const units = (prog) => {
    gl.useProgram(prog.p);
    gl.uniform1i(prog.u("uAlbedo"), 0);
    gl.uniform1i(prog.u("uBump"), 1);
    gl.uniform1i(prog.u("uGround"), 2);
    gl.uniform1i(prog.u("uSnowTex"), 3);
    gl.uniform1i(prog.u("uShadow"), 4);
    gl.uniform1i(prog.u("uFoliage"), 5);
  };
  Object.values(P).forEach(units);

  let shadowMat = m4.identity(), shadowKey = "";
  let width = 0, height = 0, scale = 1;

  function common(prog, f, viewProj) {
    gl.useProgram(prog.p);
    const u = prog.u;
    gl.uniformMatrix4fv(u("uViewProj"), false, viewProj);
    gl.uniform3fv(u("uEye"), f.eye);
    gl.uniform3fv(u("uSunDir"), f.light.sunDir);
    gl.uniform3fv(u("uSunCol"), f.light.sunCol);
    gl.uniform3fv(u("uZenith"), f.light.zenith);
    gl.uniform3fv(u("uHorizon"), f.light.horizon);
    gl.uniform3fv(u("uBounce"), f.light.bounce);
    gl.uniform3fv(u("uLampCol"), f.light.lampCol);
    gl.uniform1f(u("uFogDen"), f.light.fog);
    gl.uniform1f(u("uExposure"), f.light.exposure);
    gl.uniform1f(u("uNight"), f.light.night);
    gl.uniform1f(u("uGlow"), f.light.glow);
    gl.uniform1f(u("uTime"), f.time);
    gl.uniform3f(u("uWind"), f.wind[0], f.gust, f.wind[1]);
    gl.uniform4fv(u("uLamp[0]"), scene.lamps.pos);
    gl.uniform3fv(u("uLampDir[0]"), scene.lamps.dir);
    gl.uniformMatrix4fv(u("uShadowMat"), false, shadowMat);
    gl.uniform1f(u("uA2C"), a2c ? 1 : 0);
  }

  function drawShadows(f) {
    const L = f.light.sunDir;
    const key = L.map((x) => x.toFixed(4)).join();
    if (key === shadowKey) return;
    shadowKey = key;
    const c = [-1, 0, -2];
    const view = m4.lookAt(v3.add(c, v3.scale(L, 60)), c, Math.abs(L[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0]);
    const vp = m4.multiply(m4.ortho(-19, 19, -19, 19, 1, 130), view);
    shadowMat = vp;
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFb);
    gl.viewport(0, 0, SHADOW, SHADOW);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 3);
    for (const [prog, mesh] of [[P.shadowStatic, meshes.statics], [P.shadowGrid, meshes.grid]]) {
      common(prog, f, vp);
      gl.bindVertexArray(mesh.shadow);
      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * scale;
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (w !== width || h !== height) { canvas.width = width = w; canvas.height = height = h; }
  }

  // f: { eye, yaw, pitch, fov, time, wind, gust, light, snowfall, parts, partCount, ball }
  function draw(f) {
    resize();
    const phys = scene.phys;
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, snowTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GRID, GRID, gl.RED, gl.FLOAT, phys.snow);
    drawShadows(f);

    const aspect = width / height;
    const fwd = [Math.sin(f.yaw) * Math.cos(f.pitch), Math.sin(f.pitch), -Math.cos(f.yaw) * Math.cos(f.pitch)];
    const view = m4.lookAt(f.eye, v3.add(f.eye, fwd), [0, 1, 0]);
    const nearVP = m4.multiply(m4.perspective(f.fov, aspect, 0.05, 420), view);
    const farVP = m4.multiply(m4.perspective(f.fov, aspect, 300, 15000), view);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, width, height);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // Sky.
    gl.disable(gl.DEPTH_TEST);
    common(P.sky, f, farVP);
    gl.uniformMatrix4fv(P.sky.u("uInvViewProj"), false, m4.invert(m4.multiply(m4.perspective(f.fov, aspect, 1, 100), view)));
    gl.bindVertexArray(fullscreen);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.DEPTH_TEST);

    // Far range first, then clear depth and draw the near range over it.
    for (const vp of [farVP, nearVP]) {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      common(P.far, f, vp);
      gl.bindVertexArray(meshes.far.vao);
      gl.drawElements(gl.TRIANGLES, meshes.far.count, gl.UNSIGNED_INT, 0);
      if (vp === nearVP) {
        common(P.grid, f, vp);
        gl.bindVertexArray(meshes.grid.vao);
        gl.drawElements(gl.TRIANGLES, meshes.grid.count, gl.UNSIGNED_INT, 0);
        common(P.statics, f, vp);
        gl.bindVertexArray(meshes.statics.vao);
        if (a2c) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        gl.drawElements(gl.TRIANGLES, meshes.statics.count, gl.UNSIGNED_INT, 0);
        gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      common(P.clouds, f, vp);
      gl.uniform1f(P.clouds.u("uCloudY"), CLOUD_Y);
      gl.bindVertexArray(cloudVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    // Sprites, blended over the near range.
    const proj = m4.perspective(f.fov, aspect, 0.05, 420);
    const sp = P.sprites;
    common(sp, f, nearVP);
    gl.uniformMatrix4fv(sp.u("uView"), false, view);
    gl.uniformMatrix4fv(sp.u("uProj"), false, proj);
    gl.uniform1f(sp.u("uPx"), (proj[5] * height) / 2);
    gl.uniform3f(sp.u("uCamRight"), view[0], view[4], view[8]);
    gl.uniform3f(sp.u("uCamUp"), view[1], view[5], view[9]);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    const upload = (bufs, arrays) => bufs.forEach((b, k) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferSubData(gl.ARRAY_BUFFER, 0, arrays[k]); });
    upload(smokeBufs, [phys.smokeX, phys.smokeY, phys.smokeZ, phys.smokeAge, phys.smokeSeed]);
    gl.uniform1i(sp.u("uMode"), 2);
    gl.uniform3fv(sp.u("uColor"), f.light.smoke);
    gl.bindVertexArray(sprite.smoke);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, PUFFS);
    const flakes = Math.round(FLAKES * f.snowfall);
    if (flakes > 0) {
      upload(flakeBufs.slice(0, 3), [phys.flakeX, phys.flakeY, phys.flakeZ]);
      gl.uniform1i(sp.u("uMode"), 0);
      gl.uniform3fv(sp.u("uColor"), f.light.flake);
      gl.bindVertexArray(sprite.flakes);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, flakes);
    }
    const n = Math.min(f.partCount, MAX_PARTS);
    if (n > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, partBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.parts, 0, n * 5);
      gl.uniform1i(sp.u("uMode"), 1);
      gl.uniform3fv(sp.u("uColor"), f.light.flake);
      gl.bindVertexArray(sprite.parts);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    }
    if (f.light.glow > 0.05) {
      gl.bindBuffer(gl.ARRAY_BUFFER, partBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, scene.halos);
      gl.uniform1i(sp.u("uMode"), 3);
      gl.uniform3fv(sp.u("uColor"), v3.scale([1.0, 0.55, 0.22], f.light.glow * 0.35));
      gl.bindVertexArray(sprite.parts);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, scene.halos.length / 5);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    if (f.ball) {
      gl.bindBuffer(gl.ARRAY_BUFFER, partBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.ball);
      gl.uniform1i(sp.u("uMode"), 4);
      gl.bindVertexArray(sprite.parts);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, f.ball.length / 5);
    }
    gl.bindVertexArray(null);
    return { view, nearVP, width, height };
  }

  // Lower the resolution while frames run slow (software GL), raise it again when they recover.
  let fixed = false;
  function adapt(ms) {
    if (fixed) return;
    const next = ms > 45 ? Math.max(0.5, scale - 0.1) : ms < 22 ? Math.min(1, scale + 0.05) : scale;
    if (Math.abs(next - scale) > 1e-3) scale = next;
  }
  const fix = (s) => { scale = s; fixed = true; };

  return { kind: "webgl2", draw, adapt, fix, get scale() { return scale; } };
}

// Tangent-space normals from the height atlas: per layer, central differences that wrap within the
// tile, so the normals tile exactly as the heights do. Height goes along in z for other uses.
function bumpFromHeight(img) {
  const c = document.createElement("canvas");
  c.width = TILE;
  c.height = TILE * LAYERS;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const src = g.getImageData(0, 0, TILE, TILE * LAYERS).data;
  const out = new Uint8Array(TILE * TILE * LAYERS * 4);
  for (let l = 0; l < LAYERS; l++) {
    const h = (x, y) => src[((l * TILE + (y & 255)) * TILE + (x & 255)) * 4] / 255;
    for (let y = 0; y < TILE; y++)
      for (let x = 0; x < TILE; x++) {
        const dx = (h(x + 1, y) - h(x - 1, y)) * BUMP[l], dy = (h(x, y + 1) - h(x, y - 1)) * BUMP[l];
        const inv = 1 / Math.hypot(dx, dy, 1), o = ((l * TILE + y) * TILE + x) * 4;
        out[o] = (-dx * inv * 0.5 + 0.5) * 255;
        out[o + 1] = (-dy * inv * 0.5 + 0.5) * 255;
        out[o + 2] = h(x, y) * 255;
        out[o + 3] = 255;
      }
  }
  return out;
}
