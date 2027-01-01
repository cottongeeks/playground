
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; static unsigned char a[40*30*4];meadow_size(40,30);for(int i=0;i<40*30;i++){a[i*4+1]=i%251;a[i*4+2]=80;a[i*4+3]=255;}fwrite(a,1,sizeof a,stdout);return 0; ctx(label,s,30,40); return 0; }