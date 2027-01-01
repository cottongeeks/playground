
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; static int tap,id,pressure,device,mods;int e=meadow_input(M_EVENT);if(e==M_TAP){tap++;id=meadow_input(M_ID);pressure=meadow_input(M_PRESSURE);device=meadow_input(M_DEVICE);mods=meadow_input(M_MODS);}snprintf(s,240,"tap %d id %d pressure %d device %d mods %d",tap,id,pressure,device,mods); ctx(label,s,30,40); return 0; }