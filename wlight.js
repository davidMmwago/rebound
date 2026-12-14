'use strict';
/* Rebound: the weapon pictures on the title screen's weapon cards, lit by the same mouse light as the balls (David, 5 Dec 2026).
   The pixel art has its light painted in from the top left, so when a weapon turns on hover (Hammer down, Spear up, Bow, Sword, Daggers)
   it looked like a flat sticker. Light is laid over the painting here; every painted pixel stays as drawn (David, 16:40: repainting the
   tones wiped out the texture and looked odd where parts meet). Each picture is a canvas redrawn whenever the light or its rotation changes:
   - the weapon's shape is worked out once from its outline: how far each pixel is from the outline (rounded off over `bevel` art pixels)
     gives a smooth bulge for the whole weapon, so the band, socket and guard get no seams of their own, and from it which way each pixel faces;
   - the light hangs lightHeight CSS px above the page, lightOffset CSS px from the mouse (up and to the left, so with the pointer on a
     weapon it is lit from the top left, as painted), the same spot as the arena's light (ui.js MouseLight). It is turned into the weapon's own frame using how far
     the weapon is rotated right now, so as the weapon turns the light stays where it is;
   - each pixel moves up or down its own colour ramp (steel, wood, gold, brass, bowstring: `ramps`, darkest to lightest) by as many steps as
     it is lit more or less than the painting already shows (painted light: `paintedLight`, top left). So the texture keeps its pattern (a
     grain stripe one tone darker than its neighbour stays one tone darker), the colours stay the art's own, and with the light where the
     painter put it nothing changes. Up to `maxSteps` steps; `contrast` is how fast the steps come. Metal also gets `shine` extra steps where
     a rounded edge faces the light head on. A colour in no ramp is mixed toward white or a deep purple instead;
   - a hard pixel shadow is cast on the card away from the light (shadow.offset CSS px at most).
   Augment pictures (David, 19:15: "incorporate the augments into the lighting system the same way you did with the weapons") get the same
   treatment wherever they show (shop offers, your sockets, the bag, the sell bin), with two differences:
   - each augment has its own palette, so its colour ramps are worked out from the picture itself: colours that touch in the picture and are
     close in hue (or are both greys) form one ramp, darkest to lightest, with one extra tone made at each end (rules.feel.augmentRelight);
   - on a card the relit picture is a canvas laid over the <img> (in the bag the <img> itself shows it), so copies of a card (the drag
     ghost) keep the picture, and a card's 3D hover tilt counts: a card tipped toward the light gets brighter edges facing it, tipped away darker.
   The augment card frames (David, 19:44: "I meant the augment frames") are relit the same way, as a canvas over the frame picture: at the
   card's real length (the middle of the picture stretches with the card), metal only (not the text plate or socket), edges rounded plus a
   gentle bar-like curve along the card (dome), and the light is a point there, so it falls differently along a long card. A highlight sits
   right under the pointer (David, 20:00: over the shaded middle band "the shadow should go away and there should be a highlight"): it lifts
   each tone part of the way up its ramp, dark ones the most, so under the pointer the band turns bright, fading out in rings.
   Settings: rules.feel.weaponHover.relight (weapons), rules.feel.augmentRelight (augment pictures) and its .frames (card frames) in game-data.json. enabled: false shows the
   plain pictures. Nothing here touches the fight. */
(function(){
const CFG=Object.assign({enabled:true,lightHeight:70,lightOffset:[-50,-70],bevel:3,relief:3,paintedLight:[-1,-1,1.4],contrast:2,maxSteps:2,shine:1,shadeTint:[30,22,56],ramps:[['2b3040','4a5264','6f7a8e','b9c2d0','f2f5fa','ffffff'],['3b2016','5e3423 623e22','8a5a32 9a5b3a','c58b55','e6b37c'],['8a5410','c4861c','ffd23f','fff1a8'],['43260a','6e4210','9c6219','cf922c','efb94a','ffe08a','fff8dc'],['a89c88','f6f0e4','ffffff']],shadow:{offset:4,opacity:.4}},((window.GAME_DATA.rules||{}).feel||{}).weaponHover&&GAME_DATA.rules.feel.weaponHover.relight||{});
const ACFG=Object.assign({enabled:true,lightHeight:70,lightOffset:[-30,-45],bevel:2,relief:3,paintedLight:[-1,-1,1.4],contrast:2,maxSteps:2,shine:1,shadeTint:[30,22,56],
 hueJoin:35,greySat:.18,sameStep:.035,lighter:.4,darker:.4,shadow:{offset:1,opacity:.35}},((window.GAME_DATA.rules||{}).feel||{}).augmentRelight||{});
const FCFG=Object.assign({enabled:true,lightHeight:70,lightOffset:[-30,-45],bevel:2,relief:3,dome:.25,darkBelow:.16,metal:true,contrast:2,maxSteps:2,shine:1,highlight:{height:50,power:20,strength:.85}},ACFG.frames||{});
const BCFG=Object.assign({enabled:true,lightHeight:70,lightOffset:[-30,-45],bevel:2,relief:3,dome:.5,darkBelow:.16,metal:true,contrast:2,maxSteps:2,shine:1,highlight:{height:50,power:20,strength:.85}},ACFG.buttons||{});
/* Iridescent frames (David 12-12 night, Mythic): silver metal under a soft rainbow film (only the film's colour is added, tint = how much), like a holo
   card. Its colour bands run across the card and slide as the light moves over it or the card tilts; rounded edges catch a different colour.
   Settings: rules.feel.augmentRelight.frames.iridescent (rarityClass: the card class it applies to; steps: colours around the rainbow). */
const IRC=Object.assign({enabled:true,rarityClass:'c6',steps:0,bands:.45,slant:.25,edge:.1,light:.6,highlight:0,saturation:.6,darkest:.3,lightest:.75,tint:.3},FCFG.iridescent||{});   // steps 0: a smooth rainbow
const HOLO=new Map();
function holo(t,lum){t=Math.round(t*256)/256%1;const k=t*256*64+(lum*63|0);let c=HOLO.get(k);if(c)return c;
 const h=t*6,S=IRC.saturation,L=IRC.darkest+(IRC.lightest-IRC.darkest)*lum,C=(1-Math.abs(2*L-1))*S,X=C*(1-Math.abs(h%2-1)),m=L-C/2;
 const [r,g,b]=h<1?[C,X,0]:h<2?[X,C,0]:h<3?[0,C,X]:h<4?[0,X,C]:h<5?[X,0,C]:[C,0,X];
 c=[Math.round((r+m)*255),Math.round((g+m)*255),Math.round((b+m)*255)];HOLO.set(k,c);return c}
for(const k of ['paintedLight','shadeTint','hueJoin','greySat','sameStep','lighter','darker']){if(FCFG[k]==null)FCFG[k]=ACFG[k];if(BCFG[k]==null)BCFG[k]=ACFG[k]}   // frames and buttons share the augments' ramp settings
if(!CFG.enabled&&!ACFG.enabled&&!FCFG.enabled&&!BCFG.enabled)return;
const BL=(GAME_DATA.theme||{}).ballLook||{};
/* The colour ramps, darkest to lightest ("a b" = two colours on one step; a pixel moved onto that step takes the first).
   The weapon art's metal colours get the glint. The outline (120d1a) is never lit. */
const RAMP=(CFG.ramps||[]).map(r=>r.map(st=>String(st).trim().split(/\s+/))),RAMPOF=new Map();
RAMP.forEach((r,ri)=>r.forEach((st,lv)=>st.forEach(hx=>RAMPOF.set(hx.toLowerCase(),[ri,lv]))));
const RGB=RAMP.map(r=>r.map(st=>{const v=parseInt(st[0],16);return[v>>16&255,v>>8&255,v&255]}));
const METAL=new Set(['2b3040','4a5264','6f7a8e','b9c2d0','f2f5fa','ffffff','8a5410','c4861c','ffd23f','fff1a8','6e4210','9c6219','cf922c','efb94a','ffe08a','fff8dc']),OUTLINE=new Set(['120d1a','120c18']);   // weapon and augment outlines
function norm(x,y,z){const d=Math.hypot(x,y,z)||1;return{x:x/d,y:y/d,z:z/d}}
const hex=(r,g,b)=>((1<<24)|(r<<16)|(g<<8)|b).toString(16).slice(1);

/* An augment's own colour ramps. Colours that touch somewhere in the picture join one ramp when they are close in hue (within hueJoin
   degrees, both coloured) or both greys (saturation under greySat); a ramp runs darkest to lightest, colours within sameStep brightness share
   a step (the commonest stands for it), and one tone is made past each end (toward white by `lighter`, toward shadeTint by `darker`).
   Greys and golds are treated as metal (they get the glint). Fills rid/lvl/metal; returns the ramps as [r,g,b] lists. */
function autoRamps(w,h,rgba,lit,metal,rid,lvl,C){
 const info=new Map(),idx=new Int32Array(w*h).fill(-1),list=[];
 for(let p=0;p<w*h;p++){if(!lit[p])continue;const o=p*4,hx=hex(rgba[o],rgba[o+1],rgba[o+2]);let c=info.get(hx);
  if(!c){const r=rgba[o]/255,g=rgba[o+1]/255,b=rgba[o+2]/255,mx=Math.max(r,g,b),mn=Math.min(r,g,b),dl=mx-mn;
   let hu=0;if(dl>0)hu=mx===r?((g-b)/dl+6)%6:mx===g?(b-r)/dl+2:(r-g)/dl+4;
   c={i:list.length,rgb:[rgba[o],rgba[o+1],rgba[o+2]],n:0,Y:.299*r+.587*g+.114*b,h:hu*60,s:mx?dl/mx:0};info.set(hx,c);list.push(c)}
  c.n++;idx[p]=c.i}
 const par=list.map((_,i)=>i),find=i=>{while(par[i]!==i)i=par[i]=par[par[i]];return i};
 const near=(a,b)=>{const ga=a.s<C.greySat,gb=b.s<C.greySat;if(ga||gb)return ga&&gb;const d=Math.abs(a.h-b.h);return Math.min(d,360-d)<=C.hueJoin};
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const a=idx[y*w+x];if(a<0)continue;
  for(const q of [x+1<w?y*w+x+1:-1,y+1<h?(y+1)*w+x:-1]){const b=q<0?-1:idx[q];if(b<0||b===a)continue;if(near(list[a],list[b]))par[find(a)]=find(b)}}
 const fam=new Map();for(const c of list){const r=find(c.i);if(!fam.has(r))fam.set(r,[]);fam.get(r).push(c)}
 const ramps=[],at=new Map(),T=C.shadeTint||[30,22,56],mix=(c,t,f)=>c.map((v,j)=>Math.round(v+(t[j]-v)*f));
 for(const cs of fam.values()){cs.sort((a,b)=>a.Y-b.Y);const steps=[];
  for(const c of cs){const st=steps[steps.length-1];if(st&&c.Y-st.Y<C.sameStep){st.cs.push(c);if(c.n>st.top.n)st.top=c}else steps.push({Y:c.Y,cs:[c],top:c})}
  const r=steps.map(st=>st.top.rgb),ri=ramps.length,lo=mix(r[0],T,C.darker),hi=mix(r[r.length-1],[255,255,255],C.lighter);
  ramps.push([lo,...r,hi]);
  const isMetal=cs.every(c=>c.s<C.greySat)||cs.some(c=>c.s>.45&&c.h>=36&&c.h<=56);
  steps.forEach((st,lv)=>st.cs.forEach(c=>at.set(c.i,[ri,lv+1,isMetal])))}
 for(let p=0;p<w*h;p++){const a=idx[p];if(a<0)continue;const v=at.get(a);rid[p]=v[0];lvl[p]=v[1];if(v[2])metal[p]=1}
 return ramps;
}
/* Pixel art is saved scaled up: the size of one art pixel (the first of `sizes` that every block of the picture agrees with). */
function artScale(d,W,H,sizes){for(const s of sizes){if(W%s||H%s)continue;let ok=true;
  for(let y=0;y<H&&ok;y++)for(let x=0;x<W;x++){const i=(y*W+x)*4,j=((y-y%s)*W+(x-x%s))*4;if(d[i]!==d[j]||d[i+1]!==d[j+1]||d[i+2]!==d[j+2]||d[i+3]!==d[j+3]){ok=false;break}}
  if(ok)return s}
 return 1}
/* Which way each lit pixel faces: a smooth bulge from its distance to the nearest unlit pixel (rounded off over `bevel` art pixels, softened
   once, tilted by `relief`). dome (card frames): the whole pill also curves like a bar, its top facing up and its bottom down. */
function shape(w,h,lit,C,dome){
 const n=w*h,R=Math.ceil(C.bevel)+1,isL=(X,Y)=>X>=0&&Y>=0&&X<w&&Y<h&&lit[Y*w+X]===1,hgt=new Float32Array(n);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x;if(!lit[p])continue;let best=R;
  for(let dy=-R;dy<=R;dy++)for(let dx=-R;dx<=R;dx++){const dd=Math.hypot(dx,dy);if(dd<best&&!isL(x+dx,y+dy))best=dd}
  const t=Math.min(1,best/C.bevel);hgt[p]=Math.sqrt(1-(1-t)*(1-t))}
 const soft=new Float32Array(n),at=(X,Y)=>isL(X,Y)?soft[Y*w+X]:0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x;if(!lit[p])continue;let s=0,c2=0;
  for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){const X=x+i,Y=y+j;s+=isL(X,Y)?hgt[Y*w+X]:0;c2++}soft[p]=(s/c2+hgt[p])/2}
 const nx=new Float32Array(n),ny=new Float32Array(n),nz=new Float32Array(n).fill(1);
 let x0=w,x1=-1,y0=h,y1=-1;if(dome)for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(lit[y*w+x]){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y}
 const rr=dome?Math.max(1,(y1-y0+1)/2+1):h/2,cyd=dome?y0+(y1-y0+1)/2:h/2,xa=dome?x0+rr-1:rr,xb=dome?x1+1-rr+1:w-rr;   // the dome spans the metal (plus its outline)
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x;if(!lit[p])continue;
  let gx=(at(x+1,y)-at(x-1,y))/2*C.relief,gy=(at(x,y+1)-at(x,y-1))/2*C.relief;
  if(dome){const dx=x+.5-Math.max(xa,Math.min(xb,x+.5)),dy=y+.5-cyd,q=Math.sqrt(Math.max(rr*rr*.09,rr*rr-dx*dx-dy*dy));gx-=dome*dx/q;gy-=dome*dy/q}
  const N=norm(-gx,-gy,1);nx[p]=N.x;ny[p]=N.y;nz[p]=N.z}
 // how much more lit than a flat face each pixel already is in the painting (light painted in from paintedLight); the relight only adds the difference
 const L0=norm(...(C.paintedLight||[-1,-1,1.4])),base=new Float32Array(n);
 for(let p=0;p<n;p++)if(lit[p])base[p]=nx[p]*L0.x+ny[p]*L0.y+nz[p]*L0.z-L0.z;
 return{nx,ny,nz,base}}
/* One picture, worked out once: its art pixels, which are lit (not the outline), which are metal, and which way each faces. */
const PREP=new Map();
function prep(img,kind){
 const C=kind==='aug'?ACFG:CFG,key=kind+' '+(img.dataset.wlSrc||img.currentSrc||img.src);if(PREP.has(key))return PREP.get(key);
 const W=img.naturalWidth,H=img.naturalHeight;if(!W||!H)return null;
 const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(img,0,0);
 let d;try{d=g.getImageData(0,0,W,H).data}catch(e){PREP.set(key,false);return false}   // a picture the page may not read: leave it as it is
 // the art is saved scaled up (3x): find the size of one art pixel
 const k=artScale(d,W,H,[4,3,2]);
 const w=W/k,h=H/k,n=w*h,rgba=new Uint8ClampedArray(n*4),lit=new Uint8Array(n),metal=new Uint8Array(n),rid=new Int16Array(n).fill(-1),lvl=new Uint8Array(n);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*k*W+x*k)*4,p=y*w+x,o=p*4;rgba[o]=d[i];rgba[o+1]=d[i+1];rgba[o+2]=d[i+2];rgba[o+3]=d[i+3];
  if(d[i+3]>200){const hx=hex(d[i],d[i+1],d[i+2]);if(!OUTLINE.has(hx)){lit[p]=1;if(kind!=='aug'){if(METAL.has(hx))metal[p]=1;const rl=RAMPOF.get(hx);if(rl){rid[p]=rl[0];lvl[p]=rl[1]}}}}}
 let ramps=RGB;if(kind==='aug')ramps=autoRamps(w,h,rgba,lit,metal,rid,lvl,C);
 const {nx,ny,nz,base}=shape(w,h,lit,C,0);
 const P={w,h,W,H,k,rgba,lit,metal,rid,lvl,nx,ny,nz,base,ramps,C};PREP.set(key,P);return P;
}
/* The augment card frames (assets.images.cardFrames). Each is one picture whose middle stretches with the card (cards.css: border-image,
   ends measured by assets.cardFrameLayout), so it is relit at the card's real length: the left end, the middle column repeated, the right end.
   Lit: the metal (not the outline, the dark text plate or the socket, all darker than darkBelow). The shape: edges rounded off as for the
   pictures, plus the gentle curve of a bar along the card (dome). */
const FIMG=new Map();
function frameArt(src){if(FIMG.has(src))return FIMG.get(src);FIMG.set(src,null);   // null: still loading; false: cannot be used
 const im=new Image();
 im.onload=()=>{const W=im.naturalWidth,H=im.naturalHeight;if(!W||!H){FIMG.set(src,false);return}
  const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(im,0,0);
  let d;try{d=g.getImageData(0,0,W,H).data}catch(e){FIMG.set(src,false);return}
  const k=artScale(d,W,H,[8,6,4,3,2]),w=W/k,h=H/k,rgba=new Uint8ClampedArray(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*k*W+x*k)*4,o=(y*w+x)*4;rgba[o]=d[i];rgba[o+1]=d[i+1];rgba[o+2]=d[i+2];rgba[o+3]=d[i+3]}
  FIMG.set(src,{src,w,h,k,H,rgba})};
 im.onerror=()=>FIMG.set(src,false);im.src=src;return null}
function prepFrame(F,M,lc,rc,C){const key=(C===BCFG?'button ':'frame ')+F.src+' '+M+' '+lc+' '+rc;if(PREP.has(key))return PREP.get(key);
 F={src:F.src,w:F.w,h:F.h,rgba:F.rgba,lc,rc};const h=F.h,w=lc+M+rc,n=w*h,rgba=new Uint8ClampedArray(n*4),lit=new Uint8Array(n),metal=new Uint8Array(n),rid=new Int16Array(n).fill(-1),lvl=new Uint8Array(n);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const sx=x<F.lc?x:x<F.lc+M?F.lc:x-F.lc-M+F.w-F.rc,i=(y*F.w+sx)*4,o=(y*w+x)*4,A=F.rgba;
  rgba[o]=A[i];rgba[o+1]=A[i+1];rgba[o+2]=A[i+2];rgba[o+3]=A[i+3];
  if(A[i+3]>200&&(.299*A[i]+.587*A[i+1]+.114*A[i+2])/255>=C.darkBelow){lit[y*w+x]=1;if(C.metal!==false)metal[y*w+x]=1}}
 const ramps=autoRamps(w,h,rgba,lit,metal,rid,lvl,C),{nx,ny,nz,base}=shape(w,h,lit,C,C.dome||0);
 const P={w,h,W:w,H:h,k:1,rgba,lit,metal,rid,lvl,nx,ny,nz,base,ramps,C};PREP.set(key,P);return P}
/* Redraws one picture for a light (already turned into the picture's own frame): every pixel moved along its colour ramp by how much more
   or less lit it is than the painting shows, so the texture's pattern stays. */
function paint(V,L,Lz){   // Lz: the light's height on the page itself (a picture on a tilted card sees L.z differ from it)
 const P=V.P,C=P.C,o=V.id.data,{w,h,rgba,lit,metal,rid,lvl,nx,ny,nz,base,ramps}=P,n=w*h,T=C.shadeTint||[30,22,56];
 const G=C.contrast||2,M=Math.max(0,C.maxSteps|0),SH=C.shine|0,gl=V.gl&&V.gl.length===n?V.gl:(V.gl=new Uint8Array(n));
 const IR=V.card&&IRC.enabled&&L.pt&&V.card.classList.contains(IRC.rarityClass)?IRC:null,IS=IR&&IR.steps>0?Math.max(2,IR.steps|0):0,   // Mythic: iridescent
  iph=IR?(L.D.x*.8+L.D.y*.5)/(w*L.S)*IR.light:0,ikx=IR?IR.bands/w:0,iky=IR?IR.slant/h:0;   // iph: from the light on the page (L.D), not the tilted one, so no jump when the pointer comes near
 // a card frame is long, so its light is a point (L.pt): each pixel sees it from its own spot, L.P in the frame's own axes, L.D on the page,
 // both from the card's centre in CSS px; L.S = CSS px per art pixel. A small picture uses one direction for all its pixels.
 // L.Q (frames): the highlight, a light right above the pointer itself (height highlight.height): how strongly each pixel reflects it
 // toward the eye (straight above the page) is hf[p], 0 to 1, so it is brightest under the pointer and fades in rings around it.
 let lx,ly,lz,lp,hf=null;
 if(L.pt){if(!V.lx||V.lx.length!==n){V.lx=new Float32Array(n);V.ly=new Float32Array(n);V.lz=new Float32Array(n);V.lp=new Float32Array(n);V.hf=new Float32Array(n)}
  lx=V.lx;ly=V.ly;lz=V.lz;lp=V.lp;const S=L.S,Q=L.Q,HP=L.Q?L.Q.pw:0;if(Q)hf=V.hf;
  for(let y=0,p=0;y<h;y++){const Y=(y+.5-h/2)*S;for(let x=0;x<w;x++,p++){if(!lit[p])continue;const X=(x+.5-w/2)*S;
   let a=L.P.x-X,b=L.P.y-Y,c=L.P.z,d=1/(Math.sqrt(a*a+b*b+c*c)||1);lx[p]=a*d;ly[p]=b*d;lz[p]=c*d;
   a=L.D.x-X;b=L.D.y-Y;c=L.D.z;lp[p]=c/(Math.sqrt(a*a+b*b+c*c)||1);
   if(Q){a=Q.x-X;b=Q.y-Y;c=Q.z;if(a*a+b*b>Q.far){hf[p]=0;continue}d=1/(Math.sqrt(a*a+b*b+c*c)||1);a*=d;b*=d;c=c*d+1;   // half way between the pointer light and the eye
    const ux=nx[p]*.35,uy=ny[p]*.35,uz=nz[p],hd=(ux*a+uy*b+uz*c)/Math.sqrt((a*a+b*b+c*c)*(ux*ux+uy*uy+uz*uz));   // the shape only nudges it, so it stays under the pointer on the round ends too
    hf[p]=hd>0?Math.pow(hd,HP)*Q.k:0}}}}
 const Hd=L.pt?null:norm(L.x,L.y,L.z+1);
 // the glint: rounded metal edges facing the light head on, kept only where it touches more glint (no lone sparkling pixels)
 for(let p=0;p<n;p++){gl[p]=0;if(!SH||!metal[p])continue;const tilt=Math.min(1,(1-nz[p])/.06);if(tilt<.5)continue;   // a flat face under a light right above it would glint all over
  let hd;if(Hd)hd=nx[p]*Hd.x+ny[p]*Hd.y+nz[p]*Hd.z;else{const z1=lz[p]+1;hd=(nx[p]*lx[p]+ny[p]*ly[p]+nz[p]*z1)/Math.sqrt(lx[p]*lx[p]+ly[p]*ly[p]+z1*z1)}
  if(Math.pow(Math.max(0,hd),24)*tilt>.6)gl[p]=1}
 for(let p=0;p<n;p++){const i=p*4;let r=rgba[i],g=rgba[i+1],b=rgba[i+2];
  if(lit[p]){
   const dot=L.pt?nx[p]*lx[p]+ny[p]*ly[p]+nz[p]*lz[p]-lp[p]:nx[p]*L.x+ny[p]*L.y+nz[p]*L.z-Lz;
   let s=Math.round(Math.max(-M,Math.min(M,(dot-base[p])*G)));   // steps lighter (+) or darker (-) than painted; 0 when the light matches the painted one
   if(gl[p]){const x=p%w,y=(p-x)/w;let nb=0;
    for(let j=-1;j<=1;j++)for(let i2=-1;i2<=1;i2++){if(!i2&&!j)continue;const X=x+i2,Y=y+j;if(X>=0&&Y>=0&&X<w&&Y<h&&gl[Y*w+X])nb++}
    if(nb>=2)s+=SH}
   const hl=hf?hf[p]:0;   // the highlight lifts every tone part of the way to the top of its ramp: dark tones (the shaded middle band) the most
   if(s||hl>.02){const ri=rid[p];
    if(ri>=0){const R=ramps[ri],top=R.length-1;let lv=Math.max(0,Math.min(top,lvl[p]+s));if(hl>.02)lv=Math.max(lv,Math.min(top,Math.round(lv+(top-lv)*hl)));
     if(lv!==lvl[p]){r=R[lv][0];g=R[lv][1];b=R[lv][2]}}
    else{const v=s+hl*4;if(v>0){const f=Math.min(1,.3*v);r+=(255-r)*f;g+=(255-g)*f;b+=(255-b)*f}
     else if(v<0){const f=Math.min(1,-.3*v);r+=(T[0]-r)*f;g+=(T[1]-g)*f;b+=(T[2]-b)*f}}}
   if(IR){const x=p%w,y=(p-x)/w;let t=iph+x*ikx+y*iky+(nx[p]+ny[p]*.6)*IR.edge+(hf?hf[p]*IR.highlight:0);t-=Math.floor(t);if(IS)t=Math.floor(t*IS)/IS;   // the hue: along the card, the light, the edges
    const lm=Math.min(1,(.299*r+.587*g+.114*b)/235),c=holo(t,lm),c0=.299*c[0]+.587*c[1]+.114*c[2],k=IR.tint*(.55+.45*lm);   // a film over the silver:
    r=Math.max(0,Math.min(255,Math.round(r+(c[0]-c0)*k)));g=Math.max(0,Math.min(255,Math.round(g+(c[1]-c0)*k)));b=Math.max(0,Math.min(255,Math.round(b+(c[2]-c0)*k)))}}   // only the rainbow's colour is added, the metal keeps its brightness
  o[i]=r;o[i+1]=g;o[i+2]=b;o[i+3]=rgba[i+3]}
 if(V.last){let same=true;for(let i=0;i<o.length;i++)if(o[i]!==V.last[i]){same=false;break}if(same)return}   // whole steps: most light moves change no pixel, so nothing to redraw
 else V.last=new Uint8ClampedArray(o.length);
 V.last.set(o);V.g.putImageData(V.id,0,0);
 if(V.kind==='frame'){   // drawn at the card's size the way the border-image does it: both ends at their own size, the middle stretched
  V.og.clearRect(0,0,V.out.width,V.out.height);V.og.drawImage(V.c,0,0);return}   // the canvas is at art size; CSS scales it up, pixelated (its middle stretches by under one pixel)
 if(V.out){if(V.up){V.ug.drawImage(V.c,0,0,V.up.width,V.up.height);V.out.src=V.up.toDataURL()}else V.out.src=V.c.toDataURL()}   // an augment: its <img> shows the relit picture
}
/* How the picture is turned on screen right now: every transform from the picture up to its card, mid-animation included, 3D tilts too.
   Returns the picture's own axes in page terms (three unit column vectors); scale and perspective are left out. */
function rot3(t){if(!t||t==='none')return null;let m=/matrix3d\(([^)]+)\)/.exec(t),c;
 if(m){const v=m[1].split(',').map(Number);c=[[v[0],v[1],v[2]],[v[4],v[5],v[6]],[v[8],v[9],v[10]]]}
 else{m=/matrix\(([^)]+)\)/.exec(t);if(!m)return null;const v=m[1].split(',').map(Number);c=[[v[0],v[1],0],[v[2],v[3],0],[0,0,1]]}
 return c.map(a=>{const d=Math.hypot(a[0],a[1],a[2])||1;return[a[0]/d,a[1]/d,a[2]/d]})}
function frameOf(el,stop){let M=[[1,0,0],[0,1,0],[0,0,1]];
 for(let e=el,i=0;e&&e!==document.body&&i<12;e=e.parentElement,i++){if(stop&&e!==el&&e.matches(stop.out))break;
  const R=rot3(getComputedStyle(e).transform);if(R)M=M.map(c=>[R[0][0]*c[0]+R[1][0]*c[1]+R[2][0]*c[2],R[0][1]*c[0]+R[1][1]*c[1]+R[2][1]*c[2],R[0][2]*c[0]+R[1][2]*c[1]+R[2][2]*c[2]]);
  if(stop&&stop.last&&e.matches(stop.last))break}
 return M}

/* The light: the shared mouse light from ui.js (MouseLight); before that exists, the mouse on the page, eased. */
let mouse=null,lit=null,last=performance.now(),scan=0;
document.addEventListener('pointermove',e=>{if(e.pointerType==='touch'||BL.mouseLight===false)return;mouse={x:e.clientX,y:e.clientY}},{passive:true});
document.documentElement.addEventListener('pointerleave',()=>{mouse=null});
const views=[],SPARE=3,NEAR=160,ID3=[[1,0,0],[0,1,0],[0,0,1]];let rot=0;   // ID3: not turned (cards tilt only under the pointer)   // the pictures being relit
const KIND={
 weapon:{C:CFG,sel:'#side .wcard img.icon:not([data-wl])',stop:{out:'.wcard'}},
 aug:{C:ACFG,sel:'img.icon[src*="icons/augments/"]:not([data-wl])',stop:{out:'#app,body',last:'[data-tilt]'}},
 frame:{C:FCFG,sel:'.acard.framed .ac-frame:not([data-wl])',stop:{out:'#app,body',last:'[data-tilt]'}},
 button:{C:BCFG,sel:'html.pxui .acard .buy:not([data-wl]),html.pxui .tune .buy:not([data-wl])',stop:{out:'#app,body',last:'[data-tilt]'}},
};
/* A card frame: a canvas over the frame picture, the same size as the card, showing it relit. The picture underneath stays, so a copy
   of the card (the drag ghost, whose canvas starts blank and is then filled from the card) never shows a gap. */
function adoptFrame(el){
 const card=el.closest('.acard');if(!card)return;
 const m=/url\(\s*["']?([^"')]+?)["']?\s*\)/.exec(card.style.getPropertyValue('--card-frame')||getComputedStyle(card).getPropertyValue('--card-frame')||'');
 if(!m){el.dataset.wl='1';return}
 const F=frameArt(m[1]);if(F===null)return;el.dataset.wl='1';if(!F)return;   // still loading: tried again next frame
 const LY=(GAME_DATA.assets||{}).cardFrameLayout||{},pp=(LY.pictureHeight||F.H)/F.h;   // picture pixels per art pixel, as the layout counts them
 const lc=Math.max(1,Math.min(F.w-2,Math.round((LY.sliceLeft==null?96:LY.sliceLeft)/pp))),rc=Math.max(1,Math.min(F.w-lc-1,Math.round((LY.sliceRight==null?96:LY.sliceRight)/pp)));
 const out=document.createElement('canvas');out.className='wlf';out.setAttribute('aria-hidden','true');
 out.style.cssText='position:absolute;top:0;left:calc(-1 * var(--fsl,48px));width:calc(100% + var(--fsl,48px) + var(--fsr,48px));height:100%;image-rendering:pixelated;pointer-events:none';
 el.appendChild(out);const c=document.createElement('canvas');
 views.push({kind:'frame',C:FCFG,el,out,og:out.getContext('2d'),F,lc,rc,c,g:c.getContext('2d'),M:0,key:'',P:null,id:null,card});
}
/* The gold Buy buttons (pixel coin on augment offers, pixel pill on tune-ups and items; drawn by pixelButtons() in ui.js as CSS pictures):
   relit like the frames, as a canvas inside the button behind its text (z-index -1 in the button's own stacking context). The pill
   stretches between 5-pixel ends (its border-image); the coin does not stretch. Pressed (:active) shows the plain pressed picture. */
function adoptButton(el){
 const cs=getComputedStyle(el),pill=cs.borderImageSource&&cs.borderImageSource!=='none',src0=pill?cs.borderImageSource:cs.backgroundImage;
 const m=/url\(\s*["']?([^"')]+?)["']?\s*\)/.exec(src0||'');if(!m){el.dataset.wl='1';return}
 const F=frameArt(m[1]);if(F===null)return;el.dataset.wl='1';if(!F)return;
 let lc,rc;if(pill){const sl=String(cs.borderImageSlice).split(/\s+/).map(parseFloat);rc=Math.round((sl[1]||0)/F.k);lc=Math.round((sl[3]==null?sl[1]||0:sl[3])/F.k)}
 if(!pill||!lc||!rc||lc+rc>=F.w){lc=Math.floor((F.w-1)/2);rc=F.w-lc-1}   // no stretch: one middle column, shown once
 const out=document.createElement('canvas');out.className='wlb';out.setAttribute('aria-hidden','true');
 out.style.cssText=`position:absolute;z-index:-1;left:${-parseFloat(cs.borderLeftWidth)||0}px;top:${-parseFloat(cs.borderTopWidth)||0}px;image-rendering:pixelated;pointer-events:none`;
 el.style.position=cs.position==='static'?'relative':cs.position;el.style.isolation='isolate';el.prepend(out);const c=document.createElement('canvas');
 views.push({kind:'frame',C:BCFG,el,out,og:out.getContext('2d'),F,lc,rc,c,g:c.getContext('2d'),M:0,key:'',P:null,id:null,btn:true});
}
{const st=document.createElement('style');st.textContent='.buy:active:not(:disabled)>canvas.wlb{visibility:hidden}';document.head.appendChild(st)}   // pressed: the plain pressed picture
function adopt(img,kind){
 if(img.dataset.wl)return;
 if(kind==='frame')return adoptFrame(img);
 if(kind==='button')return adoptButton(img);
 if(!img.complete||!img.naturalWidth){if(!img._wlw){img._wlw=1;img.addEventListener('load',()=>adopt(img,kind),{once:true})}return}
 const P=prep(img,kind);img.dataset.wl='1';if(!P)return;
 const c=document.createElement('canvas');c.width=P.w;c.height=P.h;const g=c.getContext('2d'),V={c,g,P,id:g.createImageData(P.w,P.h),key:'',kind};
 if(kind==='weapon'){c.className=img.className+' wl';c.setAttribute('aria-hidden','true');c.style.width=P.W+'px';c.style.height=P.H+'px';img.replaceWith(c);V.el=c;V.box=c.closest('.wi-box')}
 else if(img.parentElement&&img.parentElement.classList.contains('ac-art')){   // on a card: a canvas laid over the <img>, same classes so the same size;
  c.className=img.className+' wlo';c.setAttribute('aria-hidden','true');c.style.imageRendering='pixelated';img.after(c);V.el=img;V.sh=c}   // the <img> stays under it for copies of the card
 else{img.dataset.wlSrc=img.getAttribute('src');V.el=V.out=V.sh=img;   // anywhere else (the bag) the <img> itself shows the relit picture
  if(P.k>1){V.up=document.createElement('canvas');V.up.width=P.W;V.up.height=P.H;V.ug=V.up.getContext('2d');V.ug.imageSmoothingEnabled=false}}
 views.push(V);
}
function frame(now){
 requestAnimationFrame(frame);
 const dt=Math.min(.1,(now-last)/1000);last=now;
 if(views.length||++scan%10===0){   // new pictures: picked up within a few frames
  for(const kind in KIND){if(!KIND[kind].C.enabled)continue;for(const im of document.querySelectorAll(KIND[kind].sel))adopt(im,kind)}}
 for(let i=views.length-1;i>=0;i--)if(!views[i].el.isConnected)views.splice(i,1);
 if(!views.length)return;
 const ML=window.MouseLight,p=ML&&ML.step(now);   // the arena's mouse light (ui.js), so the weapons and the balls are lit from the same spot
 if(p)lit={x:p.x,y:p.y};
 else{const tgt=mouse||{x:-innerWidth*.4,y:-innerHeight*.6},k=1-Math.exp(-dt*12);if(!lit)lit={x:tgt.x,y:tgt.y};else{lit.x+=(tgt.x-lit.x)*k;lit.y+=(tgt.y-lit.y)*k}}
 const boxes=new Map(),VH=innerHeight,VW=innerWidth,NV=views.length;
 /* Redraw budget (David 12-05: stutter): pictures near the pointer redraw every frame; the rest share `spare` redraws a frame, taking turns,
    so a far card catches up a frame or two later instead of every canvas on the page being redrawn every frame. */
 let spare=SPARE;rot=(rot+1)%Math.max(1,NV);
 for(let vi=0;vi<NV;vi++){const V=views[(vi+rot)%NV];
  const r=V.el.getBoundingClientRect();if(!r.width||r.bottom<0||r.top>VH||r.right<0||r.left>VW)continue;   // hidden or off screen: no work
  const near=Math.max(0,r.left-lit.x,lit.x-r.right)**2+Math.max(0,r.top-lit.y,lit.y-r.bottom)**2<NEAR*NEAR;
  if(V.kind==='frame'){const F=V.F,FC=V.C,Wd=V.el.offsetWidth,Hd=V.el.offsetHeight;if(!Wd||!Hd)continue;
   const S=Hd/F.h,M=Math.max(1,Math.round(Wd/S-V.lc-V.rc));   // the card's length in art pixels decides how long the middle is
   if(M!==V.M||V.ow!==Wd||V.oh!==Hd){V.M=M;V.P=prepFrame(F,M,V.lc,V.rc,FC);V.c.width=V.P.w;V.c.height=V.P.h;V.id=V.g.createImageData(V.P.w,V.P.h);
    V.out.width=V.P.w;V.out.height=V.P.h;V.ow=Wd;V.oh=Hd;if(V.btn){V.out.style.width=Wd+'px';V.out.style.height=Hd+'px'}V.og.imageSmoothingEnabled=false;V.last=null;V.key=''}
   const off=FC.lightOffset||[0,0],D={x:lit.x+off[0]-(r.left+r.width/2),y:lit.y+off[1]-(r.top+r.height/2),z:FC.lightHeight};
   const Mx=near?frameOf(V.el,KIND.frame.stop):ID3,Pl={x:Mx[0][0]*D.x+Mx[0][1]*D.y+Mx[0][2]*D.z,y:Mx[1][0]*D.x+Mx[1][1]*D.y+Mx[1][2]*D.z,z:Mx[2][0]*D.x+Mx[2][1]*D.y+Mx[2][2]*D.z};
   const HL=FC.highlight||{},hk=HL.strength==null?.85:+HL.strength;let Q=null;
   if(hk>0){const E={x:lit.x-(r.left+r.width/2),y:lit.y-(r.top+r.height/2),z:HL.height||50};   // the highlight sits right under the pointer
    Q={x:Mx[0][0]*E.x+Mx[0][1]*E.y+Mx[0][2]*E.z,y:Mx[1][0]*E.x+Mx[1][1]*E.y+Mx[1][2]*E.z,z:Mx[2][0]*E.x+Mx[2][1]*E.y+Mx[2][2]*E.z,pw:HL.power||20,k:Math.min(1,hk)};
    const pw=Q.pw,far=Q.z*Math.tan(2*Math.acos(Math.pow(.02,1/pw)));Q.far=far*far;   // beyond this it lifts nothing
    if(Math.max(0,Math.abs(Q.x)-Wd/2)**2+Math.max(0,Math.abs(Q.y)-Hd/2)**2>Q.far)Q=null}   // pointer nowhere near this card
   const key=[Pl.x,Pl.y,Pl.z,D.x,D.y].map(v=>Math.round(v/S)).join(',');   // redrawn when the light moves about one art pixel
   const irid=V.card&&IRC.enabled&&V.card.classList.contains(IRC.rarityClass);   // an iridescent frame's colours move with the light everywhere: redrawn every time, never left to catch up
   if(key!==V.key&&(near||irid||spare-->0)){V.key=key;paint(V,{pt:true,P:Pl,D,S,Q},0)}
   continue}
  const C=V.P.C,cx=r.left+r.width/2,cy=r.top+r.height/2,off=C.lightOffset||[0,0];
  const Ls=norm(lit.x+off[0]-cx,lit.y+off[1]-cy,C.lightHeight);   // the light on screen
  let M=near||V.kind==='weapon'?frameOf(V.el,KIND[V.kind].stop):ID3;
  {const TM=window.DomeFX&&DomeFX.tiltFor&&DomeFX.tiltFor(V.el);if(TM)M=[0,1,2].map(i=>[0,1,2].map(j=>TM[i][0]*M[0][j]+TM[i][1]*M[1][j]+TM[i][2]*M[2][j]))}   // a dragged capsule's sway (dome.js)
  const L={x:M[0][0]*Ls.x+M[0][1]*Ls.y+M[0][2]*Ls.z,y:M[1][0]*Ls.x+M[1][1]*Ls.y+M[1][2]*Ls.z,z:M[2][0]*Ls.x+M[2][1]*Ls.y+M[2][2]*Ls.z};   // turned into the picture's own frame
  const q=V.kind==='aug'?40:60,key=Math.round(L.x*q)+','+Math.round(L.y*q)+','+Math.round(L.z*q)+','+Math.round(Ls.z*q);
  if(key!==V.key&&(near||spare-->0)){V.key=key;paint(V,L,Ls.z)}
  if(V.box){if(!boxes.has(V.box))boxes.set(V.box,Ls)}
  else if(V.sh){const S=C.shadow||{},o=S.offset||0,u=r.width/V.P.w;   // a hard shadow one art pixel away from the light, on the card
   const sx=Math.round(Math.max(-o,Math.min(o,-Ls.x*o/Math.max(.35,Ls.z)*1.2)))*u,sy=Math.round(Math.max(-o,Math.min(o,-Ls.y*o/Math.max(.35,Ls.z)*1.2)))*u;
   const f=o>0&&(sx||sy)?`drop-shadow(${sx.toFixed(1)}px ${sy.toFixed(1)}px 0 rgba(8,4,16,${S.opacity==null?.35:S.opacity}))`:'';if(V.sh._wlf!==f){V.sh._wlf=f;V.sh.style.filter=f}}
 }
 // a drag ghost (a copy of the card) gets the card's relit frame and picture as they were when the drag began
 for(const gc of document.querySelectorAll('.drag-ghost canvas.wlf:not([data-wlc]),.drag-ghost canvas.wlo:not([data-wlc]),.drag-ghost canvas.wlb:not([data-wlc])')){gc.dataset.wlc='1';
  const src=document.querySelector('.drag-src canvas.'+['wlf','wlo','wlb'].find(k=>gc.classList.contains(k)));
  if(src&&src.width){gc.width=src.width;gc.height=src.height;const gg=gc.getContext('2d');gg.imageSmoothingEnabled=false;gg.drawImage(src,0,0)}}
 // the weapons' shadow on the card, away from the light (longer the lower the light)
 const S=CFG.shadow||{};
 for(const[box,Ls]of boxes){const o=(S.offset||0),sx=Math.round(-Ls.x*o/Math.max(.35,Ls.z)*.6),sy=Math.round(-Ls.y*o/Math.max(.35,Ls.z)*.6);
  const f=o>0?`drop-shadow(${Math.max(-o,Math.min(o,sx))}px ${Math.max(-o,Math.min(o,sy))}px 0 rgba(8,4,16,${S.opacity==null?.4:S.opacity}))`:'';
  if(box._wlf!==f){box._wlf=f;box.style.filter=f}}
}
requestAnimationFrame(frame);
window.WLight={views,prep,CFG,ACFG,FCFG,BCFG};
})();
