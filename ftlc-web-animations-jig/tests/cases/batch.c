#include <canvas.h>
#include <stdio.h>
int frame(int x, int y, int key, int ms) {
  static int code, count;
  if (meadow_input(M_EVENT)==M_KEYDOWN) {
    count++;
    code = code*10 + meadow_input(M_MORE);
  }
  meadow_keyboard(0,0,500,500);
  char s[100];
  snprintf(s,sizeof s,"batch %d %d",count,code);
  ctx(label,s,0,0);
  return 0;
}
