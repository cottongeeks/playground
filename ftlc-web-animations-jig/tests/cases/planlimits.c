
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; float a[4]={1,2,3,4};int i=meadow_tensor(a,2,2);int bad=meadow_tensor(a,0,1);int more=meadow_tensor(a,1,1);snprintf(s,240,"planlimits %d %d %d %d %d",i,bad,more,meadow_submit(i),meadow_supports(24)); ctx(label,s,30,40); return 0; }