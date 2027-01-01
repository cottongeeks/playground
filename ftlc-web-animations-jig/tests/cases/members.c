#include <stdio.h>
int frame(int x, int y, int key, int ms) {
  puts("const names=('save restore reset getContextAttributes isContextLost clearRect fillRect strokeRect beginPath closePath moveTo lineTo arc arcTo ellipse rect roundRect quadraticCurveTo bezierCurveTo fill stroke clip isPointInPath isPointInStroke lineWidth lineCap lineJoin miterLimit setLineDash getLineDash lineDashOffset translate scale rotate transform setTransform resetTransform getTransform fillStyle strokeStyle createLinearGradient createRadialGradient createConicGradient globalAlpha globalCompositeOperation shadowBlur shadowColor shadowOffsetX shadowOffsetY filter fillText strokeText measureText label font textAlign textBaseline direction lang fontKerning fontStretch fontVariantCaps letterSpacing wordSpacing textRendering canvas drawImage createPattern imageSmoothingEnabled imageSmoothingQuality createImageData getImageData putImageData').split(' ');"
       "ctx.label('members '+names.map(n=>Number(n in ctx)).join(''),1,1);");
  return 0;
}
