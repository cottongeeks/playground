
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; snprintf(s,240,"event=%d still=%d getenv=%s keyboard=%d/%d peek=%d",meadow_input(M_EVENT),meadow_input(M_STILL),getenv("REDUCE_MOTION")?:"off",meadow_keyboard(0,1,500,499),meadow_keyboard(0,0,501,500),canvas_input(M_STILL)); ctx(label,s,30,40); return 0; }