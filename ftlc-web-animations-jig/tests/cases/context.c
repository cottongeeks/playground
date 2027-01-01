#include <canvas.h>
#include <stdio.h>
int frame(int x, int y, int key, int ms) {
  meadow_size(280,110);
  char s[120];
  CanvasValue page = ctx(canvas);
  snprintf(s,sizeof s,"page %.0f %.0f",canvas(page,width).number,canvas(page,height).number);
  ctx(label,s,0,0);
  return 0;
}
