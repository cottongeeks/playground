
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; static int first=1,ok,n;static unsigned char pixels[32*32*4];meadow_size(32,32);if(first){first=0;unsigned char a[]={11,45,201,255};meadow_texture(a,1,1,0);meadow_shader(M_FRAGMENT,"texture(tex,vec2(0.5))");ok=meadow_shade(WEBGL2);if(ok)return 0;}if(ok&&!n)n=meadow_result(pixels,sizeof pixels);snprintf(s,240,"texture %d %d %d %d %d %d",ok,n,pixels[0],pixels[1],pixels[2],pixels[3]); ctx(label,s,30,40); return 0; }