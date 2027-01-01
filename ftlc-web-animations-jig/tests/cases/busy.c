
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; static int first=1,ok,r,busy,retry;static float out[3];if(first){first=0;ok=meadow_gpu("f32(i)+2.0",NULL,0,3);busy=meadow_gpu("1.0",NULL,0,3);if(ok)return 0;}if(ok && !r){retry=meadow_gpu("1.0",NULL,0,3);r=meadow_result(out,12);}snprintf(s,240,"busy %d %d %d %d %.1f",ok,busy,retry,r,out[2]); ctx(label,s,30,40); return 0; }