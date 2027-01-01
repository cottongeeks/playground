
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; if(k)meadow_map("0.0",0,0,1,1);float a[2]={3,5};int i=meadow_tensor(a,1,2);snprintf(s,240,"tensor %d",i); ctx(label,s,30,40); return 0; }