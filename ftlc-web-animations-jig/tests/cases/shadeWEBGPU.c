
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; meadow_size(64,48);static int started,done,n,shorter;static unsigned char pixels[64*48*4]; if(!started){MeadowVertex vs[]={{-1,-1,0,1,1,0,0,1},{3,-1,0,1,1,0,0,1},{-1,3,0,1,1,0,0,1}};started=1;meadow_shader(M_FRAGMENT,"vec4f(0.0,1.0,0.0,1.0)");done=meadow_shade(WEBGPU);if(done)return 0;} if(done && !n){n=meadow_result(NULL,0);shorter=meadow_result(pixels,7);if(n>0)meadow_result(pixels,sizeof pixels);}snprintf(s,240,"shadeWEBGPU %d %d %d %d %d %d",done,n,shorter,pixels[256],pixels[257],pixels[259]); ctx(label,s,30,40); return 0; }