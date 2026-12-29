// Bundles the page into one offline HTML file: esbuild bundles web/src/main.js with vgpu, snow.wasm
// goes in as base64 bytes, and every .wgsl import (the renderer and the 13 materials) is resolved and
// prepared for vgpu here, so the page carries no WGSL parser. The script is inlined where index.html
// has <!--app-->. Nothing is fetched at run time.
//
//   npm run build            -> snow-cottage.html
//   npm run build -- --dev   -> the same, unminified with an inline source map
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveShader } from "@vgpu/wgsl/runtime";
import { prepareShader } from "@vgpu/wgsl/prepare";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const dev = process.argv.includes("--dev");
const out = process.argv.find((a) => a.endsWith(".html")) || here("../snow-cottage.html");

// The resolved WGSL has its imports inlined; comments and indentation are dropped before preparing.
const strip = (src) => src.replace(/\/\/.*$/gm, "").split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
const wgsl = {
  name: "wgsl",
  setup(b) {
    b.onLoad({ filter: /\.wgsl$/ }, async ({ path }) => {
      const { wgsl: src } = await resolveShader({ entry: path });
      return { contents: JSON.stringify(prepareShader(dev ? src : strip(src), path)), loader: "json" };
    });
  },
};
const result = await build({
  entryPoints: [here("src/main.js")],
  bundle: true,
  format: "esm",
  target: ["es2022"],
  minify: !dev,
  sourcemap: dev ? "inline" : false,
  legalComments: "none",
  loader: { ".wasm": "binary" },
  plugins: [wgsl],
  write: false,
});
const js = result.outputFiles[0].text.replaceAll("</script", "<\\/script");
const page = readFileSync(here("index.html"), "utf8");
if (!page.includes("<!--app-->")) throw new Error("web/index.html has no <!--app--> marker");
const html = page.replace("<!--app-->", () => `<script type="module">${js}</script>`);
writeFileSync(out, html);

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
console.log(`${out}: ${kb(Buffer.byteLength(html))} (script ${kb(js.length)}; inside it snow.wasm ${readFileSync(here("../snow.wasm")).length} B)`);
