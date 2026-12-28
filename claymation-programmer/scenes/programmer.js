// "A bearded South Asian programmer at his desk in a home office at night: a 4K monitor fed by his laptop through
// a hub, a contoured split-well keyboard, a vertical ergonomic mouse and an articulated desk lamp. He types in the
// monitor's blue glow, stops, reaches over and clicks the lamp on. It flickers, then floods the desk with warm light,
// he smiles up at it and goes back to work."
//
// Render with the claymation skill's renderer (https://github.com/fournarin/claymation):
//   node scripts/render.mjs <path>/programmer.js --still 6 --out out/programmer
//   node scripts/render.mjs <path>/programmer.js --mp4 --out out/programmer

export const meta = {
  size: [1280, 720], fps: 12, seconds: 8, loop: false,
  // The room at night: dim and warm, like the last of a ceiling light down the hall, but every corner still
  // readable. The monitor adds a cool glow; the desk lamp's light is added in update.
  light: [0xffc89c, 1.0, [-2.4, 4.2, 2.8], 0xa07a62, 0x3e2c24, 0.8, 0xffb27a, 0.8, 1.0],
  set: { size: 4, shadowSize: 2.6 },
  lens: { focus: 0.52, band: 0.25, blur: 2.2, vignette: 0.34 },
};

// The story, in seconds. Everything below reads time from these.
const T = {
  stop: 2.5,          // stops typing, sits back a touch
  look: 2.83,         // turns to the lamp
  reach: 3.17,        // left hand starts for the switch
  click: 3.83,        // presses it: the lamp comes on (with a flicker)
  back: 4.5,          // hand comes back
  admire: 4.33,       // looks up at the lit lamp, smiles
  type: 5.5,          // back to typing
  mouse: 6.83,        // right hand to the mouse
};

export function build({ THREE, kit, scene, camera, aspect, set, renderer }) {
  const { sd, op, piece, clay, bead } = kit;
  const seg = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));
  const lerp = (a, b, u) => a + (b - a) * u;
  const ease = kit.ease.inOut;
  const fit = (a) => kit.frame(camera, a, { target: [0.2, 1.02, 0.06], dir: [-0.42, 0.32, 1], width: 2.65, height: 1.5, fov: 30,
    tallTarget: [0.3, 0.95, 0.1], tallWidth: 1.7, tallHeight: 2.6, tallFov: 38 });
  fit(aspect);

  // -------------------------------------------------------------------------------------------------------------
  // The room: a plank floor, two painted walls meeting in a corner, a braided rug. Vertex-coloured planes under
  // the clay material, so they cost nothing to sculpt.
  set.backdrop.visible = false;
  scene.background = new THREE.Color(0x2a1f1a);
  const colour = (geo, fn) => {
    const p = geo.attributes.position, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const v = fn(p.getX(i), p.getY(i), p.getZ(i)); c[i * 3] = v[0]; c[i * 3 + 1] = v[1]; c[i * 3 + 2] = v[2]; }
    geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return geo;
  };
  const flat = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; scene.add(m); return m; };

  const BACK = -1.75, RIGHT = 2.3;
  flat(colour(new THREE.PlaneGeometry(7, 6, 140, 120).rotateX(-Math.PI / 2).translate(0, 0, BACK + 3), (x, y, z) => {
    const u = x / 0.34 + 0.4, n = Math.floor(u), f = u - n, edge = Math.min(f, 1 - f);
    const tone = 0.86 + 0.14 * Math.sin(n * 12.9898), grain = 0.92 + 0.08 * kit.noise3(n * 5.1, 0, z * 2.5, 3);
    const v = tone * grain * (0.6 + 0.4 * Math.min(1, edge / 0.04));
    return [v, v * 0.97, v * 0.93];
  }), clay(0x8d6243, { scale: 2, detail: 0.9, prints: 0.3, shine: 0.2, wax: 0.3, vertexColors: true }));

  const wallMat = clay(0xc79c78, { scale: 1.4, detail: 0.6, prints: 0.15, shine: 0.1, wax: 0.3, boil: 0.0015, vertexColors: true });
  const wallShade = (a, b) => { const v = (0.93 + 0.07 * kit.noise3(a * 1.3, b * 1.3, 0, 5)) * (0.82 + 0.18 * Math.min(1, b / 0.6)); return [v, v, v * 0.98]; };
  flat(colour(new THREE.PlaneGeometry(7, 3.2, 70, 32).translate(0, 1.6, BACK), (x, y) => wallShade(x, y)), wallMat);
  flat(colour(new THREE.PlaneGeometry(6, 3.2, 60, 32).rotateY(-Math.PI / 2).translate(RIGHT, 1.6, BACK + 3), (x, y, z) => wallShade(z + 9, y)), wallMat);
  const trim = clay(0xece4d2, { scale: 3, shine: 0.2 });
  for (const [w, d, x, z] of [[7, 0.03, 0, BACK + 0.015], [0.03, 6, RIGHT - 0.015, BACK + 3]]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, d), trim); m.position.set(x, 0.06, z); m.receiveShadow = m.castShadow = true; scene.add(m);
  }

  // A round braided rug under the chair: concentric coils in two muted colours.
  const rugMat = clay(0xffffff, { scale: 3, detail: 1.2, shine: 0.1, wax: 0.4, boil: 0, vertexColors: true });
  Object.assign(rugMat, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const rug = flat(colour(new THREE.CircleGeometry(1.05, 120, 0, Math.PI * 2).rotateX(-Math.PI / 2), (x, y, z) => {
    const r = Math.hypot(x, z), ring = Math.floor(r / 0.09), f = r / 0.09 - ring, groove = 0.78 + 0.22 * Math.sin(f * Math.PI);
    const c = new THREE.Color(ring % 3 === 0 ? 0xd9c39a : ring % 3 === 1 ? 0xa85d48 : 0x7f8f78);
    return [c.r * groove, c.g * groove, c.b * groove];
  }), rugMat);
  rug.scale.set(1.15, 1, 0.95); rug.position.set(0.95, 0.004, 0.15);

  // The window on the back wall: a night sky with a moon, stars and a far skyline, in a cream frame.
  const win = new THREE.Group(); win.position.set(-1.05, 1.72, BACK); scene.add(win);
  const skyGeo = colour(new THREE.PlaneGeometry(0.95, 0.85, 1, 8), (x, y) => {
    const u = (y + 0.425) / 0.85, a = new THREE.Color(0x2f4577), b = new THREE.Color(0x141d38), c = a.lerp(b, u);
    return [c.r, c.g, c.b];
  });
  const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false })); sky.position.z = 0.004; win.add(sky);
  const moon = new THREE.Mesh(new THREE.SphereGeometry(0.065, 32, 16), new THREE.MeshBasicMaterial({ color: 0xf1e8c8, toneMapped: false }));
  moon.position.set(0.24, 0.22, 0.01); moon.scale.z = 0.2; win.add(moon);
  const halo = new THREE.Mesh(new THREE.SphereGeometry(0.16, 24, 12), kit.glow(0xc8d4ff, { strength: 0.35, edge: 2.5 }));
  halo.position.copy(moon.position); halo.scale.z = 0.2; win.add(halo);
  const starMat = new THREE.MeshBasicMaterial({ color: 0xdfe6ff, toneMapped: false });
  for (const [x, y] of [[-0.33, 0.3], [-0.12, 0.18], [0.05, 0.33], [-0.38, 0.05], [0.36, 0.02], [0.12, 0.08], [-0.22, 0.36]]) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), starMat); s.position.set(x, y, 0.008); win.add(s);
  }
  const cityMat = new THREE.MeshBasicMaterial({ color: 0x0f1528, toneMapped: false }), litMat = new THREE.MeshBasicMaterial({ color: 0xe6b866, toneMapped: false });
  [[-0.36, 0.2], [-0.24, 0.34], [-0.1, 0.16], [0.02, 0.27], [0.15, 0.2], [0.28, 0.38], [0.4, 0.14]].forEach(([x, h], i) => {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(0.12, h), cityMat); b.position.set(x, -0.425 + h / 2, 0.006); win.add(b);
    for (let k = 0; k < 3; k++) if ((i * 7 + k * 3) % 4 !== 0) {
      const l = new THREE.Mesh(new THREE.PlaneGeometry(0.018, 0.022), litMat); l.position.set(x - 0.03 + (k % 2) * 0.05, -0.425 + h * (0.3 + 0.22 * k), 0.007); win.add(l);
    }
  });
  const frameF = op.union(
    op.carve(0.012, sd.box(0, 0, 0, 0.53, 0.48, 0.035, 0.02), sd.box(0, 0, 0, 0.475, 0.425, 0.1, 0.01)),
    sd.box(0, 0, 0.012, 0.016, 0.43, 0.018, 0.008), sd.box(0, 0.05, 0.012, 0.48, 0.016, 0.018, 0.008),
    sd.box(0, -0.505, 0.05, 0.6, 0.026, 0.075, 0.015));
  win.add(piece(frameF, [-0.65, -0.56, -0.05, 0.65, 0.52, 0.15], 0xefe7d6, { seed: 31, lumps: 0.5, dents: 2, detail: 70, floor: null }));

  // A framed poster on the back wall and a shelf of books on the right wall.
  const poster = new THREE.Group(); poster.position.set(0.95, 1.9, BACK); scene.add(poster);
  poster.add(piece(op.union(op.carve(0.01, sd.box(0, 0, 0.02, 0.3, 0.38, 0.025, 0.012), sd.box(0, 0, 0.05, 0.26, 0.34, 0.03, 0.006)),
    sd.box(0, 0, 0.01, 0.27, 0.35, 0.008, 0.004)), [-0.34, -0.42, -0.02, 0.34, 0.42, 0.07], 0x3b3530, { seed: 32, lumps: 0.4, dents: 1, detail: 80, floor: null }));
  const paper = piece(sd.box(0, 0, 0, 0.255, 0.335, 0.008, 0.004), [-0.28, -0.36, -0.02, 0.28, 0.36, 0.02], 0xf0e6cf, { seed: 33, lumps: 0.2, dents: 0, detail: 90, floor: null });
  paper.position.z = 0.025; poster.add(paper);
  const word = kit.text('HELLO\nWORLD', [0xd8574a, 0xe9a23b, 0x4f8fb0], { style: 'slab', size: 0.085, depth: 0.04, weight: 0.12, lineHeight: 1.5 });
  word.position.set(0, -0.03, 0.03); poster.add(word);

  const shelf = new THREE.Group(); shelf.position.set(RIGHT, 1.42, -0.95); scene.add(shelf);
  shelf.add(piece(sd.box(-0.14, 0, 0, 0.14, 0.022, 0.6, 0.012), [-0.32, -0.05, -0.65, 0.02, 0.05, 0.65], 0xc49565, { seed: 34, lumps: 0.4, dents: 2, detail: 60, floor: null }));
  const book = piece(sd.box(0, 0.12, 0, 0.1, 0.12, 0.028, 0.012), [-0.12, -0.01, -0.05, 0.12, 0.26, 0.05], 0xffffff, { seed: 35, lumps: 0.5, dents: 1, detail: 70, floor: 0 });
  [[0x7b5ea7, 1, 0], [0x4f8fb0, 0.85, 0], [0xd8574a, 1.1, 0], [0xe0c27a, 0.9, 0], [0x5f8a4c, 1, 0], [0x3b3530, 0.8, 0], [0xc77f4a, 0.95, -0.35]].forEach(([c, h, lean], i) => {
    const b = book.clone(); b.material = clay(c, { vertexColors: true, offset: i * 1.7 });
    b.scale.set(1, h, 1 + 0.25 * (i % 2)); b.position.set(-0.13, 0.022, -0.5 + i * 0.075 + (lean ? 0.06 : 0)); b.rotation.x = lean; shelf.add(b);
  });

  // The key light comes from high front-left, so things hung on the walls throw long dark slabs across them.
  for (const g of [win, poster, shelf]) g.traverse((o) => { o.castShadow = false; });

  // A snake plant in a terracotta pot under the window, beside the desk.
  const plant = new THREE.Group(); plant.position.set(-1.05, 0, -1.35); scene.add(plant);
  plant.add(piece(op.carve(0.03, op.blend(0.03, sd.cone(0, 0, 0, 0.17, 0.21, 0.32, 0.04), sd.torus(0, 0.31, 0, 0.205, 0.035)), sd.cylinder(0, 0.36, 0, 0.17, 0.06, 0.02)),
    [-0.27, -0.02, -0.27, 0.27, 0.38, 0.27], 0xc0704a, { seed: 36, lumps: 0.8, dents: 3, detail: 60 }));
  const blade = piece(op.intersect(sd.ellipsoid(0, 0.3, 0, 0.06, 0.62, 0.02), sd.box(0, 0.5, 0, 0.1, 0.5, 0.05, 0.01)),
    [-0.08, -0.02, -0.04, 0.08, 0.95, 0.04], 0x587f45, { seed: 37, lumps: 0.6, dents: 1, detail: 110, floor: null });
  [[0, 0, 0, 1], [0.07, 0.6, 0.14, 0.85], [-0.07, -0.5, -0.12, 0.9], [0.04, 2.1, -0.18, 0.75], [-0.06, 1.2, 0.16, 0.95], [0.08, -1.8, 0.05, 0.7]].forEach(([x, ry, tilt, s], i) => {
    const b = i ? blade.clone() : blade; b.position.set(x, 0.28, x * 0.6); b.rotation.set(tilt * 0.6, ry, tilt); b.scale.setScalar(s); plant.add(b);
  });

  // -------------------------------------------------------------------------------------------------------------
  // The desk: a thick wooden top with wood grain painted along it, on four dark legs.
  const DESK = 0.67;
  const wood = new THREE.Color(0xc39260);
  scene.add(piece(sd.box(0, DESK - 0.03, -0.15, 0.62, 0.03, 1.17, 0.025), [-0.68, DESK - 0.09, -1.38, 0.68, DESK + 0.03, 1.08], 0,
    { seed: 11, lumps: 0.4, dents: 3, detail: 70, floor: null, material: { scale: 2.5, detail: 0.8 },
      paint: (x, y, z) => wood.clone().multiplyScalar((0.88 + 0.12 * kit.noise3(x * 9, 0, z * 0.9, 2)) * (y < DESK - 0.045 ? 0.8 : 1)) }));
  const leg = piece(sd.box(0, 0.32, 0, 0.03, 0.33, 0.03, 0.012), [-0.05, -0.02, -0.05, 0.05, 0.66, 0.05], 0x3a3b40, { seed: 12, lumps: 0.3, dents: 0, detail: 80 });
  [[-0.56, -1.25], [0.56, -1.25], [-0.56, 0.95], [0.56, 0.95]].forEach(([x, z], i) => { const l = i ? leg.clone() : leg; l.position.set(x, 0, z); scene.add(l); });

  // Screens are light, not clay: a texture drawn in code, shown unlit. The monitor shows an editor that fills
  // with code as he types; the laptop shows a terminal.
  const rng = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const makeTex = (w, h) => {
    const tex = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h);
    Object.assign(tex, { colorSpace: THREE.SRGBColorSpace, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, generateMipmaps: false });
    tex.rect = (x0, y0, rw, rh, hex) => {            // y from the top, in pixels; hex goes in as sRGB bytes
      const r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255, d = tex.image.data;
      for (let y = Math.max(0, y0); y < Math.min(h, y0 + rh); y++) for (let x = Math.max(0, x0); x < Math.min(w, x0 + rw); x++) {
        const o = ((h - 1 - y) * w + x) * 4; d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      }
    };
    return tex;
  };
  const SYN = [0xc792ea, 0x82aaff, 0xc3e88d, 0xffcb6b, 0xf78c6c, 0x89ddff, 0xd6dbe8, 0xd6dbe8, 0xd6dbe8];
  const r1 = rng(7), code = [];
  for (let i = 0; i < 60; i++) {
    const indent = i % 9 === 0 ? 0 : [1, 1, 2, 2, 3, 1, 2][Math.floor(r1() * 7)], tokens = [];
    if (i % 7 !== 3) for (let k = 0, n = 2 + Math.floor(r1() * 5); k < n; k++) tokens.push([2 + Math.floor(r1() * 7), SYN[Math.floor(r1() * SYN.length)]]);
    code.push({ indent, tokens, chars: tokens.reduce((a, [n]) => a + n + 1, 0) });
  }
  const SW = 384, SH = 216, CW = 4, LH = 9, TOP = 14, SIDE = 64, ROWS = Math.floor((SH - TOP - 6) / LH);
  const codeTex = makeTex(SW, SH);
  const r2 = rng(3), tree = Array.from({ length: 18 }, () => [Math.floor(r2() * 3), 14 + Math.floor(r2() * 26)]);
  const drawCode = (typed, cursor) => {
    const R = codeTex.rect;
    R(0, 0, SW, SH, 0x1d2130); R(0, 0, SW, TOP, 0x151824); R(0, 0, SIDE, SH, 0x181b28);
    [0xff6b62, 0xffc048, 0x5cd06a].forEach((c, i) => R(6 + i * 9, 5, 5, 5, c));
    R(SIDE + 2, 2, 60, TOP - 2, 0x1d2130); R(SIDE + 8, 6, 40, 3, 0xd6dbe8); R(SIDE + 66, 6, 38, 3, 0x6b7390);
    tree.forEach(([d, w], i) => R(8 + d * 6, TOP + 6 + i * 10, w, 4, i === 5 ? 0xd6dbe8 : 0x6b7390));
    R(0, TOP + 4 + 5 * 10, SIDE, 10, 0x262b3d); R(8 + tree[5][0] * 6, TOP + 6 + 5 * 10, tree[5][1], 4, 0xd6dbe8);
    // Lines up to `typed` characters; scroll so the line being typed stays on screen.
    let left = typed, last = 0, lastX = 0;
    const lines = [];
    for (let i = 0; i < code.length && left > 0; i++) { const n = Math.min(left, code[i].chars || 1); lines.push([i, n]); left -= code[i].chars || 1; }
    const first = Math.max(0, lines.length - ROWS);
    lines.slice(first).forEach(([i, n], row) => {
      const y = TOP + 6 + row * LH, L = code[i];
      R(SIDE + 6, y, 8, 4, 0x3d4459);
      let x = SIDE + 22 + L.indent * 4 * CW, used = 0;
      for (const [len, c] of L.tokens) {
        const take = Math.min(len, n - used); if (take <= 0) break;
        R(x, y, take * CW - 1, 4, c); x += (len + 1) * CW; used += len + 1;
      }
      last = y; lastX = Math.min(x, SIDE + 22 + L.indent * 4 * CW + n * CW);
    });
    if (cursor) R(lastX + 1, last - 2, 3, 8, 0xf4f4f4);
    R(0, SH - 6, SW, 6, 0x5a7fd6);
    codeTex.needsUpdate = true;
  };

  const termTex = makeTex(256, 160);
  {
    const R = termTex.rect, r3 = rng(11);
    R(0, 0, 256, 160, 0x101418); R(0, 0, 256, 12, 0x24282e);
    [0xff6b62, 0xffc048, 0x5cd06a].forEach((c, i) => R(6 + i * 9, 4, 5, 5, c));
    for (let i = 0; i < 15; i++) {
      const y = 18 + i * 9;
      R(6, y, 8, 4, 0x5cd06a);
      R(18, y, 30 + Math.floor(r3() * 150), 4, i % 4 === 2 ? 0x8fd0ff : i % 5 === 4 ? 0xffcb6b : 0xb8c0c8);
    }
    termTex.needsUpdate = true;
  }
  const glass = (tex) => new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });

  // The 4K monitor: a thin dark panel on a silver stand, turned a little towards the camera.
  const mon = new THREE.Group(); mon.position.set(-0.36, DESK, -0.2); mon.rotation.y = -0.5; scene.add(mon);
  mon.add(piece(op.blend(0.03, sd.box(-0.02, 0.012, 0, 0.14, 0.012, 0.19, 0.01), sd.box(-0.07, 0.24, 0, 0.022, 0.24, 0.05, 0.016)),
    [-0.2, -0.02, -0.23, 0.16, 0.5, 0.23], 0x9a9ca3, { seed: 13, lumps: 0.4, dents: 1, detail: 90, material: { shine: 0.5 } }));
  mon.add(piece(op.blend(0.04, sd.box(0, 0.5, 0, 0.022, 0.3, 0.53, 0.018), sd.box(-0.045, 0.46, 0, 0.03, 0.14, 0.2, 0.03)),
    [-0.12, 0.16, -0.58, 0.06, 0.84, 0.58], 0x2c2d33, { seed: 14, lumps: 0.3, dents: 1, detail: 90, floor: null, material: { shine: 0.3 } }));
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.5625).rotateY(Math.PI / 2), glass(codeTex));
  screen.position.set(0.034, 0.5, 0); mon.add(screen);         // clear of the panel's lumps and boil, or they poke through
  const badge = kit.text('4K', 0xb7b9c0, { style: 'slab', size: 0.028, depth: 0.012, weight: 0.13, wobble: 0.3 });
  badge.rotation.y = Math.PI / 2; badge.position.set(0.02, 0.208, 0); mon.add(badge);
  for (const [z, y, c, r] of [[0.47, 0.73, 0xf2d46b, 0.08], [0.4, 0.745, 0xf3a1b5, -0.1]]) {
    const note = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.07, 0.07), clay(c, { scale: 8, detail: 0.6 }));
    note.position.set(0.026, y, z); note.rotation.x = r; note.castShadow = true; mon.add(note);
  }

  // The laptop, open beside the monitor and turned towards him, wired to the hub.
  const lap = new THREE.Group(); lap.position.set(-0.12, DESK, -0.92); lap.rotation.y = -0.55; scene.add(lap);
  const silver = 0xb8bbc2;
  lap.add(piece(sd.box(0, 0.013, 0, 0.16, 0.013, 0.22, 0.008), [-0.19, -0.01, -0.25, 0.19, 0.04, 0.25], 0,
    { seed: 15, lumps: 0.3, dents: 0, detail: 160, material: { shine: 0.5 },
      paint: (x, y, z, n) => (n.y > 0.6 && Math.abs(x + 0.03) < 0.085 && Math.abs(z) < 0.18 ? 0x3a3c42 : n.y > 0.6 && Math.abs(x - 0.11) < 0.035 && Math.abs(z) < 0.06 ? 0x9a9da4 : silver) }));
  const lid = new THREE.Group(); lid.position.set(-0.155, 0.024, 0); lid.rotation.z = 0.3; lap.add(lid);
  lid.add(piece(sd.box(0, 0.15, 0, 0.008, 0.15, 0.22, 0.006), [-0.03, -0.02, -0.25, 0.03, 0.32, 0.25], silver, { seed: 16, lumps: 0.3, dents: 0, detail: 220, floor: null, material: { shine: 0.5 } }));
  const tscreen = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.25).rotateY(Math.PI / 2), glass(termTex)); tscreen.position.set(0.014, 0.16, 0); lid.add(tscreen);

  // The hub, with a blue LED, and the cables: laptop to hub, hub to monitor, keyboard to hub.
  const hub = new THREE.Group(); hub.position.set(-0.02, DESK, -0.52); hub.rotation.y = 0.5; scene.add(hub);
  hub.add(piece(sd.box(0, 0.017, 0, 0.075, 0.017, 0.04, 0.012), [-0.09, -0.01, -0.055, 0.09, 0.045, 0.055], 0x7e8188, { seed: 17, lumps: 0.3, dents: 0, detail: 160 }));
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.005, 10, 8), new THREE.MeshBasicMaterial({ color: 0x7fd8ff, toneMapped: false }));
  led.position.set(0.05, 0.035, 0.03); hub.add(led);
  const Y = DESK + 0.011;
  const cable = (pts, seed) => {
    const lo = [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k])) - 0.03), hi = [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k])) + 0.03);
    scene.add(piece(sd.coil(pts, 0.011), [lo[0], Math.max(DESK - 0.005, lo[1]), lo[2], hi[0], hi[1], hi[2]], 0x232428, { seed, lumps: 0.2, dents: 0, detail: 170, floor: null }));
  };
  cable([[-0.08, Y, -0.55], [-0.16, Y, -0.6], [-0.23, Y, -0.68], [-0.27, Y, -0.75], [-0.28, Y, -0.77]], 18);
  cable([[-0.07, Y, -0.48], [-0.17, Y, -0.4], [-0.32, Y, -0.33], [-0.44, Y, -0.29], [-0.47, DESK + 0.05, -0.27], [-0.47, DESK + 0.3, -0.25]], 19);
  cable([[0.2, Y, -0.14], [0.12, Y, -0.18], [0.07, Y, -0.27], [0.05, Y, -0.38], [0.03, Y, -0.47]], 20);

  // The keyboard: two separate halves in a near-black case with dark gray keys, splayed a little apart. Each half
  // has a scooped key well, a thumb cluster on its inner edge and a low row of function keys along the back.
  // Local +z faces him; the halves sit at x = -0.2 (his left) and +0.2 (his right), with a gap between them.
  const kb = new THREE.Group(); kb.position.set(0.36, DESK, 0); kb.rotation.y = Math.PI / 2; scene.add(kb);
  const W0 = { cy: 0.105, cz: -0.025, rx: 0.12, ry: 0.075, rz: 0.115 }, HALF = 0.2;
  // Clay's sheen is a pale grey that would wash dark plastic out to beige under the lamp, so keep it low here.
  const matte = (m) => { m.material.sheen = 0.06; m.material.sheenColor.set(0x2a2b30); return m; };
  const keyShape = sd.box(0, 0.011, 0, 0.0165, 0.011, 0.0165, 0.006), keyBox = [-0.025, -0.006, -0.025, 0.025, 0.03, 0.025];
  const keyDark = matte(piece(keyShape, keyBox, 0x3c3e45, { seed: 22, lumps: 0.3, dents: 0, detail: 260, floor: null, material: { shine: 0.45 } }));
  const keyRed = matte(piece(keyShape, keyBox, 0xc8503f, { seed: 23, lumps: 0.3, dents: 0, detail: 260, floor: null, material: { shine: 0.45 } }));
  const up = new THREE.Vector3(0, 1, 0), nrm = new THREE.Vector3();
  for (const s of [-1, 1]) {
    const half = new THREE.Group(); half.position.x = s * HALF; half.rotation.y = -s * 0.1; kb.add(half);
    const caseF = op.carve(0.022, op.blend(0.03,
      sd.box(0, 0.035, 0, 0.145, 0.035, 0.15, 0.03), sd.box(0, 0.058, -0.125, 0.135, 0.03, 0.032, 0.02),
      sd.box(-s * 0.09, 0.058, 0.085, 0.055, 0.025, 0.05, 0.02)), sd.ellipsoid(0, W0.cy, W0.cz, W0.rx, W0.ry, W0.rz));
    half.add(matte(piece(caseF, [-0.18, -0.01, -0.19, 0.18, 0.11, 0.19], 0x141518, { seed: 21 + (s > 0 ? 9 : 0), lumps: 0.4, dents: 2, detail: 120, material: { shine: 0.35 } })));
    const key = (proto, x, y, z, n, sc = 1) => {
      const k = proto.clone(); k.position.set(x, y, z); if (n) k.quaternion.setFromUnitVectors(up, n); k.scale.set(sc, 0.8 + 0.2 * sc, sc); half.add(k);
    };
    for (let i = 0; i < 4; i++) for (let j = 0; j < 5; j++) {
      const x = (j - 2) * 0.04, z = W0.cz + (i - 1.5) * 0.04, dz = z - W0.cz;
      const q = 1 - (x / W0.rx) ** 2 - (dz / W0.rz) ** 2, ys = q > 0 ? Math.min(0.07, W0.cy - W0.ry * Math.sqrt(q)) : 0.07;
      nrm.set(-x / W0.rx ** 2, (W0.cy - ys) / W0.ry ** 2, -dz / W0.rz ** 2).normalize();
      key(i === 0 && j === (s < 0 ? 0 : 4) ? keyRed : keyDark, x, ys - 0.004, z, nrm);
    }
    for (const [x, z] of [[0.06, 0.07], [0.1, 0.07], [0.137, 0.075], [0.075, 0.11], [0.12, 0.112]]) key(keyDark, -s * x, 0.08, z, null);
    for (let i = 0; i < 7; i++) key(keyDark, -0.12 + i * 0.04, 0.083, -0.125, null, 0.75);
  }
  // The cable that joins the halves, lying on the desk behind the gap.
  cable([[0.205, Y, 0.12], [0.17, Y, 0.06], [0.165, Y, -0.04], [0.2, Y, -0.12]], 27);

  // The vertical ergonomic mouse: a tilted blob cut flat underneath, with a scroll wheel.
  const mouse = new THREE.Group(); mouse.position.set(0.4, DESK, -0.43); mouse.rotation.y = Math.PI / 2 + 0.15; scene.add(mouse);
  const mouseF = op.intersect(op.blend(0.03, sd.ellipsoid(0, 0.012, 0, 0.052, 0.016, 0.072), op.move(op.rotateZ(sd.ellipsoid(0, 0, 0, 0.034, 0.062, 0.068), 0.5), -0.012, 0.055, 0)),
    sd.box(0, 0.07, 0, 0.1, 0.07, 0.1, 0.004));
  mouse.add(piece(op.carve(0.006, mouseF, sd.capsule([-0.03, 0.1, 0.06], [-0.045, 0.085, -0.005], 0.004)), [-0.08, -0.01, -0.09, 0.07, 0.13, 0.09], 0x45474f, { seed: 25, lumps: 0.4, dents: 1, detail: 200, material: { shine: 0.3 } }));
  const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.008, 16).rotateZ(Math.PI / 2), bead(0x8d9098));
  wheel.position.set(-0.034, 0.105, 0.035); wheel.rotation.z = 0.5; mouse.add(wheel);

  // A mug of chai by the lamp, steaming.
  const mug = new THREE.Group(); mug.position.set(-0.12, DESK, 0.72); scene.add(mug);
  mug.add(piece(op.blend(0.03, op.carve(0.02, sd.cylinder(0, 0.07, 0, 0.065, 0.07, 0.02), sd.cylinder(0, 0.13, 0, 0.05, 0.07, 0.015)),
    sd.coil([[0.055, 0.11, 0], [0.1, 0.105, 0], [0.105, 0.06, 0], [0.055, 0.04, 0]], 0.014)), [-0.09, -0.01, -0.09, 0.13, 0.16, 0.09], 0x4f8fb0, { seed: 26, lumps: 0.5, dents: 2, detail: 150 }));
  const chai = new THREE.Mesh(new THREE.CircleGeometry(0.05, 24).rotateX(-Math.PI / 2), clay(0xc68f5a, { shine: 0.8, scale: 6 }));
  chai.position.y = 0.118; mug.add(chai); mug.rotation.y = 2.3;
  const steamMat = clay(0xf6f2ea, { shine: 0.2, detail: 1.5, boil: 0.006, vertexColors: true });
  Object.assign(steamMat, { transparent: true, opacity: 0.45, depthWrite: false });
  const puffs = [];
  for (let k = 0; k < 5; k++) {
    const m = piece(sd.sphere(0, 0, 0, 0.016), [-0.03, -0.03, -0.03, 0.03, 0.03, 0.03], steamMat, { seed: 40 + k, lumps: 2.5, dents: 1, detail: 320, floor: null });
    m.castShadow = false; mug.add(m); puffs.push(m);
  }

  // -------------------------------------------------------------------------------------------------------------
  // The desk lamp: a weighted base with a switch, two arms of twin rods with a spring, and a bell shade aimed at
  // the keyboard. Built where it stands, in world coordinates.
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const LB = V3(0.3, DESK, 0.66), J0 = V3(0.3, DESK + 0.07, 0.66), J1 = V3(0.12, DESK + 0.53, 0.82), J2 = V3(0.12, DESK + 0.65, 0.32);
  const AIM = V3(0.36, DESK, 0.05), lampCol = 0xe9e2d3, a = (v) => [v.x, v.y, v.z];
  const boundsOf = (pts, pad) => [Math.min(...pts.map((p) => p.x)) - pad, Math.min(...pts.map((p) => p.y)) - pad, Math.min(...pts.map((p) => p.z)) - pad,
    Math.max(...pts.map((p) => p.x)) + pad, Math.max(...pts.map((p) => p.y)) + pad, Math.max(...pts.map((p) => p.z)) + pad];
  scene.add(piece(op.blend(0.03, sd.cylinder(LB.x, DESK + 0.018, LB.z, 0.1, 0.018, 0.012), sd.ellipsoid(LB.x, DESK + 0.04, LB.z, 0.05, 0.035, 0.05)),
    [LB.x - 0.12, DESK - 0.01, LB.z - 0.12, LB.x + 0.12, DESK + 0.09, LB.z + 0.12], lampCol, { seed: 50, lumps: 0.5, dents: 2, detail: 130, floor: DESK }));
  const button = piece(sd.cylinder(0, 0.006, 0, 0.017, 0.008, 0.005), [-0.025, -0.01, -0.025, 0.025, 0.02, 0.025], 0xd8574a, { seed: 51, lumps: 0.2, dents: 0, detail: 300, floor: null });
  button.position.set(LB.x + 0.068, DESK + 0.032, LB.z); scene.add(button);
  const arm = (P, Q, seed, extra = []) => {
    const d = Q.clone().sub(P), s = d.clone().cross(V3(0, 1, 0)).normalize().multiplyScalar(0.022);
    const f = op.union(sd.capsule(a(P.clone().add(s)), a(Q.clone().add(s)), 0.016), sd.capsule(a(P.clone().sub(s)), a(Q.clone().sub(s)), 0.016),
      sd.sphere(P.x, P.y, P.z, 0.03), sd.sphere(Q.x, Q.y, Q.z, 0.03), ...extra);
    scene.add(piece(f, boundsOf([P, Q], 0.06), lampCol, { seed, lumps: 0.3, dents: 1, detail: 150, floor: null, material: { shine: 0.4 } }));
    return { d, s };
  };
  const lower = arm(J0, J1, 52);
  arm(J1, J2, 53);
  {
    // A coil spring alongside the lower arm.
    const n = lower.s.clone().cross(lower.d).normalize(), u = lower.d.clone().normalize(), side = lower.s.clone().normalize();
    const p0 = J0.clone().addScaledVector(lower.d, 0.15).addScaledVector(n, 0.045), pts = [];
    for (let i = 0; i <= 90; i++) {
      const ang = i * 0.7, c = p0.clone().addScaledVector(u, i * 0.0033).addScaledVector(n, Math.cos(ang) * 0.016).addScaledVector(side, Math.sin(ang) * 0.016);
      pts.push(a(c));
    }
    const ends = [p0, p0.clone().addScaledVector(u, 0.3)];
    scene.add(piece(sd.coil(pts, 0.0075), boundsOf(ends, 0.05), 0x9a9ca3, { seed: 54, lumps: 0.1, dents: 0, detail: 280, floor: null, material: { shine: 0.6 } }));
  }
  const head = new THREE.Group(); head.position.copy(J2); scene.add(head);
  const headAim = new THREE.Quaternion().setFromUnitVectors(V3(0, -1, 0), AIM.clone().sub(J2).normalize());
  head.quaternion.copy(headAim);
  const shadeF = op.carve(0.008, op.blend(0.03, sd.cone(0, -0.2, 0, 0.13, 0.05, 0.17), sd.sphere(0, -0.02, 0, 0.062)), sd.cone(0, -0.225, 0, 0.106, 0.028, 0.17));
  head.add(piece(shadeF, [-0.15, -0.23, -0.15, 0.15, 0.06, 0.15], lampCol, { seed: 55, lumps: 0.5, dents: 2, detail: 170, floor: null, material: { shine: 0.4 } }));
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0x5e5850, toneMapped: false });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.042, 24, 16), bulbMat); bulb.position.y = -0.12; head.add(bulb);
  const beamGeo = new THREE.ConeGeometry(0.42, 0.62, 40, 8, true).translate(0, -0.31, 0), fade = [];
  for (let i = 0; i < beamGeo.attributes.position.count; i++) { const f = (1 + beamGeo.attributes.position.getY(i) / 0.62) ** 2; fade.push(f, f, f); }
  beamGeo.setAttribute('color', new THREE.Float32BufferAttribute(fade, 3));
  const beamMat = kit.glow(0xffd9a0, { strength: 0, vertexColors: true, edge: 2.2 });
  const beam = new THREE.Mesh(beamGeo, beamMat); beam.position.y = -0.12; head.add(beam);

  // -------------------------------------------------------------------------------------------------------------
  // The programmer, on an office chair. Modelled facing +z with his feet at the origin, then turned to face the
  // desk (-x in the world), so his left side and the lamp are towards the camera.
  const skin = 0x9c6440, hairCol = 0x141011, beardCol = 0x241a16, shirtCol = 0x3f7f86, pantsCol = 0x3d4a66;
  const person = new THREE.Group(); person.position.set(0.9, 0, 0.05); person.rotation.y = -Math.PI / 2; scene.add(person);

  const chairCol = 0x34353b;
  person.add(piece(op.blend(0.04, sd.box(0, 0.4, -0.02, 0.24, 0.04, 0.23, 0.035), sd.ellipsoid(0, 0.43, -0.02, 0.21, 0.03, 0.2),
    sd.capsule([0, 0.4, -0.2], [0, 0.62, -0.29], 0.035), sd.box(0, 0.86, -0.29, 0.22, 0.27, 0.035, 0.03)),
    [-0.28, 0.34, -0.36, 0.28, 1.17, 0.24], chairCol, { seed: 60, lumps: 0.6, dents: 3, detail: 60, floor: null }));
  const starLegs = [0, 1, 2, 3, 4].map((i) => { const ang = i / 5 * Math.PI * 2 + 0.3; return [Math.cos(ang) * 0.29, Math.sin(ang) * 0.29 - 0.02]; });
  person.add(piece(op.union(sd.capsule([0, 0.06, -0.02], [0, 0.38, -0.02], 0.03), ...starLegs.map(([x, z]) => sd.capsule([0, 0.07, -0.02], [x, 0.05, z], 0.022, 0.018))),
    [-0.33, 0.0, -0.35, 0.33, 0.4, 0.31], 0x2a2b30, { seed: 61, lumps: 0.3, dents: 0, detail: 90, floor: null }));
  const wheelP = piece(sd.sphere(0, 0.026, 0, 0.026), [-0.035, -0.005, -0.035, 0.035, 0.06, 0.035], 0x1f2024, { seed: 62, lumps: 0.3, dents: 0, detail: 200 });
  starLegs.forEach(([x, z], i) => { const w = i ? wheelP.clone() : wheelP; w.position.set(x, 0, z); person.add(w); });

  person.add(piece(op.blend(0.04, sd.ellipsoid(0, 0.5, -0.02, 0.19, 0.09, 0.15),
    sd.capsule([-0.1, 0.5, 0], [-0.12, 0.51, 0.36], 0.085), sd.capsule([0.1, 0.5, 0], [0.12, 0.51, 0.36], 0.085),
    sd.capsule([-0.12, 0.51, 0.36], [-0.13, 0.09, 0.42], 0.07, 0.06), sd.capsule([0.12, 0.51, 0.36], [0.13, 0.09, 0.42], 0.07, 0.06)),
    [-0.25, 0.03, -0.18, 0.25, 0.61, 0.5], pantsCol, { seed: 63, lumps: 0.7, dents: 2, detail: 60, floor: null }));
  person.add(piece(op.union(sd.ellipsoid(-0.13, 0.035, 0.47, 0.055, 0.04, 0.1), sd.ellipsoid(0.13, 0.035, 0.47, 0.055, 0.04, 0.1)),
    [-0.2, -0.01, 0.35, 0.2, 0.09, 0.59], 0x6d4c3d, { seed: 64, lumps: 0.6, dents: 1, detail: 90 }));

  // The torso bends at the hips: a pivot there, with the pieces placed in the person's own coordinates inside it.
  const HIP = [0, 0.5, -0.02];
  const torso = new THREE.Group(); torso.position.set(...HIP); torso.rotation.order = 'YXZ'; person.add(torso);
  const body = new THREE.Group(); body.position.set(-HIP[0], -HIP[1], -HIP[2]); torso.add(body);
  body.add(piece(op.blend(0.07, sd.ellipsoid(0, 0.64, 0, 0.19, 0.15, 0.15), sd.ellipsoid(0, 0.8, 0, 0.2, 0.16, 0.14), sd.capsule([-0.19, 0.915, -0.01], [0.19, 0.915, -0.01], 0.08)),
    [-0.3, 0.47, -0.18, 0.3, 1.02, 0.18], shirtCol, { seed: 65, lumps: 0.8, dents: 3, flats: 8, detail: 70, floor: null }));
  body.add(piece(sd.capsule([0, 0.93, 0], [0, 1.08, 0.015], 0.062), [-0.09, 0.88, -0.08, 0.09, 1.13, 0.1], skin, { seed: 66, lumps: 0.4, dents: 0, detail: 100, floor: null }));

  // The head: skin with a nose and ears, a full beard and moustache, hair, brows, bead eyes, and two mouths to
  // swap between (a straight one and a smile), the way a stop-motion puppet changes mouths.
  const headG = new THREE.Group(); headG.position.set(0, 1.05, 0.015); headG.rotation.order = 'YXZ'; body.add(headG);
  const HE = sd.ellipsoid(0, 0.2, 0, 0.155, 0.185, 0.165);
  headG.add(piece(op.blend(0.02, HE, sd.ellipsoid(0, 0.185, 0.16, 0.032, 0.045, 0.04)),
    [-0.2, -0.02, -0.2, 0.2, 0.41, 0.23], skin, { seed: 67, lumps: 0.6, dents: 1, detail: 110, floor: null, material: { grip: 0.3 } }));
  // Ears: their own pieces, a shade redder than the face, with the bowl pressed in on the outside and a lobe,
  // standing out from the head and turned a little forward so they read from the side.
  for (const s of [1, -1]) {
    const ear = piece(op.blend(0.012, op.carve(0.008, sd.ellipsoid(0, 0, 0, 0.022, 0.054, 0.037), sd.ellipsoid(s * 0.015, 0.006, 0.004, 0.013, 0.036, 0.023)),
      sd.ellipsoid(s * 0.002, -0.045, 0.006, 0.016, 0.017, 0.016)), [-0.045, -0.08, -0.055, 0.045, 0.07, 0.055], 0xa35a3c, { seed: 80 + s, lumps: 0.3, dents: 0, detail: 240, floor: null });
    ear.position.set(s * 0.158, 0.205, -0.012); ear.rotation.set(0, -0.3 * s, s * 0.08); headG.add(ear);
  }
  // A full, short beard over the cheeks, jaw and chin, sideburns that run up in front of the ears to meet the hair,
  // and a bushy moustache down to the corners of the mouth.
  const beardRegion = op.blend(0.05, sd.ellipsoid(0, 0.01, 0.03, 0.21, 0.172, 0.2), ...[1, -1].map((s) => sd.capsule([s * 0.16, 0.23, 0.035], [s * 0.12, 0.06, 0.08], 0.032, 0.045)));
  const beard = op.blend(0.035, op.skin(HE, beardRegion, 0.03, 0.012), sd.ellipsoid(0, 0.03, 0.09, 0.11, 0.07, 0.08));
  const moustache = op.union(sd.coil([[-0.062, 0.108, 0.157], [-0.03, 0.127, 0.175], [0, 0.13, 0.179], [0.03, 0.127, 0.175], [0.062, 0.108, 0.157]], 0.016, 0.014),
    ...[1, -1].map((s) => sd.coil([[s * 0.05, 0.115, 0.165], [s * 0.052, 0.085, 0.163]], 0.012)));
  const beardMesh = matte(piece(op.union(beard, moustache), [-0.2, -0.06, -0.06, 0.2, 0.3, 0.23], beardCol,
    { seed: 68, lumps: 1.3, dents: 2, detail: 140, floor: null, material: { detail: 1.6, prints: 0.2 } }));
  beardMesh.material.roughness = 0.9; headG.add(beardMesh);
  // Hair: thick black hair in two broad masses with a side parting over his right eye, both halves combed back.
  // A thin pressed-on layer that tapers into the skin and a fuller crown give the volume; the parting and a few wide comb lines are drawn
  // into it with a tool, running from the hairline back over the crown.
  const hairRegion = op.union(sd.ellipsoid(0, 0.42, -0.03, 0.25, 0.14, 0.24), sd.ellipsoid(0, 0.3, -0.12, 0.25, 0.15, 0.12));
  const hairBase = op.blend(0.05, op.skin(HE, hairRegion, 0.022, 0.02),
    sd.ellipsoid(0, 0.36, -0.04, 0.165, 0.075, 0.17), sd.ellipsoid(0.02, 0.37, 0.06, 0.13, 0.05, 0.075));
  // Where the surface of the hair is, straight down from above (x, z): the tool lines are pressed in there.
  const topAt = (x, z) => { let y = 0.6; while (y > 0.15 && hairBase(x, y, z) > 0) y -= 0.002; return [x, y, z]; };
  const PART = -0.065;
  const line = (x0, spread, z0 = 0.15, z1 = -0.17) => Array.from({ length: 7 }, (_, i) => { const z = lerp(z0, z1, i / 6); return topAt(x0 + spread * (z0 - z), z); });
  const tooled = op.carve(0.008, hairBase, op.union(
    sd.coil(line(PART, -0.03, 0.16, -0.12), 0.013),                              // the parting
    // Comb lines swept back at an angle, away from the parting: each starts at the hairline and runs back and out
    // towards the side of the head, the outer ones shorter so they end above the ear.
    ...[[-0.04, 0.42, 0.15, -0.14], [0.0, 0.45, 0.145, -0.1], [0.045, 0.48, 0.14, -0.05], [0.09, 0.5, 0.13, 0.0]].map(([x0, sp, z0, z1]) => sd.coil(line(x0, sp, z0, z1), 0.0085)),
    ...[[-0.095, -0.42, 0.13, -0.05], [-0.125, -0.45, 0.12, 0.0]].map(([x0, sp, z0, z1]) => sd.coil(line(x0, sp, z0, z1), 0.0085))));
  const hairMesh = piece(tooled, [-0.24, 0.12, -0.25, 0.24, 0.5, 0.24], hairCol, { seed: 69, lumps: 0.9, dents: 2, detail: 150, floor: null, material: { detail: 1.4 } });
  hairMesh.material.roughness = 0.88; headG.add(hairMesh);
  const brows = piece(op.union(...[1, -1].map((s) => sd.coil([[s * 0.025, 0.288, 0.148], [s * 0.065, 0.297, 0.132], [s * 0.1, 0.287, 0.103]], 0.014, 0.011))),
    [-0.13, 0.25, 0.07, 0.13, 0.33, 0.18], hairCol, { seed: 70, lumps: 0.6, dents: 0, detail: 220, floor: null });
  headG.add(brows);
  // Two mouths to swap, as a stop-motion puppet does: closed lips, and a wide smile with a strip of teeth.
  const mouthFlat = piece(sd.coil([[-0.026, 0.1, 0.161], [0, 0.098, 0.169], [0.026, 0.1, 0.161]], 0.009), [-0.05, 0.08, 0.14, 0.05, 0.12, 0.19], 0x9a5446, { seed: 71, lumps: 0.2, dents: 0, detail: 300, floor: null });
  const mouthSmile = new THREE.Group();
  mouthSmile.add(piece(sd.coil([[-0.036, 0.108, 0.155], [-0.018, 0.094, 0.165], [0, 0.09, 0.168], [0.018, 0.094, 0.165], [0.036, 0.108, 0.155]], 0.013), [-0.06, 0.07, 0.13, 0.06, 0.13, 0.19], 0x3d1d1a, { seed: 72, lumps: 0.2, dents: 0, detail: 300, floor: null }));
  mouthSmile.add(piece(sd.coil([[-0.024, 0.103, 0.165], [0, 0.1, 0.173], [0.024, 0.103, 0.165]], 0.0065), [-0.04, 0.09, 0.15, 0.04, 0.115, 0.185], 0xf2ead8, { seed: 73, lumps: 0.1, dents: 0, detail: 340, floor: null, material: { shine: 0.7 } }));
  headG.add(mouthFlat, mouthSmile);
  const eyes = [1, -1].map((s) => { const e = kit.eye(0.031, { pupilSize: 0.62 }); e.position.set(s * 0.058, 0.235, 0.132); e.rotation.y = s * 0.15; headG.add(e); return e; });
  // Round glasses with thick, almost black brown rims: two rolled rings and a bridge, temples resting on the
  // tops of the ears, and faint lenses that catch a highlight.
  const rimCol = 0x1f130e, ring = (s) => op.move(op.rotateY(op.rotateX(sd.torus(0, 0, 0, 0.043, 0.0085), Math.PI / 2), s * 0.12), s * 0.062, 0.236, 0.179);
  const temple = (s) => sd.coil([[s * 0.1, 0.244, 0.17], [s * 0.15, 0.25, 0.08], [s * 0.168, 0.263, 0.01], [s * 0.162, 0.25, -0.04]], 0.0062);
  headG.add(piece(op.union(ring(1), ring(-1), sd.coil([[-0.021, 0.244, 0.184], [0, 0.25, 0.186], [0.021, 0.244, 0.184]], 0.007), temple(1), temple(-1)),
    [-0.19, 0.18, -0.06, 0.19, 0.29, 0.2], rimCol, { seed: 79, lumps: 0.15, dents: 0, detail: 300, floor: null, material: { shine: 0.7 } }));
  const lensMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, roughness: 0.05, clearcoat: 1, depthWrite: false });
  for (const s of [1, -1]) { const l = new THREE.Mesh(new THREE.CircleGeometry(0.038, 32), lensMat); l.position.set(s * 0.062, 0.236, 0.179); l.rotation.y = s * 0.12; headG.add(l); }
  const gaze = (gx, gy) => eyes.forEach((e) => { const p = e.userData.pupil, r = 0.0205; p.position.set(gx * 0.01, gy * 0.01, Math.sqrt(Math.max(0, r * r - (gx * 0.01) ** 2 - (gy * 0.01) ** 2))); });

  // Arms: shoulder and elbow pivots, posed each frame by a two-bone reach to where the hand should be.
  const L1 = 0.3, L2 = 0.29, HAND = 0.055;
  const makeArm = (s) => {
    const shoulder = new THREE.Group(); shoulder.position.set(s * 0.235, 0.915, -0.01); body.add(shoulder);
    shoulder.add(piece(sd.capsule([0, 0, 0], [0, -L1, 0], 0.058, 0.05), [-0.1, -L1 - 0.07, -0.1, 0.1, 0.08, 0.1], skin, { seed: 73 + s, lumps: 0.4, dents: 1, detail: 90, floor: null }));
    shoulder.add(piece(sd.capsule([0, 0.01, 0], [0, -0.14, 0], 0.078, 0.07), [-0.1, -0.23, -0.1, 0.1, 0.1, 0.1], shirtCol, { seed: 75 + s, lumps: 0.6, dents: 1, detail: 90, floor: null }));
    const elbow = new THREE.Group(); elbow.position.y = -L1; shoulder.add(elbow);
    const th = -s;      // the thumb is on the inside: -x of the hand for the left arm, +x for the right
    const handF = op.blend(0.015, sd.capsule([0, 0, 0], [0, -L2, 0], 0.05, 0.04), sd.ellipsoid(0, -L2 - 0.05, 0, 0.045, 0.06, 0.026),
      ...[-0.03, -0.01, 0.01, 0.03].map((fx) => sd.capsule([fx, -L2 - 0.08, -0.004], [fx * 1.1, -L2 - 0.12, -0.02], 0.012, 0.011)),
      sd.capsule([th * 0.035, -L2 - 0.025, 0], [th * 0.06, -L2 - 0.07, -0.012], 0.014));
    elbow.add(piece(handF, [-0.1, -L2 - 0.16, -0.08, 0.1, 0.07, 0.08], skin, { seed: 77 + s, lumps: 0.4, dents: 1, detail: 170, floor: null }));
    return { shoulder, elbow };
  };
  const armL = makeArm(1), armR = makeArm(-1);

  const _S = new THREE.Vector3(), _E = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3(), _qp = new THREE.Quaternion();
  const boneQ = (dir, ref) => {
    const y = dir.clone().normalize().negate();
    let z = ref.clone().addScaledVector(y, -ref.dot(y));
    if (z.lengthSq() < 1e-6) z = V3(0, 0, 1).addScaledVector(y, -y.z);
    z.normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z));
  };
  const reachTo = ({ shoulder, elbow }, target, poleLocal, handRef) => {
    shoulder.parent.updateWorldMatrix(true, false);
    shoulder.getWorldPosition(_S);
    const L2h = L2 + HAND, d = target.clone().sub(_S), dist = Math.min(Math.max(d.length(), 0.1), L1 + L2h - 0.004);
    _u.copy(d).normalize();
    const pole = poleLocal.clone().applyQuaternion(person.quaternion);
    _w.copy(pole).addScaledVector(_u, -pole.dot(_u)).normalize();
    const ax = (L1 * L1 - L2h * L2h + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, L1 * L1 - ax * ax));
    _E.copy(_S).addScaledVector(_u, ax).addScaledVector(_w, h);
    const hand = _S.clone().addScaledVector(_u, dist);
    const qU = boneQ(_E.clone().sub(_S), V3(-1, 0, 0)), qF = boneQ(hand.sub(_E), handRef);
    shoulder.parent.getWorldQuaternion(_qp);
    shoulder.quaternion.copy(_qp.invert().multiply(qU));
    elbow.quaternion.copy(qU.clone().invert().multiply(qF));
  };

  // -------------------------------------------------------------------------------------------------------------
  // Light from things: the monitor's cool glow on his face, and the lamp (a spot through the shade, a little light
  // inside the shade, and warm bounce off the desk onto him), all at nothing until he clicks it.
  scene.updateMatrixWorld(true);
  const monGlow = new THREE.PointLight(0x9cc0ff, 0.55, 2.4, 2); monGlow.position.copy(mon.localToWorld(V3(0.3, 0.5, 0))); scene.add(monGlow);
  const bulbWorld = head.localToWorld(V3(0, -0.12, 0));
  const spot = new THREE.SpotLight(0xffc684, 0, 0, 0.72, 0.65, 2);
  spot.position.copy(bulbWorld); spot.target.position.copy(AIM); scene.add(spot, spot.target);
  spot.castShadow = true; spot.shadow.mapSize.set(1024, 1024); spot.shadow.bias = -0.0006; spot.shadow.normalBias = 0.015;
  Object.assign(spot.shadow.camera, { near: 0.05, far: 3 });
  const shadeGlow = new THREE.PointLight(0xffcf8a, 0, 0.45, 2); shadeGlow.position.copy(head.localToWorld(V3(0, -0.17, 0))); scene.add(shadeGlow);
  const bounce = new THREE.PointLight(0xffb873, 0, 2.2, 2); bounce.position.set(0.5, DESK + 0.2, 0.12); scene.add(bounce);
  const fill0 = set.fill.intensity, key0 = set.key.intensity, exp0 = renderer.toneMappingExposure;
  const bulbOff = new THREE.Color(0x5e5850), bulbOn = new THREE.Color(0xfff3d8);

  // The lamp comes on with a stutter: on, nearly off, half, then full.
  const CLICK = Math.round(T.click * 12);
  const lampLevel = (f) => (f < CLICK ? 0 : [0.85, 0.06, 0.55, 0.25, 1][f - CLICK] ?? 1);

  // Keyframed poses: [time, values], eased between.
  const track = (keys) => (t) => {
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) {
      const [t0, A] = keys[i - 1], [t1, B] = keys[i], u = ease((t - t0) / (t1 - t0));
      return A.map((v, k) => lerp(v, B[k], u));
    }
    return keys[keys.length - 1][1];
  };
  // torso: [lean forward, turn left, tilt]
  const torsoK = track([[0, [0.08, 0, 0]], [T.stop, [0.08, 0, 0]], [T.look, [-0.02, 0.06, 0]], [T.reach, [0.0, 0.16, -0.03]], [3.67, [0.2, 0.3, -0.12]],
    [4.17, [0.2, 0.3, -0.12]], [T.back, [0.06, 0.16, -0.04]], [5.0, [-0.06, 0.1, 0]], [T.type, [0.08, 0, 0]], [8, [0.08, 0, 0]]]);
  // head: [pitch down, turn left, roll], and the pupils [x, y]
  const headK = track([[0, [0.12, -0.17, 0]], [T.stop, [0.12, -0.17, 0]], [T.look, [0.02, -0.08, 0.04]], [3.17, [0.38, 0.42, 0.05]], [3.92, [0.38, 0.42, 0.05]],
    [4.25, [-0.14, 0.34, -0.06]], [5.17, [-0.14, 0.34, -0.06]], [T.type, [0.12, -0.17, 0]], [T.mouse, [0.12, -0.17, 0]], [7.25, [0.16, -0.22, 0]], [8, [0.16, -0.22, 0]]]);
  const gazeK = track([[0, [-0.4, -0.3]], [T.stop, [-0.4, -0.3]], [T.look, [0.2, 0]], [3.17, [0.5, -0.6]], [3.92, [0.5, -0.6]], [4.17, [0.3, 0.45]], [5.17, [0.3, 0.45]], [T.type, [-0.4, -0.3]], [8, [-0.4, -0.3]]]);

  const kbAt = (x, y, z) => kb.localToWorld(V3(x, y, z));
  const homeL = kbAt(-HALF, 0.1, 0.0), homeR = kbAt(HALF, 0.1, 0.0), onMouse = V3(0.46, DESK + 0.1, -0.43);
  const overBtn = V3(LB.x + 0.085, DESK + 0.085, LB.z - 0.005);
  const POLE_L = V3(0.9, -1, -0.5), POLE_R = V3(-0.9, -1, -0.5), UP = V3(0, 1, 0);
  const hash = (f, s) => { const x = Math.sin(f * 12.9898 + s * 78.233) * 43758.5453; return x - Math.floor(x); };
  const typing = (t) => t < T.stop || (t >= T.type);
  const typedAt = (t) => Math.floor(380 + 26 * Math.min(t, T.stop) + 26 * Math.max(0, Math.min(t, T.mouse) - T.type));
  const jitter = (home, f, s) => {
    const h = hash(f, s), lift = (f + (s > 0 ? 0 : 1)) % 2 === 0 && h > 0.25 ? 0.022 : 0;
    return home.clone().add(V3((hash(f, s + 3) - 0.5) * 0.03, lift, (hash(f, s + 7) - 0.5) * 0.05));
  };
  const arc = (A, B, u, hgt) => A.clone().lerp(B, u).add(V3(0, Math.sin(u * Math.PI) * hgt, 0));

  return {
    resize: fit,
    update(t, frame) {
      const f = Math.round(t * 12);

      // The body and head.
      const [lx, ly, lz] = torsoK(t), bob = typing(t) ? 0.012 * Math.sin(f * 1.7) : 0;
      torso.rotation.set(lx + bob, ly, lz);
      const [hx, hy, hz] = headK(t), nod = typing(t) && f % 6 < 2 ? 0.03 : 0;
      headG.rotation.set(hx + nod, hy, hz);
      const [gx, gy] = gazeK(t); gaze(gx, gy);
      const blink = [17, 18, 47, 74].includes(f) ? 0.12 : 1;     // two blinks, and a squint as the lamp stutters
      eyes.forEach((e) => { e.scale.y = blink; });
      const pleased = t >= 4.25 && t < 6.6;
      mouthSmile.visible = pleased; mouthFlat.visible = !pleased;
      brows.position.y = t >= 4.17 && t < 5.25 ? 0.014 : t >= T.reach && t < 3.92 ? -0.004 : 0;
      person.updateMatrixWorld(true);

      // The hands: typing on the two wells, the left one reaching for the lamp switch, the right to the mouse.
      let L, R = typing(t) && t < T.mouse ? jitter(homeR, f, -1) : homeR.clone().add(V3(0.02, 0.012, 0));
      if (t < T.reach) L = typing(t) ? jitter(homeL, f, 1) : homeL.clone().add(V3(0.03, 0.015, 0));
      else if (t < 3.67) L = arc(homeL, overBtn, ease(seg(t, T.reach, 3.67)), 0.12);
      else if (t < T.back) L = overBtn.clone().add(V3(0, f === CLICK || f === CLICK - 1 ? -0.022 : 0, 0));
      else if (t < 5.17) L = arc(overBtn, homeL, ease(seg(t, T.back, 5.17)), 0.08);
      else L = typing(t) ? jitter(homeL, f, 1) : homeL.clone();
      if (t >= T.mouse) {
        const u = ease(seg(t, T.mouse, 7.17));
        R = arc(homeR, onMouse, u, 0.06).add(V3(0, f % 8 === 3 && u === 1 ? -0.008 : 0, 0));
      }
      reachTo(armL, L, POLE_L, UP);
      reachTo(armR, R, POLE_R, UP);
      button.position.y = DESK + 0.032 - (f === CLICK || f === CLICK - 1 ? 0.006 : 0);

      // The lamp: its level, a small kick of the head when the switch is pressed, and the light it throws.
      const lv = lampLevel(f);
      const kick = f === CLICK ? 0.05 : f === CLICK + 1 ? -0.03 : f === CLICK + 2 ? 0.015 : 0;
      head.quaternion.copy(headAim).multiply(new THREE.Quaternion().setFromAxisAngle(V3(1, 0, 0), kick));
      bulbMat.color.copy(bulbOff).lerp(bulbOn, Math.min(1, lv * 1.2));
      beamMat.uniforms.uStrength.value = 0.32 * lv;
      spot.intensity = 3.6 * lv; shadeGlow.intensity = 0.35 * lv; bounce.intensity = 0.9 * lv;
      set.fill.intensity = fill0 * (1 + 0.25 * lv); set.key.intensity = key0 * (1 + 0.15 * lv);
      renderer.toneMappingExposure = exp0 * (1 + 0.06 * lv);

      // The screen fills with code while he types; the cursor blinks while he does not.
      drawCode(typedAt(t), typing(t) && t < T.mouse ? true : f % 12 < 6);

      // Steam off the chai: puffs that rise, drift and shrink, four times round in the 8 seconds.
      puffs.forEach((m, k) => {
        const life = ((t / 2 + k / 5) % 1), sway = Math.sin(life * 5 + k * 2) * 0.03 * life;
        m.position.set(sway + (k % 2 ? 0.015 : -0.015), 0.14 + life * 0.2, Math.cos(life * 4 + k) * 0.015);
        m.scale.setScalar((0.6 + 0.8 * Math.sin(Math.min(life * 1.3, 1) * Math.PI * 0.6)) * (1 - life * 0.5) * (life > 0.85 ? (1 - life) / 0.15 : 1));
        m.visible = life > 0.04;
      });
    },
  };
}
