# snow-cottage

A log cottage on a snowy summit above a sea of cloud, in one 365 KB HTML file. Walk around and your
boots press prints into the snow, throw snowballs that dig craters or shake the snow off a spruce,
and turn day into sunset and into a night with an aurora. The snow physics is 3,464 bytes of
WebAssembly typed by hand as hex and checked by [zerolang](https://zerolang.ai). Everything you see
is drawn with WebGPU through [vgpu](https://vgpu.sh/): the textures are WGSL
programs the page paints on the GPU as it loads, and every sound is synthesized live. There are no
image or audio files, no game engine, and nothing is fetched.

This was inspired by [Small sea](https://small-sea-theta.vercel.app), a miniature beach in a
240 KB page: raw wasm physics checked with zerolang, vgpu materials, a renderer written for the
page, and Web Audio noise layers that follow the physics.

![Walking up to the cottage at midday, the light turning to sunset as a snowball lands on the roof, then night: lit windows, stars and an aurora](docs/summit.webp)

```sh
npm ci
npm run build          # snow-cottage.html: open it in a browser with WebGPU, no server needed
./check.sh             # every gate: fmt, lint, pack, validate, verify, traces, tests, build
npm run bake           # render the materials headless (CPU is fine) and check that each tiles
```

`check.sh` needs `zero` 0.20.0 or newer (`curl -fsSL https://zerolang.ai/install.sh | sh`), `jq`
and Node 20 or newer.

## Controls

| Input | Does |
| --- | --- |
| W A S D, or the arrow keys | walk and turn |
| tap the snow | walk there |
| drag | look around |
| double-tap, or space | throw a snowball |
| 1 2 3, or the buttons | day, sunset, night |

Sound starts off; the speaker button turns it on. `?t=night` opens at night, and `?scale=0.5`
renders at half resolution for a slow GPU.
