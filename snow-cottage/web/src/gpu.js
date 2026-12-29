// The WebGPU renderer, built on vgpu. At load, vgpu paints the 13 materials (materials/*.wgsl) into
// one texture array, and a compute pass (bake.wgsl) adds their normal maps and mipmaps. Each frame the
// snowpack, flakes and smoke go to the GPU straight from the physics memory, the shadow map is redrawn
// when the sun has moved, and one pass draws everything in scene.wgsl.
import { compute, draw, effect, frame, geometry, init, sampler, storage, surface, target, texture } from "vgpu";
import { FLAKES, GRID, PUFFS } from "./physics.js";
import { m4, v3 } from "./math.js";
import { STRIDE } from "./meshes.js";
import shader from "./scene.wgsl";
import bakeShader from "./bake.wgsl";
import snow from "../../materials/snow.wgsl";
import logs from "../../materials/logs.wgsl";
import planks from "../../materials/planks.wgsl";
import stone from "../../materials/stone.wgsl";
import shingles from "../../materials/shingles.wgsl";
import rock from "../../materials/rock.wgsl";
import bark from "../../materials/bark.wgsl";
import needles from "../../materials/needles.wgsl";
import bough from "../../materials/foliage/bough.wgsl";
import blades from "../../materials/foliage/blades.wgsl";
import heath from "../../materials/foliage/heath.wgsl";
import rose from "../../materials/foliage/rose.wgsl";
import tuft from "../../materials/foliage/tuft.wgsl";

// Texture array layers, as scene.wgsl reads them: materials 0-7, their normals 8-15, foliage 16-20.
const MATERIALS = [snow, logs, planks, stone, shingles, rock, bark, needles];
const FOLIAGE = [bough, blades, heath, rose, tuft];
const TILE = 256, MIPS = 9, LAYERS = 21;
const SHADOW = 2048;
const NEAR = 0.05;
const CLOUD_Y = -110; // top of the sea of cloud, in metres below the summit
// Flakes then smoke in the physics memory (physics.js), uploaded as one block.
const PTS = 0x90000, PTS_FLOATS = (0xa0a00 - 0x90000) / 4;
// Sprite slots in the parts buffer: spray from main.js, then the window halos, then snowballs held or flying.
const MAX_PARTS = 1024, HALOS = MAX_PARTS, BALLS = HALOS + 8, MAX_BALLS = 32;

// vgpu renders each material into a tile, which is copied into its layer of the array.
function paint(gpu) {
  const tex = texture(gpu, {
    kind: "2d-array", size: [TILE, TILE], layers: LAYERS, format: "rgba8unorm", mipLevelCount: MIPS,
    usage: ["texture_binding", "storage_binding", "copy_dst"],
  });
  const tile = target(gpu, { size: [TILE, TILE] });
  const into = (layer) => {
    const enc = gpu.gpu.createCommandEncoder();
    enc.copyTextureToTexture({ texture: tile.color.gpu }, { texture: tex.gpu, origin: [0, 0, layer] }, [TILE, TILE]);
    gpu.gpu.queue.submit([enc.finish()]);
  };
  MATERIALS.forEach((m, k) => { effect(gpu, m, { set: { bake: { offset: [0, 0] } } }).draw(tile); into(k); });
  FOLIAGE.forEach((m, k) => { effect(gpu, m).draw(tile); into(16 + k); });
  const view = (layer, count, mip) => tex.gpu.createView({ dimension: "2d-array", baseArrayLayer: layer, arrayLayerCount: count, baseMipLevel: mip, mipLevelCount: 1 });
  compute(gpu, bakeShader, { entry: "bump", set: { src: view(0, 8, 0), dst: view(8, 8, 0) } }).dispatch(TILE / 8, TILE / 8, 8);
  const down = compute(gpu, bakeShader, { entry: "down", set: { src: view(0, LAYERS, 0), dst: view(0, LAYERS, 1) } });
  for (let m = 1; m < MIPS; m++) {
    down.set({ src: view(0, LAYERS, m - 1), dst: view(0, LAYERS, m) });
    down.dispatch(Math.ceil((TILE >> m) / 8), Math.ceil((TILE >> m) / 8), LAYERS);
  }
  return tex;
}

// world: { phys, undisturbed, statics, grid, far, lamps: { pos, dir } (vec4s), halos }
export async function createRenderer(canvas, world, { scale = 1 } = {}) {
  if (!navigator.gpu) throw new Error("This page needs WebGPU: a recent Chrome, Edge or Safari.");
  const gpu = await init({ powerPreference: "high-performance" });
  gpu.onError((err) => console.error(err));
  const screen = surface(gpu, canvas, { depth: "depth32float", msaa: true, dpr: Math.min(devicePixelRatio || 1, 2) * scale });
  const shadow = target(gpu, { size: [SHADOW, SHADOW], format: "r8unorm", depth: "depth32float" });
  const phys = world.phys;

  const readOnly = (bytes, data) => {
    const b = storage(gpu, bytes, "read");
    if (data) b.write(data);
    return b;
  };
  const rg = new Float32Array(GRID * GRID * 2);
  for (let k = 0; k < GRID * GRID; k++) { rg[k * 2] = phys.ground[k]; rg[k * 2 + 1] = world.undisturbed[k]; }
  const snowBuf = readOnly(GRID * GRID * 4), pts = readOnly(PTS_FLOATS * 4);
  const partData = new Float32Array((BALLS + MAX_BALLS) * 5), parts = readOnly(partData.byteLength);
  partData.set(world.halos, HALOS * 5);
  const bind = {
    tex: paint(gpu),
    smp: sampler(gpu, { addressModeU: "repeat", addressModeV: "repeat", magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", maxAnisotropy: 8 }),
    shadowMap: shadow,
    shadowSmp: sampler(gpu, { compare: "less-equal", magFilter: "linear", minFilter: "linear" }),
    ground: readOnly(rg.byteLength, rg), snow: snowBuf, pts, parts,
    sp: { color: [0, 0, 0], mode: 0, base: 0 },
  };

  const mesh = (m, attributes, stride) => geometry(gpu, { buffers: [{ attributes, data: m.vertices, stride: stride * 4 }], indices: m.indices });
  const statics = mesh(world.statics, { pos: "float32x3", nrm: "float32x3", uv: "float32x2", tint: "float32x3", info: "float32x4" }, STRIDE);
  const grid = mesh(world.grid, { cell: "float32x3" }, 3);
  const over = { write: false, compare: "greater-equal" };
  const pass = (vertex, fragment, opts) => draw(gpu, { shader, entry: { vertex, fragment }, set: bind, depth: { compare: "greater-equal" }, ...opts });
  const D = {
    sky: pass("vs_sky", "fs_sky", { depth: false, vertices: 3 }),
    far: pass("vs_far", "fs_far", { geometry: mesh(world.far, { pos: "float32x3", nrm: "float32x3" }, 6) }),
    grid: pass("vs_grid", "fs_grid", { geometry: grid }),
    statics: pass("vs_static", "fs_static", { geometry: statics, multisample: { alphaToCoverage: true } }),
    clouds: pass("vs_cloud", "fs_cloud", { vertices: 6, blend: "premultiplied", depth: over }),
    sprites: pass("vs_sprite", "fs_sprite", { vertices: 6, blend: "premultiplied", depth: over }),
  };
  // Shadow casters cannot sample the map they draw into, so they bind a stand-in.
  const caster = { ...bind, shadowMap: target(gpu, { size: [1, 1], format: "r8unorm", depth: "depth32float" }) };
  const S = [
    draw(gpu, { shader, entry: { vertex: "vs_grid", fragment: "fs_shadow" }, geometry: grid, set: caster, depth: { biasSlopeScale: 1.5 } }),
    draw(gpu, { shader, entry: { vertex: "vs_static", fragment: "fs_shadow_static" }, geometry: statics, set: caster, depth: { biasSlopeScale: 1.5 } }),
  ];

  let shadowKey = "", shadowMat = m4.identity();
  // f: { eye, yaw, pitch, fov, time, wind, gust, light, snowfall, parts, partCount, ball }
  function render(f) {
    const [width, height] = screen.size, aspect = width / height, L = f.light;
    const fwd = [Math.sin(f.yaw) * Math.cos(f.pitch), Math.sin(f.pitch), -Math.cos(f.yaw) * Math.cos(f.pitch)];
    const view = m4.lookAt(f.eye, v3.add(f.eye, fwd), [0, 1, 0]);
    const right = [view[0], view[4], view[8]], up = [view[1], view[5], view[9]];
    const tanY = Math.tan(f.fov / 2), tanX = tanY * aspect;
    // Reversed depth with the far plane at infinity: 1 at NEAR, falling to 0 at the horizon.
    const proj = new Float32Array([1 / tanX, 0, 0, 0, 0, 1 / tanY, 0, 0, 0, 0, 0, -1, 0, 0, NEAR, 0]);

    const key = L.sunDir.map((x) => x.toFixed(4)).join();
    const redrawShadow = key !== shadowKey;
    if (redrawShadow) {
      shadowKey = key;
      const c = [-1, 0, -2];
      const sunView = m4.lookAt(v3.add(c, v3.scale(L.sunDir, 60)), c, Math.abs(L.sunDir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0]);
      shadowMat = m4.multiply(m4.ortho(-19, 19, -19, 19, 1, 130), sunView);
    }
    const u = {
      viewProj: m4.multiply(proj, view), view, proj, shadowMat,
      eye: f.eye, time: f.time, sunDir: L.sunDir, fogDen: L.fog, sunCol: L.sunCol, exposure: L.exposure,
      zenith: L.zenith, night: L.night, horizon: L.horizon, glow: L.glow, bounce: L.bounce, px: height / (2 * tanY),
      lampCol: L.lampCol, cloudY: CLOUD_Y, wind: [f.wind[0], f.gust, f.wind[1]], tanX,
      camRight: right, tanY, camUp: up, camFwd: fwd, lamp: world.lamps.pos, lampDir: world.lamps.dir,
    };
    for (const d of Object.values(D)) d.set({ u });
    if (redrawShadow) for (const d of S) d.set({ u: { ...u, viewProj: shadowMat } });

    snowBuf.write(phys.snow);
    pts.write(new Float32Array(phys.buffer, PTS, PTS_FLOATS));
    const n = Math.min(f.partCount, MAX_PARTS), balls = f.ball ? Math.min(f.ball.length / 5, MAX_BALLS) : 0;
    partData.set(f.parts.subarray(0, n * 5));
    if (balls) partData.set(f.ball.subarray(0, balls * 5), BALLS * 5);
    parts.write(partData);

    const { done } = frame(gpu, (fr) => {
      if (redrawShadow) fr.pass(shadow, (p) => S.forEach((d) => p.draw(d)));
      fr.pass({ target: screen, clearDepth: 0 }, (p) => {
        for (const d of [D.sky, D.far, D.grid, D.statics, D.clouds]) p.draw(d);
        const sprites = (mode, color, instances, base = 0) => {
          if (instances <= 0) return;
          D.sprites.set({ sp: { mode, color, base } });
          p.draw(D.sprites, { instances });
        };
        sprites(2, L.smoke, PUFFS);
        sprites(0, L.flake, Math.round(FLAKES * f.snowfall));
        sprites(1, L.flake, n);
        if (L.glow > 0.05) sprites(3, v3.scale([1.0, 0.55, 0.22], L.glow * 0.35), world.halos.length / 5, HALOS);
        sprites(4, [1, 1, 1], balls, BALLS);
      });
    });
    // What main.js needs to turn a screen point into a ray, and when the GPU has finished this frame.
    return { fwd, right, up, tanX, tanY, done };
  }

  // The frame just drawn as a PNG data URL; call it right after draw, before the browser presents.
  async function capture() {
    const [w, h] = screen.size, px = await screen.color.read({ mipLevel: 0, region: "all" });
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(px.buffer, px.byteOffset, w * h * 4), w, h), 0, 0);
    return c.toDataURL("image/png");
  }

  return { draw: render, capture };
}
