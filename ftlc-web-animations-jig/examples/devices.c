// Tap to move the light. Try the same file on different browsers.
#include <canvas.h>
#include <stdio.h>

static float center[] = {340, 120};
static const char *renderer;

static int request_light(void) {
  // The viewer supplies p (pixel center) and u (our uniform values).
  meadow_uniforms(center, 2);
  #define LIGHT "(0.06, 0.13, 0.28, 1.0) + "
  #define GLOW "(0.92, 0.72, 0.32, 0.0) * exp(-length(p.xy-u[0].xy)/94.0)"
  meadow_shader(M_FRAGMENT, "vec4f" LIGHT "vec4f" GLOW);
  renderer = "WebGPU";
  if (meadow_shade(WEBGPU)) return 1;
  meadow_shader(M_FRAGMENT, "vec4" LIGHT "vec4" GLOW);
  renderer = "WebGL 2";
  if (meadow_shade(WEBGL2)) return 1;
  renderer = "WebGL";
  return meadow_shade(WEBGL);
}

int frame(int x, int y, int key, int ms) {
  static int waiting, moved;
  meadow_size(640, 440);
  if (meadow_input(M_EVENT) == M_TAP) {
    center[0] = x; center[1] = y;
    moved = 1;
  }
  int image = 0;
  if (waiting) {
    image = canvas_result();
    if (!image) return 0;  // The previous drawing stays visible until M_RESULT.
    waiting = 0;
  }
  if (!image || moved) {
    moved = 0;
    waiting = request_light();
    if (waiting) return 0;
    image = 0;
  }
  if (image <= 0) {
    renderer = "Canvas 2D";
    CanvasValue g = ctx(createRadialGradient, center[0], center[1], 0, center[0], center[1], 380);
    canvas(g, addColorStop, 0, "#fadb99");
    canvas(g, addColorStop, .25, "#65465f");
    canvas(g, addColorStop, 1, "#102146");
    ctx(fillStyle, g); ctx(fillRect, 0, 0, 640, 440);
  }
  ctx(textAlign, "center"); ctx(fillStyle, "#fff3d6");
  ctx(font, "italic 44px Georgia, serif"); ctx(fillText, renderer, 320, 195);
  ctx(font, "17px sans-serif"); ctx(fillText, "Tap anywhere to move the light", 320, 236);
  ctx(fillStyle, "#0a142bbd"); ctx(fillRect, 0, 353, 640, 87);
  const char *names[] = {"WebGL", "WebGL 2", "WebGPU", "WebNN"};
  int available[] = {meadow_has(WEBGL), meadow_has(WEBGL2), meadow_has(WEBGPU), meadow_has(WEBNN)};
  for (int i = 0; i < 4; i++) {
    ctx(font, "bold 17px sans-serif"); ctx(fillStyle, "#fff3d6");
    ctx(fillText, names[i], 80 + 160*i, 389);
    ctx(font, "15px sans-serif"); ctx(fillStyle, available[i] ? "#93edc5" : "#b9c5dc");
    ctx(fillText, available[i] ? "Available" : "Unavailable", 80 + 160*i, 414);
  }
  return 0;
}
