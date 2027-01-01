
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; float pcm[4]={-2,1,0,.1};static int heard,second,notifications;int event=meadow_input(M_EVENT);if(event==M_SOUND) notifications++;if(event==M_TAP){heard=meadow_audio(pcm,2,2,24000);second=meadow_audio(pcm,1,1,24000);}snprintf(s,240,"audio %d %d %d %d",meadow_has(AUDIO),heard,second,notifications); ctx(label,s,30,40); return 0; }