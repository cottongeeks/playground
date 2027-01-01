// live values
int petals = 7;
double pitch = 330.0;
char title[48] = "Resonance";

#include <canvas.h>
#include <math.h>
#include <stdio.h>

enum { W=760, H=520, RATE=24000, JOBS=10 };
static int started, phase, waiting, completed, available[4], multiply;
static int symmetry, plucked=-5000;
static float result[4];

// Exercise one device operation per frame. A browser may decline any of them.
static int submit(int job) {
  float a[]={1,2,3,4}, b[]={3,4,5,6};
  if (job==6) return meadow_gpu("a[i]*2.0",a,4,4);
  if (job==7) return meadow_nn(M_MATMUL,a,b,2,2,2);
  if (job==8) {
    int input=meadow_tensor(a,1,4);
    return meadow_submit(meadow_map("a[i]+1.0",input,0,1,4));
  }
  if (job==9) {
    int left=meadow_reshape(meadow_tensor(a,1,4),2,2);
    int right=meadow_tensor(b,2,2);
    return meadow_submit(meadow_op(M_ADD,left,right));
  }
  if (job>=3) {
    meadow_shader(M_FRAGMENT,job==5?"vec4f(0.035,0.067,0.14,1.0)":"vec4(0.035,0.067,0.14,1.0)");
    if (job==3) return meadow_shade(WEBGL);
    if (job==4) return meadow_shade(WEBGL2);
    return meadow_shade(WEBGPU);
  }
  MeadowVertex triangle[]={{-1,-1,0,1,0,0,1,1},{1,-1,0,1,0,1,1,1},{0,1,0,1,1,0,0,1}};
  unsigned short indices[]={0,1,2};
  unsigned char tex[]={12,23,48,255};
  float attributes[]={1,0,0,1,0,1,0,1,0,0,1,1},u[]={0.2f};
  meadow_clear(0.03f,0.06f,0.13f,1,1);
  meadow_viewport(0,0,W,H); meadow_scissor(0,0,W,H);
  meadow_depth(M_LESS,1); meadow_cull(M_NONE); meadow_blend(M_REPLACE); meadow_samples(1);
  meadow_uniforms(u,1); meadow_attribute(attributes,3); meadow_texture(tex,1,1,M_LINEAR);
  meadow_shader(M_COLOR,"attr"); meadow_shader(M_POSITION,"p");
  if (!job) return meadow_draw(WEBGL,M_TRIANGLES,triangle,3,indices,3);
  if (job==1) return meadow_draw(WEBGL2,M_TRIANGLES,triangle,3,indices,3);
  return meadow_draw(WEBGPU,M_TRIANGLES,triangle,3,indices,3);
}

static void chime(int n) {
  static float stereo[RATE];
  for (int i=0;i<RATE/2;i++) {
    double t=i/(double)RATE, a=.15*sin(6.283185*t)*exp(-5*t);
    double theta=6.283185*pitch*(1+n*.035)*t;
    stereo[2*i]=a*(sin(theta)+.4*sin(1.5*theta));
    stereo[2*i+1]=a*(sin(theta)+.4*sin(2*theta));
  }
  meadow_audio(stereo,RATE/2,2,RATE);
}

static void rosette(double t) {
  ctx(save); ctx(translate,W/2,260);
  CanvasValue glow=ctx(createRadialGradient,0,0,2,0,0,215);
  canvas(glow,addColorStop,0,"#285993"); canvas(glow,addColorStop,1,"#08112600");
  ctx(fillStyle,glow); ctx(fillRect,-220,-220,440,440);
  for (int j=0;j<36;j++) {
    double q=j/35.0;
    ctx(strokeStyle,j<12?"#f7c584":j<24?"#87ebd2":"#8eacff");
    ctx(globalAlpha,.38+.39*q); ctx(lineWidth,1.1); ctx(beginPath);
    for (int i=0;i<=320;i++) {
      double u=i*6.283185307/320;
      double r=34+q*100+(12+q*36)*cos(symmetry*u+q*3+t)+7*sin(3*u-2*t);
      double x=r*cos(u+.32*q), y=r*sin(u+.32*q);
      if (!i) {ctx(moveTo,x,y);} else {ctx(lineTo,x,y);}
    }
    ctx(closePath); ctx(stroke);
  }
  ctx(restore);
}

int frame(int x,int y,int key,int ms,int buttons) {
  int event=meadow_input(M_EVENT), still=canvas_input(M_STILL);
  if (!started) {
    started=1;
    meadow_fit_area(W*H); meadow_fit(W,H); meadow_fit_pixels(W,H);
    meadow_size(W,H);
    available[0]=meadow_has(WEBGL); available[1]=meadow_has(WEBGL2);
    available[2]=meadow_has(WEBGPU); available[3]=meadow_has(WEBNN);
    multiply=meadow_supports(M_MATMUL);
    // Local declarations, store argument 1 in C memory, return arguments 2 + 3.
    unsigned char body[]={0,32,0,32,1,54,2,0,32,2,32,3,106,11};
    int id=meadow_wasm(body,sizeof body);
    if (id) meadow_call(id,&symmetry,petals,W,H); else symmetry=petals;
    if (symmetry<3 || symmetry>11) symmetry=7;
    puts("const g=new OffscreenCanvas(760,520,0).getContext('2d');"
         "g.fillStyle='#081126';g.fillRect(0,0,760,520);g.fillStyle='#283351';"
         "for(let x=20;x<760;x+=20)for(let y=20;y<520;y+=20)g.fillRect(x,y,1,1);");
    meadow_prepare();
    puts("ctx.drawImage(new OffscreenCanvas(760,520,0),0,0);");
    return 16;
  }
  if (started==1) {
    static unsigned rgba[H][W];
    for(int j=0;j<H;j++) for(int i=0;i<W;i++) rgba[j][i]=0xff261108;
    started=2; meadow_present(rgba); return 16;
  }
  if (started==2 || event==M_DATA) {
    unsigned char v;
    if (meadow_read(&v,1)==1 && v>=3 && v<=11) symmetry=v;
    started=3;
  }
  if (waiting && event==M_RESULT) {
    int n=phase<=6?canvas_result():meadow_result(result,sizeof result);
    if (n>0) completed++;
    if (n) waiting=0;
  }
  if (!waiting && phase<JOBS) waiting=submit(phase++);
  int w=meadow_width(), h=meadow_height();
  meadow_type(title,sizeof title); meadow_keyboard(210,16,340,50);
  int strike=event==M_DOWN && y>=76 && y<h-64;
  if (strike) {
    symmetry=3+(x*9/w); plucked=ms;
    if (meadow_has(AUDIO)) chime(symmetry);
  }
  unsigned char v=symmetry;
  meadow_write(&v,1);
  CanvasValue layer=ctx(OffscreenCanvas,W,H,0);
  ctx(drawImage,layer,0,0);
  double age=(ms-plucked)*.001;
  rosette(still || age>=1.4?0:sin(7*age)*exp(-2.7*age));
  ctx(fillStyle,"#fce2b1"); ctx(font,"italic 31px Georgia, serif");
  canvas_field(title,"Name the pattern",210,16,340,50);
  ctx(fillStyle,"#a7c5ff"); ctx(font,"15px sans-serif");
  char line[140];
  snprintf(line,sizeof line,"%d petals     /     Tap the pattern to play a note",symmetry);
  ctx(fillText,line,28,473);
  snprintf(line,sizeof line,"GL %d    GL2 %d    GPU %d    NN %d    MatMul %d",available[0],available[1],available[2],available[3],multiply);
  ctx(font,"13px monospace"); ctx(fillText,line,28,498);
  int length=canvas_copy(ctx(fillStyle),line,sizeof line);
  if (length>0) ctx(fillStyle,line);
  ctx(textAlign,"right"); ctx(font,"15px sans-serif");
  snprintf(line,sizeof line,"%d of %d device jobs completed",completed,JOBS);
  ctx(fillText,line,w-28,498);
  ctx(label,"Pluck a note",w/2,h/2);
  canvas_speaker(w-45,41,25);
  return (!waiting && phase<JOBS) || (!still && age<1.4)?33:0;
}
