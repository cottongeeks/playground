// Bundles the page into one offline HTML file: esbuild bundles web/src/main.js, snow.wasm goes in
// as base64 bytes and the three vgpu material atlases as WebP data URLs, and the script is inlined
// where index.html has <!--app-->. Nothing is fetched at run time.
//
//   npm run build            -> snow-cottage.html
//   npm run build -- --dev   -> the same, unminified with an inline source map
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const dev = process.argv.includes("--dev");
const out = process.argv.find((a) => a.endsWith(".html")) || here("../snow-cottage.html");

const result = await build({
  entryPoints: [here("src/main.js")],
  bundle: true,
  format: "esm",
  target: ["es2022"],
  minify: !dev,
  sourcemap: dev ? "inline" : false,
  legalComments: "none",
  loader: { ".wasm": "binary", ".webp": "dataurl" },
  write: false,
});
const js = result.outputFiles[0].text.replaceAll("</script", "<\\/script");
const page = readFileSync(here("index.html"), "utf8");
if (!page.includes("<!--app-->")) throw new Error("web/index.html has no <!--app--> marker");
const html = page.replace("<!--app-->", () => `<script type="module">${js}</script>`);
writeFileSync(out, html);

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const wasm = readFileSync(here("../snow.wasm")).length;
const webp = ["color", "height", "foliage"].map((k) => kb(readFileSync(here(`../materials/atlas-${k}.webp`)).length));
console.log(`${out}: ${kb(Buffer.byteLength(html))} (script ${kb(js.length)}; inside it snow.wasm ${wasm} B, atlases ${webp.join(" + ")} before base64)`);
