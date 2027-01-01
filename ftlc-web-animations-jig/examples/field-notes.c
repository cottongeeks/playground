// live values
char greeting[96] = "Good morning, Hlebine";
int stars = 36;

#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <math.h>

int frame(int x, int y, int key, int ms) {
  static int first = 1;
  meadow_size(720, 480);
  int still = meadow_input(M_STILL);
  if (first || meadow_input(M_EVENT) == M_DATA) {
    char buf[96];
    int n = meadow_read(buf, sizeof buf);
    if (n > 0 && buf[n-1] == 0) memcpy(greeting, buf, n);
    first = 0;
  }
  meadow_type(greeting, sizeof greeting);
  meadow_write(greeting, strlen(greeting) + 1);

  ctx(fillStyle, "#152641"); ctx(fillRect, 0, 0, 720, 480);
  ctx(textAlign, "center");
  ctx(fillStyle, "#f5cd85");
  for (int i = 0; i < stars && i < 150; i++) {
    double r = still ? 1.5 : 1.6 + sin(ms * .002 + i);
    ctx(beginPath); ctx(arc, 36 + i * 223 % 648, 77 + i * 127 % 75, r, 0, 6.29); ctx(fill);
  }
  ctx(beginPath); ctx(arc, 360, 100, 35, 0, 6.29); ctx(fill);
  ctx(fillStyle, "#152641"); ctx(beginPath); ctx(arc, 374, 88, 32, 0, 6.29); ctx(fill);
  ctx(font, "italic 30px Georgia, serif"); ctx(fillStyle, "#f5cd85");
  ctx(fillText, "A winter note", 360, 197);
  ctx(fillStyle, "#fff4d8"); ctx(beginPath); ctx(roundRect, 67, 222, 586, 80, 10); ctx(fill);
  ctx(font, "34px Georgia, serif"); ctx(fillStyle, "#182944");
  canvas_field(greeting, "Write your message", 86, 222, 548, 80);
  ctx(font, "18px sans-serif"); ctx(fillStyle, "#d6e2f4");
  ctx(fillText, "Type a message. Open Data to keep it for next time.", 360, 346);
  char signal[80];
  snprintf(signal, sizeof signal, "REDUCE_MOTION %s    /    M_STILL = %d",
           getenv("REDUCE_MOTION") ? "= 1" : "unset", still);
  ctx(font, "16px monospace"); ctx(fillStyle, "#f5cd85"); ctx(fillText, signal, 360, 412);
  return still ? 0 : 33;
}
