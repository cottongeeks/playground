
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; meadow_fit_area(13500);meadow_fit_pixels(222,98);int a=meadow_width(),b=meadow_height();int bad=meadow_size(4096,2049);snprintf(s,240,"fit %d %d %d %d %d",a,b,bad,meadow_width(),meadow_height()); ctx(label,s,30,40); return 0; }