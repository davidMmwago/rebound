'use strict';
/* Rebound: damage-number and crit effects.
   Loads after core.js and before ui.js. ui.js hands its drawing helpers over with DmgFX.init(), passes each damage number from the
   simulation to DmgFX.take() and calls DmgFX.draw() at the end of the arena drawing. Nothing here changes the fight's results.
   The crit hit stop length is rules.feel.critHitStop in game-data.json. */
window.DmgFX=(function(){
/* The look (David's picks, 4 Dec 2026). Switch an effect on or off here; the ones that are off stay in the code below.
   size: bigger hits get bigger numbers (against the ball's Max HP). pop: numbers start big, snap down, drift up and fade. colour: colour by
   source, Mini hits in the Mini's colour. stack: quick hits on one ball add up into one number with a ×hits tag. critStyle: gold crit numbers
   with a star burst. critShake: crit numbers flash white and shake. sparks: gold pixels burst from a crit. flair: Spin Doctor crits spin,
   Bolt Cutter crits get a snap slash. huge: crits worth hugePct% of Max HP or more shake the screen and stay up longer. combo: crits in a
   row (each within 1.5 s) count up at the bottom left. scale: number size in %. */
const opt=Object.freeze({on:true,size:true,pop:true,colour:true,stack:true,critStyle:false,critShake:true,sparks:false,flair:false,
 huge:true,hugePct:25,combo:true,scale:100});

/* ---- hook into core.js (a global there): which ball a number belongs to ---- */
const coreText=text;
text=function(S,x,y,v,kind){
 const n=S.texts.length;coreText(S,x,y,v,kind);
 if(S.texts.length>n){const f=S.texts[n];f.key=S.hitKey||null;
  for(const b of S.balls)if(Math.abs(b.x-x)<.01&&Math.abs(b.y-b.r-y)<.01){f.t=b;break}
  if(f.key==='src:miniyou'&&S.myBall)f.by=S.myBall}
};

/* ---- drawing state ---- */
let H=null;            // helpers from ui.js
let nums=[],sparks=[],combo={n:0,last:-9,kick:-9};
let clock=0;           // real seconds, for stacking windows and the combo
const now=()=>performance.now()/1000;
const TAU=Math.PI*2,GOLD='#ffd23f',GOLD_HI='#fff4b0',GOLD_LO='#ff9f1c';
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const DOT=new Set(['poison','burn','siphon']);
const group=k=>k==='weapon'||k==='proj'||k==='body'||k==='aoe'||k==='mini'?'hit':k;

function init(h){H=h}
function clear(){nums=[];sparks=[];combo={n:0,last:-9,kick:-9}}

function ownsFlair(S){
 const run=S&&S.run;if(!run||!run.augs)return{spin:false,snap:false};
 let spin=false,snap=false;
 for(const a of run.augs){if(a.id==='spindoc')spin=true;const d=DATA.augments[a.id];if(a.unc&&d&&(d.tags||[]).includes('crit'))snap=true}
 return{spin,snap};
}
function sizeFor(v,t){if(!opt.size||!t||!(t.maxhp>0))return 1;return .8+1.2*Math.sqrt(clamp(v/t.maxhp,0,1))}
function colourFor(f,crit){
 if(crit)return GOLD;
 const DT=H.DT;
 if(!opt.colour)return f.kind==='heal'?DT.heal:f.kind==='hurt'?DT.hurt:DT.hit;
 if(f.kind==='mini'||f.key==='src:mini'||f.key==='src:miniyou'){const b=f.by||nearestMini(H.S(),f);if(b&&b.col)return b.col}
 return H.TXT[f.kind]||DT.hit;
}
function nearestMini(S,f){if(!S||!f.t)return null;let best=null,bd=1e9;for(const b of S.balls){if(!b.alive||b.team!==0||b.player||!b.mini)continue;const d=Math.hypot(b.x-f.t.x,b.y-f.t.y)-b.r-f.t.r;if(d<bd){bd=d;best=b}}return bd<30?best:null}

/* One damage number from the simulation. Returns true: ui.js then skips its own float. */
function take(S,f){
 if(!opt.on)return true;
 const T=now(),crit=f.kind==='crit',t=f.t||null,heal=f.kind==='heal';
 // combo: crits from your side in a row, each within 1.5 s of the last
 if(crit){if(T-combo.last<1.5)combo.n++;else combo.n=1;combo.last=T;combo.kick=T}
 // stacking: rapid hits on the same ball add up into one number
 const key=group(f.kind);
 if(opt.stack&&!crit&&t){const win=DOT.has(f.kind)?0.7:.35;
  for(let i=nums.length-1;i>=0;i--){const n=nums[i];if(n.t===t&&n.key===key&&!n.crit&&T-n.lastAdd<win&&n.a<n.life-.12){
   n.v+=f.v;n.s=(heal?'+':'')+H.fmt(n.v);n.lastAdd=T;n.kick=n.a;n.stackN++;n.life=Math.max(n.life,n.a+.6);n.sz=sizeFor(n.v,t);
   if(t.alive){n.tx=t.x}return true}}}
 const flair=ownsFlair(S),hugeHit=crit&&opt.huge&&t&&t.maxhp>0&&f.v/t.maxhp>=opt.hugePct/100;
 const base=crit?15:DOT.has(f.kind)?8.5:11;
 const n={x:f.x+(Math.random()-.5)*14,y:f.y-2,tx:null,vx:(Math.random()-.5)*36,vy:-78,v:f.v,s:(heal?'+':'')+H.fmt(f.v)+(crit?'!':''),kind:f.kind,key,t,crit,
  col:colourFor(f,crit),z:base,sz:sizeFor(f.v,t),a:0,life:crit?(opt.critStyle?0.95:.7):(opt.pop?0.8:.7),kick:-1,lastAdd:T,stackN:1,
  huge:hugeHit,spin:crit&&opt.flair&&flair.spin,snap:crit&&opt.flair&&flair.snap,cap:null};
 if(n.huge){n.life=1.55;n.vy=-60}
 if(!opt.pop)n.life=crit&&opt.critStyle?0.85:.7;
 if(n.cap)n.life=Math.max(n.life,1.2);
 nums.push(n);if(nums.length>80)nums.splice(0,nums.length-80);
 if(crit){
  if(opt.sparks)burst(f.x,f.y+(t?t.r*.6:0),n.huge?20:11,n.huge);
  if(n.huge&&!S.demo&&!S.preview&&!H.reduce())H.shake(3.2);
 }
 return true;
}
function burst(x,y,count,big){
 const cols=[GOLD,GOLD,GOLD_HI,'#ffffff',GOLD_LO];
 for(let i=0;i<count;i++){const a=Math.random()*TAU,v=(big?120:90)+Math.random()*(big?220:140),l=.35+Math.random()*.35;
  sparks.push({x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v-40,l,m:l,c:cols[i%cols.length],n:Math.random()<.35?2:1})}
 if(sparks.length>220)sparks.splice(0,sparks.length-220);
}

/* The pop: starts big, snaps a little under full size, settles. Restarts smaller when a stacked hit lands. */
function popScale(a,amp){if(a<0)return 1;if(a<.055)return amp-(amp-.9)*(a/.055);if(a<.13)return .9+.1*((a-.055)/.075);return 1}
function star(ctx,x,y,r,rot,points,inner){ctx.beginPath();for(let i=0;i<points*2;i++){const q=rot+i*Math.PI/points,rr=i%2?r*inner:r;const px=x+Math.cos(q)*rr,py=y+Math.sin(q)*rr;i?ctx.lineTo(px,py):ctx.moveTo(px,py)}ctx.closePath()}

function draw(ctx,dt,S){
 if(!H)return;
 clock+=dt;
 const AW=H.AW,AH=H.AH,PX=H.PXL||1,INK=H.INK,red=H.reduce(),us=opt.scale/100;
 // sparks: square pixels with a little gravity
 for(let i=sparks.length-1;i>=0;i--){const p=sparks[i];p.l-=dt;if(p.l<=0){sparks.splice(i,1);continue}
  p.x+=p.vx*dt;p.y+=p.vy*dt;p.vx*=.93;p.vy=p.vy*.93+260*dt;ctx.globalAlpha=Math.min(1,p.l/p.m*1.6);ctx.fillStyle=p.c;
  const s=p.n*PX*1.6;ctx.fillRect(Math.floor(p.x/PX)*PX,Math.floor(p.y/PX)*PX,s,s)}
 ctx.globalAlpha=1;ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';
 for(let i=nums.length-1;i>=0;i--){
  const n=nums[i];n.a+=dt;if(n.a>=n.life){nums.splice(i,1);continue}
  if(opt.pop){n.vy+=120*dt;if(n.vy>-6)n.vy=-6;n.y+=n.vy*dt;n.x+=n.vx*dt;n.vx*=Math.pow(.2,dt);if(n.tx!=null){n.x+=(n.tx-n.x)*Math.min(1,dt*10)}}
  else n.y-=26*dt;
  const q=1-n.a/n.life;let alpha=Math.min(1,q*2.2);
  let sc=n.sz;
  if(opt.pop&&!red)sc*=n.kick>=0?popScale(n.a-n.kick,1.22):popScale(n.a,n.crit&&opt.critStyle?1.6:1.42);
  let z=n.z*H.DFS*sc*us;
  if(n.crit&&opt.critStyle)z*=1.2;
  if(n.huge)z*=1.15;
  ctx.font=z+'px '+H.FONT_D;
  const w=ctx.measureText(n.s).width;
  let x=clamp(n.x,w/2+3,AW-w/2-3),y=clamp(n.y,z*.6,AH-z*.6);
  if(n.crit&&opt.critShake&&!red&&n.a<.16){const k=(1-n.a/.16)*z*.11;x+=(Math.random()-.5)*2*k;y+=(Math.random()-.5)*2*k}
  ctx.save();ctx.globalAlpha=alpha;ctx.translate(x,y);
  if(n.spin&&!red){const p=Math.min(1,n.a/.42),e=1-Math.pow(1-p,3);ctx.rotate((1-e)*TAU*1.5)}
  // the star burst behind a crit
  if(n.crit&&opt.critStyle){const p=Math.min(1,n.a/.32),r=z*(.75+.55*p)*(n.huge?1.3:1);
   ctx.globalAlpha=alpha*(1-p)*.95;star(ctx,0,0,r,n.a*2.2,8,.45);ctx.fillStyle=n.a<.06?'#ffffff':GOLD_HI;ctx.fill();
   ctx.globalAlpha=alpha*(1-p)*.7;star(ctx,0,0,r*.62,-n.a*3+.4,4,.35);ctx.fillStyle=GOLD;ctx.fill();ctx.globalAlpha=alpha}
  let fill=n.col;
  if(n.crit&&opt.critStyle){const g=ctx.createLinearGradient(0,-z*.42,0,z*.42);g.addColorStop(0,GOLD_HI);g.addColorStop(.5,GOLD);g.addColorStop(1,GOLD_LO);fill=g}
  if(n.crit&&opt.critShake&&n.a<.07)fill='#ffffff';
  if(n.kick>=0&&n.a-n.kick<.05&&opt.pop)fill='#ffffff';   // a stacked hit flashes the number white for a moment
  if(n.crit&&opt.critStyle){ctx.fillStyle=INK;ctx.fillText(n.s,z*.06,z*.1);ctx.lineWidth=Math.max(3.4,z*.2)}else ctx.lineWidth=2.6;
  ctx.strokeStyle=INK;ctx.strokeText(n.s,0,0);ctx.fillStyle=fill;ctx.fillText(n.s,0,0);
  if(n.stackN>1&&opt.stack){ctx.font=Math.max(7,z*.42)+'px '+H.FONT_B;ctx.lineWidth=2;ctx.strokeText('×'+n.stackN,w/2+z*.38,-z*.42);ctx.fillStyle=n.col;ctx.fillText('×'+n.stackN,w/2+z*.38,-z*.42)}
  // Bolt Cutter: a snap slash across the number
  if(n.snap){const p=Math.min(1,n.a/.07),f=n.a<.07?1:Math.max(0,1-(n.a-.07)/.3),L=(w+z)*.62;
   if(f>0){ctx.globalAlpha=alpha*f;ctx.lineCap='square';const x0=-L,y0=z*.5,x1=-L+2*L*p,y1=z*.5-z*p;
    ctx.lineWidth=z*.22;ctx.strokeStyle=INK;ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke();
    ctx.lineWidth=z*.1;ctx.strokeStyle='#bdf0ff';ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke();ctx.lineCap='butt'}}
  if(n.cap){ctx.rotate(0);ctx.globalAlpha=alpha;ctx.font='8px '+H.FONT_B;ctx.lineWidth=2;ctx.strokeStyle=INK;ctx.strokeText(n.cap,0,z*.75+4);ctx.fillStyle=H.chalk;ctx.fillText(n.cap,0,z*.75+4)}
  ctx.restore();
 }
 ctx.globalAlpha=1;
 // crit combo counter, bottom left of the arena
 if(opt.combo&&combo.n>=2){const T=now(),since=T-combo.last;
  if(since<1.9){const a=since<1.5?1:1-(since-1.5)/.4,k=T-combo.kick,p=red?1:popScale(k,1.5);
   const c=combo.n<5?GOLD:combo.n<10?GOLD_LO:'#f2609f',z=(12+Math.min(10,combo.n*.6))*H.DFS*p*us;
   ctx.save();ctx.globalAlpha=a;ctx.textAlign='left';ctx.textBaseline='alphabetic';ctx.font=z+'px '+H.FONT_D;ctx.lineJoin='round';
   const s='CRIT ×'+combo.n;ctx.lineWidth=3;ctx.strokeStyle=INK;ctx.strokeText(s,10,AH-26);ctx.fillStyle=c;ctx.fillText(s,10,AH-26);
   const bar=Math.max(0,1-since/1.5);ctx.fillStyle=INK;ctx.fillRect(10,AH-22,62,4);ctx.fillStyle=c;ctx.fillRect(11,AH-21,60*bar,2);ctx.restore()}
  else combo.n=0}
}

return{init,take,draw,clear,get opt(){return opt}};
})();
