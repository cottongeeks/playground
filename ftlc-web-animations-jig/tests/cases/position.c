
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms,int b) { char s[240]; static int type,dx,dy,mods,pressure,device,id,buttons;int e=meadow_input(M_EVENT);if(e!=M_HOVER){type=e;dx=meadow_input(M_DX);dy=meadow_input(M_DY);mods=meadow_input(M_MODS);pressure=meadow_input(M_PRESSURE);device=meadow_input(M_DEVICE);id=meadow_input(M_ID);buttons=b;}snprintf(s,240,"contact %d %d %d %d %d %d %d %d",type,dx,dy,mods,pressure,device,id,buttons); ctx(label,s,30,40); return 0; }