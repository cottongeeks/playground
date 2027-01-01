#include <canvas.h>
#include <stdio.h>
int frame(int x, int y, int key, int ms, int buttons) {
  char s[128];
  snprintf(s, sizeof s, "event %d id %d pressure %d device %d buttons %d",
           meadow_input(M_EVENT), meadow_input(M_ID), meadow_input(M_PRESSURE),
           meadow_input(M_DEVICE), buttons);
  ctx(label,s,0,0);
  return 0;
}
