#include <canvas.h>
#include <stdio.h>
int frame(int x, int y, int key, int ms) {
  char s[150];
  snprintf(s,sizeof s,"has canvas %d gradient %d label %d path %d unsupported %d filter %d",
           (int)ctx(has,"canvas").number,(int)ctx(has,"createLinearGradient").number,
           (int)ctx(has,"label").number,(int)ctx(has,"Path2D").number,
           (int)ctx(has,"nosuch").number,(int)ctx(has,"filter").number);
  ctx(label,s,0,0);
  return 0;
}
