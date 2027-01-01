// live values
int petals = 12;
int hue = 350;
// drag to turn the glass, tap to change the petals
// title: Bloom
// Ported from "bloom, a glass kaleidoscope" by Karan Ganesan in Meadow's gallery:
// https://meadow.page/examples/bloom/

#include <stdio.h>
#include <stdlib.h>
#include <meadow.h>
#define paint(...) puts(#__VA_ARGS__)

int frame(int x, int y, int key, int ms, int buttons) {
  meadow_fit(0, 0);
  int still = getenv("REDUCE_MOTION") != NULL;
  int event = meadow_input(M_EVENT);
  static int turns, twist, tint;
  if (event == M_DOWN || (event == M_KEYDOWN && (key == 13 || key == 32)))
    turns = (turns + 1) % 7;
  if (buttons && x >= 0) {
    twist = 360*x/meadow_width();
    tint = 360*y/meadow_height();
  }
  int count = petals < 6 ? 6 : petals > 19 ? 19 : petals;
  printf("const n=%d, tint=%d, spin=%d, t=%d/1000;",
    6 + (count - 6 + turns*3) % 14,
    hue % 360 + tint + turns*41, twist, still ? 0 : ms);
  paint(
    const c = ctx, {width:w,height:h} = c.canvas;
    const {PI,sin,cos} = Math, r = Math.min(w,h)*.448;
    c.translate(w/2,h/2);
    c.save();
    c.scale(r,r);
    c.globalCompositeOperation = 'screen';
    function ink(h,a) { return 'hsla('+h+',95%,62%,'+a+')'; }
    for (let k=0; k<7; k++) {
      c.save();
      const phase = t*.55 + spin*.022 + k*.73;
      const size = .79**k;
      c.scale(size,size);
      c.rotate(t*.058 + spin*.009 + k*PI/n + .32*sin(phase));
      const hue = tint + k*36 + 18*sin(phase);
      const g = c.createLinearGradient(0,0,0,-1);
      g.addColorStop(0,'#0000');
      g.addColorStop(.36,ink(hue-55,.09));
      g.addColorStop(.78,ink(hue,.48));
      g.addColorStop(.98,ink(hue+20,.96));
      g.addColorStop(1,'#fff');
      c.fillStyle = g;
      c.strokeStyle = ink(hue+48,.65);
      c.lineWidth = .9/(r*size);
      const wide = (2.5+1.5*sin(phase))/n;
      const bend = .3*cos(phase);
      for (let i=0; i<n; i++) {
        c.rotate(2*PI/n);
        c.beginPath();
        c.moveTo(0,-.18);
        c.bezierCurveTo(bend+wide,-.5,wide,-.81,0,-1);
        c.bezierCurveTo(-wide,-.81,bend-wide,-.5,0,-.18);
        c.fill(); c.stroke();
      }
      c.restore();
    }
    c.restore();
    c.font='16px Allo, sans-serif';
    c.fillStyle='#ddd';
    const side = w > h*1.3;
    c.textAlign = side ? 'left' : 'center';
    if (!spin) c.fillText('drag to turn the glass',side ? 20-w/2 : 0,h/2-(side ? 20 : 10));
  );
  return still ? 0 : 16;
}
