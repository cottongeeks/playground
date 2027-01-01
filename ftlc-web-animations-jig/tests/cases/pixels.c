
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; meadow_size(256,192); unsigned char a[]={8,71,239,255,8,19,65,255},b[8];ctx(putImageData,canvas_pixels(a,2,1),10,11);int r=canvas_copy(ctx(getImageData,10,11,2,1),b,8);snprintf(s,240,"pixel %d %d %d %d %d",r,b[0],b[1],b[2],b[6]); ctx(label,s,30,40); return 0; }