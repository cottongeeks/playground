
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; snprintf(s,240,"peek %d %d %d",canvas_input(M_EVENT),canvas_input(M_STILL),k); ctx(label,s,30,40); return 0; }