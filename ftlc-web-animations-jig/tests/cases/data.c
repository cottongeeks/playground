
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; unsigned char a[]={22,33,44}; int n=meadow_read(NULL,0),r=meadow_read(a,2),v=meadow_read(a,3),w=meadow_write(a,3),u=meadow_write(a,2);snprintf(s,240,"data %d %d %d %d %d %d",n,r,v,w,u,a[1]); ctx(label,s,30,40); return 0; }