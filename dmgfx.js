'use strict';
/* Rebound: damage-number and crit effects.
   Loads after core.js and before ui.js. ui.js hands its drawing helpers over with DmgFX.init(), passes each damage number from the
   simulation to DmgFX.take() and calls DmgFX.draw() at the end of the arena drawing. Nothing here changes the fight's results.
   The crit hit stop length is rules.feel.critHitStop in game-data.json. The switch panel lives in the trial build
   (staging/dmgfx-follow-2026-12-05); this file has David's settings fixed below. */
window.DmgFX=(function(){
/* The look (David's settings, 5 Dec 2026). Switch an effect on or off here; the ones that are off stay in the code below.
   size: bigger hits get bigger numbers (against the ball's Max HP). pop: numbers start big, snap down, rise and fade. colour: colour by source,
   Mini hits in the Mini's colour. stack: quick hits on one ball add up into one number with a ×hits tag. font: Alpha Beta (the cards' font)
   instead of Pixel Game. follow: numbers rise from just above the ball they hit and move with it. dotTrack: one running Poison / Burn total
   beside each ball. spread: numbers never overlap (older ones are pushed up). critStyle: gold crit numbers with a star burst. critShake: crit
   numbers flash white and shake. sparks: gold pixels burst from a crit. flair: Spin Doctor crits spin, Bolt Cutter crits get a snap slash.
   huge: crits worth hugePct% of Max HP or more shake the screen and stay up longer. combo: crits in a row (each within 1.5 s) count up at the
   bottom left. scale: number size in %. */
const opt=Object.freeze({on:true,size:true,pop:true,colour:true,stack:true,font:true,follow:true,dotTrack:true,spread:true,
 critStyle:false,critShake:true,sparks:true,flair:false,forceSpin:false,forceSnap:false,huge:true,hugePct:25,combo:true,scale:100});

/* ---- hooks into core.js (globals there): which ball a number belongs to, and the crit test switch ---- */
const coreText=text;
text=function(S,x,y,v,kind){
 const n=S.texts.length;coreText(S,x,y,v,kind);
 if(S.texts.length>n){const f=S.texts[n];f.key=S.hitKey||null;
  for(const b of S.balls)if(Math.abs(b.x-x)<.01&&Math.abs(b.y-b.r-y)<.01){f.t=b;break}
  if(f.key==='src:miniyou'&&S.myBall)f.by=S.myBall}
};
/* ---- your ball's wall bounces: screen shake and a burst of particles (David, 5 Dec 2026) ----
   How hard a bounce is (0 to 1) comes from rules.feel.bounceShake: 0 below speedFrom (Speed) and sizeFrom (ball radius), 1 at speedFull /
   sizeFull and above; speed and size each give a value and the bigger one counts.
   Shake: max x that, real fights and the shop's warm-up fight, not above maxGameSpeed x, not on reduced-motion devices.
   Particles (rules.feel.bounceParticles): a puff of pixels (pixelSize art pixels each) off the wall in your ball's colour and white, from min to max pixels, faster,
   longer-lived and wider-spread the harder the bounce; above flashFrom it also flashes a ring on the wall. */
function bounceK(b){const B=RULES.feel.bounceShake;if(!B)return 0;const sp=Math.max(b.spd||0,Math.hypot(b.vx||0,b.vy||0)),r=b.r||0;
 return Math.max(clamp((sp-B.speedFrom)/(B.speedFull-B.speedFrom),0,1),clamp((r-B.sizeFrom)/(B.sizeFull-B.sizeFrom),0,1))}
const coreBounce=bounceEvent;
function yourBounceLook(S,b){
 if(!H||!(S.juice||S.preview)||!(b.player||b.twin))return;   // real fights, the shop's warm-up fight and the title demo (David 12-05)
 const B=RULES.feel.bounceShake,BP=RULES.feel.bounceParticles,k=bounceK(b);
 bounceShake(B,k,1);
 if(BP&&BP.enabled!==false)bouncePuff(b,k,BP,false);
}
bounceEvent=function(S,b){coreBounce(S,b);yourBounceLook(S,b)};
function bounceShake(B,k,x){if(B&&B.enabled!==false&&k>0&&x>0&&!H.reduce()&&H.speed()<=(B.maxGameSpeed||4))H.shake(B.max*k*x)}
/* Every other ball's wall bounces (5 Dec 2026, David: bosses, and a subtle puff on every ball's bounce):
   enemies and bosses through core's onEnemyWall event. A boss bounces like your ball does: shake (times bounceShake.bosses) and a puff
   scaled by its size or speed; a boss too small or slow for that, and every other enemy, gets the subtle puff (bounceParticles.others pixels). */
const coreFire=fire;
/* Every boss shakes the screen on every wall bounce (David, 6 Dec 2026: "more menacing, the big bosses even more so like the Bulwark"):
   at least bossMin, rising with the boss's size to 1 at bossSizeFull (bossSizeFrom and below: bossMin), and big bosses shake up to
   1 + bossBigBoost times as hard (the Bulwark 14 px, a small boss about 3 px). A fast boss uses its speed if that is more. */
function bossK(b){const B=RULES.feel.bounceShake;if(!B)return 0;const sk=clamp(((b.r||0)-(B.bossSizeFrom||25))/((B.bossSizeFull||42)-(B.bossSizeFrom||25)),0,1),mn=B.bossMin!=null?B.bossMin:.25;
 return {k:Math.max(bounceK(b),mn+(1-mn)*sk),big:1+(B.bossBigBoost||0)*sk}}
function enemyBounceLook(S,b){if(!H||!(S.juice||S.preview))return;const BP=RULES.feel.bounceParticles,B=RULES.feel.bounceShake,q=b.boss?bossK(b):null,k=q?q.k:0;
 if(k>0)bounceShake(B,k,(B&&B.bosses!=null?B.bosses:1)*q.big);
 if(BP&&BP.enabled!==false)bouncePuff(b,k,BP,!(k>0))}
/* Brute charges and Grunt rams (David, 6 Dec 2026): a shake when the dash slams into a wall or into one of your balls.
   Amounts in rules.feel.dashShake (px). Brute: the charge ending on a wall (it stuns itself) or hitting you. Grunt (endless rams): each wall
   bounce along its marked path and the hit. */
function dashShake(S,v){const D=RULES.feel.dashShake;if(!H||!D||D.enabled===false||!(S.juice||S.preview)||!(v>0)||H.reduce())return;
 const B=RULES.feel.bounceShake;if(H.speed()>((B&&B.maxGameSpeed)||4))return;H.shake(v)}
if(typeof ENEMY_CODE!=='undefined'){
 const br=ENEMY_CODE.brute,gr=ENEMY_CODE.grunt,D=()=>RULES.feel.dashShake||{};
 if(br&&br.onWall){const o=br.onWall;br.onWall=function(S,b,v){const was=b.charging;o.call(this,S,b,v);if(was)dashShake(S,D().bruteWall)}}
 if(gr&&gr.onWall){const o=gr.onWall;gr.onWall=function(S,b,v){const was=b.ram;o.call(this,S,b,v);if(was)dashShake(S,D().gruntWall)}}
 const coreEnemyHit=enemyHit;
 enemyHit=function(S,att,t,pow,pierce){const dash=S.esrc==='body'&&att&&t&&t.team===0?(att.kind==='brute'&&att.charging?'brute':att.kind==='grunt'&&att.ram?'grunt':null):null;
  const r=coreEnemyHit(S,att,t,pow,pierce);if(dash)dashShake(S,D()[dash+'Hit']);return r};
}
fire=function(S,hook,x){
 const r=coreFire(S,hook,x);
 if(hook==='onEnemyWall'&&x&&x.ball)enemyBounceLook(S,x.ball);
 return r};
/* The warm-up fight's bounces (core's wallLook, which triggers nothing there): the same look as in a real fight. Minis are watched below. */
wallLook=function(S,b){if(b.player||b.twin)yourBounceLook(S,b);else if(b.team===1||b.pin)enemyBounceLook(S,b)};   // b.pin: The Bowling Ball's pins (core calls this for their bounces in real fights too)
/* Earthquake (5 Dec 2026): its quake also throws a big burst of pixels off the wall it hit, in the quake colour, your ball's colour and white,
   with a ring (bounceParticles.quake pixels). Its shake is the augment's own shake value. */
const coreFx=fx;
fx=function(S,e){
 coreFx(S,e);
 if(e&&e.k==='quake'&&H&&S.vis&&(S.juice||S.preview)){const BP=RULES.feel.bounceParticles;if(BP&&BP.enabled!==false&&BP.quake>0)quakePuff(S,e,BP)}
};
function quakePuff(S,e,BP){
 const AW=H.AW,AH=H.AH,nx=e.x<=0?1:e.x>=AW?-1:0,ny=e.y<=0?1:e.y>=AH?-1:0,base=Math.atan2(ny||(nx?0:1),nx),pl=S.player;
 const q=(DATA.theme.effects||{}).quake||(DATA.theme.effects||{}).spark||'#ffffff',cols=[q,q,(pl&&pl.col)||'#ffffff','#ffffff',H.chalk],sz=(H.PXL||1)*(BP.pixelSize||1);
 for(let i=0;i<BP.quake;i++){const a=base+(Math.random()-.5)*2*1.35,v=(110+230*Math.random())*(.6+Math.random()*.7),l=.45+Math.random()*.45;
  sparks.push({x:e.x+(Math.random()-.5)*60*Math.abs(ny),y:e.y+(Math.random()-.5)*60*Math.abs(nx),vx:Math.cos(a)*v,vy:Math.sin(a)*v,l,m:l,c:cols[i%cols.length],n:1,s:i%4?sz:sz*2,g:.5})}
 capSparks();
 rings.push({x:e.x,y:e.y,r:70,c:q,l:.4,m:.4});
}
/* Your Minis and Afterimage clones have no bounce event of their own, so draw() watches them: a ball whose speed along one axis turned
   away from a wall it could have reached since the last frame just bounced off it (a bump with another ball near a wall can count too). */
const seenBall=new WeakMap();
function watchMinis(S,BP){
 const t=S.t,AW=H.AW,AH=H.AH;
 for(const b of S.balls){if(!b.alive||b.team!==0||b.player||b.twin||b.fixed)continue;
  const p=seenBall.get(b);seenBall.set(b,{vx:b.vx,vy:b.vy,t});
  if(!p||!(t>p.t))continue;
  const reach=Math.hypot(p.vx,p.vy)*(t-p.t)*1.25+2;let nx=0,ny=0;
  if(p.vx<0&&b.vx>0&&b.x-b.r<=reach)nx=1;else if(p.vx>0&&b.vx<0&&AW-b.r-b.x<=reach)nx=-1;
  if(p.vy<0&&b.vy>0&&b.y-b.r<=reach)ny=1;else if(p.vy>0&&b.vy<0&&AH-b.r-b.y<=reach)ny=-1;
  if(nx||ny)puffAt(b,nx,ny,0,BP,true)}
}
function bouncePuff(b,k,BP,sub){
 const AW=H.AW,AH=H.AH,e=1.5;let nx=0,ny=0;
 if(b.x<=b.r+e)nx=1;else if(b.x>=AW-b.r-e)nx=-1;
 if(b.y<=b.r+e)ny=1;else if(b.y>=AH-b.r-e)ny=-1;
 if(nx||ny)puffAt(b,nx,ny,k,BP,sub);
}
/* A puff off the wall at (nx, ny) (1 or -1 = the left/top or right/bottom wall). sub: the subtle one (few, slow, short-lived, a little see-through, no ring). */
function puffAt(b,nx,ny,k,BP,sub){
 const AW=H.AW,AH=H.AH,cx=nx>0?0:nx<0?AW:b.x,cy=ny>0?0:ny<0?AH:b.y,base=Math.atan2(ny,nx);
 if(sub&&!(BP.others>0))return;
 const n=sub?Math.round(BP.others):Math.round(BP.min+(BP.max-BP.min)*k),spread=sub?.9:.7+.8*k,vb=sub?40:50+170*k,lb=sub?.22:.2+.3*k;
 const c=b.col||'#ffffff',cols=sub?[c,c,'#ffffff']:[c,c,'#ffffff',H.chalk],sz=(H.PXL||1)*(BP.pixelSize||1);
 for(let i=0;i<n;i++){const a=base+(Math.random()-.5)*2*spread,v=vb*(.5+Math.random()*.8),l=lb*(.6+Math.random()*.6);
  sparks.push({x:cx+(Math.random()-.5)*b.r*.8*Math.abs(ny),y:cy+(Math.random()-.5)*b.r*.8*Math.abs(nx),vx:Math.cos(a)*v,vy:Math.sin(a)*v,l,m:l,c:cols[i%cols.length],n:1,s:sz,g:.4,al:sub?.7:1})}
 capSparks();
 if(!sub&&k>=BP.flashFrom)rings.push({x:cx,y:cy,r:b.r*(1.3+1.1*k),c,l:.22+.12*k,m:.22+.12*k});
}
function capSparks(){if(sparks.length>520)sparks.splice(0,sparks.length-520)}

/* ---- drawing state ---- */
let H=null;            // helpers from ui.js
let nums=[],sparks=[],rings=[],combo={n:0,last:-9,kick:-9};
let clock=0;           // real seconds, for stacking windows and the combo
const now=()=>performance.now()/1000;
const TAU=Math.PI*2,GOLD='#ffd23f',GOLD_HI='#fff4b0',GOLD_LO='#ff9f1c';
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const DOT=new Set(['poison','burn','siphon','bleed']);
const group=k=>k==='weapon'||k==='proj'||k==='body'||k==='aoe'||k==='mini'?'hit':k;

function init(h){H=h}
function clear(){nums=[];sparks=[];rings=[];combo={n:0,last:-9,kick:-9}}

function ownsFlair(S){
 const run=S&&S.run;if(!run||!run.augs)return{spin:false,snap:false};
 let spin=false,snap=false;
 for(const a of run.augs){if(a.id==='spindoc'||a.id==='steadyaim')spin=true;const d=DATA.augments[a.id];if(a.unc&&d&&(d.tags||[]).includes('crit'))snap=true}
 return{spin,snap};
}
/* Size by damage: .8 to 2 times (against the ball's Max HP). Crits grow less (critGrow): David 12-05 asked for the biggest crits about half
   as big, so a crit of a whole Max HP (with the huge-crit boost) tops out at about half its old size (34.5 -> 17.2 px at 100%); small crits shrink only a little (2% of Max HP: 14.5 -> 12.4). */
const CRIT_GROW=1/6;
function sizeFor(v,t,crit){if(!opt.size||!t||!(t.maxhp>0))return 1;return .8+1.2*(crit?CRIT_GROW:1)*Math.sqrt(clamp(v/t.maxhp,0,1))}
function colourFor(f,crit){
 if(crit)return GOLD;
 const DT=H.DT;
 if(!opt.colour)return f.kind==='heal'?DT.heal:f.kind==='hurt'?DT.hurt:DT.hit;
 if(f.kind==='mini'||f.key==='src:mini'||f.key==='src:miniyou'){const b=f.by||nearestMini(H.S(),f);if(b&&b.col)return b.col}
 return H.TXT[f.kind]||DT.hit;
}
function nearestMini(S,f){if(!S||!f.t)return null;let best=null,bd=1e9;for(const b of S.balls){if(!b.alive||b.team!==0||b.player||!b.mini)continue;const d=Math.hypot(b.x-f.t.x,b.y-f.t.y)-b.r-f.t.r;if(d<bd){bd=d;best=b}}return bd<30?best:null}

/* One damage number from the simulation. Returns true: ui.js then skips its own float. */
function take(S,f,o){
 o=o||{};
 if(!opt.on)return true;
 const T=now(),crit=f.kind==='crit',t=f.t||null,heal=f.kind==='heal';
 // combo: crits from your side in a row, each within 1.5 s of the last
 if(crit&&!o.sample){if(T-combo.last<1.5)combo.n++;else combo.n=1;combo.last=T;combo.kick=T}
 // stacking: rapid hits on the same ball add up into one number
 const key=group(f.kind);
 const dot=opt.dotTrack&&DOT.has(f.kind)&&!!t;
 if((opt.stack||dot)&&!crit&&t){const win=dot?DOT_GAP:DOT.has(f.kind)?0.7:.35;
  for(let i=nums.length-1;i>=0;i--){const n=nums[i];if(n.t===t&&n.key===key&&!n.crit&&T-n.lastAdd<win&&n.a<n.life-.12){
   n.v+=f.v;n.s=(heal?'+':'')+H.fmt(n.v);n.lastAdd=T;n.kick=n.a;n.stackN++;n.life=Math.max(n.life,n.a+(n.dot?DOT_HOLD:.6));if(!n.dot)n.sz=sizeFor(n.v,t,n.crit);
   if(t.alive){n.tx=t.x}return true}}}
 const flair=ownsFlair(S),hugeHit=crit&&opt.huge&&t&&t.maxhp>0&&f.v/t.maxhp>=opt.hugePct/100;
 const base=crit?15:DOT.has(f.kind)?8.5:11;
 const n={x:f.x+(Math.random()-.5)*14,y:f.y-2,tx:null,vx:(Math.random()-.5)*36,vy:-78,v:f.v,s:(heal?'+':'')+H.fmt(f.v)+(crit?'!':''),kind:f.kind,key,t,crit,
  col:colourFor(f,crit),z:base,sz:sizeFor(f.v,t,crit),a:0,life:crit?(opt.critStyle?0.95:.7):(opt.pop?0.8:.7),kick:-1,lastAdd:T,stackN:1,
  huge:hugeHit,spin:crit&&opt.flair&&(o.spin||opt.forceSpin||flair.spin),snap:crit&&opt.flair&&(o.snap||opt.forceSnap||flair.snap),cap:o.cap||null,
  dot,ox:(Math.random()-.5)*12,bump:0,lx:f.x,ly:f.y+(t?t.r:0)};
 if(dot){n.sz=1;n.life=DOT_HOLD+.2;n.side=DOT_SIDE[f.kind]||1}   // Poison, Burn, Siphon: one running total per ball, beside it
 if(n.huge){n.life=1.55;n.vy=-60}
 if(!opt.pop)n.life=crit&&opt.critStyle?0.85:.7;
 if(n.cap)n.life=Math.max(n.life,1.2);
 nums.push(n);if(nums.length>80)nums.splice(0,nums.length-80);
 if(crit){
  if(opt.sparks)burst(f.x,f.y+(t?t.r*.6:0),n.huge?20:11,n.huge);
  if(n.huge&&!H.reduce())H.shake(3.2);
 }
 return true;
}
/* Following (5 Dec 2026): hit numbers rise from just above the ball they hit and move with it. Poison, Burn and Siphon keep one running
   total per ball beside it (Poison and Siphon left, Burn right) while the ticks keep coming, fading DOT_HOLD s after the last.
   No overlap: newest numbers keep their place, older ones are pushed up out of the way (smoothly). */
const DOT_GAP=1.1,DOT_HOLD=.75,DOT_SIDE={poison:-1,burn:1,siphon:-1,bleed:1};
function burst(x,y,count,big){
 const cols=[GOLD,GOLD,GOLD_HI,'#ffffff',GOLD_LO];
 for(let i=0;i<count;i++){const a=Math.random()*TAU,v=(big?120:90)+Math.random()*(big?220:140),l=.35+Math.random()*.35;
  sparks.push({x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v-40,l,m:l,c:cols[i%cols.length],n:Math.random()<.35?2:1})}
 capSparks();
}

/* The pop: starts big, snaps a little under full size, settles. Restarts smaller when a stacked hit lands. */
function popScale(a,amp){if(a<0)return 1;if(a<.055)return amp-(amp-.9)*(a/.055);if(a<.13)return .9+.1*((a-.055)/.075);return 1}
function star(ctx,x,y,r,rot,points,inner){ctx.beginPath();for(let i=0;i<points*2;i++){const q=rot+i*Math.PI/points,rr=i%2?r*inner:r;const px=x+Math.cos(q)*rr,py=y+Math.sin(q)*rr;i?ctx.lineTo(px,py):ctx.moveTo(px,py)}ctx.closePath()}

function draw(ctx,dt,S){
 if(!H)return;
 clock+=dt;
 const AW=H.AW,AH=H.AH,PX=H.PXL||1,INK=H.INK,red=H.reduce(),us=opt.scale/100;
 {const BP=RULES.feel.bounceParticles;if(S&&S.balls&&(S.juice||S.preview)&&BP&&BP.enabled!==false&&BP.others>0)watchMinis(S,BP)}
 // sparks: square pixels with a little gravity
 for(let i=sparks.length-1;i>=0;i--){const p=sparks[i];p.l-=dt;if(p.l<=0){sparks.splice(i,1);continue}
  p.x+=p.vx*dt;p.y+=p.vy*dt;p.vx*=.93;p.vy=p.vy*.93+260*(p.g==null?1:p.g)*dt;ctx.globalAlpha=Math.min(1,p.l/p.m*1.6)*(p.al||1);ctx.fillStyle=p.c;
  const s=p.s||p.n*PX*1.6;ctx.fillRect(Math.floor(p.x/PX)*PX,Math.floor(p.y/PX)*PX,s,s)}
 for(let i=rings.length-1;i>=0;i--){const g=rings[i];g.l-=dt;if(g.l<=0){rings.splice(i,1);continue}const q=1-g.l/g.m;   // bounce flash: a pixel ring on the wall
  ctx.globalAlpha=1-q;ctx.strokeStyle=g.c;ctx.lineWidth=Math.max(1,PX*1.4);ctx.beginPath();ctx.arc(g.x,g.y,g.r*(.35+.65*q),0,TAU);ctx.stroke()}
 ctx.globalAlpha=1;ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';
 // pass 1: age each number, size it, and work out where it wants to be
 const L=[];
 for(let i=nums.length-1;i>=0;i--){
  const n=nums[i];n.a+=dt;if(n.a>=n.life){nums.splice(i,1);continue}
  let sc=n.sz;
  if(opt.pop&&!red)sc*=n.kick>=0?popScale(n.a-n.kick,n.dot?1.12:1.22):popScale(n.a,n.crit&&opt.critStyle?1.6:1.42);
  let z=n.z*H.DFS*sc*us;
  if(n.crit&&opt.critStyle)z*=1.2;
  if(n.huge)z*=1.15;
  const font=opt.font?z*.88+'px '+H.FONT_B:z+'px '+H.FONT_D;   // Alpha Beta's digits are taller: 88% matches Pixel Game's digit height
  ctx.font=font;const tag=n.stackN>1&&opt.stack&&!n.dot?z*.7:0,w=ctx.measureText(n.s).width,h=z*.82;
  let x,y;
  if(opt.follow||n.dot){const t=n.t;
   if(t&&t.alive){n.bx=t.x;n.by=t.y;n.br=t.r}else if(n.bx==null){n.bx=n.lx;n.by=n.ly;n.br=t?t.r:0}
   if(n.dot){x=n.bx+n.side*(n.br+4+w/2);y=n.by}
   else{const rise=red||!opt.pop?n.a*26:24*(1-Math.exp(-n.a*3.2))+n.a*6;x=n.bx+n.ox;y=n.by-n.br-h*.5-2-rise}}
  else{if(opt.pop){n.vy+=120*dt;if(n.vy>-6)n.vy=-6;n.y+=n.vy*dt;n.x+=n.vx*dt;n.vx*=Math.pow(.2,dt);if(n.tx!=null){n.x+=(n.tx-n.x)*Math.min(1,dt*10)}}
   else n.y-=26*dt;x=n.x;y=n.y}
  x=clamp(x,(w+tag)/2+3,AW-(w+tag)/2-3);
  L.push({n,z,w,tag,h,font,x,y});
 }
 // pass 2: no overlap. Poison/Burn totals and the newest numbers keep their place; older ones are pushed up above them
 if(opt.spread){L.sort((p,q)=>(q.n.dot-p.n.dot)||(q.n.lastAdd-p.n.lastAdd));const placed=[];
  for(const e of L){let y=e.y;const W=e.w+e.tag;
   if(!e.n.dot)for(let k=0;k<16;k++){const o=placed.find(o=>Math.abs(e.x-o.x)<(W+o.w+o.tag)/2+1&&Math.abs(y-o.y)<(e.h+o.h)/2+.5);if(!o)break;y=o.y-(e.h+o.h)/2-.5}
   const need=e.y-y;e.n.bump=need>e.n.bump?e.n.bump+(need-e.n.bump)*Math.min(1,dt*22):Math.max(need,e.n.bump-dt*40);
   if(need-e.n.bump>e.h*.6)e.n.bump=need-e.h*.6;
   e.y-=e.n.bump;placed.push({x:e.x,y:e.y,w:e.w,tag:e.tag,h:e.h})}}
 for(const e of L){const n=e.n,z=e.z,w=e.w;ctx.font=e.font;
  if(n.t&&n.t.alive){n.lx=n.t.x;n.ly=n.t.y}
  const q=1-n.a/n.life;let alpha=Math.min(1,q*2.2);
  let x=e.x-e.tag/2,y=clamp(e.y,z*.6,AH-z*.6);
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
  if(n.tag){ctx.font=Math.max(7,z*.42)+'px '+H.FONT_B;ctx.lineWidth=2;ctx.strokeText('×'+n.stackN,w/2+z*.38,-z*.42);ctx.fillStyle=n.col;ctx.fillText('×'+n.stackN,w/2+z*.38,-z*.42)}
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
