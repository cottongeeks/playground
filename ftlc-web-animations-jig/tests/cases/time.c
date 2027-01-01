#include <stdio.h>
#include <time.h>
#include <stdlib.h>
#include <canvas.h>
int frame(int x, int y, int key, int ms) {
  struct timespec t;
  int ok=clock_gettime(CLOCK_MONOTONIC,&t)==0;
  char s[120];
  snprintf(s,sizeof s,"monotonic %d clock %d utc %d rand %d",ok,clock()==0,time(NULL)>1735689600,rand());
  ctx(label,s,0,0);
  return 0;
}
