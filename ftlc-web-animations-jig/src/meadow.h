#ifndef MEADOW_H
#define MEADOW_H

#define M_IMPORT(name) __attribute__((import_module("meadow"), import_name(#name)))

int meadow_size(int width, int height) M_IMPORT(size);
int meadow_fit(int max_width, int max_height) M_IMPORT(fit);
#define MEADOW_FIT_PIXELS 1
int meadow_fit_pixels(int max_width, int max_height) M_IMPORT(fit_pixels);
/* Keep a fitted canvas at this many pixels or fewer. The viewer stretches it
   over the same space, so a busy scene stays fast on a large, sharp screen. */
int meadow_fit_area(int pixels) M_IMPORT(fit_area);
int meadow_width(void) M_IMPORT(width);
int meadow_height(void) M_IMPORT(height);

enum { M_EVENT, M_ID, M_PRESSURE, M_DX, M_DY, M_MODS, M_REPEAT, M_DEVICE, M_X, M_Y, M_KEY, M_MS, M_MORE, M_STILL };
enum {
  M_IDLE, M_TAP, M_DOWN, M_MOVE, M_UP, M_CANCEL, M_HOVER, M_WHEEL,
  M_KEYDOWN, M_KEYUP, M_BLUR, M_RESIZE, M_DATA, M_RESULT, M_SOUND
};
enum { M_MOUSE = 1, M_PEN, M_TOUCH };
int meadow_input(int field) M_IMPORT(input);
int meadow_keyboard(int x, int y, int width, int height) M_IMPORT(keyboard);

/* A line of text to type into. Call meadow_type once a frame. It returns 1
   when the text changed. The caret is a byte offset, and it belongs to the
   text that was tapped last, or to the first one that asks for it.
   Until someone moves the caret, typing replaces the words that came with
   the program. Afterwards it adds to them. */
enum { M_UNTOUCHED, M_TYPING, M_ALL, M_AWAY };
static struct { const char *text; int at, state; } meadow_caret;

/* An accent, a skin tone, a joined emoji and the second half of a flag stay
   with the letter before them. */
static inline int mtype_joined(const char *text, int i) {
  const unsigned char *s = (const unsigned char *)text;
  int flag = 0;
  if (i < 1 || !s[i]) return 0;
  if ((s[i] & 192) == 128 || s[i] == 0xcc || (s[i] == 0xcd && s[i + 1] < 0xb0)) return 1;
  if (s[i] == 0xe2 && ((s[i + 1] == 0x80 && s[i + 2] == 0x8d) || (s[i + 1] == 0x83 && s[i + 2] == 0xa3))) return 1;
  if (s[i] == 0xef && s[i + 1] == 0xb8 && s[i + 2] == 0x8f) return 1;
  if (i > 2 && s[i - 3] == 0xe2 && s[i - 2] == 0x80 && s[i - 1] == 0x8d) return 1;
  if (s[i] != 0xf0 || s[i + 1] != 0x9f) return 0;
  if (s[i + 2] == 0x8f && s[i + 3] >= 0xbb) return 1;
  if (s[i + 2] == 0x87) for (; i > 3 && s[i - 4] == 0xf0 && s[i - 3] == 0x9f && s[i - 2] == 0x87; i -= 4) flag = !flag;
  return flag;
}

/* One letter along, a word with ctrl or alt, or all the way with command. */
static inline int mtype_step(const char *text, int i, int way, int mods) {
  int word;
  do {
    do i += way; while (mtype_joined(text, i));
    word = i > 0 && (way < 0 ? text[i - 1] != ' ' || text[i] == ' ' : text[i] != ' ' || text[i - 1] == ' ');
  } while (i > 0 && text[i] && (mods & 8 || (mods & 6 && word)));
  return i;
}

static inline int meadow_type(char *text, int size) {
  int n = 0, key = meadow_input(M_KEY), mods = meadow_input(M_MODS) & 14, state, from, to, wide = 0;
  while (text[n]) n++;
  if (!meadow_caret.text) meadow_caret.text = text, meadow_caret.at = n;
  if (meadow_caret.text != text) return 0;
  // the program may have changed the words since
  if (meadow_caret.at > n) meadow_caret.at = n;
  while ((text[meadow_caret.at] & 192) == 128) meadow_caret.at--;
  state = meadow_caret.state;
  if (meadow_input(M_EVENT) == M_BLUR && state) meadow_caret.state = M_AWAY;
  if (meadow_input(M_EVENT) != M_KEYDOWN) return 0;
  if (key == 'a' && mods & 10) { meadow_caret.state = M_ALL; return 0; }
  int way = key == -1 || key == 8 ? -1 : key == -3 || key == 127 ? 1 : 0;
  if (key > 31 && key != 127 && !mods) wide = key < 128 ? 1 : key < 2048 ? 2 : key < 65536 ? 3 : 4;
  // enter, escape, up and down belong to the program
  if (!way && !wide) return 0;
  meadow_caret.state = M_TYPING;
  from = to = meadow_caret.at;
  if (state == M_ALL || (!state && wide)) from = 0, to = n;
  else if (way < 0 && from) from = mtype_step(text, from, -1, mods);
  else if (way > 0 && to < n) to = mtype_step(text, to, 1, mods);
  if (key < 0) { meadow_caret.at = way < 0 ? from : to; return 0; }
  if (from == to && !wide) return 0;
  int grow = wide - (to - from);
  if (wide && n + grow >= size) return 0;
  if (grow > 0) for (int i = n; i >= to; i--) text[i + grow] = text[i];
  else for (int i = to; i <= n; i++) text[i + grow] = text[i];
  meadow_caret.at = from + wide;
  for (int i = wide - 1; i > 0; i--, key >>= 6) text[from + i] = 128 | (key & 63);
  if (wide) text[from] = wide == 1 ? key : 0xf0 << (4 - wide) | key;
  return 1;
}

/* Finish the separate drawing script for static layers on the first frame. */
void meadow_flush(void);
void meadow_layers(void) M_IMPORT(prepare);
static inline void meadow_prepare(void) { meadow_flush(); meadow_layers(); }

int meadow_audio(const float *samples, int frames, int channels, int hz) M_IMPORT(audio);
/* The first tap or key turns a program's sound on, and a speaker button in the
   top right corner mutes it. A button of your own calls meadow_sound with 1 or
   0 when someone presses it. A program that starts with 0 stays quiet until it
   asks. meadow_speaker centers the usual button on another point each frame,
   or hides it with -1, -1. Both return 1 while sound is on. */
int meadow_sound(int on) M_IMPORT(unmute);
int meadow_speaker(int x, int y) M_IMPORT(speaker);
int meadow_read(void *bytes, int capacity) M_IMPORT(read);
int meadow_write(const void *bytes, int size) M_IMPORT(write);

#define meadow_has(device) meadow_has_##device()
int meadow_has_AUDIO(void) M_IMPORT(sound);
int meadow_has_WEBGPU(void) M_IMPORT(webgpu);
int meadow_has_WEBNN(void) M_IMPORT(webnn);

int meadow_gpu(const char *expression, const float *a, int length, int count) M_IMPORT(gpu);
enum {
  M_MATMUL, M_ADD, M_MUL, M_RELU, M_SIGMOID, M_TANH, M_SOFTMAX,
  M_SUB, M_DIV, M_MIN, M_MAX, M_POW, M_ABS, M_NEG, M_EXP, M_LOG, M_SQRT,
  M_SIN, M_COS, M_TRANSPOSE, M_RESHAPE, M_SUM, M_REDUCE_MIN, M_REDUCE_MAX
};
int meadow_nn(int op, const float *a, const float *b, int rows, int cols, int inner) M_IMPORT(nn);
int meadow_result(void *bytes, int capacity) M_IMPORT(result);
int meadow_present(const void *rgba) M_IMPORT(present);

/* Build one job per frame using temporary row-major array IDs. */
int meadow_supports(int op) M_IMPORT(supports);
int meadow_tensor(const float *values, int rows, int cols) M_IMPORT(tensor);
int meadow_map(const char *expression, int a, int b, int rows, int cols) M_IMPORT(map);
int meadow_op(int op, int a, int b) M_IMPORT(op);
int meadow_reshape(int a, int rows, int cols) M_IMPORT(reshape);
int meadow_submit(int output) M_IMPORT(submit);

enum { M_POINTS, M_LINES, M_TRIANGLES };
typedef struct { float x, y, z, w, r, g, b, a; } MeadowVertex;
int meadow_has_WEBGL(void) M_IMPORT(webgl);
int meadow_has_WEBGL2(void) M_IMPORT(webgl2);
#define meadow_draw(device, ...) meadow_draw_##device(__VA_ARGS__)
int meadow_draw_WEBGPU(int mode, const MeadowVertex *vertices, int count, const unsigned short *indices, int length) M_IMPORT(draw_gpu);
int meadow_draw_WEBGL(int mode, const MeadowVertex *vertices, int count, const unsigned short *indices, int length) M_IMPORT(draw_gl);
int meadow_draw_WEBGL2(int mode, const MeadowVertex *vertices, int count, const unsigned short *indices, int length) M_IMPORT(draw_gl2);

/* One full-frame fragment shader, with coverage split into bounded passes. */
#define meadow_shade(device) meadow_shade_##device()
int meadow_shade_WEBGPU(void) M_IMPORT(shade_gpu);
int meadow_shade_WEBGL2(void) M_IMPORT(shade_gl2);
int meadow_shade_WEBGL(void) M_IMPORT(shade_gl);

/* Optional state for draws in this frame. Expressions use the device language. */
enum { M_POSITION, M_COLOR, M_FRAGMENT };
enum { M_NEVER, M_LESS, M_EQUAL, M_LEQUAL, M_GREATER, M_NOTEQUAL, M_GEQUAL, M_ALWAYS };
enum { M_REPLACE, M_ALPHA, M_PLUS, M_MULTIPLY };
enum { M_NONE, M_FRONT, M_BACK };
enum { M_LINEAR = 1, M_WRAP = 2 };
int meadow_shader(int stage, const char *expression) M_IMPORT(shader);
int meadow_uniforms(const float *values, int length) M_IMPORT(uniforms);
int meadow_attribute(const float *xyzw, int count) M_IMPORT(attribute);
int meadow_texture(const void *rgba, int width, int height, int flags) M_IMPORT(texture);
int meadow_clear(float r, float g, float b, float a, float depth) M_IMPORT(clear);
int meadow_viewport(int x, int y, int width, int height) M_IMPORT(viewport);
int meadow_scissor(int x, int y, int width, int height) M_IMPORT(scissor);
int meadow_blend(int mode) M_IMPORT(blend);
int meadow_cull(int face) M_IMPORT(cull);
int meadow_samples(int count) M_IMPORT(samples);
int meadow_depth(int compare, int write) M_IMPORT(depth);

int meadow_wasm(const unsigned char *body, int length) M_IMPORT(wasm);
int meadow_call(int id, void *data, int a, int b, int c) M_IMPORT(call);

#undef M_IMPORT
#endif
