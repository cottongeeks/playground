
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; static int first=1,ok,n,ev;static float out[4];float a[]={1,2,3,4},b[]={3,4,5,6};if(first){first=0;ok=meadow_submit(meadow_map("a[i]+1.0",meadow_map("a[i]*2.0",meadow_tensor(a,1,4),0,1,4),0,1,4));if(ok)return 0;}if(ok && !n){n=meadow_result(out,16);ev=meadow_input(M_EVENT);}snprintf(s,240,"maps %d %d %d %.1f %.1f %.1f %.1f",ok,n,ev,out[0],out[1],out[2],out[3]); ctx(label,s,30,40); return 0; }