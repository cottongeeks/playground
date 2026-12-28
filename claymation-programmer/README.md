# Claymation programmer

![A clay programmer in round glasses types at night, clicks his desk lamp on, and smiles as warm light floods his split keyboard](out/programmer.webp)

An 8-second stop-motion clay film made with [claymation](https://github.com/fournarin/claymation). A bearded programmer with side-parted hair and round dark-rimmed glasses types at night in a warm, dim home office. His setup is a 4K monitor fed by a laptop through a hub, a contoured split-well keyboard, a vertical mouse and an articulated desk lamp. He reaches over and clicks the lamp on. It stutters, then floods the desk with warm light, and he smiles up at it and goes back to work.

- `scenes/programmer.js` is the whole scene, in code: every shape, the lights and the timeline (`T` at the top).
- `out/programmer.webp` is the film as a 640-wide animated WebP, with poses at 12 per second. Other renders (MP4s, stills and frames) stay out of git.

## Render

You need Node 22 or newer and ffmpeg. The renderer lives in the claymation skill folder:

```bash
git clone https://github.com/fournarin/claymation && cd claymation/skills/claymation && npm install
S=<this folder>/scenes/programmer.js
node scripts/render.mjs $S --still 4.6 --out out/programmer                   # one frame, to check a pose
node scripts/render.mjs $S --webp --width 640 --out out/programmer            # the README's WebP (about 11 minutes)
node scripts/render.mjs $S --mp4 --size fullhd --out out/programmer           # a 1920x1080 MP4 (about 25 minutes)
```

Each render also leaves its frames as PNGs in `out/programmer-frames/`, which you can delete afterwards.
