// npm run test:meadow [-- group [case ...]]
// Compatibility with the live Meadow site. Needs the network and Chromium.
//   headers   src/meadow.h and src/canvas.h equal the headers Meadow ships today
//   examples  every example in examples/ plays in the real Meadow viewer
//   gallery   every Meadow gallery, skill and reference program compiles here and
//             draws its first frames in our page without an error
//   cards, graphics, math
//             paired runs: each probe runs in the real viewer at meadow.page and in
//             our page, in the same browser, and must record the same outputs
// With no group, runs them all in that order.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { buildPage } from '../src/page.js';
import { chromePath, installedCompiler, meadowChecker, meadowPrograms, pins, sha256 } from './lib.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const compiler = await installedCompiler();
const groups = {
  cards: 'coordinates motion live direct script wasm layers data audio caps field paths raw normal pixels fit peek sensor position speaker sizes stdout shift bells mixed output utf members directmembers context time batch pattern keys contacts pcm',
  graphics: 'caps setters drawWEBGL shadeWEBGL drawWEBGL2 shadeWEBGL2 graphics composite present rect flags planlimits compositeGL presentGL tensor tensorWEBGL tensorWEBNN tensorOp bounds texture full',
  math: 'caps drawWEBGPU shadeWEBGPU gpu maps nn plan planlimits tensor tensorWEBGPU tensorWEBNN tensorMap tensorOp busy operators',
};
// Software rendering, so the device probes have something to run on.
const flags = {
  cards: [],
  graphics: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  math: [
    '--enable-unsafe-webgpu',
    '--enable-features=Vulkan,WebMachineLearningNeuralNetwork',
    '--use-vulkan=swiftshader',
    '--use-webgpu-adapter=swiftshader',
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
  ],
};
const examples = { bells: 'winter-bells', field: 'field-notes' };
const [group, ...only] = process.argv.slice(2);
const run = group ? [group] : ['headers', 'examples', 'gallery', 'cards', 'graphics', 'math'];
let failed = false;

for (const step of run) {
  if (step === 'headers') {
    const checker = await meadowChecker();
    assert.equal(read('../src/meadow.h'), checker.meadow, 'src/meadow.h differs from Meadow');
    assert.equal(read('../src/canvas.h'), checker.canvas, 'src/canvas.h differs from Meadow');
    const meadowCompiler = sha256(checker.compiler);
    const known = Object.entries(pins.releases).find(([, r]) => r.compiler === meadowCompiler)?.[0];
    console.log(`headers: meadow.h and canvas.h match meadow-check.mjs (${checker.digest.slice(0, 12)})`);
    console.log(`headers: Meadow compiles with ${known ? `the C-only FTLC ${known} this recipe reproduces` : `an unknown compiler ${meadowCompiler}`}`);
  } else if (step === 'gallery') {
    failed = (await gallery()) || failed;
  } else if (step === 'examples') {
    failed = (await onMeadow()) || failed;
  } else if (groups[step]) {
    failed = (await paired(step, only.length ? only : groups[step].split(' '))) || failed;
  } else throw Error('Choose headers, examples, gallery, cards, graphics or math');
}
process.exitCode = failed ? 1 : 0;

async function gallery() {
  const programs = await meadowPrograms();
  const browser = await chromium.launch({ executablePath: chromePath() });
  const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
  let bad = 0;
  for (const { name, source } of programs) {
    const { html } = await buildPage(compiler, source, 'program.c');
    await page.route('http://jig.test/', (route) => route.fulfill({ contentType: 'text/html', body: html }), { times: 1 });
    const errors = [];
    page.removeAllListeners('pageerror');
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://jig.test/');
    const state = await page
      .waitForFunction(
        () => {
          const alert = document.querySelector('pre[role=alert]:not([hidden])');
          if (alert) return { error: alert.textContent };
          const c = document.querySelector('canvas');
          return c.width > 0 && c.ariaLabel !== 'Interactive canvas' && { width: c.width, height: c.height };
        },
        null,
        { timeout: 15000 },
      )
      .then((h) => h.jsonValue())
      .catch((e) => ({ error: e.message.split('\n')[0] }));
    if (state.error || errors.length) {
      bad++;
      console.log(`gallery: ${name} FAILED ${state.error ?? errors[0]}`);
    }
  }
  await browser.close();
  console.log(`gallery: ${programs.length - bad} of ${programs.length} Meadow programs compiled and played their first frame`);
  return bad > 0;
}

// The other direction: each of our examples plays in the real Meadow viewer.
async function onMeadow() {
  const { readdirSync } = await import('node:fs');
  const files = readdirSync(new URL('../examples', import.meta.url)).filter((f) => f.endsWith('.c')).sort();
  const browser = await chromium.launch({ executablePath: chromePath() });
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  let bad = 0;
  for (const file of files) {
    const source = read(`../examples/${file}`);
    await page.goto('about:blank');
    if (source.length > 100000) {
      // Too long for a link: open it as a .meadow cartridge, after a tiny program has loaded.
      await page.goto('https://meadow.page/#c=' + encodeURIComponent(read('cases/sensor.c')));
      await page.waitForFunction(() => document.querySelector('canvas')?.ariaLabel?.includes('pressure'), null, { timeout: 15000 });
      await page.locator('input[accept=".meadow"]').setInputFiles({ name: file.replace(/\.c$/, '.meadow'), mimeType: 'text/plain', buffer: Buffer.from(source) });
    } else await page.goto('https://meadow.page/#c=' + encodeURIComponent(source), { waitUntil: 'domcontentloaded' });
    const state = await page
      .waitForFunction(
        () => {
          const alert = document.querySelector('pre[role=alert]:not([hidden]), [role=alert]:not([hidden]):not(:empty)');
          if (alert?.textContent.trim()) return { error: alert.textContent.trim().slice(0, 300) };
          const c = document.querySelector('canvas');
          return c?.width > 0 && c.ariaLabel && !/pressure/.test(c.ariaLabel) && { label: c.ariaLabel.slice(0, 80) };
        },
        null,
        { timeout: 30000 },
      )
      .then((h) => h.jsonValue())
      .catch((e) => ({ error: e.message.split('\n')[0] }));
    if (!state.error) {
      // Give slow programs time to fail, then require a drawn, non-uniform canvas.
      await page.waitForTimeout(3000);
      Object.assign(
        state,
        await page.evaluate(() => {
          const alert = document.querySelector('pre[role=alert]:not([hidden]), [role=alert]:not([hidden]):not(:empty)');
          if (alert?.textContent.trim()) return { error: alert.textContent.trim().slice(0, 300) };
          const el = document.querySelector('canvas');
          const c = new OffscreenCanvas(el.width, el.height).getContext('2d');
          c.drawImage(el, 0, 0);
          const colors = new Set();
          for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) colors.add(c.getImageData((el.width * i) / 10, (el.height * j) / 10, 1, 1).data.join());
          const drew = colors.size > 1 || !['program canvas', 'Interactive canvas'].includes(el.ariaLabel);
          return drew ? { label: `${el.width}×${el.height}, ${colors.size} colors, ${el.ariaLabel.slice(0, 60)}` } : { error: 'blank canvas' };
        }),
      );
    }
    if (state.error) bad++;
    console.log(`examples: ${file} on meadow.page ${state.error ? 'FAILED ' + state.error : 'plays: ' + state.label}`);
  }
  await browser.close();
  return bad > 0;
}

async function paired(group, names) {
  const browser = await chromium.launch({ executablePath: chromePath(), args: flags[group] });
  const main = await (await browser.newContext()).newPage();
  const c = await main.context().newCDPSession(main);
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 633, deviceScaleFactor: 2, mobile: false });
  await main.addInitScript(() => {
    // Observe the buffer submitted to Web Audio, independent of the speaker device.
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const b = this.buffer;
      if (b?.sampleRate === 24000 && !window.firstBlock) {
        window.firstBlock = [b.sampleRate, b.length, ...Array.from({ length: b.numberOfChannels }, (_, i) => Array.from(b.getChannelData(i).slice(0, 8)))];
        window.digests = Promise.all(
          Array.from({ length: b.numberOfChannels }, async (_, i) => {
            const digest = await crypto.subtle.digest('SHA-256', b.getChannelData(i));
            return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
          }),
        );
      }
      return start.apply(this, args);
    };
  });
  let differences = 0;
  const report = {};
  try {
    for (const name of names) {
      const source = read(examples[name] ? `../examples/${examples[name]}.c` : `cases/${name === 'normal' ? 'motion' : name}.c`);
      const { html } = await buildPage(compiler, source, name + '.c');
      const result = (report[name] = {});
      for (const site of ['meadow', 'jig']) {
        // A cancelled CDP touch stream can suppress later touches across navigations.
        const p = name === 'contacts' ? await main.context().newPage() : main;
        const live = site === 'meadow';
        const outputs = (result[site] = []);
        try {
          await p.goto('about:blank');
          await p.emulateMedia({ reducedMotion: name === 'normal' ? 'no-preference' : 'reduce' });
          if (live && source.length > 100000) {
            await p.goto('https://meadow.page/#c=' + encodeURIComponent(read('cases/sensor.c')));
            await p.waitForFunction(() => document.querySelector('canvas')?.ariaLabel?.includes('pressure'), null, { timeout: 8000 });
            await p.locator('input[accept=".meadow"]').setInputFiles({ name: name + '.meadow', mimeType: 'text/plain', buffer: Buffer.from(source) });
            await p.waitForFunction(() => document.querySelector('canvas')?.ariaLabel?.includes('Moon'), null, { timeout: 15000 });
          } else if (live) await p.goto('https://meadow.page/#c=' + encodeURIComponent(source), { waitUntil: 'domcontentloaded' });
          else {
            await p.route('http://localhost:29029/compare-jig', (route) => route.fulfill({ contentType: 'text/html', body: html }), { times: name === 'data' ? 3 : 1 });
            await p.goto('http://localhost:29029/compare-jig');
          }
          const canvas = p.locator('canvas').first();
          if (name === 'context') {
            // ctx.canvas exists in JavaScript, but the direct C call is invalid.
            const alert = p.getByRole('alert').first();
            await alert.waitFor({ state: 'visible', timeout: 5000 });
            outputs.push({ rejected: await alert.innerText() });
            continue;
          }
          await p.waitForFunction(
            (pixelsOnly) => {
              const el = document.querySelector('canvas');
              return (
                (el?.ariaLabel && !['program canvas', 'Interactive canvas'].includes(el.ariaLabel)) ||
                document.querySelector('pre[role=alert]:not([hidden])') ||
                (pixelsOnly && el?.width === pixelsOnly && el?.ariaLabel === 'program canvas')
              );
            },
            { raw: 40, stdout: 40, present: 240, presentGL: 240 }[name] || 0,
            { timeout: 10000 },
          );
          async function sample() {
            await p.waitForTimeout(145);
            outputs.push(
              await canvas.evaluate(
                (el) => {
                  const a = document.createElement('canvas');
                  a.width = el.width;
                  a.height = el.height;
                  const x = a.getContext('2d');
                  x.drawImage(el, 0, 0);
                  const label = el.ariaLabel?.replace(/[,\s]+/g, ' ');
                  return [
                    el.width,
                    el.height,
                    label,
                    Array.from(x.getImageData(20, 22, 1, 1).data).join('.'),
                    Array.from(x.getImageData(40, 44, 1, 1).data).join('.'),
                    document.querySelector('pre[role=alert]:not([hidden])')?.innerText,
                  ];
                },
                null,
                { timeout: 1500 },
              ),
            );
          }
          await sample();
          if (name === 'bells') {
            const digest = async () =>
              outputs.push(
                await canvas.evaluate(async (el) => {
                  const a = document.createElement('canvas');
                  a.width = el.width;
                  a.height = el.height;
                  const x = a.getContext('2d');
                  x.drawImage(el, 0, 0);
                  const bytes = await crypto.subtle.digest('SHA-256', x.getImageData(0, 0, a.width, a.height).data);
                  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');
                }),
              );
            await digest();
            const r = await canvas.boundingBox();
            await canvas.click({ position: { x: r.width * 0.66, y: r.height * 0.15 } });
            await p.waitForFunction(() => document.querySelector('canvas').ariaLabel.includes('light snow'), null, { timeout: 3000 });
            await sample();
            await digest();
            await canvas.click();
            await p.waitForFunction(() => document.querySelector('canvas').ariaLabel.includes('Pozdrav'), null, { timeout: 3000 });
            await sample();
            await digest();
          }
          if (name === 'keys') {
            await canvas.click();
            await p.keyboard.down('Shift');
            await p.keyboard.down('A');
            await sample();
            await p.keyboard.down('A');
            await sample();
            await p.keyboard.up('A');
            await sample();
            await p.keyboard.up('Shift');
          }
          if (name === 'contacts') {
            const touch = await p.context().newCDPSession(p);
            await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
            await p.evaluate(() => {
              window.downs = 0;
              document.querySelector('canvas').addEventListener('pointerdown', () => window.downs++);
            });
            const { x, y, width, height } = await canvas.boundingBox();
            const points = [
              { x: x + width * 0.2, y: y + height * 0.3, id: 21, force: 0.25 },
              { x: x + width * 0.6, y: y + height * 0.7, id: 22, force: 0.75 },
            ];
            for (const [type, touchPoints] of [
              ['touchStart', points.slice(0, 1)],
              ['touchStart', points],
              ['touchCancel', []],
            ]) {
              await touch.send('Input.dispatchTouchEvent', { type, touchPoints });
              await sample();
            }
            if (await p.evaluate(() => window.downs !== 2)) throw Error('Browser did not deliver two contacts');
            await touch.detach();
          }
          if (name === 'batch') {
            await canvas.click();
            await p.keyboard.insertText('Zima 🌱');
            await sample();
          }
          if (name === 'utf') {
            await canvas.click();
            await p.keyboard.insertText('Zima 🌱');
            await sample();
            await p.keyboard.press('Backspace');
            await sample();
          }
          if (name === 'coordinates' || name === 'peek') {
            const r = await canvas.boundingBox();
            await p.mouse.move(r.x + r.width * 0.313, r.y + r.height * 0.438);
            await sample();
            await p.mouse.down();
            await sample();
            await p.mouse.up();
            await sample();
            await p.keyboard.down('ArrowLeft');
            await sample();
            await p.keyboard.up('ArrowLeft');
            await sample();
          }
          if (name === 'field' || name === 'audio' || name === 'pcm') {
            await canvas.click();
            await sample();
            if (name === 'field') {
              await p.keyboard.press('Control+a');
              await p.keyboard.type('Zima');
              await sample();
              await p.keyboard.press('Backspace');
              await sample();
            }
          }
          if (['audio', 'pcm', 'bells'].includes(name)) {
            await p.waitForFunction(() => window.firstBlock, null, { timeout: 2500 });
            outputs.push(await p.evaluate(() => window.firstBlock));
            outputs.push(await p.evaluate(() => window.digests));
          }
          if (name === 'motion') {
            await p.emulateMedia({ reducedMotion: 'no-preference' });
            await canvas.click();
            await p.keyboard.press('a');
            await sample();
          }
          if (name === 'speaker' || name === 'sensor') {
            await canvas.click();
            await sample();
          }
          if (name === 'position') {
            await canvas.hover();
            await p.mouse.down();
            await sample();
            await p.mouse.move(658, 340);
            await sample();
            await p.mouse.up();
            await sample();
            await p.mouse.wheel(13, -46);
            await sample();
          }
          if (name === 'data') {
            if (live) await p.getByRole('button', { name: 'program menu' }).click();
            else await p.locator('summary').click();
            const chooser = p.waitForEvent('filechooser', { timeout: 2500 });
            const click = p.getByText(/open data/i).first().click({ timeout: 2000 });
            const [file] = await Promise.all([chooser, click]);
            await file.setFiles({ name: 'test.bin', mimeType: 'application/octet-stream', buffer: Buffer.from([9, 82, 7]) });
            await sample();
            for (const action of [/^save data here$/i, /^forget saved data$/i]) {
              const item = p.getByText(action).first();
              if (!(await item.isVisible())) {
                if (live) await p.getByRole('button', { name: 'program menu' }).click();
                else await p.locator('summary').click();
              }
              await item.click({ timeout: 2500 });
              await p.reload();
              await p.waitForFunction(() => document.querySelector('canvas')?.ariaLabel?.startsWith('data '), null, { timeout: 5000 });
              await sample();
            }
          }
        } catch (e) {
          outputs.push('error: ' + e.message.split('\n')[0]);
        } finally {
          if (p !== main) await p.close();
        }
      }
      const match = JSON.stringify(result.meadow) === JSON.stringify(result.jig);
      const broken = Object.values(result).flat().some((row) => (Array.isArray(row) && row[5]) || (typeof row === 'string' && row.startsWith('error: ')));
      if (!match || broken) differences++;
      console.log(`${group}: ${name} ${match && !broken ? 'MATCH' : match ? 'MATCH WITH ERRORS' : 'DIFF'}${match && !broken ? '' : '\n  meadow ' + JSON.stringify(result.meadow) + '\n  jig    ' + JSON.stringify(result.jig)}`);
    }
  } finally {
    await browser.close();
  }
  const caps = report.caps && JSON.stringify(report.caps.jig?.[0]?.[2]);
  console.log(`${group}: ${names.length - differences} of ${names.length} paired cases agree${caps ? `, devices ${caps}` : ''}`);
  return differences > 0;
}
