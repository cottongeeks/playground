
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; static char word[100]="text";meadow_type(word,100);meadow_keyboard(0,0,500,500);snprintf(s,240,"word %s at %d state %d",word,meadow_caret.at,meadow_caret.state); ctx(label,s,30,40); return 0; }