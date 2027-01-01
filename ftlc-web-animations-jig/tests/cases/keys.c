#include <canvas.h>
#include <stdio.h>
int frame(int x, int y, int key, int ms) {
  char s[128];
  snprintf(s, sizeof s, "event %d key %d mods %d repeat %d args %d",
           meadow_input(M_EVENT), key, meadow_input(M_MODS), meadow_input(M_REPEAT),
           x==meadow_input(M_X) && y==meadow_input(M_Y) && ms==meadow_input(M_MS) && key==meadow_input(M_KEY));
  ctx(label,s,0,0);
  return 0;
}
