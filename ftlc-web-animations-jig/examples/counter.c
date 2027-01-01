#include <canvas.h>
#include <stdio.h>

int frame(int x, int y, int key, int ms) {
  static int count;
  if (x >= 0 || key == 13) count++;

  meadow_size(900, 600);
  ctx(fillStyle, "#193b92");
  ctx(fillRect, 0, 0, 900, 600);
  ctx(fillStyle, "#fff1c1");
  ctx(textAlign, "center");
  ctx(font, "italic 180px Georgia, serif");
  char number[32];
  snprintf(number, sizeof number, "%d", count);
  ctx(fillText, number, 450, 330);
  ctx(font, "32px sans-serif");
  ctx(fillText, "Tap to count", 450, 430);
  return 0;
}
