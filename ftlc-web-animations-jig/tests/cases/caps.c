
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; snprintf(s,240,"caps %d %d %d %d %d %d %d %d",meadow_has(WEBGL),meadow_has(WEBGL2),meadow_has(WEBGPU),meadow_has(WEBNN),meadow_supports(M_MATMUL),meadow_tensor((float[]){1,2},1,2),meadow_result(NULL,0),canvas_result()); ctx(label,s,30,40); return 0; }