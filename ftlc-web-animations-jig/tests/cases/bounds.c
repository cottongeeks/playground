
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; if(k)meadow_shade(WEBGL2);snprintf(s,240,"bounds %d%d%d%d%d%d%d%d",meadow_viewport(0,0,4096,4096),meadow_viewport(4095,4095,2,2),meadow_viewport(4096,0,1,1),meadow_viewport(4095,4095,1,1),meadow_scissor(0,0,4096,4096),meadow_scissor(4095,4095,2,2),meadow_scissor(4096,0,1,1),meadow_scissor(4095,4095,1,1)); ctx(label,s,30,40); return 0; }