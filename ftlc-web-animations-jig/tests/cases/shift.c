
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; ctx(save);ctx(translate,14,20);ctx(scale,3,4);CanvasValue m=ctx(getTransform);ctx(fillStyle,"#b26315");ctx(fillRect,1,0,2,2);ctx(restore);snprintf(s,240,"matrix %.1f %.1f %.1f %.1f",canvas(m,a).number,canvas(m,d).number,canvas(m,e).number,canvas(m,f).number); ctx(label,s,30,40); return 0; }