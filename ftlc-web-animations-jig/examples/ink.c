#include <meadow.h>
#include <stdio.h>

// C keeps track of the pointer. QuickJS draws into a persistent layer.
int frame(int x, int y, int key, int ms, int buttons) {
  static int px, py;
  int event = meadow_input(M_EVENT);
  meadow_fit(0, 0);
  if (event == M_DOWN) { px = x; py = y; }
  puts("const {width:w,height:h}=ctx.canvas;"
       "const sheet=new OffscreenCanvas(w,h,0);"
       "const pen=sheet.getContext('2d');");
  if (key == 32) puts("pen.clearRect(0,0,w,h);");
  if (buttons & 1) {
    printf("pen.strokeStyle='hsl(%d 90%% 75%%)';"
           "pen.lineCap='round';pen.lineWidth=9;"
           "pen.beginPath();pen.moveTo(%d,%d);"
           "pen.lineTo(%d,%d);pen.stroke();",
           ms / 15 % 360, px, py, x, y);
    px = x; py = y;
  }
  puts("ctx.fillStyle='#133c39';ctx.fillRect(0,0,w,h);"
       "ctx.drawImage(sheet,0,0);ctx.fillStyle='#fff6df';"
       "ctx.font='18px sans-serif';"
       "ctx.fillText('Drag to draw. Space to clear.',24,40);");
  return 0;
}
