// title: Lantern River
// Press anywhere to light a lantern and drag it, with as many fingers as you
// like. Let go and it floats away. Arrow keys or A and D row the boat, space
// launches a lantern from it, the mouse wheel turns the wind and fireflies
// follow the pointer.
#include <canvas.h>
#include <math.h>
#include <stdio.h>

enum { LANTERNS = 40, FLIES = 28, CONTACTS = 17 };
typedef struct { double x, y, vx, vy, sway; int held, lit; } Lantern;
static Lantern lanterns[LANTERNS];
static int next, launched, holding[CONTACTS];
static double wind = .3, boat = .5, pace;
static int rowLeft, rowRight;
static double hoverX = -1, hoverY = -1;
static struct { double x, y, phase; } flies[FLIES];
static unsigned seed = 2027;
static double random01(void) { seed = seed * 1664525u + 1013904223u; return (seed >> 8) / 16777216.; }
static double clamp(double v, double lo, double hi) { return v < lo ? lo : v > hi ? hi : v; }

static int light(double x, double y, int held) {
  int i = next;
  next = (next + 1) % LANTERNS;
  lanterns[i] = (Lantern){x, y, 0, held ? 0 : -40, random01() * 6.28, held, 1};
  launched++;
  return i;
}

static void release(int id, int still) {
  if (id <= 0 || id >= CONTACTS || !holding[id]) return;
  Lantern *l = &lanterns[holding[id] - 1];
  l->held = 0;
  l->vy = -40;
  if (still) l->y -= 120;
  holding[id] = 0;
}

static void input(int event, int x, int y, int key, int still) {
  int id = meadow_input(M_ID);
  if (event == M_DOWN && id > 0 && id < CONTACTS) holding[id] = light(x, y, id) + 1;
  if (event == M_MOVE && id > 0 && id < CONTACTS && holding[id]) {
    Lantern *l = &lanterns[holding[id] - 1];
    l->x = x; l->y = y;
  }
  if (event == M_UP || event == M_CANCEL) release(id, still);
  if (event == M_HOVER) { hoverX = x; hoverY = y; }
  // A wheel turn of one notch is about 100 units. Up blows to the right.
  if (event == M_WHEEL) wind = clamp(wind - meadow_input(M_DY) * .003, -1.5, 1.5);
  int down = event == M_KEYDOWN;
  if (down || event == M_KEYUP) {
    if (key == -1 || key == 'a' || key == 'A') rowLeft = down;
    if (key == -3 || key == 'd' || key == 'D') rowRight = down;
    if (down && key == ' ' && !meadow_input(M_REPEAT)) {
      int w = meadow_width(), h = meadow_height();
      light(boat * w, h * .8 - 30, 0);
      if (still) lanterns[(next + LANTERNS - 1) % LANTERNS].y -= 120;
    }
  }
  // Leaving the page drops everything, so no key or finger stays stuck.
  if (event == M_BLUR) {
    rowLeft = rowRight = 0;
    for (int i = 1; i < CONTACTS; i++) release(i, still);
  }
}

static void glow(double x, double y, double r, const char *inner, const char *outer) {
  CanvasValue g = ctx(createRadialGradient, x, y, 0, x, y, r);
  canvas(g, addColorStop, 0, inner);
  canvas(g, addColorStop, 1, outer);
  ctx(fillStyle, g);
  ctx(beginPath); ctx(arc, x, y, r, 0, 6.2832); ctx(fill);
}

int frame(int x, int y, int key, int ms, int buttons) {
  static int last, ready;
  int event = meadow_input(M_EVENT), still = meadow_input(M_STILL);
  meadow_fit(0, 0);
  int w = meadow_width(), h = meadow_height();
  double unit = fmin(w, h) / 1000., river = h * .72;
  double dt = clamp((ms - last) * .001, 0, .05);
  last = ms;
  if (!ready) {
    for (int i = 0; i < FLIES; i++) flies[i].x = random01() * w, flies[i].y = random01() * river, flies[i].phase = random01() * 6.28;
    ready = 1;
  }
  input(event, x, y, key, still);

  // Row the boat. It glides to a stop when you let go.
  pace += ((rowRight - rowLeft) * .35 - pace) * clamp(dt * 3, 0, 1);
  if (still && event == M_KEYDOWN) boat += (rowRight - rowLeft) * .04;
  boat = clamp(boat + pace * dt, .06, .94);
  for (int i = 0; i < LANTERNS; i++) {
    Lantern *l = &lanterns[i];
    if (!l->lit || l->held) continue;
    l->vx += (wind * 60 - l->vx) * clamp(dt, 0, 1);
    l->x += l->vx * dt + sin(ms * .0012 + l->sway) * 8 * dt;
    l->y += l->vy * unit * dt;
    if (l->y < -80 * unit || l->x < -100 || l->x > w + 100) l->lit = 0;
  }
  for (int i = 0; i < FLIES; i++) {
    double tx = hoverX >= 0 ? hoverX + 90 * cos(i * 2.4 + ms * .0009) : flies[i].x;
    double ty = hoverY >= 0 ? hoverY + 60 * sin(i * 1.7 + ms * .0011) : flies[i].y;
    flies[i].x += (tx - flies[i].x) * clamp(dt * 1.5, 0, 1) + sin(ms * .002 + flies[i].phase) * 10 * dt;
    flies[i].y += (ty - flies[i].y) * clamp(dt * 1.5, 0, 1) + cos(ms * .0017 + flies[i].phase) * 10 * dt;
  }

  // Night sky, hills and the river.
  CanvasValue sky = ctx(createLinearGradient, 0, 0, 0, river);
  canvas(sky, addColorStop, 0, "#070b24");
  canvas(sky, addColorStop, 1, "#2b2350");
  ctx(fillStyle, sky); ctx(fillRect, 0, 0, w, river);
  glow(w * .8, h * .16, 160 * unit, "#fff6d8", "#fff6d800");
  ctx(fillStyle, "#fff8e6"); ctx(beginPath); ctx(arc, w * .8, h * .16, 38 * unit, 0, 6.2832); ctx(fill);
  ctx(fillStyle, "#120f2c");
  ctx(beginPath); ctx(moveTo, 0, river);
  for (int i = 0; i <= 24; i++) ctx(lineTo, w * i / 24., river - (60 + 40 * sin(i * .9) + 25 * sin(i * 2.3)) * unit);
  ctx(lineTo, w, river); ctx(fill);
  CanvasValue water = ctx(createLinearGradient, 0, river, 0, h);
  canvas(water, addColorStop, 0, "#1b1740");
  canvas(water, addColorStop, 1, "#05061a");
  ctx(fillStyle, water); ctx(fillRect, 0, river, w, h - river);

  // Each lantern glows and leaves a wobbling reflection on the water.
  for (int i = 0; i < LANTERNS; i++) {
    Lantern *l = &lanterns[i];
    if (!l->lit) continue;
    double flicker = still ? 1 : .85 + .15 * sin(ms * .02 + l->sway * 7);
    double s = unit * (l->held ? 1.15 : 1);
    glow(l->x, l->y, 70 * s * flicker, "#ffb347aa", "#ff7a1800");
    ctx(fillStyle, "#ffcf70");
    ctx(beginPath); ctx(roundRect, l->x - 14 * s, l->y - 20 * s, 28 * s, 40 * s, 8 * s); ctx(fill);
    ctx(fillStyle, "#d4562a"); ctx(fillRect, l->x - 15 * s, l->y - 22 * s, 30 * s, 5 * s);
    ctx(fillRect, l->x - 15 * s, l->y + 17 * s, 30 * s, 5 * s);
    double mirror = 2 * river - l->y;
    if (mirror > river && mirror < h) {
      ctx(globalAlpha, .35 * clamp(1 - (mirror - river) / (h - river), 0, 1));
      glow(l->x + sin(ms * .004 + i) * 6 * unit, mirror, 45 * s, "#ffb347", "#ffb34700");
      ctx(globalAlpha, 1);
    }
  }

  // The boat, with its own lantern on the bow.
  double bx = boat * w, by = h * .8, b = unit * 1.3;
  ctx(fillStyle, "#2a1a12");
  ctx(beginPath); ctx(moveTo, bx - 70 * b, by); ctx(lineTo, bx + 70 * b, by);
  ctx(lineTo, bx + 48 * b, by + 20 * b); ctx(lineTo, bx - 48 * b, by + 20 * b); ctx(fill);
  ctx(strokeStyle, "#2a1a12"); ctx(lineWidth, 4 * b);
  ctx(beginPath); ctx(moveTo, bx + 40 * b, by); ctx(lineTo, bx + 50 * b, by - 46 * b); ctx(stroke);
  glow(bx + 50 * b, by - 46 * b, 26 * b, "#ffe08a", "#ffb34700");

  for (int i = 0; i < FLIES; i++) {
    double pulse = still ? .8 : .5 + .5 * sin(ms * .006 + flies[i].phase * 3);
    ctx(globalAlpha, .3 + .7 * pulse);
    glow(flies[i].x, flies[i].y, 7 * unit + 2, "#eaff9a", "#eaff9a00");
  }
  ctx(globalAlpha, 1);

  // A compass for the wind, and words for screen readers and tests.
  char text[96];
  ctx(font, "18px system-ui, sans-serif");
  ctx(fillStyle, "#d9d2ff");
  ctx(textAlign, "left");
  snprintf(text, sizeof text, "wind %+.1f  ·  %d lanterns", wind, launched);
  ctx(fillText, text, 20, 34);
  if (!launched) {
    ctx(textAlign, "center");
    ctx(fillText, "press to light a lantern · arrows row · space launches · wheel turns the wind", w / 2., river + (h - river) * .75);
  }
  snprintf(text, sizeof text, "boat %.0f%%, held %d", boat * 100, (holding[1] > 0) + (holding[2] > 0) + (holding[3] > 0));
  ctx(label, text, w / 2., h - 10);
  return still ? 0 : 16;
}
