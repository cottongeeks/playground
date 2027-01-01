# FTLC web animations jig

This project exists because of [Meadow](https://meadow.page/), Karan Ganesan's playground for small interactive programs written in C. Meadow designed everything that makes this fun: a C program with one `frame` function, drawing with the browser's canvas from C, taps, keys and sound, and the idea that a whole app can travel as a link. Its [agent skill](https://meadow.page/skill.md), [C reference](https://meadow.page/reference.md) and [gallery](https://meadow.page/examples/) are the best way to learn it. Everything here follows Meadow's rules closely enough that programs written for Meadow run here unchanged. If you want to write, edit and share a program in your browser, go to Meadow.

This jig does one narrower thing: it turns a Meadow-style C file into **one HTML file that fills the whole page**, with no toolbar, frame or menus, and that works offline forever. Double-click the file and it plays. Nothing is downloaded, nothing is uploaded and no server is needed.

![Six koi swimming in a pond under maple leaves. One tap sends a ring of ripples across the water.](docs/koi.webp)

*[Still Water](output/koi.html): six koi, lily pads and maple leaves. Tap the water to drop a pebble. The ripples, the fish and the sound of the water are all worked out in C while you watch.*

## How it works

You (or most likely your agent) writes a C file with a `frame` function. The browser calls it whenever something happens: a tap, a key, a tick of the clock. Your function draws the next picture and says how long to wait before the next one.

A C compiler called [FTLC](https://github.com/rysana-os/ftlc) turns that file into WebAssembly, a compact form of your program that browsers run quickly and safely. The jig then packs it into a web page together with a small player. The player passes your taps and keys to the program and puts its pictures and sounds on the screen.

```mermaid
flowchart LR
  A["Your C file<br>pond.c"] --> B["FTLC compiler<br>C to WebAssembly"]
  B --> C["The jig packs the program<br>and a small player"]
  C --> D["pond.html<br>one file, works offline"]
  D --> E["Any modern browser<br>taps, keys, pictures, sound"]
```

The compiler itself is also WebAssembly, so building a page works the same on Linux, macOS and Windows. It's a slimmed-down copy of FTLC that only understands C, a third of the size of the full compiler. It is rebuilt from FTLC's published source code, and the tests check that it produces exactly the same programs as the official release.

## Try the examples

Open any file in [`output/`](output/) in a recent browser. The pages are tested in Chromium, the engine behind Chrome and Edge. Click once to give the page your keyboard. Sound starts on your first tap, because browsers stay silent until you touch the page.

| Page | What to try |
| --- | --- |
| [koi.html](output/koi.html) | Tap the water. Press harder on a pen or hold the mouse longer for bigger waves. Press **M** to mute and **F** for full screen. |
| [lanterns.html](output/lanterns.html) | Press to light a lantern and drag it, with several fingers at once on a touch screen. Arrow keys or **A** and **D** row the boat, **Space** launches a lantern, the mouse wheel turns the wind and fireflies follow the pointer. |
| [winter-bells.html](output/winter-bells.html) | A painted winter postcard from Hlebine with a music box. Tap the moon for snow and bells. Tap anywhere else to turn the card over. |
| [bloom.html](output/bloom.html) | Karan Ganesan's glass kaleidoscope from Meadow's [gallery](https://meadow.page/examples/bloom/). Drag sideways to turn the glass, up or down to change its color, and tap or press **Space** for more petals. |
| [ink.html](output/ink.html) | Drag to draw. **Space** clears the page. |
| [field-notes.html](output/field-notes.html) | Tap the note and type. Open **Data** to download your message or keep it in this browser. |
| [resonance.html](output/resonance.html) | Tap the pattern to pluck a note. The speaker in the corner is drawn by the program itself. |
| [pixels.html](output/pixels.html) | Drag to move the rings. Every pixel is computed in C. |
| [devices.html](output/devices.html) | Tap to move a light drawn by your graphics card, and see which of WebGPU, WebGL and WebNN your browser offers. |
| [counter.html](output/counter.html) | The smallest example: tap or press **Enter** to count. |

If your device asks for less motion, the pages follow that setting. The pond slows its fish and the pixel rings wait for your touch.

## Make your own

You need [Node.js](https://nodejs.org/) 22 or newer.

```sh
cd ftlc-web-animations-jig
npm ci
node jig.mjs my-card.c -o my-card.html
```

Ask your agent to start from a program in [`examples/`](examples/), or from any program in Meadow's [gallery](https://meadow.page/examples/) or [reference](https://meadow.page/reference.md). Meadow's guide to [writing a program](https://meadow.page/reference/write-a-program.md) explains `frame`, drawing and input. Two optional comments at the top of your file change the page itself. `// title: My card` sets the name on the browser tab. `// shortcuts: m f` lets **M** mute and **F** toggle full screen, for programs that don't use those keys. 

`npm run build` rebuilds every page in `output/`, and `npm test` plays each one in a browser to check that it still works.

## What's different from Meadow

The page is the program and nothing else. There is no code editor, no sharing link, no menu and no stickers. A speaker button appears in the corner when a program makes sound, unless the program draws its own. A **Data** button appears when a program opens or saves files. Errors appear at the bottom of the page.

The programs' C and their drawing, input and sound work the same way as in Meadow. This has been checked side by side with meadow.page itself, in the same browser: 72 runs of small test programs and examples gave the same pictures, labels, input and sound in both. All 127 programs from Meadow's gallery and documentation play here, and every example here plays on Meadow.

## Credits

- [Meadow](https://meadow.page/) by [Karan Ganesan](https://karanganesan.com/) designed the C interface, `meadow.h` and `canvas.h`, that every program here uses. The headers are copied exactly, and the way a page compiles a program follows Meadow's [offline checker](https://meadow.page/meadow-check.mjs). The way a page groups taps, moves and keys follows Meadow's viewer, so programs see input in the same order.
- [FTLC](https://github.com/rysana-os/ftlc) by Rysana compiles the C. Its license and notices are in [`compiler/FTLC-LICENSE.txt`](compiler/FTLC-LICENSE.txt), and every page carries a copy.
- [Binaryen](https://github.com/WebAssembly/binaryen)'s `wasm-opt`, the WebAssembly optimizer, shrinks the compiler.
- [browser_wasi_shim](https://github.com/bjorn3/browser_wasi_shim) lets programs print and read the clock in the browser. [QuickJS](https://bellard.org/quickjs/), through [quickjs-emscripten](https://github.com/justjake/quickjs-emscripten), runs the small drawing scripts some programs print, away from the page.

## Useful links

- [Meadow](https://meadow.page/), its [gallery](https://meadow.page/examples/), [C reference](https://meadow.page/reference.md) and [agent skill](https://meadow.page/skill.md)
- [FTLC releases](https://github.com/rysana-os/ftlc/releases), the C compiler
- [Binaryen and wasm-opt](https://github.com/WebAssembly/binaryen), the WebAssembly optimizer
