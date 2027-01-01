#include <meadow.h>
#include <math.h>

// Drag to shift the center of this 320 × 240 RGBA buffer.
int frame(int x, int y, int key, int ms, int buttons) {
  static unsigned char rgba[240][320][4];
  static int cx=160, cy=120;
  if (buttons) { cx=x; cy=y; }
  meadow_size(320,240);
  int still=meadow_input(M_STILL);
  for (int j=0; j<240; j++) {
    for (int i=0; i<320; i++) {
      double r=hypot(i-cx,j-cy);
      double v=.5+.5*cos(r*.16-(still?0:ms*.002));
      unsigned char *p=rgba[j][i];
      p[0]=32+200*v; p[1]=75+100*v;
      p[2]=168-80*v; p[3]=255;
    }
  }
  meadow_present(rgba);
  return still?0:33;
}
