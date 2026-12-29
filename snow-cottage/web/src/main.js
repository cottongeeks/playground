// Boots the summit: physics (wasm, or its JS twin), the snowpack, geometry, renderer, sound and
// input, then runs the frame loop. Each frame the wind blows the flakes and the chimney smoke, the
// walker's boots and any snowballs press into the snowpack, and one band of rows settles.
import wasmBytes from "../../snow.wasm";
import atlasColorUrl from "../../materials/atlas-color.webp";
import atlasHeightUrl from "../../materials/atlas-height.webp";
import atlasFoliageUrl from "../../materials/atlas-foliage.webp";
import { BYTES, FLAKES, PUFFS, createPhysics, jsPhysics } from "./physics.js";
import { CAP, COTTAGE, HALF, START, TALUS, TREES, ROCKS, collide, seedSnowpack, toGrid } from "./world.js";
import { CHIMNEY, LIGHTS, buildFar, buildGrid, buildStatic } from "./meshes.js";
import { createRenderer } from "./render.js";
import { createCpuRenderer } from "./cpu.js";
import { createAudio } from "./audio.js";
import { clamp, m4, mix, noise2, random, smoothstep, v3 } from "./math.js";

const $ = (s) => document.querySelector(s);
const status = $("#status");
const say = (text) => { status.textContent = text; status.hidden = !text; };

const dirFrom = (az, el) => [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
// Light, weather and exposure for each time of day. Radiance is linear; exposure maps it to the screen.
const PRESETS = {
  day: {
    sunDir: dirFrom(0.7, 0.58), sunCol: [3.1, 2.95, 2.7], zenith: [0.12, 0.28, 0.7], horizon: [0.58, 0.7, 0.88],
    bounce: [0.5, 0.55, 0.62], lampCol: [1.0, 0.55, 0.25], fog: 1 / 7500, exposure: 0.5, night: 0, glow: 0.1, snowfall: 0.16, wind: 1.6,
  },
  sunset: {
    sunDir: dirFrom(-1.2, 0.075), sunCol: [2.8, 1.3, 0.52], zenith: [0.1, 0.13, 0.32], horizon: [1.05, 0.55, 0.32],
    bounce: [0.3, 0.25, 0.3], lampCol: [1.0, 0.55, 0.25], fog: 1 / 6500, exposure: 0.85, night: 0, glow: 0.5, snowfall: 0.05, wind: 0.8,
  },
  night: {
    sunDir: dirFrom(0.95, 0.72), sunCol: [0.12, 0.16, 0.28], zenith: [0.003, 0.006, 0.018], horizon: [0.018, 0.027, 0.055],
    bounce: [0.012, 0.016, 0.03], lampCol: [1.0, 0.55, 0.25], fog: 1 / 5500, exposure: 2.8, night: 1, glow: 1, snowfall: 0.55, wind: 2.6,
  },
};

// b is a preset; a may be an earlier blend, which also carries the derived colours below.
function blend(a, b, k) {
  const out = {};
  for (const key of Object.keys(b)) {
    if (Array.isArray(a[key])) out[key] = a[key].map((x, i) => mix(x, b[key][i], k));
    else if (key === "exposure" || key === "fog") out[key] = Math.exp(mix(Math.log(a[key]), Math.log(b[key]), k));
    else out[key] = mix(a[key], b[key], k);
  }
  out.sunDir = v3.norm(out.sunDir);
  // Derived colours for sprites: flakes lit by sun and sky; smoke greyer.
  const amb = v3.add(v3.scale(out.zenith, 0.6), v3.scale(out.bounce, 0.8));
  out.flake = v3.add(v3.add(v3.scale(out.sunCol, 0.45), amb), v3.scale(out.lampCol, out.glow * 0.03));
  out.smoke = v3.scale(v3.add(v3.scale(out.sunCol, 0.22), v3.add(out.zenith, out.horizon)), 0.55);
  return out;
}

async function image(url) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

async function main() {
  say("Building the summit…");
  await new Promise((r) => setTimeout(r, 0));
  // ?physics=js runs the JS twin instead of the wasm module, as browsers without WebAssembly do.
  const params = new URLSearchParams(location.search);
  const phys = params.get("physics") === "js" ? jsPhysics(new ArrayBuffer(BYTES)) : await createPhysics(wasmBytes);
  const rnd = random(4242);
  for (let n = 0; n < FLAKES; n++) {
    phys.flakeX[n] = START.x + (rnd() - 0.5) * 22;
    phys.flakeY[n] = 1.5 + (rnd() - 0.5) * 13;
    phys.flakeZ[n] = START.z + (rnd() - 0.5) * 22;
    phys.flakeSeed[n] = rnd();
  }
  const undisturbed = seedSnowpack(phys);
  const statics = buildStatic();
  for (let n = 0; n < PUFFS; n++) {
    phys.smokeAge[n] = (n / PUFFS) * 6;
    phys.smokeSeed[n] = rnd();
    phys.smokeX[n] = CHIMNEY.x; phys.smokeY[n] = CHIMNEY.top; phys.smokeZ[n] = CHIMNEY.z;
  }
  const lamps = { pos: new Float32Array(20), dir: new Float32Array(15) };
  const halos = new Float32Array(LIGHTS.length * 5);
  LIGHTS.forEach((l, k) => {
    lamps.pos.set([...l.p, l.dir ? 1 : 0], k * 4);
    lamps.dir.set(l.dir || [0, 1, 0], k * 3);
    const at = l.dir ? v3.sub(l.p, v3.scale(l.dir, 0.3)) : l.p;
    halos.set([...at, l.dir ? 0.95 : 0.55, 1], k * 5);
  });
  const [atlasColor, atlasHeight, atlasFoliage] = await Promise.all([image(atlasColorUrl), image(atlasHeightUrl), image(atlasFoliageUrl)]);
  let canvas = $("#view");
  const scene = { phys, undisturbed, statics, atlasColor, atlasHeight, atlasFoliage, lamps, halos };
  // No GPU? The CPU draws it all. A canvas that ever held a WebGL context cannot draw 2D, so the CPU
  // renderer gets a fresh one in its place, and the input handlers move over to it.
  function cpuRenderer() {
    const fresh = canvas.cloneNode(false);
    canvas.replaceWith(fresh);
    canvas = fresh;
    wire?.(canvas);
    const r = createCpuRenderer(canvas, scene);
    if (params.get("scale")) r.fix(Number(params.get("scale")));
    return r;
  }
  let renderer, wire = null;
  try {
    if (params.get("render") === "cpu") renderer = cpuRenderer();
    else {
      try {
        renderer = await createRenderer(canvas, { ...scene, grid: buildGrid(), far: buildFar() });
      } catch (err) {
        console.warn("WebGL2 failed, drawing on the CPU instead:", err);
        renderer = cpuRenderer();
      }
    }
  } catch (err) {
    say(`${err.message.split("\n")[0]}`);
    console.error(err);
    return;
  }
  if (params.get("scale") && renderer.kind === "webgl2") renderer.fix(Number(params.get("scale")));
  let capture = null; // resolves with the canvas as a PNG data URL right after the next frame
  if (renderer.kind === "webgl2")
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); renderer = cpuRenderer(); }, { once: true });
  const audio = createAudio();

  // ---- state ----
  let mode = PRESETS[params.get("t")] ? params.get("t") : "day";
  let light = blend(PRESETS[mode], PRESETS[mode], 0), from = light, fade = 1;
  const player = { x: START.x, z: START.z, yaw: START.yaw, pitch: -0.12, eye: 0, vx: 0, vz: 0, target: null, stride: 0, foot: 1, turn: 0, bob: 0 };
  const view = params.get("view");
  if (view) [player.x, player.z, player.yaw, player.pitch] = view.split(",").map(Number);
  const height = (x, z) => phys.height(toGrid(x), toGrid(z));
  player.eye = height(player.x, player.z) + 1.62;
  const keys = new Set();
  let time = 8, band = 1, last = performance.now(), audioClock = 0;
  const balls = [], parts = [], partData = new Float32Array(1024 * 5);
  let lastFrame = null;

  function setMode(next) {
    if (!PRESETS[next]) return;
    from = light; mode = next; fade = 0;
    document.body.dataset.time = next;
    for (const b of document.querySelectorAll("[data-mode]")) b.setAttribute("aria-pressed", String(b.dataset.mode === next));
  }
  document.body.dataset.time = mode;
  for (const b of document.querySelectorAll("[data-mode]")) {
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
    b.addEventListener("click", () => setMode(b.dataset.mode));
  }

  // ---- wind ----
  function windAt(t) {
    const base = light.wind;
    const gust = clamp(0.5 + 0.55 * noise2(t * 0.23, 0.5, 3) + 0.3 * noise2(t * 0.9, 1.5, 4), 0, 1);
    const speed = base * (0.55 + 0.9 * gust * gust);
    const a = 0.2 + 0.35 * noise2(t * 0.03, 2.5, 5); // mostly from the west, blowing east
    return { wx: Math.cos(a) * speed, wz: Math.sin(a) * speed, gust, speed };
  }

  // The stove has burned for 8 s before the first frame (time starts at 8), so the plume is already up.
  for (let n = 0; n < 160; n++) {
    const w = windAt(n * 0.05);
    phys.smoke(0.05, n * 0.05, w.wx * 0.5, w.wz * 0.5, CHIMNEY.x, CHIMNEY.top + 0.1, CHIMNEY.z);
  }

  // ---- snow interaction ----
  const pressFoot = (x, z, dx, dz) => phys.stamp(toGrid(x), toGrid(z), dx, dz, 1.6, 0.65, 0.1, 0.25);
  function spray(x, y, z, n, speed, up, size, life, spread = 1) {
    for (let k = 0; k < n && parts.length < 1000; k++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.3 + Math.random() * 0.7);
      parts.push({
        x: x + (Math.random() - 0.5) * spread * 0.2, y, z: z + (Math.random() - 0.5) * spread * 0.2,
        vx: Math.cos(a) * s, vy: up * (0.4 + Math.random() * 0.8), vz: Math.sin(a) * s,
        size: size * (0.5 + Math.random()), life: life * (0.5 + Math.random() * 0.7), age: 0,
      });
    }
  }
  const panOf = (x, z) => {
    const dx = x - player.x, dz = z - player.z, d = Math.hypot(dx, dz) || 1;
    const right = [Math.cos(player.yaw), Math.sin(player.yaw)];
    return (dx * right[0] + dz * right[1]) / d;
  };

  // Where a screen point's ray first meets the snow, by marching along it through the height field.
  function pick(sx, sy) {
    if (!lastFrame) return null;
    const inv = m4.invert(lastFrame.nearVP);
    const nx = (sx / canvas.clientWidth) * 2 - 1, ny = 1 - (sy / canvas.clientHeight) * 2;
    const a = m4.transform(inv, [nx, ny, -1]), b = m4.transform(inv, [nx, ny, 1]);
    const d = v3.norm(v3.sub(b, a)), o = eyePos();
    let t = 0.3, prev = 0.3;
    while (t < 60) {
      const p = v3.add(o, v3.scale(d, t));
      if (Math.abs(p[0]) > HALF || Math.abs(p[2]) > HALF) break;
      if (p[1] <= height(p[0], p[2])) {
        let lo = prev, hi = t;
        for (let k = 0; k < 8; k++) {
          const m = (lo + hi) / 2, q = v3.add(o, v3.scale(d, m));
          q[1] <= height(q[0], q[2]) ? (hi = m) : (lo = m);
        }
        return { hit: true, p: v3.add(o, v3.scale(d, hi)), d };
      }
      prev = t;
      t += 0.04 + t * 0.02;
    }
    return { hit: false, p: v3.add(o, v3.scale(d, 25)), d };
  }
  const eyePos = () => [player.x, player.eye + player.bob, player.z];

  function throwAt(target) {
    const fwd = [Math.sin(player.yaw), 0, -Math.cos(player.yaw)], right = [Math.cos(player.yaw), 0, Math.sin(player.yaw)];
    const start = v3.add(eyePos(), v3.add(v3.scale(right, 0.25), v3.add(v3.scale(fwd, 0.3), [0, -0.2, 0])));
    const delta = v3.sub(target, start), dist = v3.len(delta);
    const T = clamp(dist / 13, 0.15, 1.5);
    const v = v3.add(v3.scale(delta, 1 / T), [0, 0.5 * 9.81 * T, 0]);
    balls.push({ p: start, v, age: 0 });
    audio.whoosh();
  }
  function throwForward() {
    const r = lastFrame ? pick(canvas.clientWidth / 2, canvas.clientHeight / 2) : null;
    if (r) throwAt(r.p);
  }

  // Tests a snowball against trees, rocks and the cottage. Returns what it hit, if anything.
  function obstacle(p) {
    for (const t of TREES) {
      const base = height(t.x, t.z) - 0.4, f = (p[1] - base) / (t.h + 0.2);
      if (f < 0 || f > 1) continue;
      const r = t.kind === "spruce" ? t.r * (1 - f) + 0.15 : t.kind === "pine" ? t.r * (f > 0.3 ? 0.9 : 0.15) : t.r * 0.7;
      if (Math.hypot(p[0] - t.x, p[2] - t.z) < r) return { kind: "tree", tree: t };
    }
    for (const r of ROCKS) if (v3.len(v3.sub(p, [r.x, height(r.x, r.z) + r.r * 0.2, r.z])) < r.r) return { kind: "snow" };
    const hw = COTTAGE.w / 2 + 0.5, hd = COTTAGE.d / 2 + 0.62;
    if (Math.abs(p[0] - COTTAGE.x) < hw && Math.abs(p[2] - COTTAGE.z) < hd) {
      const roof = 5.25 - (Math.abs(p[2] - COTTAGE.z) / hd) * 1.9;
      if (p[1] < roof) return { kind: Math.abs(p[2] - COTTAGE.z) > COTTAGE.d / 2 + 0.15 || p[1] > roof - 0.5 ? "roof" : "wood" };
    }
    return null;
  }

  function stepBalls(dt) {
    for (let k = balls.length - 1; k >= 0; k--) {
      const b = balls[k];
      b.age += dt;
      for (let sub = 0; sub < 4; sub++) {
        const h = dt / 4;
        b.v[1] -= 9.81 * h;
        b.p = v3.add(b.p, v3.scale(b.v, h));
        const [x, y, z] = b.p, ground = height(x, z), hit = obstacle(b.p);
        const off = Math.abs(x) > HALF + 30 || Math.abs(z) > HALF + 30 || y < -60;
        if (y > ground && !hit && !off) continue;
        const dist = Math.hypot(x - player.x, z - player.z), pan = panOf(x, z);
        balls.splice(k, 1);
        if (off) break;
        if (hit && hit.kind === "tree") {
          // The tree lets go of the snow on its boughs.
          const t = hit.tree;
          for (let n = 0; n < 110; n++) {
            const f = Math.random(), a = Math.random() * 6.28, r = t.r * (1 - f) * Math.random();
            const base = height(t.x, t.z) - 0.4;
            spray(t.x + Math.cos(a) * r, base + 0.5 + f * t.h * 0.9, t.z + Math.sin(a) * r, 1, 0.3, 0.2, 0.035, 2.2);
          }
          spray(x, y, z, 30, 1.6, 1.2, 0.02, 0.8);
          audio.hit("tree", dist, pan);
        } else if (hit) {
          spray(x, y, z, 40, 1.8, 1.4, 0.018, 0.7);
          audio.hit(hit.kind === "roof" ? "snow" : "wood", dist, pan);
        } else {
          // A crater, longer in the direction of travel, and a spray of snow.
          const sp = Math.hypot(b.v[0], b.v[2]) || 1;
          phys.stamp(toGrid(x), toGrid(z), b.v[0] / sp, b.v[2] / sp, 2.6 + sp * 0.05, 2.1, 0.11, 0.55);
          spray(x, ground + 0.03, z, 45, 1.5, 2.2, 0.018, 0.9);
          audio.hit("snow", dist, pan);
        }
        break;
      }
    }
  }

  function stepParts(dt, wind) {
    let n = 0;
    for (let k = parts.length - 1; k >= 0; k--) {
      const p = parts[k];
      p.age += dt;
      p.vy -= (p.size > 0.03 ? 6 : 9.81) * dt;
      p.vx += (wind.wx * 0.6 - p.vx) * dt * 1.5;
      p.vz += (wind.wz * 0.6 - p.vz) * dt * 1.5;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const g = height(p.x, p.z);
      if (p.y < g) {
        // Big clumps leave small dents where they land.
        if (p.size > 0.035 && Math.abs(p.x) < HALF - 1 && Math.abs(p.z) < HALF - 1) phys.stamp(toGrid(p.x), toGrid(p.z), 1, 0, 0.7, 0.7, 0.02, 0.4);
        p.age = p.life;
      }
      if (p.age >= p.life) { parts.splice(k, 1); continue; }
    }
    for (const p of parts) {
      if (n >= 1024) break;
      partData.set([p.x, p.y, p.z, p.size, Math.min(1, (1 - p.age / p.life) * 3)], n * 5);
      n++;
    }
    return n;
  }

  // Gusts lift spindrift off the ridge and the tree tops.
  function spindrift(dt, wind) {
    if (wind.gust < 0.7 || Math.random() > dt * 14 * (wind.gust - 0.6) * light.wind) return;
    const t = TREES[(Math.random() * TREES.length) | 0];
    if (Math.random() < 0.4) spray(COTTAGE.x + (Math.random() - 0.5) * 6, 5.0, COTTAGE.z + (Math.random() - 0.5) * 0.4, 6, 0.2, 0.3, 0.012, 1.6, 2);
    else if (t.kind !== "dwarf") spray(t.x, height(t.x, t.z) + t.h * (0.6 + Math.random() * 0.35), t.z, 5, 0.2, 0.3, 0.012, 1.6, 2);
  }

  // ---- movement ----
  function stepPlayer(dt) {
    let fw = 0, st = 0, tn = 0;
    if (keys.has("KeyW") || keys.has("ArrowUp")) fw += 1;
    if (keys.has("KeyS") || keys.has("ArrowDown")) fw -= 1;
    if (keys.has("KeyA")) st -= 1;
    if (keys.has("KeyD")) st += 1;
    if (keys.has("ArrowLeft") || keys.has("KeyQ")) tn -= 1;
    if (keys.has("ArrowRight") || keys.has("KeyE")) tn += 1;
    player.yaw += tn * 1.7 * dt;
    if (player.turn) {
      const s = Math.sign(player.turn) * Math.min(Math.abs(player.turn), dt * 2.2);
      player.yaw += s; player.turn -= s;
    }
    const fwd = [Math.sin(player.yaw), -Math.cos(player.yaw)], right = [Math.cos(player.yaw), Math.sin(player.yaw)];
    let mx = fwd[0] * fw + right[0] * st, mz = fwd[1] * fw + right[1] * st;
    if (fw || st) player.target = null;
    if (player.target) {
      const dx = player.target[0] - player.x, dz = player.target[1] - player.z, d = Math.hypot(dx, dz);
      if (d < 0.25) player.target = null;
      else {
        mx = dx / d; mz = dz / d;
        // Turn gently toward where we are walking.
        const want = Math.atan2(dx, -dz), da = Math.atan2(Math.sin(want - player.yaw), Math.cos(want - player.yaw));
        player.yaw += da * Math.min(1, dt * 2.5);
      }
    }
    const len = Math.hypot(mx, mz);
    const depth = phys.snow[((toGrid(player.z) | 0) << 8) + (toGrid(player.x) | 0)] || 0;
    const speed = 1.9 * (1 - 0.35 * smoothstep(0.3, 0.8, depth));
    const tx = len ? (mx / len) * speed : 0, tz = len ? (mz / len) * speed : 0;
    const k = Math.min(1, dt * 6);
    player.vx += (tx - player.vx) * k;
    player.vz += (tz - player.vz) * k;
    const [nx, nz] = collide(player.x + player.vx * dt, player.z + player.vz * dt, 0.3);
    const moved = Math.hypot(nx - player.x, nz - player.z);
    if (player.target && moved < 0.002 * dt * 60 && len) player.target = null; // blocked
    player.x = nx; player.z = nz;
    player.stride += moved;
    if (player.stride > 0.62) {
      player.stride -= 0.62;
      player.foot = -player.foot;
      const sp = Math.hypot(player.vx, player.vz) || 1, dx = player.vx / sp, dz = player.vz / sp;
      pressFoot(player.x - dz * 0.11 * player.foot + dx * 0.3, player.z + dx * 0.11 * player.foot + dz * 0.3, dx, dz);
      audio.step(Math.min(1, depth * 1.5), player.foot * 0.15);
    }
    const ground = height(player.x, player.z) + 1.62;
    player.eye += (ground - player.eye) * Math.min(1, dt * 8);
    const walking = Math.hypot(player.vx, player.vz) / 1.9;
    player.bob = Math.sin((player.stride / 0.62) * Math.PI) * 0.03 * walking;
  }

  // ---- input ----
  let down = null, lastTap = null;
  const press = (e) => {
    canvas.setPointerCapture(e.pointerId);
    down = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, drag: false };
  };
  const move = (e) => {
    if (!down) return;
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (!down.drag && Math.hypot(e.clientX - down.sx, e.clientY - down.sy) > 6) down.drag = true;
    if (down.drag) {
      player.yaw += dx * 0.0045;
      player.pitch = clamp(player.pitch - dy * 0.0035, -1.1, 0.7);
    }
    down.x = e.clientX; down.y = e.clientY;
  };
  const up = (e) => {
    if (!down) return;
    const wasDrag = down.drag;
    down = null;
    if (wasDrag || e.type === "pointercancel") return;
    const nowT = performance.now(), r = pick(e.clientX, e.clientY);
    if (!r) return;
    if (lastTap && nowT - lastTap.t < 340 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) {
      player.target = null;
      throwAt(r.p);
      lastTap = null;
    } else {
      if (r.hit) player.target = collide(r.p[0], r.p[2], 0.3);
      lastTap = { t: nowT, x: e.clientX, y: e.clientY };
    }
  };
  const noMenu = (e) => e.preventDefault();
  wire = (c) => {
    for (const [type, fn] of [["pointerdown", press], ["pointermove", move], ["pointerup", up], ["pointercancel", up], ["contextmenu", noMenu]]) c.addEventListener(type, fn);
  };
  wire(canvas);
  addEventListener("keydown", (e) => {
    if (e.target.closest && e.target.closest("button") && (e.code === "Space" || e.code === "Enter")) return;
    if (e.code === "Space") { e.preventDefault(); if (!e.repeat) throwForward(); return; }
    if (e.code === "Digit1") setMode("day");
    if (e.code === "Digit2") setMode("sunset");
    if (e.code === "Digit3") setMode("night");
    if (e.code.startsWith("Arrow")) e.preventDefault();
    keys.add(e.code);
  });
  addEventListener("keyup", (e) => keys.delete(e.code));
  addEventListener("blur", () => keys.clear());
  for (const b of document.querySelectorAll("[data-turn]")) b.addEventListener("click", () => { player.turn += Number(b.dataset.turn); });
  const soundBtn = $("#sound");
  soundBtn.addEventListener("click", () => {
    audio.setEnabled(!audio.enabled);
    soundBtn.setAttribute("aria-pressed", String(audio.enabled));
  });
  const keysBtn = $("#keys-toggle"), keysPlate = $("#keys");
  keysBtn.addEventListener("click", () => {
    const open = keysBtn.getAttribute("aria-expanded") !== "true";
    keysBtn.setAttribute("aria-expanded", String(open));
    keysPlate.hidden = !open;
  });
  document.addEventListener("visibilitychange", () => audio.hush(document.hidden));

  // ---- frame loop ----
  let slow = 16;
  function frame(nowMs) {
    const dt = Math.min(0.05, (nowMs - last) / 1000);
    slow += ((nowMs - last) - slow) * 0.05;
    last = nowMs;
    time += dt;
    if (fade < 1) {
      fade = Math.min(1, fade + dt / 2.5);
      light = blend(from, PRESETS[mode], smoothstep(0, 1, fade));
    }
    const wind = windAt(time);
    stepPlayer(dt);
    const eye = eyePos();
    phys.flakes(dt, time, wind.wx, wind.wz, eye[0], eye[1], eye[2]);
    // Smoke rises in the lee of the roof, so it feels about half the wind.
    phys.smoke(dt, time, wind.wx * 0.5, wind.wz * 0.5, CHIMNEY.x, CHIMNEY.top + 0.1, CHIMNEY.z);
    stepBalls(dt);
    spindrift(dt, wind);
    const partCount = stepParts(dt, wind);
    phys.settle(band, 32, 0.25, TALUS, light.snowfall * 0.0008, CAP);
    band += 32;
    if (band > 253) band = 1;
    lastFrame = renderer.draw({
      eye, yaw: player.yaw, pitch: player.pitch, fov: 1.05, time, wind: [wind.wx, wind.wz], gust: wind.gust,
      light, snowfall: light.snowfall, parts: partData, partCount,
      ball: balls.length ? new Float32Array(balls.flatMap((b) => [...b.p, 0.075, 1])) : null,
    });
    renderer.adapt(slow);
    if (capture) { capture(canvas.toDataURL("image/png")); capture = null; }
    audioClock += dt;
    if (audioClock > 0.1) {
      audioClock = 0;
      const fd = Math.hypot(player.x - COTTAGE.x, player.z - COTTAGE.z);
      let tree = 0;
      for (const t of TREES) if (t.kind !== "dwarf") tree = Math.max(tree, 1 / (1 + Math.max(0, Math.hypot(player.x - t.x, player.z - t.z) - t.r) ** 2 * 0.15));
      audio.update({
        wind: wind.speed, gust: wind.gust, snowfall: light.snowfall, boughs: tree, mode,
        fire: 1 / (1 + (Math.max(0, fd - 2) / 2.5) ** 2), firePan: panOf(COTTAGE.x, COTTAGE.z), creak: 0.5 + 0.5 / (1 + fd * 0.2), creakPan: panOf(COTTAGE.x, COTTAGE.z),
      });
    }
    requestAnimationFrame(frame);
  }
  say("");
  document.body.classList.add("ready");
  requestAnimationFrame((t) => { last = t; frame(t); });
  // A small handle for automated checks: where you are and what physics backs the page.
  window.summit = {
    physics: phys.kind, get renderer() { return renderer.kind; }, player, setMode, throwAt, get scale() { return renderer.scale; },
    capture: () => new Promise((r) => { capture = r; }),
  };
}

main().catch((err) => { console.error(err); say(err.message); });
