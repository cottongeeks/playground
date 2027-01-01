
#include <canvas.h>
#include <stdlib.h>
#include <stdio.h>
int frame(int x,int y,int k,int ms) { char s[240]; static int first=1;if(first){puts("const a=new OffscreenCanvas(8,8,2).getContext('2d');a.fillStyle='rgb(22,33,44)';a.fillRect(0,0,8,8);");meadow_prepare();first=0;}puts("const a=new OffscreenCanvas(8,8,2);ctx.drawImage(a,0,0);ctx.label('layer '+a.getContext('2d').getImageData(2,2,1,1).data.join('/'),0,0);");return 0; ctx(label,s,30,40); return 0; }