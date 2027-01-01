#include <canvas.h>
#include <stdio.h>
#include <math.h>
int frame(int x, int y, int key, int ms) {
  static int accepted;
  float a[] = {NAN, -INFINITY, 2, -3, 0.5, -0.25, 0, 1};
  if (meadow_input(M_EVENT) == M_TAP) accepted = meadow_audio(a, 4, 2, 24000);
  char s[64];
  snprintf(s, sizeof s, "PCM %d", accepted);
  ctx(label,s,0,0);
  return 0;
}
