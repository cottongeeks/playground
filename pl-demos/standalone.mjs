// Packs a demo page into one offline HTML file: the Wasm module goes in as base64 and any extra
// text files go in as <script type="text/plain"> blocks the page already looks for by id.
// The bytes are copied unchanged; nothing is compiled or rewritten.
//
//   node standalone.mjs page.html module.wasm out.html [id=path ...]
import { readFileSync, writeFileSync } from "node:fs";

const [page, wasm, out, ...extras] = process.argv.slice(2);
if (!page || !wasm || !out) {
  console.error("usage: node standalone.mjs page.html module.wasm out.html [id=path ...]");
  process.exit(2);
}
const blocks = [`<script type="application/octet-stream" id="wasm-b64">${readFileSync(wasm).toString("base64")}</script>`];
for (const extra of extras) {
  const [id, path] = extra.split("=");
  const text = readFileSync(path, "utf8").replaceAll("</script", "<\\/script");
  blocks.push(`<script type="text/plain" id="${id}">${text}</script>`);
}
const html = readFileSync(page, "utf8").replace("<body>", `<body>\n${blocks.join("\n")}`);
writeFileSync(out, html);
console.log(`${out}: ${html.length.toLocaleString()} bytes`);
