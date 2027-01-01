// End to end: open each page in output/ from a file:// URL with the network
// switched off, drive it with real pointer, touch, key and wheel input, and read
// back labels, pixels and the audio blocks handed to Web Audio.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { chromePath, root } from './lib.mjs';

let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: chromePath() });
});
after(() => browser?.close());

async function open(name, { width = 1000, height = 700, motion = 'no-preference', touch = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: motion, hasTouch: touch });
  await context.setOffline(true);
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('requestfailed', (r) => problems.push('request ' + r.url()));
  await page.addInitScript(() => {
    // Record every block the page schedules on Web Audio.
    window.blocks = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const b = this.buffer;
      let peak = 0;
      for (let c = 0; c < b.numberOfChannels; c++) for (const v of b.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
      window.blocks.push({ rate: b.sampleRate, channels: b.numberOfChannels, frames: b.length, peak });
      return start.apply(this, args);
    };
    window.frames = [];
    document.addEventListener('jig-frame', (e) => window.frames.push({ on: e.detail.on, error: e.detail.error }));
  });
  await page.goto(new URL(`output/${name}.html`, root).href);
  const canvas = page.locator('canvas');
  await page.waitForFunction(() => document.querySelector('canvas').width > 0 && window.frames.length > 0);
  const label = () => canvas.getAttribute('aria-label');
  const until = (pattern) =>
    page.waitForFunction((source) => new RegExp(source).test(document.querySelector('canvas').ariaLabel), pattern.source, { timeout: 5000 });
  // RGBA of one canvas pixel, in canvas coordinates.
  const pixel = (x, y) =>
    canvas.evaluate((el, [x, y]) => {
      const c = new OffscreenCanvas(el.width, el.height).getContext('2d');
      c.drawImage(el, 0, 0);
      return Array.from(c.getImageData(x, y, 1, 1).data);
    }, [x, y]);
  const box = await canvas.boundingBox();
  const done = async () => {
    const error = await page.evaluate(() => document.querySelector('pre[role=alert]:not([hidden])')?.textContent);
    assert.equal(error, undefined, `${name} stopped: ${error}`);
    assert.deepEqual(problems, []);
    await context.close();
  };
  return { page, canvas, label, until, pixel, box, done };
}
const differs = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 12);

test('counter: taps and Enter count, drawn text becomes the label', async () => {
  const t = await open('counter');
  assert.equal(await t.label(), '0, Tap to count');
  await t.canvas.click();
  await t.until(/^1,/);
  await t.canvas.click({ position: { x: 20, y: 20 } });
  await t.until(/^2,/);
  await t.page.keyboard.press('Enter');
  await t.until(/^3,/);
  // A fixed 900 × 600 canvas keeps its shape on a wide page, centred between black bars.
  assert.equal(Math.round(t.box.width / t.box.height * 100), 150);
  assert.deepEqual(await t.page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(0, 0, 0)');
  await t.done();
});

test('koi: fills the page, ripples where you tap, plays a pebble sound, M mutes', async () => {
  const t = await open('koi', { width: 1100, height: 650 });
  assert.equal(await t.canvas.getAttribute('class'), 'fill');
  assert.deepEqual([t.box.x, t.box.y, t.box.width, t.box.height], [0, 0, 1100, 650]);
  // No visible chrome: the program hides the speaker button and there is no data menu.
  assert.equal(await t.page.locator('#audio').isHidden(), true);
  assert.equal(await t.page.locator('#data').isHidden(), true);
  // A ripple is a bright circle around the tap. At its radius nearly every angle
  // brightens, while swimming fish and light flecks change about a third of them.
  const [tx, ty] = [560, 330];
  const grab = () =>
    t.canvas.evaluate((el, [x, y]) => {
      const c = new OffscreenCanvas(el.width, el.height).getContext('2d');
      c.drawImage(el, 0, 0);
      return Array.from(c.getImageData(x - 160, y - 160, 320, 320).data);
    }, [tx, ty]);
  const ring = (before, now) => {
    let best = 0;
    for (let r = 20; r < 150; r++) {
      let lit = 0;
      for (let k = 0; k < 90; k++) {
        const i = (Math.round(160 + r * Math.sin((k * Math.PI) / 45)) * 320 + Math.round(160 + r * Math.cos((k * Math.PI) / 45))) * 4;
        if ((now[i] + now[i + 1] + now[i + 2] - before[i] - before[i + 1] - before[i + 2]) / 3 > 6) lit++;
      }
      best = Math.max(best, lit / 90);
    }
    return best;
  };
  const before = await grab();
  await t.page.mouse.move(tx, ty);
  await t.page.mouse.down();
  await t.page.waitForTimeout(150);
  await t.page.mouse.up();
  await t.page.waitForTimeout(450);
  const share = ring(before, await grab());
  assert.ok(share > 0.55, `a ripple should spread around the tap (${Math.round(share * 100)}% of angles brightened)`);
  const block = await t.page.evaluate(() => window.blocks.find((b) => b.peak > 0.01));
  assert.ok(block, 'the tap should produce audible samples');
  assert.deepEqual([block.rate, block.channels], [24000, 2]);
  assert.equal(await t.page.evaluate(() => window.frames.at(-1).on), true);
  await t.page.keyboard.press('m');
  await t.page.waitForFunction(() => window.frames.at(-1).on === false);
  await t.page.keyboard.press('m');
  await t.page.waitForFunction(() => window.frames.at(-1).on === true);
  // Turning a phone round resizes the canvas to the new page.
  await t.page.setViewportSize({ width: 500, height: 800 });
  await t.page.waitForFunction(() => document.querySelector('canvas').height > document.querySelector('canvas').width);
  assert.equal(await t.canvas.getAttribute('class'), 'fill');
  await t.done();
});

test('bloom: fills the page, a drag turns and recolors the glass, a tap changes the petals', async () => {
  const t = await open('bloom', { motion: 'reduce' });
  assert.deepEqual([t.box.width, t.box.height], [1000, 700]);
  await t.until(/drag to turn the glass/);
  // Reduced motion draws one still picture, so any change below comes from input.
  const grab = () =>
    t.canvas.evaluate((el) => {
      const c = new OffscreenCanvas(200, 140).getContext('2d');
      c.drawImage(el, 0, 0, 200, 140);
      return Array.from(c.getImageData(0, 0, 200, 140).data);
    });
  const changed = (a, b) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 24 ? 1 : 0), 0) / a.length;
  const still = await grab();
  await t.page.waitForTimeout(300);
  assert.ok(changed(still, await grab()) < 0.001, 'reduced motion should hold the picture still');
  assert.ok(still.some((v, i) => i % 4 === 0 && v > 200), 'the glass should be bright');
  // A tap adds three petals and shifts the hue.
  await t.page.mouse.click(500, 350);
  await t.page.waitForTimeout(300);
  const tapped = await grab();
  assert.ok(changed(still, tapped) > 0.05, 'a tap should redraw the petals');
  // Dragging sideways turns the glass, which hides the hint.
  await t.page.mouse.move(200, 350);
  await t.page.mouse.down();
  await t.page.mouse.move(800, 150, { steps: 8 });
  await t.page.mouse.up();
  await t.page.waitForFunction(() => !/drag to turn/.test(document.querySelector('canvas').ariaLabel));
  assert.ok(changed(tapped, await grab()) > 0.05, 'a drag should turn and recolor the glass');
  await t.done();
});

test('ink: a drag leaves a stroke in a retained layer and space clears it', async () => {
  const t = await open('ink');
  const at = [400, 300];
  const paper = await t.pixel(...at);
  await t.page.mouse.move(250, 300);
  await t.page.mouse.down();
  for (let x = 260; x <= 560; x += 20) await t.page.mouse.move(x, 300);
  await t.page.mouse.up();
  await t.page.waitForTimeout(150);
  assert.ok(differs(await t.pixel(...at), paper), 'the stroke should cover the paper');
  await t.page.keyboard.press(' ');
  await t.page.waitForTimeout(150);
  assert.deepEqual(await t.pixel(...at), paper);
  await t.done();
});

test('pixels: raw RGBA follows a drag, and reduced motion holds it still', async () => {
  const t = await open('pixels', { motion: 'reduce' });
  const still = await t.pixel(10, 10);
  await t.page.waitForTimeout(300);
  assert.deepEqual(await t.pixel(10, 10), still, 'with reduced motion the rings wait for input');
  await t.page.mouse.move(t.box.x + 20, t.box.y + 20);
  await t.page.mouse.down();
  await t.page.mouse.move(t.box.x + 30, t.box.y + 25);
  await t.page.mouse.up();
  await t.page.waitForTimeout(150);
  assert.ok(differs(await t.pixel(10, 10), still), 'dragging moves the centre of the rings');
  await t.done();
});

test('field-notes: typing edits a C string, and the data menu appears for read and write', async () => {
  const t = await open('field-notes');
  await t.until(/Good morning, Hlebine/);
  await t.canvas.click({ position: { x: t.box.width / 2, y: t.box.height * 0.545 } });
  await t.page.keyboard.type('Zima');
  await t.until(/A winter note, Zima,/);
  await t.page.keyboard.press('Backspace');
  await t.until(/A winter note, Zim,/);
  await t.page.locator('summary').click();
  assert.equal(await t.page.locator('#download').isEnabled(), true);
  assert.match(await t.page.locator('#data output').textContent(), /4 bytes/);
  await t.done();
});

test('lanterns: mouse, wheel, held keys, space and two fingers at once', async () => {
  const t = await open('lanterns', { touch: true });
  await t.page.mouse.move(300, 300);
  await t.until(/0 lanterns/);
  await t.page.mouse.down();
  await t.page.mouse.move(340, 260);
  await t.until(/1 lanterns.*held 1/);
  await t.page.mouse.up();
  await t.until(/held 0/);
  await t.page.mouse.wheel(0, -300);
  await t.until(/wind \+1\.2/);
  await t.page.keyboard.down('ArrowRight');
  await t.page.waitForTimeout(700);
  await t.page.keyboard.up('ArrowRight');
  const boat = +(await t.label()).match(/boat (\d+)%/)[1];
  assert.ok(boat > 52, `rowing right should move the boat (now ${boat}%)`);
  await t.page.keyboard.press(' ');
  await t.until(/2 lanterns/);
  const cdp = await t.page.context().newCDPSession(t.page);
  const points = [{ x: 200, y: 400, id: 1 }, { x: 700, y: 350, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points });
  await t.until(/4 lanterns.*held 2/);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await t.until(/held 0/);
  await t.done();
});

test('devices: a shader or the Canvas 2D fallback draws without an error', async () => {
  const t = await open('devices');
  await t.until(/WebGPU, (Available|Unavailable)/);
  await t.canvas.click({ position: { x: 100, y: 100 } });
  await t.page.waitForTimeout(300);
  await t.done();
});

test('resonance: a tap plucks a note in mono or stereo PCM', async () => {
  const t = await open('resonance');
  await t.canvas.click({ position: { x: t.box.width / 2, y: t.box.height / 2 } });
  await t.page.waitForFunction(() => window.blocks.some((b) => b.peak > 0.01));
  // canvas_speaker draws the control inside the 760 × 520 canvas, in place of the usual button.
  assert.equal(await t.page.locator('#audio').isHidden(), true);
  assert.equal(await t.page.evaluate(() => window.frames.at(-1).on), true);
  await t.canvas.click({ position: { x: (t.box.width * (760 - 45)) / 760, y: (t.box.height * 41) / 520 } });
  await t.page.waitForFunction(() => window.frames.at(-1).on === false);
  await t.done();
});

test('winter-bells: tap the moon for snow and bells, tap again to turn the card', async () => {
  const t = await open('winter-bells');
  await t.until(/Moon: heavy snow/);
  await t.canvas.click({ position: { x: t.box.width * 0.66, y: t.box.height * 0.15 } });
  await t.until(/light snow/);
  await t.page.waitForFunction(() => window.blocks.some((b) => b.rate === 24000 && b.channels === 2 && b.peak > 0.01));
  await t.canvas.click({ position: { x: t.box.width * 0.2, y: t.box.height * 0.7 } });
  await t.until(/Pozdrav/);
  await t.done();
});
