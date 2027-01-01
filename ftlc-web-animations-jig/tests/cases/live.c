// live values
int a = -26;
float b = 3.75;
double d = -0.123;
char n[24] = "ž🌱";
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; snprintf(s,240,"live %d %.2f %.3f %s",a,b,d,n); ctx(label,s,30,40); return 0; }