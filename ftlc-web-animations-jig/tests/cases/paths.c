
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; CanvasValue a=ctx(Path2D,"M12 21h50v20h-50Z");CanvasValue b=ctx(Path2D,a);canvas(b,addPath,a);ctx(fillStyle,"#b26315");ctx(fill,b);snprintf(s,240,"paths %d %d",(int)ctx(isPointInPath,b,15,24).number,(int)ctx(isPointInPath,b,5,24).number); ctx(label,s,30,40); return 0; }