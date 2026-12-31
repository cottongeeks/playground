// Portal only. Rebuild in memory on reload; leave the static distribution alone.
async function index() {
  const [html, css, build] = await Promise.all([
    Bun.file('index.html').text(),
    Bun.file('style.css').text(),
    Bun.build({
      entrypoints: ['app.mjs', 'engine/worker.mjs'],
      target: 'browser',
      metafile: true,
      // The lab resolves the shader and Wasm relative to engine/.
      define: { 'import.meta.url': 'engineURL' },
    }),
  ]);
  // Bun leaves new Worker(new URL(...)) untouched. Embed the self-contained
  // worker once instead of making each Wasm thread fetch its own copy.
  const [app, worker] = build.outputs;
  const workerURL = `data:text/javascript;base64,${Buffer.from(await worker.arrayBuffer()).toString('base64')}`;
  const js = (await app.text()).replace('./worker.mjs', workerURL);
  // Start fetching profiles and the selected renderer without waiting for
  // another script or a blocking stylesheet.
  const page = html
    .replace('<link rel="stylesheet" href="style.css">', () => `<style>${css}</style>`)
    .replace('<script src="app.mjs" type="module"></script>', () => `<script type="module">
      const engineURL = new URL('./engine/', document.baseURI);
      ${js}
    </script>`);
  const inputs = ['index.html', 'style.css', import.meta.path, ...Object.keys(build.metafile.inputs)];
  const modified = Math.max(...inputs.map(path => Bun.file(path).lastModified));
  return new Response(page, { headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Last-Modified': new Date(modified).toUTCString(),
  } });
}

const files = new Set(new Bun.Glob('**/*').scanSync('.'));
Bun.serve({
  port: process.env.PORT,
  routes: { '/': index, '/index.html': index },
  async fetch(request) {
    const path = new URL(request.url).pathname.slice(1);
    if (!files.has(path)) return new Response(null, { status: 404 });
    const file = Bun.file(path);
    const headers = { 'Last-Modified': new Date(file.lastModified).toUTCString() };
    if (path === 'data/films.json') headers.Vary = 'Accept-Encoding';
    if (request.headers.get('If-Modified-Since') === headers['Last-Modified']) {
      return new Response(null, { status: 304, headers });
    }
    if (path === 'data/films.json' && request.headers.get('Accept-Encoding')?.split(/,\s*/).includes('gzip')) {
      headers['Content-Type'] = file.type;
      headers['Content-Encoding'] = 'gzip';
      return new Response(Bun.gzipSync(await file.bytes()), { headers });
    }
    return new Response(file, { headers });
  },
});
