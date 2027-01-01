#include <canvas.h>
#include <stdio.h>
#include <string.h>
int frame(int x,int y,int key,int ms,int buttons){
  meadow_fit_pixels(250,140);
  double dash[2]={3,7}, back[2]={0,0};
  ctx(setLineDash,canvas_array(dash,2));
  CanvasValue list=ctx(getLineDash);
  int valid=canvas_copy(list,NULL,0)==16 && canvas_copy(list,back,15)==-1 && canvas_copy(list,back,16)==16 && back[0]==3 && back[1]==7;
  ctx(fillStyle,"#af3279");ctx(fillRect,0,0,100,50);
  unsigned char p[4]={0};
  valid=valid && canvas_copy(ctx(getImageData,10,15,1,1),p,4)==4 && p[0]==175 && p[1]==50 && p[2]==121 && p[3]==255;
  char color[20];
  valid=valid && canvas_copy(ctx(fillStyle),color,20)==7 && !strcmp(color,"#af3279");
  ctx(beginPath);ctx(rect,5,5,20,30);
  valid=valid && ctx(isPointInPath,11,19).number && !ctx(isPointInPath,23,36).number && ctx(has,"arc").number;
  char status[120];
  snprintf(status,sizeof(status),"%s: %dx%d input %d %d,%d buttons %d key %d",valid?"OK":"BAD",meadow_width(),meadow_height(),meadow_input(M_EVENT),x,y,buttons,key);
  ctx(label,status,10,10);return 0;
}
