
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; static int op,waiting; static char list[200];float a[]={1,2,3,4},b[]={5,6,7,8},out[4];if(waiting){int n=meadow_result(out,16);if(!n)return 0;snprintf(list+op*6,7,"%6d",n<0?-9999:(int)(out[0]*100+0.5));op++;waiting=0;}while(op<24){int binary=op<=2||(op>=7&&op<=11);int i=meadow_tensor(a,2,2),j=binary?meadow_tensor(b,2,2):0;int id=op==20?meadow_reshape(i,1,4):meadow_op(op,i,j);if(id && meadow_submit(id)){waiting=1;return 0;}snprintf(list+op*6,7,"%6d",-1111);op++;}snprintf(s,240,"operators %s",list); ctx(label,s,30,40); return 0; }