
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; static int first=1; if(first){meadow_sound(0);first=0;}if(meadow_input(M_EVENT)==M_TAP)meadow_sound(!meadow_has(AUDIO));int moved=meadow_speaker(-1,-1);snprintf(s,240,"speaker %d %d",meadow_has(AUDIO),moved); ctx(label,s,30,40); return 0; }