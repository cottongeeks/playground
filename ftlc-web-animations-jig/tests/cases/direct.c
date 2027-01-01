
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; meadow_size(240,160); ctx(fillStyle,"#b26315");ctx(fillRect,16,21,21,13); unsigned char a[4],b[4];canvas_copy(ctx(getImageData,20,22,1,1),a,4);canvas_copy(ctx(getImageData,40,44,1,1),b,4);CanvasValue m=ctx(getTransform);char font[64];canvas_copy(ctx(font),font,64);snprintf(s,240,"direct %d %d %.1f %s",a[0],b[0],canvas(m,a).number,font); ctx(label,s,30,40); return 0; }