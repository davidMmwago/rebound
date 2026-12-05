'use strict';
/* Rebound: the weapon pictures on the title screen's weapon cards, lit by the same mouse light as the balls (David, 5 Dec 2026).
   The pixel art has its light painted in from the top left, so when a weapon turns on hover (Hammer down, Spear up, Bow, Sword, Daggers)
   it looked like a flat sticker. Light is laid over the painting here; every painted pixel stays as drawn (David, 16:40: repainting the
   tones wiped out the texture and looked odd where parts meet). Each picture is a canvas redrawn whenever the light or its rotation changes:
   - the weapon's shape is worked out once from its outline: how far each pixel is from the outline (rounded off over `bevel` art pixels)
     gives a smooth bulge for the whole weapon, so the band, socket and guard get no seams of their own, and from it which way each pixel faces;
   - the light hangs lightHeight CSS px above the page, lightOffset CSS px from the mouse (up and to the left, so with the pointer on a
     weapon it is lit from the top left, as painted), eased like the arena's light. It is turned into the weapon's own frame using how far
     the weapon is rotated right now, so as the weapon turns the light stays where it is;
   - each pixel moves up or down its own colour ramp (steel, wood, gold, brass, bowstring: `ramps`, darkest to lightest) by as many steps as
     it is lit more or less than the painting already shows (painted light: `paintedLight`, top left). So the texture keeps its pattern (a
     grain stripe one tone darker than its neighbour stays one tone darker), the colours stay the art's own, and with the light where the
     painter put it nothing changes. Up to `maxSteps` steps; `contrast` is how fast the steps come. Metal also gets `shine` extra steps where
     a rounded edge faces the light head on. A colour in no ramp is mixed toward white or a deep purple instead;
   - a hard pixel shadow is cast on the card away from the light (shadow.offset CSS px at most).
   Settings: rules.feel.weaponHover.relight in game-data.json. enabled: false shows the plain pictures. Nothing here touches the fight. */
(function(){
const CFG=Object.assign({enabled:true,lightHeight:70,lightOffset:[-50,-70],bevel:3,relief:3,paintedLight:[-1,-1,1.4],contrast:2,maxSteps:2,shine:1,shadeTint:[30,22,56],ramps:[['2b3040','4a5264','6f7a8e','b9c2d0','f2f5fa','ffffff'],['3b2016','5e3423 623e22','8a5a32 9a5b3a','c58b55','e6b37c'],['8a5410','c4861c','ffd23f','fff1a8'],['43260a','6e4210','9c6219','cf922c','efb94a','ffe08a','fff8dc'],['a89c88','f6f0e4','ffffff']],shadow:{offset:4,opacity:.4}},((window.GAME_DATA.rules||{}).feel||{}).weaponHover&&GAME_DATA.rules.feel.weaponHover.relight||{});
if(!CFG.enabled)return;
const BL=(GAME_DATA.theme||{}).ballLook||{};
/* The colour ramps, darkest to lightest ("a b" = two colours on one step; a pixel moved onto that step takes the first).
   The weapon art's metal colours get the glint. The outline (120d1a) is never lit. */
const RAMP=(CFG.ramps||[]).map(r=>r.map(st=>String(st).trim().split(/\s+/))),RAMPOF=new Map();
RAMP.forEach((r,ri)=>r.forEach((st,lv)=>st.forEach(hx=>RAMPOF.set(hx.toLowerCase(),[ri,lv]))));
const RGB=RAMP.map(r=>r.map(st=>{const v=parseInt(st[0],16);return[v>>16&255,v>>8&255,v&255]}));
const METAL=new Set(['4a5264','6f7a8e','b9c2d0','f2f5fa','c4861c','ffd23f','6e4210','9c6219','cf922c','efb94a','ffe08a','fff8dc']),OUTLINE='120d1a';
function norm(x,y,z){const d=Math.hypot(x,y,z)||1;return{x:x/d,y:y/d,z:z/d}}
const hex=(r,g,b)=>((1<<24)|(r<<16)|(g<<8)|b).toString(16).slice(1);

/* One picture, worked out once: its art pixels, which are lit (not the outline), which are metal, and which way each faces. */
const PREP=new Map();
function prep(img){
 const key=img.currentSrc||img.src;if(PREP.has(key))return PREP.get(key);
 const W=img.naturalWidth,H=img.naturalHeight;if(!W||!H)return null;
 const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('2d',{willReadFrequently:true});g.drawImage(img,0,0);
 let d;try{d=g.getImageData(0,0,W,H).data}catch(e){PREP.set(key,false);return false}   // a picture the page may not read: leave it as it is
 // the art is saved scaled up (3x): find the size of one art pixel
 let k=1;for(const s of [4,3,2]){if(W%s||H%s)continue;let ok=true;
  for(let y=0;y<H&&ok;y++)for(let x=0;x<W;x++){const i=(y*W+x)*4,j=((y-y%s)*W+(x-x%s))*4;if(d[i]!==d[j]||d[i+1]!==d[j+1]||d[i+2]!==d[j+2]||d[i+3]!==d[j+3]){ok=false;break}}
  if(ok){k=s;break}}
 const w=W/k,h=H/k,n=w*h,rgba=new Uint8ClampedArray(n*4),lit=new Uint8Array(n),metal=new Uint8Array(n),rid=new Int8Array(n).fill(-1),lvl=new Uint8Array(n);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*k*W+x*k)*4,p=y*w+x,o=p*4;rgba[o]=d[i];rgba[o+1]=d[i+1];rgba[o+2]=d[i+2];rgba[o+3]=d[i+3];
  if(d[i+3]>200){const hx=hex(d[i],d[i+1],d[i+2]);if(hx!==OUTLINE){lit[p]=1;if(METAL.has(hx))metal[p]=1;const rl=RAMPOF.get(hx);if(rl){rid[p]=rl[0];lvl[p]=rl[1]}}}}
 // a smooth bulge: distance to the outline, rounded off over `bevel` art pixels, softened once
 const R=Math.ceil(CFG.bevel)+1,isL=(X,Y)=>X>=0&&Y>=0&&X<w&&Y<h&&lit[Y*w+X]===1,hgt=new Float32Array(n);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x;if(!lit[p])continue;let best=R;
  for(let dy=-R;dy<=R;dy++)for(let dx=-R;dx<=R;dx++){const dd=Math.hypot(dx,dy);if(dd<best&&!isL(x+dx,y+dy))best=dd}
  const t=Math.min(1,best/CFG.bevel);hgt[p]=Math.sqrt(1-(1-t)*(1-t))}
 const soft=new Float32Array(n),at=(X,Y)=>isL(X,Y)?soft[Y*w+X]:0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x;if(!lit[p])continue;let s=0,c2=0;
  for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){const X=x+i,Y=y+j;s+=isL(X,Y)?hgt[Y*w+X]:0;c2++}soft[p]=(s/c2+hgt[p])/2}
 const nx=new Float32Array(n),ny=new Float32Array(n),nz=new Float32Array(n).fill(1);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=y*w+x;if(!lit[p])continue;
  const N=norm(-(at(x+1,y)-at(x-1,y))/2*CFG.relief,-(at(x,y+1)-at(x,y-1))/2*CFG.relief,1);nx[p]=N.x;ny[p]=N.y;nz[p]=N.z}
 // how much more lit than a flat face each pixel already is in the painting (light painted in from paintedLight); the overlay only adds the difference
 const L0=norm(...(CFG.paintedLight||[-1,-1,1.4])),base=new Float32Array(n);
 for(let p=0;p<n;p++)if(lit[p])base[p]=nx[p]*L0.x+ny[p]*L0.y+nz[p]*L0.z-L0.z;
 const P={w,h,W,H,rgba,lit,metal,rid,lvl,nx,ny,nz,base};PREP.set(key,P);return P;
}
/* Redraws one picture for a light (already turned into the picture's own frame): every pixel moved along its colour ramp by how much more
   or less lit it is than the painting shows, so the texture's pattern stays. */
function paint(V,L){
 const P=V.P,o=V.img.data,{w,h,rgba,lit,metal,rid,lvl,nx,ny,nz,base}=P,n=w*h,Hh=norm(L.x,L.y,L.z+1),T=CFG.shadeTint||[30,22,56];
 const G=CFG.contrast||2,M=Math.max(0,CFG.maxSteps|0),SH=CFG.shine|0,gl=V.gl||(V.gl=new Uint8Array(n));
 // the glint: rounded metal edges facing the light head on, kept only where it touches more glint (no lone sparkling pixels)
 for(let p=0;p<n;p++){gl[p]=0;if(!SH||!metal[p])continue;const tilt=Math.min(1,(1-nz[p])/.06);if(tilt<.5)continue;   // a flat face under a light right above it would glint all over
  if(Math.pow(Math.max(0,nx[p]*Hh.x+ny[p]*Hh.y+nz[p]*Hh.z),24)*tilt>.6)gl[p]=1}
 for(let p=0;p<n;p++){const i=p*4;let r=rgba[i],g=rgba[i+1],b=rgba[i+2];
  if(lit[p]){
   let s=Math.round(Math.max(-M,Math.min(M,(nx[p]*L.x+ny[p]*L.y+nz[p]*L.z-L.z-base[p])*G)));   // steps lighter (+) or darker (-) than painted; 0 when the light matches the painted one
   if(gl[p]){const x=p%w,y=(p-x)/w;let nb=0;
    for(let j=-1;j<=1;j++)for(let i2=-1;i2<=1;i2++){if(!i2&&!j)continue;const X=x+i2,Y=y+j;if(X>=0&&Y>=0&&X<w&&Y<h&&gl[Y*w+X])nb++}
    if(nb>=2)s+=SH}
   if(s){const ri=rid[p];
    if(ri>=0){const R=RGB[ri],lv=Math.max(0,Math.min(R.length-1,lvl[p]+s));if(lv!==lvl[p]){r=R[lv][0];g=R[lv][1];b=R[lv][2]}}
    else if(s>0){const f=Math.min(1,.3*s);r+=(255-r)*f;g+=(255-g)*f;b+=(255-b)*f}
    else{const f=Math.min(1,-.3*s);r+=(T[0]-r)*f;g+=(T[1]-g)*f;b+=(T[2]-b)*f}}}
  o[i]=r;o[i+1]=g;o[i+2]=b;o[i+3]=rgba[i+3]}
 V.g.putImageData(V.img,0,0);
}
/* The weapon's rotation on screen right now: every transform between the picture and its card, mid-animation included. */
function angleOf(el){let a=0;for(let e=el.parentElement;e&&!e.classList.contains('wcard');e=e.parentElement){const t=getComputedStyle(e).transform;
 if(t&&t!=='none'){const m=/matrix\(([^,]+),([^,]+)/.exec(t);if(m)a+=Math.atan2(+m[2],+m[1])}}return a}

/* The light: the mouse on the page, eased; with no mouse, far off to the top left. */
let mouse=null,lit=null,last=performance.now(),scan=0;
document.addEventListener('pointermove',e=>{if(e.pointerType==='touch'||BL.mouseLight===false)return;mouse={x:e.clientX,y:e.clientY}},{passive:true});
document.documentElement.addEventListener('pointerleave',()=>{mouse=null});
const views=[];   // the canvases standing in for pictures
function adopt(img){
 if(img.dataset.wl)return;
 if(!img.complete||!img.naturalWidth){img.addEventListener('load',()=>adopt(img),{once:true});return}
 const P=prep(img);img.dataset.wl='1';if(!P)return;
 const c=document.createElement('canvas');c.width=P.w;c.height=P.h;c.className=img.className+' wl';c.setAttribute('aria-hidden','true');
 c.style.width=P.W+'px';c.style.height=P.H+'px';
 const g=c.getContext('2d');img.replaceWith(c);
 views.push({c,g,P,img:g.createImageData(P.w,P.h),box:c.closest('.wi-box'),key:''});
}
function frame(now){
 requestAnimationFrame(frame);
 const dt=Math.min(.1,(now-last)/1000);last=now;
 const side=document.getElementById('side');
 if(side&&(views.length||++scan%10===0)){const imgs=side.querySelectorAll('.wcard img.icon:not([data-wl])');for(const im of imgs)adopt(im)}   // new cards: picked up within a few frames
 for(let i=views.length-1;i>=0;i--)if(!views[i].c.isConnected)views.splice(i,1);
 if(!views.length)return;
 const tgt=mouse||{x:-innerWidth*.4,y:-innerHeight*.6},k=1-Math.exp(-dt*(BL.lightEase||3));
 if(!lit)lit={x:tgt.x,y:tgt.y};else{lit.x+=(tgt.x-lit.x)*k;lit.y+=(tgt.y-lit.y)*k}
 const S=CFG.shadow||{},boxes=new Map();
 for(const V of views){
  const r=V.c.getBoundingClientRect();if(!r.width)continue;
  const cx=r.left+r.width/2,cy=r.top+r.height/2,off=CFG.lightOffset||[0,0];
  const Ls=norm(lit.x+off[0]-cx,lit.y+off[1]-cy,CFG.lightHeight);   // the light on screen
  const a=angleOf(V.c),ca=Math.cos(a),sa=Math.sin(a),L={x:Ls.x*ca+Ls.y*sa,y:-Ls.x*sa+Ls.y*ca,z:Ls.z};   // turned into the picture's own frame
  const key=Math.round(L.x*60)+','+Math.round(L.y*60)+','+Math.round(L.z*60);
  if(key!==V.key){V.key=key;paint(V,L)}
  if(V.box&&!boxes.has(V.box))boxes.set(V.box,Ls);
 }
 // the shadow on the card, away from the light (longer the lower the light)
 for(const[box,Ls]of boxes){const o=(S.offset||0),sx=Math.round(-Ls.x*o/Math.max(.35,Ls.z)*.6),sy=Math.round(-Ls.y*o/Math.max(.35,Ls.z)*.6);
  const f=o>0?`drop-shadow(${Math.max(-o,Math.min(o,sx))}px ${Math.max(-o,Math.min(o,sy))}px 0 rgba(8,4,16,${S.opacity==null?.4:S.opacity}))`:'';
  if(box._wlf!==f){box._wlf=f;box.style.filter=f}}
}
requestAnimationFrame(frame);
window.WLight={views,prep,CFG};
})();
