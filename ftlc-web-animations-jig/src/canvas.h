#ifndef MEADOW_CANVAS_H
#define MEADOW_CANVAS_H

#include <meadow.h>
#include <stdint.h>

/* Numbers, strings and references to canvas objects have one wire layout.
   Object references belong to the current frame. */
typedef struct { double number; int kind, length; } CanvasValue;

__attribute__((import_module("meadow"), import_name("canvas")))
void meadow_canvas(int target, const char *name, const CanvasValue *args, int count, CanvasValue *result);
__attribute__((import_module("meadow"), import_name("canvas_copy")))
int meadow_canvas_copy(int id, void *bytes, int capacity);

/* Start a canvas drawing from a completed device image at this size. */
__attribute__((import_module("meadow"), import_name("canvas_result")))
int canvas_result(void);

static inline CanvasValue canvas_number(double n) { return (CanvasValue){n, 0, 0}; }
static inline CanvasValue canvas_text(const char *s) { return (CanvasValue){(uintptr_t)s, 1, 0}; }
static inline CanvasValue canvas_array(const double *v, int n) { return (CanvasValue){(uintptr_t)v, 2, n}; }
static inline CanvasValue canvas_pixels(const void *rgba, int w, int h) {
  return (CanvasValue){(uintptr_t)rgba, 3, w > 0 && h > 0 && w <= 4096 && h <= 4096 ? w + (h << 16) : 0};
}
static inline CanvasValue canvas_value(CanvasValue v) { return v; }

static inline CanvasValue canvas_call(CanvasValue target, const char *name, const CanvasValue *args, int count) {
  CanvasValue out = {0};
  meadow_canvas((int)target.number, name, args, count, &out);
  return out;
}
static inline int canvas_copy(CanvasValue value, void *bytes, int capacity) {
  return meadow_canvas_copy((int)value.number, bytes, capacity);
}

/* Each argument is evaluated once. Use canvas_call directly for dynamic names. */
#define MC_ARG(v) _Generic((v), char *: canvas_text, const char *: canvas_text, \
  CanvasValue: canvas_value, default: canvas_number)(v)
#define MC_1(v) MC_ARG(v)
#define MC_2(v,...) MC_ARG(v),MC_1(__VA_ARGS__)
#define MC_3(v,...) MC_ARG(v),MC_2(__VA_ARGS__)
#define MC_4(v,...) MC_ARG(v),MC_3(__VA_ARGS__)
#define MC_5(v,...) MC_ARG(v),MC_4(__VA_ARGS__)
#define MC_6(v,...) MC_ARG(v),MC_5(__VA_ARGS__)
#define MC_7(v,...) MC_ARG(v),MC_6(__VA_ARGS__)
#define MC_8(v,...) MC_ARG(v),MC_7(__VA_ARGS__)
#define MC_9(v,...) MC_ARG(v),MC_8(__VA_ARGS__)
#define MC_PICK(a,b,c,d,e,f,g,h,i,n,...) n
#define MC_ARGS(...) MC_PICK(__VA_ARGS__,MC_9,MC_8,MC_7,MC_6,MC_5,MC_4,MC_3,MC_2,MC_1)(__VA_ARGS__)
#define MC_LIST(...) ((CanvasValue[]){{0} __VA_OPT__(, MC_ARGS(__VA_ARGS__))})
#define canvas(target,member,...) canvas_call((target), #member, MC_LIST(__VA_ARGS__) + 1, \
  (int)(sizeof MC_LIST(__VA_ARGS__) / sizeof(CanvasValue)) - 1)
#define ctx(member,...) canvas(canvas_number(0),member __VA_OPT__(,) __VA_ARGS__)

/* meadow_input, without asking for hover and key release. The helpers below
   call nothing from the c library. A program that never uses them would still
   get a larger getenv or strlen, because the optimizer sees a second caller. */
__attribute__((import_module("meadow"), import_name("peek")))
int canvas_input(int field);

/* The scale and offset in use, so a tap still lands after ctx(scale, …). */
static inline void canvas_place(double *at) {
  CanvasValue m = ctx(getTransform);
  at[0] = canvas(m, a).number; at[1] = canvas(m, d).number; at[2] = canvas(m, e).number; at[3] = canvas(m, f).number;
}

/* Draw the line that meadow_type edits, in the middle of a box, with the
   font, color and textAlign in use. A tap in the box opens a phone's keyboard
   and puts the caret under the finger. The hint shows while the line is
   empty. It returns how long until the caret blinks, or 0 when it's steady. */
static inline double mtype_wide(const char *text, int n) {
  char *end = (char *)text + n, was = *end;
  double wide;
  *end = 0;
  wide = canvas(ctx(measureText, text), width).number;
  *end = was;
  return wide;
}

static inline int canvas_field(const char *text, const char *hint, double x, double y, double w, double h) {
  static double slid;
  static const char *held;
  static int pressed, since, shown, was = -1, twice = -999, area[4], stamp = -1;
  double t[4]; canvas_place(t);
  double px = (meadow_input(M_X) - t[2]) / t[0], py = (meadow_input(M_Y) - t[3]) / t[1];
  int n = 0, event = meadow_input(M_EVENT), now = meadow_input(M_MS);
  int inside = px >= x && px < x + w && py >= y - 8 && py < y + h + 8, place = 0;
  char side[8] = "";
  while (text[n]) n++;
  canvas_copy(ctx(textAlign), side, sizeof side);
  // one area opens the keyboard, so it covers every field in the frame
  int box[] = {t[2] + x * t[0], t[3] + y * t[1], t[2] + (x + w) * t[0], t[3] + (y + h) * t[1]};
  if (box[0] < 0) box[0] = 0;
  if (box[1] < 0) box[1] = 0;
  if (box[2] > meadow_width()) box[2] = meadow_width();
  if (box[3] > meadow_height()) box[3] = meadow_height();
  for (int i = 0; i < 4; i++) if (stamp != now || (i < 2 ? box[i] < area[i] : box[i] > area[i])) area[i] = box[i];
  stamp = now;
  meadow_keyboard(area[0], area[1], area[2] - area[0], area[3] - area[1]);
  if (!meadow_caret.text) meadow_caret.text = text, meadow_caret.at = n;
  if ((event == M_DOWN || event == M_TAP) && inside) {
    // the first tap picks the words that came with the program, so typing
    // replaces them. so does a second quick tap. any other places the caret
    int all = n && ((meadow_caret.text == text && !meadow_caret.state) || now - twice < 350);
    meadow_caret.text = text;
    meadow_caret.state = all ? M_ALL : M_TYPING;
    place = !all; held = event == M_DOWN ? text : 0; pressed = px; twice = now; since = now;
  }
  if (event == M_MOVE && held == text && (meadow_caret.state != M_ALL || px - pressed > 12 || pressed - px > 12)) place = 1;
  if ((event == M_UP || event == M_CANCEL || event == M_BLUR) && held == text) held = 0;
  if (event == M_KEYDOWN) since = now, twice = -999;
  int mine = meadow_caret.text == text, typing = mine && meadow_caret.state == M_TYPING, all = mine && n && meadow_caret.state == M_ALL;
  double tall = canvas(ctx(measureText, "l"), actualBoundingBoxAscent).number, full = mtype_wide(text, n);
  double line = y + (h + tall) / 2, room = side[0] == 'c' ? (w - full) / 2 : side[0] == 'r' || side[0] == 'e' ? w - full : 0;
  if (full <= w || !typing) { if (mine) slid = 0; if (full > w) room = 0; }
  else room = -slid;
  if (place) {
    // the last edge between two letters that is left of the finger, or the
    // next one when the finger is past the middle of the letter
    double want = px - x - room;
    int low = 0, high = n;
    while (low < high) {
      int middle = (low + high + 1) / 2;
      while (middle < high && mtype_joined(text, middle)) middle++;
      if (mtype_wide(text, middle) <= want) low = middle;
      else { high = middle - 1; while (high > low && mtype_joined(text, high)) high--; }
    }
    if (low < n) {
      int next = mtype_step(text, low, 1, 0);
      if (want * 2 > mtype_wide(text, low) + mtype_wide(text, next)) low = next;
    }
    meadow_caret.at = low; meadow_caret.state = M_TYPING; typing = 1; all = 0; since = now;
  }
  double at = typing ? mtype_wide(text, meadow_caret.at > n ? n : meadow_caret.at) : 0;
  if (typing && full > w) {
    if (at - slid > w - 3) slid = at - w + 3;
    if (at < slid) slid = at;
    if (slid > full - w + 3) slid = full - w + 3;
    room = -slid;
  }
  // it blinks while the program keeps time and stays put while it waits
  if (mine && was != (typing ? meadow_caret.at : -1)) { was = typing ? meadow_caret.at : -1; since = now; }
  if (event == M_IDLE && since != now) shown = (now - since) / 530 % 2 == 0;
  else if (since == now) shown = 1;
  ctx(save); ctx(beginPath); ctx(rect, x - 3, y, w + 6, h); ctx(clip); ctx(textAlign, "left"); ctx(textBaseline, "alphabetic");
  if (all) { ctx(save); ctx(globalAlpha, .24); ctx(beginPath); ctx(roundRect, x + room - 3, line - tall * 1.35, full + 6, tall * 1.8, 4); ctx(fill); ctx(restore); }
  if (n) ctx(fillText, text, x + room, line);
  else {
    double wide;
    while (hint[n]) n++;
    wide = mtype_wide(hint, n);
    room = side[0] == 'c' ? (w - wide) / 2 : side[0] == 'r' || side[0] == 'e' ? w - wide : 0;
    ctx(save); ctx(globalAlpha, .6); ctx(fillText, hint, x + room, line); ctx(restore);
    room -= 3;
  }
  if (typing && shown) ctx(fillRect, x + room + at - 1, line - tall * 1.22, 2, tall * 1.54);
  ctx(restore);
  return typing && !canvas_input(M_STILL) ? 530 - (now - since) % 530 : 0;
}

/* Draw a speaker to tap in the color in use, as part of your own design, in
   place of the usual one. A tap mutes the sound or turns it back on. It
   takes taps twice as wide as it looks, and returns 1 while sound is on. */
static inline int canvas_speaker(double x, double y, double size) {
  int event = canvas_input(M_EVENT), on = meadow_has(AUDIO);
  double t[4]; canvas_place(t);
  double dx = (canvas_input(M_X) - t[2]) / t[0] - x, dy = (canvas_input(M_Y) - t[3]) / t[1] - y;
  if ((event == M_DOWN || event == M_TAP) && dx * dx + dy * dy < size * size) on = meadow_sound(!on);
  meadow_speaker(-1, -1);
  ctx(save); ctx(translate, x - size / 2, y - size / 2); ctx(scale, size / 24, size / 24);
  ctx(strokeStyle, ctx(fillStyle)); ctx(lineWidth, 2); ctx(lineCap, "round"); ctx(lineJoin, "round");
  ctx(stroke, ctx(Path2D, on ? "M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"
    : "M11 5 6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6"));
  ctx(restore);
  ctx(label, on ? "mute" : "turn on sound", x, y);
  return on;
}
#endif
