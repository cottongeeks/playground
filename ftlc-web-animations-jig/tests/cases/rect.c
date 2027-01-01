
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; if(k)meadow_shade(WEBGL2);meadow_size(240,160);snprintf(s,240,"rect %d%d%d%d%d%d%d%d%d%d",meadow_viewport(-1,0,10,10),meadow_viewport(500,500,10,10),meadow_viewport(0,0,0,0),meadow_viewport(0,0,4097,1),meadow_viewport(0,0,65536,1),meadow_scissor(-1,0,10,10),meadow_scissor(500,500,10,10),meadow_scissor(0,0,0,0),meadow_scissor(0,0,4097,1),meadow_scissor(0,0,65536,1)); ctx(label,s,30,40); return 0; }