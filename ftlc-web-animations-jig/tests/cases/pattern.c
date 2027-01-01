#include <stdio.h>
int frame(int x, int y, int key, int ms) {
  puts("const a=new OffscreenCanvas(20,10),b=a.getContext('2d');"
       "b.fillStyle='#e44132';b.fillRect(0,0,10,10);"
       "const pat=ctx.createPattern(a,'repeat');pat.setTransform({e:8});"
       "ctx.fillStyle=pat;ctx.fillRect(0,0,50,50);"
       "ctx.setLineDash([4,9]);ctx.save();ctx.translate(31,27);ctx.scale(5,4);"
       "const m=ctx.getTransform();ctx.restore();"
       "ctx.label('pattern '+[ctx.canvas.width,ctx.canvas.height,ctx.getLineDash(),m.a,m.d,m.e,m.f,ctx.getImageData(10,6,1,1).data].join('/'),1,1)");
  return 0;
}
