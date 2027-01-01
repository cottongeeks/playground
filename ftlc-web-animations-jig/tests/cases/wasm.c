
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; unsigned char body[]={0,32,0,32,1,54,2,0,32,2,32,3,106,11};int val=0,id=meadow_wasm(body,sizeof body);int q=id?meadow_call(id,&val,39,7,12):0;snprintf(s,240,"wasm %d %d %d %d %d",id,meadow_wasm(body,sizeof body),meadow_wasm(body,4),val,q); ctx(label,s,30,40); return 0; }