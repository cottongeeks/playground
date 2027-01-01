
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; static int first=1,ok,r;meadow_size(240,160);if(first){first=0;meadow_shader(M_FRAGMENT,"vec4(0.0,1.0,0.0,1.0)");ok=meadow_shade(WEBGL2);if(ok)return 0;}if(ok&&!r)r=canvas_result();ctx(fillStyle,"red");ctx(fillRect,10,10,24,24);snprintf(s,240,"compose %d %d",ok,r); ctx(label,s,30,40); return 0; }