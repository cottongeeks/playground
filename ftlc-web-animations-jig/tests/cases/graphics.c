
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240];if(k)meadow_shade(WEBGL2); snprintf(s,240,"state %d%d%d%d%d%d%d%d%d%d%d%d",meadow_samples(4),meadow_samples(3),meadow_depth(M_LESS,1),meadow_cull(3),meadow_viewport(1,1,499,500),meadow_scissor(1,1,15,25),meadow_blend(M_PLUS),meadow_clear(1,1,1,1,1),meadow_shader(M_FRAGMENT,"vec4(1.)"),meadow_uniforms(NULL,0),meadow_attribute(NULL,0),meadow_texture(NULL,0,0,0)); ctx(label,s,30,40); return 0; }