
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; if(k)meadow_shade(WEBGL);snprintf(s,240,"flags %d%d%d%d%d%d%d%d%d%d",meadow_blend(-1),meadow_depth(8,1),meadow_depth(2,2),meadow_clear(-1,0,0,0,0),meadow_clear(0,0,0,0,2),meadow_shader(M_FRAGMENT,"invalid"),meadow_shader(M_POSITION,NULL),meadow_samples(2),meadow_texture(NULL,1,0,0),meadow_samples(1)); ctx(label,s,30,40); return 0; }