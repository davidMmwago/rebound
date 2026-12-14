'use strict';
/* Rebound: a clear capsule-toy bubble dome over every augment socket (David, 11 Dec 2026: tested in the dome test artifact, settings he picked).
   Each art circle (your sockets and shop offers; empty sockets too if rules.feel.augmentDome.empty) gets a canvas drawn at art resolution
   (one canvas pixel = one art pixel, shown 3x like the rest of the card), lit by the same mouse light as the augment pictures and card frames
   (ui.js MouseLight, through the augmentRelight light offset and height), and turned with the card when it tilts.
   The dome is a half sphere of radius R art pixels sitting on the socket rim:
     - the plastic: tinted (glass, rarity or smoke), thicker towards the edge (Fresnel), a touch darker on the side away from the light;
     - a one-pixel outline: dark on the side away from the light; the lit side, the crescent glint inside the rim and the faint bounce
       opposite are the "rim light" (rimLight, 0 = none);
     - a specular highlight where the sphere faces halfway between the light and your eye, in stepped pixel tones;
     - a cast shadow on the frame away from the light and a dark seat line where the dome meets the frame;
     - optional: a lens that magnifies the augment, a caustic, and a bezel ring in the rarity's metal (all off in David's settings).
   Dragging an augment moves just the capsule (ui.js dragGhost adds .capsule, cards.css hides the rest): the socket circle is drawn under
   the art, and because the light sits by the pointer the capsule's lighting leans against the motion (sway), so its highlight and the
   relit picture (wlight.js reads DomeFX.tiltFor) still move. Settings: rules.feel.augmentDome. */
(function(){
const BL=((GAME_DATA.theme||{}).ballLook)||{},AR=((GAME_DATA.rules||{}).feel||{}).augmentRelight||{};
const DD=((GAME_DATA.rules||{}).feel||{}).augmentDome||{};
const CFG=window.DomeCfg=Object.assign({
 on:true,shop:true,empty:false,R:12,tint:'smoke',haze:.22,rim:.8,outline:1,rimLight:.1,dragCapsule:true,sway:1,swayMax:.55,
 gloss:1,tight:1.2,shadow:.52,seat:.5,caustic:0,bezel:false,lens:0,steps:6,
 lightHeight:AR.lightHeight||70,lightOffset:AR.lightOffset||[-30,-45],
},Object.fromEntries(Object.entries(DD).filter(([k])=>k[0]!=='_')));
if(DD.enabled===false)CFG.on=false;
let ver=1;const dirty=()=>{ver++};

/* colour helpers */
const hex=h=>{h=String(h||'').trim();let m=/^#?([0-9a-f]{6})$/i.exec(h);if(m){const n=parseInt(m[1],16);return[n>>16&255,n>>8&255,n&255]}
 m=/^#?([0-9a-f]{3})$/i.exec(h);if(m){return[...m[1]].map(c=>parseInt(c+c,16))}
 m=/rgba?\(([^)]+)\)/.exec(h);if(m){return m[1].split(',').slice(0,3).map(Number)}return null};
const mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t];
const norm=(x,y,z)=>{const d=Math.hypot(x,y,z)||1;return{x:x/d,y:y/d,z:z/d}};

/* how the card is turned right now (same as wlight.js): the element's axes in page terms */
function rot3(t){if(!t||t==='none')return null;let m=/matrix3d\(([^)]+)\)/.exec(t),c;
 if(m){const v=m[1].split(',').map(Number);c=[[v[0],v[1],v[2]],[v[4],v[5],v[6]],[v[8],v[9],v[10]]]}
 else{m=/matrix\(([^)]+)\)/.exec(t);if(!m)return null;const v=m[1].split(',').map(Number);c=[[v[0],v[1],0],[v[2],v[3],0],[0,0,1]]}
 return c.map(a=>{const d=Math.hypot(a[0],a[1],a[2])||1;return[a[0]/d,a[1]/d,a[2]/d]})}
function frameOf(el){let M=[[1,0,0],[0,1,0],[0,0,1]];
 for(let e=el,i=0;e&&e!==document.body&&i<12;e=e.parentElement,i++){
  const R=rot3(getComputedStyle(e).transform);if(R)M=M.map(c=>[R[0][0]*c[0]+R[1][0]*c[1]+R[2][0]*c[2],R[0][1]*c[0]+R[1][1]*c[1]+R[2][1]*c[2],R[0][2]*c[0]+R[1][2]*c[1]+R[2][2]*c[2]]);
  if(e.matches('[data-tilt]'))break}
 return M}

/* the light (wlight.js does the same): the shared MouseLight, else the mouse eased, else top left of the window */
let mouse=null,lit=null,last=performance.now();
document.addEventListener('pointermove',e=>{if(e.pointerType==='touch')return;mouse={x:e.clientX,y:e.clientY}},{passive:true});

/* the art under the dome, for the lens: the relit picture if wlight.js made one, else the <img> */
const scratch=document.createElement('canvas'),sg=scratch.getContext('2d',{willReadFrequently:true});
function artPixels(host,A){
 const src=host.querySelector('canvas.wlo')||host.querySelector('img.icon');if(!src)return null;
 const w=src.tagName==='CANVAS'?src.width:src.naturalWidth;if(!w)return null;
 scratch.width=A;scratch.height=A;sg.imageSmoothingEnabled=false;sg.clearRect(0,0,A,A);
 try{sg.drawImage(src,0,0,A,A);return sg.getImageData(0,0,A,A).data}catch(e){return null}}
/* the colour of the socket hole (frame picture, middle of the art circle), shown where the lens moves the art away */
const holeCache=new Map();
function holeColour(card){
 const m=/url\(\s*["']?([^"')]+?)["']?\s*\)/.exec(card&&card.style.getPropertyValue('--card-frame')||'');if(!m)return[14,14,22];
 if(holeCache.has(m[1]))return holeCache.get(m[1])||[14,14,22];
 holeCache.set(m[1],null);const im=new Image();im.onload=()=>{const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const g=c.getContext('2d');g.drawImage(im,0,0);
  const LY=(GAME_DATA.assets||{}).cardFrameLayout||{},k=1;const x=Math.round((LY.artX||42)+(LY.artSize||120)/2)*k,y=Math.round((LY.artY||36)+(LY.artSize||120)/2);
  const d=g.getImageData(Math.min(im.width-1,x),Math.min(im.height-1,y),1,1).data;holeCache.set(m[1],[d[0],d[1],d[2]]);dirty()};im.src=m[1];
 return[14,14,22]}

/* ---------- drawing one dome ---------- */
function paint(V,L,ctx){
 const C=CFG,R=C.R,N=V.N,c=N/2,id=V.id,D=id.data,st=Math.max(2,C.steps|0);
 D.fill(0);
 const q=a=>Math.round(Math.max(0,Math.min(1,a))*st)/st;   // stepped alpha: a pixel look, no smooth gradients
 const tintC=C.tint==='rarity'?mix(ctx.rc,[255,255,255],.35):C.tint==='smoke'?[70,64,96]:[200,236,255];
 const tintHaze=C.tint==='rarity'?.9:1;
 const lightC=[255,255,255],rimLit=C.tint==='rarity'?mix(ctx.rc,[255,255,255],.55):[226,246,255],rimDark=C.tint==='smoke'?[10,8,20]:[18,22,48];
 const metal=ctx.metal;   // bezel tones [hi, mid, lo]
 const Ln=L,az=Math.hypot(L.x,L.y)>1e-4?{x:L.x/Math.hypot(L.x,L.y),y:L.y/Math.hypot(L.x,L.y)}:{x:-.7071,y:-.7071};
 const H=norm(Ln.x,Ln.y,Ln.z+1);
 const shin=70*C.tight,rl=Math.max(0,C.rimLight==null?1:C.rimLight)*C.gloss;   // rl: the rim light (outline facing the light, crescent glint, far-side bounce); 0 = none
 const low=Math.max(0,Math.min(1,1-Ln.z));   // 0 light overhead, 1 light on the horizon
 // cast shadow: the dome's footprint pushed away from the light
 const sh=Math.min(3,.6+low*3.2),shx=-az.x*sh,shy=-az.y*sh;
 // caustic: light through the dome gathers on the floor on the far side
 const cx_=c-az.x*R*.38*(.4+low),cy_=c-az.y*R*.38*(.4+low),cr=R*.26;
 const A=ctx.A,ao=(N-A)/2,art=C.lens>0&&ctx.art?ctx.art:null,hole=ctx.hole;
 const put=(i,rgb,a)=>{a=q(a);if(a<=0)return;const o=i*4,ab=D[o+3]/255,na=a+ab*(1-a);
  for(let k=0;k<3;k++)D[o+k]=Math.round((rgb[k]*a+D[o+k]*ab*(1-a))/na);D[o+3]=Math.round(na*255)};
 for(let y=0;y<N;y++)for(let x=0;x<N;x++){
  const i=y*N+x,dx=x+.5-c,dy=y+.5-c,d=Math.hypot(dx,dy),r=d/R;
  if(r>=1){   // outside: only the cast shadow
   if(C.shadow>0&&C.on){const ex=dx-shx,ey=dy-shy;if(Math.hypot(ex,ey)<R+.2){
    const a=ctx.ghost?Math.max(C.shadow,.3):C.shadow*(1-Math.max(0,(Math.hypot(ex,ey)-(R-1.4))/1.6)*.5);put(i,[8,4,16],a)}}
   continue}
  // the lens: the art seen through the dome, a little bigger in the middle (fisheye that meets the real art at the rim)
  if(art){const f=1-C.lens*Math.sqrt(Math.max(0,1-r*r)),sx=c+dx*f,sy=c+dy*f;   // where this pixel looks at
   const ax=Math.floor(x-ao),ay=Math.floor(y-ao),bx=Math.floor(sx-ao),by=Math.floor(sy-ao);
   const under=ax>=0&&ay>=0&&ax<A&&ay<A?art[(ay*A+ax)*4+3]:0;
   const seen=bx>=0&&by>=0&&bx<A&&by<A?(by*A+bx)*4:-1;
   if(seen>=0&&art[seen+3]>127){const o=i*4;D[o]=art[seen];D[o+1]=art[seen+1];D[o+2]=art[seen+2];D[o+3]=255}
   else if(under>127){const o=i*4;D[o]=hole[0];D[o+1]=hole[1];D[o+2]=hole[2];D[o+3]=255}}
  const nz=Math.sqrt(Math.max(0,1-r*r)),nx=dx/R,ny=dy/R,edge=1-nz;
  const ndl=nx*Ln.x+ny*Ln.y+nz*Ln.z;
  const dirL=d>1e-6?(dx*az.x+dy*az.y)/d:0;   // +1 on the side facing the light
  const ring=r>(R-1)/R,ring2=!ring&&r>(R-2)/R;
  // the plastic: clear in the middle, thicker at the edge, a touch darker on the side away from the light
  put(i,mix(tintC,rimDark,Math.max(0,-ndl)*.5),(C.haze+C.rim*Math.pow(edge,3))*tintHaze);
  // caustic on the floor
  if(C.caustic>0){const cd=Math.hypot(x+.5-cx_,y+.5-cy_)/cr;if(cd<1)put(i,mix(tintC,lightC,.6),C.caustic*(cd<.55?1:.55))}
  // bounce: a faint arc inside the rim on the far side (light that went through the plastic and reflects back)
  if(rl>0&&ring2&&dirL<-.6)put(i,mix(tintC,lightC,.5),(dirL<-.85?.5:.3)*rl*(.4+low*.6));
  // crescent streak inside the rim on the lit side: the bubble's signature glint
  if(rl>0&&ring2&&dirL>.42){const k=dirL>.78?1:dirL>.6?.75:.4;put(i,lightC,k*rl*(.75+low*.25))}
  // specular highlight: a hot core with one softer step around it
  const s=Math.pow(Math.max(0,nx*H.x+ny*H.y+nz*H.z),shin);
  if(s>.12)put(i,lightC,(s>.55?1:s>.28?.7:.3)*C.gloss);
  // the outline: the outermost pixel of the disc, bright facing the light, dim away from it
  if(ring){
   if(C.bezel&&metal){const t=(dirL+1)/2;const m=t>.72?metal[0]:t>.3?metal[1]:metal[2];put(i,m,1)}
   else{const t=dirL;if(t>.3)put(i,rimLit,(t>.7?.95:.75)*Math.min(1,rl));else if(t>-.35)put(i,mix(rimLit,rimDark,.35),.55*Math.min(1,rl));else put(i,rimDark,.6*C.outline)}}
  else if(ring2&&C.bezel&&metal)put(i,[8,6,14],.35);   // the seam's inner shadow line
 }
 // the seat: a dark pixel line where the dome meets the frame, so its edge reads on light metal too
 if(C.seat>0&&!ctx.ghost)for(let y=0;y<N;y++)for(let x=0;x<N;x++){const dx=x+.5-c,dy=y+.5-c,d=Math.hypot(dx,dy);
  if(d>=R&&d<R+1){const dirL=(dx*az.x+dy*az.y)/d;put(y*N+x,[10,8,22],C.seat*(dirL>.3?.55:1))}}
 V.g.putImageData(id,0,0);
}

/* ---------- finding sockets ---------- */
const views=[];
function cardInfo(card){
 const cs=getComputedStyle(card);const rc=hex(cs.getPropertyValue('--rc'))||[200,200,220];
 const metal=['--ma','--mb','--mc'].map(k=>hex(cs.getPropertyValue(k)));
 return{rc,metal:metal.every(Boolean)?metal:null}}
function adopt(host,kind){
 host.dataset.dome='1';
 if(kind==='ghost'){host.dataset.domeG='1';host.querySelectorAll('canvas.dome,canvas.domebase,canvas.domecup,canvas.wlo').forEach(c=>c.remove());
  const im=host.querySelector('img.icon');if(im)delete im.dataset.wl}   // wlight.js relights the copy's picture live (tilted with the capsule)
 const cv=document.createElement('canvas');cv.className='dome';cv.setAttribute('aria-hidden','true');
 cv.style.cssText='position:absolute;pointer-events:none;image-rendering:pixelated;z-index:3';
 if(getComputedStyle(host).position==='static')host.style.position='relative';
 host.appendChild(cv);
 const V={host,kind:kind==='ghost'?'card':kind,ghost:kind==='ghost',cv,g:cv.getContext('2d'),key:'',N:0,S:0,id:null};
 if(V.ghost){   // the drag copy: the socket (hole, its black ring and rim, cut from the card's frame picture) goes under the art
  const b=document.createElement('canvas');b.className='domebase';b.setAttribute('aria-hidden','true');
  b.style.cssText='position:absolute;pointer-events:none;image-rendering:pixelated;z-index:-1';host.prepend(b);V.base=b;V.bg=b.getContext('2d')}
 views.push(V);
}
const SEL={ghost:'.drag-ghost .ac-art:not([data-dome-g])',card:'.acard.framed .ac-art:not([data-dome])',empty:'html.pxui .aug.empty:not(.cracked) .ord:not([data-dome])'};
function size(V){
 let S,A;
 if(V.kind==='card'){const card=V.host.closest('.acard');S=(card?card.offsetHeight:96)/32;A=Math.round(V.host.offsetWidth/S)||20}
 else{A=26;S=V.host.offsetWidth/A;if(!(S>0))S=3}   // empty socket: the 26-pixel dashed circle
 const N=2*(Math.ceil(CFG.R)+4)+(A%2);
 if(N!==V.N||S!==V.S||A!==V.A){V.N=N;V.S=S;V.A=A;V.cv.width=N;V.cv.height=N;V.id=V.g.createImageData(N,N);
  const hw=V.host.offsetWidth,hh=V.host.offsetHeight;
  for(const c of [V.cv,V.base,V.cup].filter(Boolean)){c.width=N;c.height=N;c.style.width=N*S+'px';c.style.height=N*S+'px';c.style.left=(hw-N*S)/2+'px';c.style.top=(hh-N*S)/2+'px'}V.key='';V.baseKey='';V.cupKey=''}
}
/* The socket under the art for the drag copy: the frame picture's circle around the art (the dark hole with its black ring, out to the rim
   under the dome's edge), so a letter-only augment still has its dark background. Read from the frame picture once per rarity. */
const frameData=new Map();
function framePixels(url){if(frameData.has(url))return frameData.get(url);frameData.set(url,null);const im=new Image();
 im.onload=()=>{const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const g=c.getContext('2d');g.drawImage(im,0,0);frameData.set(url,{w:im.width,h:im.height,d:g.getImageData(0,0,im.width,im.height).data});dirty()};im.src=url;return null}
function paintBase(V,card){
 const m=/url\(\s*["']?([^"')]+?)["']?\s*\)/.exec(card&&card.style.getPropertyValue('--card-frame')||'');const F=m&&framePixels(m[1]);
 const key=(m&&m[1])+'|'+CFG.R+'|'+V.N+'|'+!!F;if(key===V.baseKey)return;V.baseKey=key;
 let hole=[14,14,22];   // the socket's own dark, read from the middle of the frame picture's art circle
 if(F){const LY=(GAME_DATA.assets||{}).cardFrameLayout||{},k=F.h/32,fx=Math.floor((LY.artX||42)+(LY.artSize||120)/2),fy=Math.floor((LY.artY||36)+(LY.artSize||120)/2),q=(fy*F.w+fx)*4;hole=[F.d[q],F.d[q+1],F.d[q+2]]}
 const N=V.N,c=N/2,R=CFG.R,id=V.bg.createImageData(N,N),D=id.data,line=[6,5,12];
 for(let y=0;y<N;y++)for(let x=0;x<N;x++){const d=Math.hypot(x+.5-c,y+.5-c);if(d>=R)continue;const o=(y*N+x)*4,col=d>=R-1?line:hole;
  D[o]=col[0];D[o+1]=col[1];D[o+2]=col[2];D[o+3]=255}
 V.bg.putImageData(id,0,0)}
/* The drag copy sways as you move it (a springy lean against the motion, with a little wobble when it stops), so the light slides over the
   dome and the picture even though the light follows the pointer. Only the lighting leans: the pixels stay flat. */
function sway(V,r,dt){
 const cx=r.left+r.width/2,cy=r.top+r.height/2,T=V.tilt||(V.tilt={a:0,b:0,va:0,vb:0,vx:0,vy:0,px:cx,py:cy});
 if(dt>0){const vx=(cx-T.px)/dt,vy=(cy-T.py)/dt,k=1-Math.exp(-dt*18);T.vx+=(vx-T.vx)*k;T.vy+=(vy-T.vy)*k}T.px=cx;T.py=cy;
 const MAX=CFG.swayMax==null?.55:CFG.swayMax,gain=(CFG.sway==null?1:CFG.sway)*.0011;
 const tb=Math.max(-MAX,Math.min(MAX,-T.vx*gain)),ta=Math.max(-MAX,Math.min(MAX,T.vy*gain));   // lean back against the motion
 const K=170,Dm=11;for(const[ang,vel,tgt]of[['a','va',ta],['b','vb',tb]]){T[vel]+=((tgt-T[ang])*K-T[vel]*Dm)*dt;T[ang]+=T[vel]*dt}
 const ca=Math.cos(T.a),sa=Math.sin(T.a),cb=Math.cos(T.b),sb=Math.sin(T.b);
 T.M=[[cb,0,-sb],[sb*sa,ca,cb*sa],[sb*ca,-sa,cb*ca]];   // the capsule's own axes, leaned: x, y, and its up
 return T.M}
const turn=(M,v)=>({x:M[0][0]*v.x+M[0][1]*v.y+M[0][2]*v.z,y:M[1][0]*v.x+M[1][1]*v.y+M[1][2]*v.z,z:M[2][0]*v.x+M[2][1]*v.y+M[2][2]*v.z});
function tiltFor(el){const h=el.closest&&el.closest('.drag-ghost .ac-art');if(!h)return null;const V=views.find(v=>v.host===h);return V&&V.tilt&&V.tilt.M||null}
/* The empty socket as a cup (David 12-12: "the empty space should look like it has depth where the other side of the capsule will fit";
   then: no pure black, one standard colour, and on every empty socket too). Drawn in the socket a capsule was lifted from while it is
   dragged (inside the frame's black ring) and in every empty socket (with its own one-pixel outline), lit by the same light: a curved
   inner wall (bright on the side away from the light, the near side in the rim's shadow), a one-pixel ledge where the capsule's lower half
   seats, and a shallow floor in the middle. Colours: rules.feel.augmentDome.cupColours, darkest to lightest, the same for every rarity. */
const hexes=a=>(a||[]).map(hex).filter(Boolean);
function paintCup(V,L){
 if(!V.cup){const b=document.createElement('canvas');b.className='domecup';b.setAttribute('aria-hidden','true');
  b.style.cssText='position:absolute;pointer-events:none;image-rendering:pixelated;z-index:0';V.host.prepend(b);V.cup=b;V.cg=b.getContext('2d');V.N=0;size(V);
  if(V.kind==='empty'){b.style.zIndex='-1';V.host.style.isolation='isolate';V.host.classList.add('cupped')}}   // behind the socket number
 const C=CFG,empty=V.kind==='empty',Rc=empty?(C.cupEmptyR||10.3):(C.cupR||10.5),RW=empty?(C.cupRim==null?1.8:C.cupRim):0,q=40,key=ver+'|'+Math.round(L.x*q)+','+Math.round(L.y*q)+','+Math.round(L.z*q);
 if(key===V.cupKey)return;V.cupKey=key;
 let ramp=hexes(C.cupColours);if(ramp.length<3)ramp=hexes(['#2a2140','#32284b','#3c3157','#483c66','#594c79','#706392','#9087ad']);
 const line=hex(C.cupOutline||'#15101c'),aa=C.cupAA!==false;
 const N=V.N,c=N/2,id=V.cg.createImageData(N,N),D=id.data,top=ramp.length-1,u=top/6;   // t below is on a 0..6 scale
 const az=Math.hypot(L.x,L.y)>1e-4?{x:L.x/Math.hypot(L.x,L.y),y:L.y/Math.hypot(L.x,L.y)}:{x:-.7071,y:-.7071};
 const Rl=Math.round(Rc*.62*2)/2,Rw=Rc+1.6,Rf=Rl*3;   // ledge radius; the wall and floor curves
 const deep=empty?1.5:1,reach=Math.max(1.5,Math.min(Rc*.8,((1-Math.max(0,L.z))*Rc*1.1+1)*deep));   // how far the rim's shadow falls into the cup
 const freach=Math.max(.6,Math.min(Rl*.6,(1-Math.max(0,L.z))*Rl*.7+.6));    // and the ledge's onto the floor
 for(let y=0;y<N;y++)for(let x=0;x<N;x++){const dx=x+.5-c,dy=y+.5-c,d=Math.hypot(dx,dy),o=(y*N+x)*4;
  if(d>=Rc){if(!empty||d>=Rc+RW+1)continue;let col=line;
   if(d<Rc+RW){   // the empty socket's own raised rim (a card's frame gives its socket one): rounded, lit on the side facing the light
    const sp=((d-Rc)/RW)*2-1,rx=dx/d,ry=dy/d,n=norm(rx*sp*.9,ry*sp*.9,Math.sqrt(Math.max(.05,1-(sp*.9)**2))),dl=n.x*L.x+n.y*L.y+n.z*L.z;
    col=ramp[Math.max(0,Math.min(top,Math.round((2.4+dl*6)*u)))];
    if(aa&&Rc+RW-d<.35)col=[(col[0]+line[0])>>1,(col[1]+line[1])>>1,(col[2]+line[2])>>1]}   // soften the stair corners so the rim reads round
   D[o]=col[0];D[o+1]=col[1];D[o+2]=col[2];D[o+3]=aa&&d>=Rc+RW+.65?128:255;continue}
  const dirL=d>1e-6?(dx*az.x+dy*az.y)/d:0;let t;
  if(d>=Rl+.5){   // the wall
   const nz=Math.sqrt(Math.max(0,1-(d/Rw)**2)),n=norm(-dx/Rw,-dy/Rw,nz),dl=n.x*L.x+n.y*L.y+n.z*L.z;
   t=1.2+dl*5;if(Math.hypot(dx+az.x*reach,dy+az.y*reach)>=Rc-.3)t-=1.7;   // in the rim's shadow
   if(d>=Rc-1)t+=empty?(dirL<-.35?-.4:-2.2):(dirL<-.35?1:dirL>.35?-.6:0);   // the lip: catches light on the far side (empty sockets: a dark crease under their rim)
  }else if(d>=Rl-.5){   // the ledge: a step down, its face lit on the side away from the light
   t=dirL<-.25?6:dirL>.25?.4:2.6;
  }else{   // the floor: shallow, in the ledge's shadow on the light's side
   const nz=Math.sqrt(Math.max(0,1-(d/Rf)**2)),n=norm(-dx/Rf,-dy/Rf,nz),dl=n.x*L.x+n.y*L.y+n.z*L.z;
   t=1.5+dl*2.6;if(Math.hypot(dx+az.x*freach,dy+az.y*freach)>=Rl-.4)t-=1.3}
  const col=ramp[Math.max(0,Math.min(top,Math.round(t*u)))];
  D[o]=col[0];D[o+1]=col[1];D[o+2]=col[2];D[o+3]=255}
 V.cg.putImageData(id,0,0)}
function frame(now){
 requestAnimationFrame(frame);
 const dt=Math.min(.1,(now-last)/1000);last=now;
 for(const kind in SEL)for(const h of document.querySelectorAll(SEL[kind]))adopt(h,kind);
 for(let i=views.length-1;i>=0;i--)if(!views[i].host.isConnected)views.splice(i,1);
 const ML=window.MouseLight,p=ML&&ML.step(now);
 if(p)lit={x:p.x,y:p.y};else{const t=mouse||{x:-innerWidth*.4,y:-innerHeight*.6},k=1-Math.exp(-dt*12);if(!lit)lit={...t};else{lit.x+=(t.x-lit.x)*k;lit.y+=(t.y-lit.y)*k}}
 const VH=innerHeight,VW=innerWidth;
 for(const V of views){
  const card=V.host.closest('.acard'),shopOffer=!!(card&&card.classList.contains('offer'));
  const show=CFG.on&&(V.kind!=='empty'||CFG.empty)&&(V.ghost||!shopOffer||CFG.shop);
  if(V.base&&V.base.hidden!==!show)V.base.hidden=!show;
  if(V.cv.hidden!==!show)V.cv.hidden=!show;
  const cupHere=CFG.on&&CFG.cups!==false&&V.kind==='empty';
  if(V.cup&&V.cup.hidden!==!cupHere&&V.kind==='empty'){V.cup.hidden=!cupHere;V.host.classList.toggle('cupped',cupHere)}
  if(!show&&!cupHere)continue;
  const r=V.host.getBoundingClientRect();if(!r.width||r.bottom<-50||r.top>VH+50||r.right<-50||r.left>VW+50)continue;
  size(V);
  const off=CFG.lightOffset||[0,0],cx=r.left+r.width/2,cy=r.top+r.height/2;
  const Ls=norm(lit.x+off[0]-cx,lit.y+off[1]-cy,CFG.lightHeight);
  const near=Math.hypot(lit.x-cx,lit.y-cy)<260;
  const M=near?frameOf(V.host):[[1,0,0],[0,1,0],[0,0,1]];
  let L={x:M[0][0]*Ls.x+M[0][1]*Ls.y+M[0][2]*Ls.z,y:M[1][0]*Ls.x+M[1][1]*Ls.y+M[1][2]*Ls.z,z:M[2][0]*Ls.x+M[2][1]*Ls.y+M[2][2]*Ls.z};
  if(V.ghost){const n=turn(sway(V,r,dt),L),d=Math.hypot(n.x,n.y,n.z)||1;L={x:n.x/d,y:n.y/d,z:n.z/d}}
  if(cupHere||CFG.cups!==false&&!V.ghost&&card&&card.classList.contains('drag-src')&&document.querySelector('.drag-ghost.capsule'))paintCup(V,L);
  if(!show)continue;
  const qk=40,key=ver+'|'+Math.round(L.x*qk)+','+Math.round(L.y*qk)+','+Math.round(L.z*qk)+(CFG.lens>0?'|'+(V.host.querySelector('canvas.wlo')||{})._domeT:'');
  if(key===V.key&&!(CFG.lens>0&&near))continue;V.key=key;
  const ci=card?cardInfo(card):{rc:[150,150,170],metal:null};
  const ctx={rc:ci.rc,metal:ci.metal,A:V.A,art:null,hole:[14,14,22],ghost:V.ghost};
  if(CFG.lens>0&&V.kind==='card'){ctx.art=artPixels(V.host,V.A);ctx.hole=holeColour(card)}
  paint(V,L,ctx);
  if(V.base)paintBase(V,card);
 }
}
requestAnimationFrame(frame);
window.DomeFX={CFG,dirty,views,tiltFor};   // dirty(): redraw every dome after changing DomeCfg
})();
