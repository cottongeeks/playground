// Checks the materials outside the browser: each .wgsl here is a fullscreen effect that the page paints
// into its texture array at load (web/src/gpu.js). This renders each one headless with vgpu (Dawn, or
// the CPU renderer when there is no GPU) into a 256 x 256 tile, fails if a tiling material does not
// tile exactly or a foliage card has lost its shape, and writes materials/out/ with each tile and a
// contact sheet for looking at. Tiling materials return sRGB albedo and height in A, foliage cards
// sRGB albedo and coverage in A.
//
//   npm run bake
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import { resolveShader } from "@vgpu/wgsl/runtime";
import { prepareShader } from "@vgpu/wgsl/prepare";
import { effect, init, target } from "vgpu/node";

// In the order of the page's texture layers (MATERIALS and FOLIAGE in web/src/gpu.js).
const LAYERS = ["snow", "logs", "planks", "stone", "shingles", "rock", "bark", "needles"];
const FOLIAGE = ["bough", "blades", "heath", "rose", "tuft"];
const SIZE = 256;
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
mkdirSync(here("out"), { recursive: true });

const gpu = await init();
const tile = target(gpu, { size: [SIZE, SIZE] });

// A material tiles when it repeats every 1.0 in uv. Then the tile rendered half a tile further on
// must equal the first render rolled by half its size, so compare the two pixel by pixel.
function seamError(px, shifted) {
  let worst = 0, sum = 0;
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++)
      for (let c = 0; c < 4; c++) {
        const a = px[(((y + SIZE / 2) % SIZE) * SIZE + ((x + SIZE / 2) % SIZE)) * 4 + c];
        const d = Math.abs(a - shifted[(y * SIZE + x) * 4 + c]);
        worst = Math.max(worst, d);
        sum += d;
      }
  return { worst, mean: sum / (SIZE * SIZE * 4) };
}

for (const name of LAYERS) {
  const entry = here(`${name}.wgsl`);
  const material = effect(gpu, prepareShader(await resolveShader({ entry }), entry), { set: { bake: { offset: [0, 0] } } });
  material.draw(tile);
  const px = await tile.color.read({ mipLevel: 0, region: "all" });
  material.set({ bake: { offset: [0.5, 0.5] } });
  material.draw(tile);
  const seam = seamError(px, await tile.color.read({ mipLevel: 0, region: "all" }));
  let hMin = 255, hMax = 0;
  for (let k = 3; k < px.length; k += 4) { hMin = Math.min(hMin, px[k]); hMax = Math.max(hMax, px[k]); }
  console.log(`${name.padEnd(9)} seam worst ${seam.worst} mean ${seam.mean.toFixed(3)}, height ${hMin}..${hMax}`);
  const png = new PNG({ width: SIZE, height: SIZE });
  png.data.set(px);
  writeFileSync(here(`out/${name}.png`), PNG.sync.write(png));
  if (seam.worst > 6 || seam.mean > 0.1) throw new Error(`${name} does not tile; see materials/out/${name}.png`);
}
for (const name of FOLIAGE) {
  const entry = here(`foliage/${name}.wgsl`);
  effect(gpu, prepareShader(await resolveShader({ entry }), entry)).draw(tile);
  const px = await tile.color.read({ mipLevel: 0, region: "all" });
  let covered = 0;
  for (let k = 3; k < px.length; k += 4) covered += px[k] / 255;
  const share = covered / (SIZE * SIZE);
  console.log(`${name.padEnd(9)} covers ${(share * 100).toFixed(1)}%`);
  // A card that is empty or solid has lost its shape.
  if (share < 0.05 || share > 0.9) throw new Error(`${name} covers ${(share * 100).toFixed(1)}% of its card`);
  const png = new PNG({ width: SIZE, height: SIZE });
  png.data.set(px);
  writeFileSync(here(`out/${name}.png`), PNG.sync.write(png));
}
gpu.dispose();

// Contact sheet: each tile repeated 2 x 2 (so a seam would show), then its height.
const cells = [];
for (const name of LAYERS) {
  const tiled = here(`out/${name}-2x2.png`), height = here(`out/${name}-height.png`);
  execFileSync("magick", [here(`out/${name}.png`), "-alpha", "off", "-write", "mpr:t", "+delete",
    "(", "mpr:t", "mpr:t", "+append", ")", "(", "mpr:t", "mpr:t", "+append", ")", "-append", tiled]);
  execFileSync("magick", [here(`out/${name}.png`), "-alpha", "extract", height]);
  cells.push("-label", name, tiled, "-label", `${name} height`, height);
}
for (const name of FOLIAGE) cells.push("-label", name, here(`out/${name}.png`));
execFileSync("magick", ["montage", ...cells, "-tile", "4x", "-geometry", "256x256+4+4", "-background", "#1b1d22", "-fill", "#ddd", here("out/sheet.png")]);
console.log("every material tiles and every card keeps its shape; see materials/out/sheet.png");
