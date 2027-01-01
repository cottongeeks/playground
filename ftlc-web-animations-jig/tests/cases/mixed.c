
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; ctx(fillStyle,"#11acdc");ctx(fillRect,0,0,20,20);puts("ctx.fillStyle='red';ctx.fillRect(20,20,20,20);ctx.label('mixed '+ctx.getImageData(4,4,1,1).data.join('/'),1,1)");return 0; ctx(label,s,30,40); return 0; }