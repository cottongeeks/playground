
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; int fit=meadow_fit(150,240),w=meadow_width(),h=meadow_height();int ok=meadow_size(4096,2048),bad=meadow_size(4096,2049),bad2=meadow_size(0,1);meadow_size(512,1024);snprintf(s,240,"bounds %d %d %d %d %d %d",fit,w,h,ok,bad,bad2); ctx(label,s,30,40); return 0; }