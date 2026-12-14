'use strict';
/* Rebound: simulation and run logic. No DOM in this file.
   Every number and player-facing sentence comes from game-data.json (GAME_DATA).
   This file holds only behaviour: physics, the hit pipeline, and what each augment and boss does.
   Sections: 1 data tables, 2 enemies and bosses, 3 augments, 4 hook dispatch, 5 fight simulation, 6 run and shop. */
const DATA=(typeof module!=='undefined'&&typeof window==='undefined')?require('./game-data.json'):window.GAME_DATA;
const RULES=DATA.rules,AW=RULES.arena.size,AH=AW,TAU=Math.PI*2;
const HS=RULES.scaling.enemyHpPerTier,DS=RULES.scaling.enemyDamagePerTier,BHS=RULES.scaling.bossHpPerTier,BH0=RULES.scaling.bossHpFactor;
/* Endless mode: every tier after the last normal one multiplies enemy HP (bosses too) and damage once more, on top of the usual per-tier growth.
   That extra multiplier itself grows by endlessAcceleration each tier, so difficulty climbs faster and faster.
   Endless tier k (1 = the first after the final boss) gets HP x endlessHpPerTier^k x (1+endlessAcceleration)^(k(k-1)/2); damage the same with endlessDamagePerTier. */
function endlessScale(T){
 const SC=RULES.scaling,k=T-RULES.run.tiersToWin;if(k<=0)return{hp:1,dmg:1};
 const acc=Math.pow(1+(SC.endlessAcceleration||0),k*(k-1)/2);
 return{hp:Math.pow(SC.endlessHpPerTier||1,k)*acc,dmg:Math.pow(SC.endlessDamagePerTier||1,k)*acc};
}
/* Late-game push: from tier lateFromTier on, every tier multiplies enemy and boss HP by lateHpPerTier and damage by lateDamagePerTier once more,
   on top of the usual growth, so a build that has come online still meets resistance in the last tiers. All optional (missing means none). */
function lateScale(T){const SC=RULES.scaling,k=Math.max(0,T-(SC.lateFromTier||Infinity)+1);return{hp:Math.pow(SC.lateHpPerTier||1,k),dmg:Math.pow(SC.lateDamagePerTier||1,k)}}
/* All tier scaling in one place: hs (enemy HP), bhs (boss HP before bossHpFactor) and ds (damage) for tier T. With endlessReplacesGrowth, endless tiers keep
   the usual growth, the late push and the spike where they were at the last normal tier, and only the endless multiplier grows on top.
   The spike (spikeFromTier on) multiplies HP by spikeHpPercent and damage by spikeDamagePercent. */
function tierScale(T){const SC=RULES.scaling,G=RULES.run.tiersToWin,Tb=SC.endlessReplacesGrowth&&T>G?G:T,E=endlessScale(T),L=lateScale(Tb),sp=Tb>=(SC.spikeFromTier||Infinity),
 sh=sp?(SC.spikeHpPercent||100)/100:1,sd=sp?(SC.spikeDamagePercent||100)/100:1,sb=sp?(SC.spikeBossHpPercent||100)/100:1;   // spikeBossHpPercent: bosses only, on top
 return{hs:Math.pow(HS,Tb-1)*E.hp*L.hp*sh,bhs:Math.pow(BHS,Tb-1)*E.hp*L.hp*sh*sb,ds:Math.pow(DS,Tb-1)*E.dmg*L.dmg*sd}}
const CORE_PROBLEMS=[];
/* Caps on the player's side: Speed, Spin, blades, projectiles per volley and the share of a hit Armor can block. A cap Legendary (Escape Velocity,
   Cyclone, Arsenal, Barrage, Adamant) removes one while you own it (uncapped()). Without a cap, rules.uncapped still keeps the physics sane. */
const CAP_KEYS=['spd','spin','blades','volley','armor'];
function baseCap(k){const CB=RULES.combat;return k==='spd'?CB.maxPlayerSpeed:k==='spin'?CB.maxSpin:k==='blades'?4:k==='volley'?RULES.projectiles.maxPerVolley:CB.armorMaxReductionPercent}
/* Is this cap removed? Only while a cap Legendary for it sits in your sockets (selling it brings the cap back). */
function uncapped(run,k){return!!(run&&run.augs&&run.augs.some(a=>AUG[a.id]&&AUG[a.id].uncap===k))}
function capOf(run,k){if(uncapped(run,k)){const U=RULES.uncapped||{};return k==='spd'?(U.speed||1600):k==='spin'?(U.spin||120):k==='blades'?(U.blades||16):k==='volley'?(U.volley||40):100}return baseCap(k)+capRaise(run,k)}
/* Cap tune-ups (tuneUps entries with "cap"): each purchase raises that cap by its amount for the rest of the run. Armor's cap never goes past 95%. */
function capRaise(run,k){if(!run||!run.tune)return 0;let r=0;for(const id in TUNE)if(TUNE[id].cap===k)r+=TUNE[id].amount*(run.tune[id]||0);return k==='armor'?Math.min(r,95-baseCap(k)):r}
/* Impact frames (DATA.impact). The simulation only reports big hits; ui.js decides what to show. */
const IMP=DATA.impact&&DATA.impact.enabled!==false&&Array.isArray(DATA.impact.levels)&&DATA.impact.levels.length?DATA.impact:null;
const IMP_MIN=IMP?Math.min.apply(null,IMP.levels.map(l=>l.minPercentOfMaxHp)):Infinity;
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const dkeys=o=>Object.keys(o).filter(k=>k[0]!=='_');
let UID=0;
/* Seeded random. o is any object with a numeric .rs field (a run, or a throwaway {rs}). */
function rnd(o){let a=o.rs=(o.rs+0x6D2B79F5)|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}
const pick=(o,arr)=>arr[rnd(o)*arr.length|0];
/* Short form of any number the player sees: 950, 1.5k, 12.3k, 456k, 4.56M, 7.89B, 1.23T, then 1.23e15. Infinity shows as INF, a broken number as ?.
   Below 1000 it rounds up, so an enemy on 0.3 HP shows 1. Used by ui.js for every number on screen. */
const SUFFIX=['','k','M','B','T'];
function short(n){
 if(n!==n)return'?';if(n===Infinity)return'INF';if(n===-Infinity)return'-INF';
 const sg=n<0?'-':'',a=Math.abs(n);
 if(a<1000)return sg+Math.ceil(a);
 if(a>=1e15)return sg+a.toExponential(2).replace('e+','e').replace(/\.?0+e/,'e');
 let e=Math.floor(Math.log10(a)/3),v=a/Math.pow(1000,e);
 let r=v<10?Math.round(v*100)/100:v<100?Math.round(v*10)/10:Math.round(v);
 if(r>=1000){e++;r=1}
 return e>=SUFFIX.length?sg+a.toExponential(2).replace('e+','e'):sg+r+SUFFIX[e];
}
const f1=n=>Math.abs(n)>=1e4?short(n):(Math.round(n*100)/100).toString();

/* ---------- 1. data tables ---------- */
/* Chill and Freeze (rules.status): an enemy status. Each Chill stack slows the enemy's movement and blades; at chillMax stacks it is Frozen
   (cannot move, swing, shoot or ram) for freezeSeconds (bosses half as long) and the Chill resets. Chill fades over time. */
const ST=Object.assign({chillSlowPercent:5,chillMax:10,chillFadePerSecond:1,freezeSeconds:1,bossFreezePercent:50,shockPercent:4,shockMax:10,shockFadePerSecond:1},RULES.status||{});
/* Lightning (rules.lightning): hits from shock augments and Shock damage. Each adds a Shock stack; a Lightning kill jumps to the nearest enemy
   within range for percent% more damage than the last link, up to max links, with "Chain ×n" from showAt and impact frames at heavyAt and massiveAt. */
const LTN=Object.assign({percent:50,max:8,range:220,showAt:2,heavyAt:4,massiveAt:6},RULES.lightning||{});
/* Placeholders any text may use, on top of its own values. */
const GLOBALS={miniPower:RULES.minis.powerPercent,miniMax:RULES.minis.safetyLimit||60,poisonDps:RULES.combat.poisonDamagePerStackPerSecond,burnDps:RULES.combat.burnDamagePerStackPerSecond,critMult:RULES.player.critMult,armorCap:RULES.combat.armorMaxReductionPercent,chillSlow:ST.chillSlowPercent,shockPct:ST.shockPercent,shockMax:ST.shockMax,lightningPct:LTN.percent,lightningMax:LTN.max,chillMax:ST.chillMax,freezeSeconds:ST.freezeSeconds,burnPower:RULES.combat.burnPowerPercentPerStack||0};
{const _vc=((DATA.augments||{}).vcontract||{}).values||{};Object.assign(GLOBALS,{bleedPct:_vc.bleedPercent||0,bleedBoss:_vc.bossPercent==null?100:_vc.bossPercent,bleedFade:_vc.fadePercent||0})}   // Vampiric Contract: the Bleed keyword
function tpl(s,vals){return String(s==null?'':s).replace(/\{(\w+)\}/g,(m,k)=>vals&&k in vals?f1v(vals[k]):k in GLOBALS?f1v(GLOBALS[k]):m)}
function f1v(v){return typeof v==='number'?f1(v):String(v)}
/* Weapon variants (weaponName, weaponText, weaponTip in the data): an augment, tune-up, trophy or item can have its own name and card text for one
   weapon (Fists, Bow). def.name and def.desc then follow the weapon being played: WCUR.f() names it (ui.js sets it to the current run's weapon;
   headless runs leave it null, so the base name and text). baseName and baseDesc keep the defaults; nameW and descW the variants. */
const WCUR={f:null};
const curWeapon=()=>WCUR.f?WCUR.f():null;
function wVariants(o,d,vals){
 o.baseName=o.name;o.baseDesc=o.desc;if(o.tip!=null)o.baseTip=o.tip;
 if(d.weaponText){o.descW={};for(const w in d.weaponText)if(w[0]!=='_')o.descW[w]=tpl(d.weaponText[w],vals)}
 if(d.weaponName){o.nameW={};for(const w in d.weaponName)if(w[0]!=='_')o.nameW[w]=d.weaponName[w]}
 if(d.weaponTip){o.tipW={};for(const w in d.weaponTip)if(w[0]!=='_')o.tipW[w]=d.weaponTip[w]}
 const pick=(m,b)=>function(){const w=curWeapon();return w&&this[m]&&this[m][w]!=null?this[m][w]:this[b]};
 if(o.nameW)Object.defineProperty(o,'name',{get:pick('nameW','baseName'),enumerable:true,configurable:true});
 if(o.descW)Object.defineProperty(o,'desc',{get:pick('descW','baseDesc'),enumerable:true,configurable:true});
 if(o.tipW)Object.defineProperty(o,'tip',{get:pick('tipW','baseTip'),enumerable:true,configurable:true});
 return o}
/* cap.weaponText: the cap's wording on that weapon's card (Torque: the Bow has its own max), so capText follows the weapon like desc does. */
function capVariants(o,c,vals){if(!c.weaponText)return;o.baseCapText=o.capText;o.capTextW={};for(const w in c.weaponText)if(w[0]!=='_')o.capTextW[w]=tpl(c.weaponText[w],vals);
 Object.defineProperty(o,'capText',{get(){const w=curWeapon();return w&&this.capTextW[w]!=null?this.capTextW[w]:this.baseCapText},enumerable:true,configurable:true})}
/* A def's name or text for a given weapon (the Unlocks tab lists every version). */
function nameFor(o,w){return o.nameW&&o.nameW[w]||o.baseName||o.name}
function descFor(o,w){return o.descW&&o.descW[w]||o.baseDesc||o.desc}

const WEAPONS={};
for(const k of dkeys(DATA.weapons)){const w=DATA.weapons[k];
 WEAPONS[k]={id:k,name:w.name,blurb:w.blurb,type:w.fists?null:w.type,pow:w.power,reach:w.reach,spin:w.spin,spd:w.speed,blades:w.blades,fist:!!w.fists,fireEvery:w.fireEvery||1.1,kb:w.knockback!=null?w.knockback:(!w.fists&&DATA.weaponTypes[w.type]?DATA.weaponTypes[w.type].knockback:0),impact:w.impact||0,rampDef:w.ramp||{},ramp:tpl(w.rampText,w.ramp)}}
const WDEF={};
for(const k of dkeys(DATA.weaponTypes)){const d=DATA.weaponTypes[k];WDEF[k]={cd:d.hitCooldown,kb:d.knockback,th:d.thickness,stun:d.stun}}
/* Your bows (one per weapon you carry) fire together on every shot and aim a little apart so each can be seen; other weapons are spread around the ball. */
function wOpt(W,i,n,ft0){return W.type==='bow'?{ang:0,side:(i-(n-1)/2)*11,ft:ft0}:{ang:i*TAU/n,ft:ft0+i*.35}}   // side: a bow's offset across its aim, in arena units (drawing and where its arrows start)
function mkW(type,pow,len,spin,o){const d=WDEF[type];return Object.assign({type,pow,len,spin,dir:1,ang:0,cd:0,cdMax:d.cd,kb:d.kb,th:d.th,stun:d.stun||0,pcd:0,every:1.9,ft:1},o)}
function mkBall(o){const b=Object.assign({id:++UID,x:AW/2,y:AH/2,vx:0,vy:0,r:18,team:1,hp:10,spd:200,body:0,armor:0,ws:[],poison:0,burn:0,inv:0,stun:0,bcd:0,flash:0,aim:RULES.combat.homing,col:'#888899',alive:true},o);b.hp=Math.max(1,Math.round(b.hp));b.maxhp=b.hp;b.m=b.r*b.r/324;return b}
function launch(S,b){const a=rnd(S.rsrc)*TAU;b.vx=Math.cos(a)*b.spd;b.vy=Math.sin(a)*b.spd}

/* ---------- 2. enemies and bosses ---------- */
function unitFromData(d){return{about:d.about||'',aboutEndless:d.aboutEndless||'',name:d.name,cost:d.cost,min:d.minTier,minT:d.minTier||1,pack:!!d.pack,hp:d.hp,r:d.radius,spd:d.speed,body:d.bodyDamage||0,armor:d.armor||0,col:d.color,
 w:(d.weapons||[]).map(w=>[w.type,w.power,w.reach,w.spin,w.fireEvery,w.thickness]),ramp:d.ramp||null,bomb:d.bombDamage||0,bombR:d.bombRadius||85,split:d.splitsInto||null,splitN:d.splitCount||2,heal:d.healPerSecond||0,spawns:d.spawns||null,v:d.values||{}}}
const ENEMY={};
for(const k of dkeys(DATA.enemies))ENEMY[k]=unitFromData(DATA.enemies[k]);
/* Enemy behaviours, by enemy id (added with boss and enemy draft 1). tick(S,b,dt,v) every step, onWall(S,b,v) when it hits a wall. v is the enemy's
   "values" in the data. Every attack has a visible wind-up: b.tele (seconds of a flash, drawn by ui.js) and b.pause (stands still). */
const towards=(b,t,spd)=>{const dx=t.x-b.x,dy=t.y-b.y,d=Math.hypot(dx,dy)||1;b.vx=dx/d*spd;b.vy=dy/d*spd};
/* Rams (pool balls in The Eight Ball's rack, and Grunts in endless mode). Numbers: enemies.pool.values. A ram winds up (standing still, flashing)
   while its path shows: a straight line toward you that bounces off walls ramBounces times (b.ramPts). Then it charges along it at ramSpeed with no
   wall jitter, so it follows the line unless something gets in the way. Hitting your side while ramming deals ×ramDamageMult body damage and
   knocks hard (ramKnock), which marks your ball as knocked (pockets). The ram ends at the last bounce, on a hit, or after ramMaxSeconds. */
const RAMV=()=>ENEMY.pool?ENEMY.pool.v:null;
function ramTrace(b,dx,dy,n){let x=b.x,y=b.y;const r=b.r,pts=[[x,y]];
 for(let k=0;k<n;k++){let t=Infinity;if(dx>1e-6)t=Math.min(t,(AW-r-x)/dx);if(dx<-1e-6)t=Math.min(t,(r-x)/dx);if(dy>1e-6)t=Math.min(t,(AH-r-y)/dy);if(dy<-1e-6)t=Math.min(t,(r-y)/dy);
  if(!isFinite(t))break;t=Math.max(0,t);x+=dx*t;y+=dy*t;pts.push([x,y]);if(x<=r+.01||x>=AW-r-.01)dx=-dx;if(y<=r+.01||y>=AH-r-.01)dy=-dy}
 return pts}
/* A ball stalled by a pocket: 0 for PK.stall seconds, then climbs back to 1 over PK.climb seconds. */
function stallF(S,b){if(b.stall==null)return 1;const P=S.pockets||{},st=b.stallS!=null?b.stallS:(P.stall||0),cl=b.stallC!=null?b.stallC:(P.climb||1),k=S.t-b.stall;   // b.stallS/stallC: this stall's own lengths (The Samurai's cut)
 if(k<st)return 0;const f=(k-st)/cl;if(f>=1){b.stall=null;b.stallS=b.stallC=null;return 1}return f}
function endRam(b){b.ram=null;b.wind=0;b.ramPts=null;b.dashT=0}
function ramTick(S,b,dt,v,freq){
 if(b.frozen>0||b.stun>0){if(b.ram||b.wind)endRam(b);return}
 if(b.ram){b.ram.t+=dt;if(b.ram.t>v.ramMaxSeconds)endRam(b);return}
 if(b.wind){if(b.pause>0)return;b.wind=0;b.ramPts=ramTrace(b,b.ramDir[0],b.ramDir[1],v.ramBounces);   // released: retrace from where it stands now
  const sp=v.ramSpeed*(b.angry?v.angrySpeedPercent/100:1);b.vx=b.ramDir[0]*sp;b.vy=b.ramDir[1]*sp;b.dashT=99;b.dashX=sp/Math.max(1,b.spd);b.ram={n:0,t:0};return}
 b.ait=(b.ait==null?(.5-rnd(S.rsrc))*v.ramEvery:b.ait)+dt*(freq||1);   // first ram after 0.5 to 1.5 times ramEvery, so the rack doesn't all charge at once
 if(b.ait>=v.ramEvery&&S.player.alive){b.ait=0;const p=S.player,dx=p.x-b.x,dy=p.y-b.y,d=Math.hypot(dx,dy)||1;b.ramDir=[dx/d,dy/d];b.ramPts=ramTrace(b,dx/d,dy/d,v.ramBounces);
  b.wind=1;b.pause=v.ramWindup;b.tele=v.ramWindup}}
/* One of The Eight Ball's pool balls: n 1 to 7 solid, 9 to 15 striped. All the same size and HP; big ones (bigRadiusX, bigHpX) ram along
   marked paths. Bumping your ball shoves it with solidImpact or stripeImpact (and marks it as knocked, for the pockets). */
function poolBall(S,n,x,y,big){const P=ENEMY.pool,pv=P.v,cols=DATA.theme.poolBalls||['#f2c230','#2457d6','#d83a3a','#7b3fb0','#f08a24','#22984a','#8a2a2a'];
 const EV=(BOSS.eight&&BOSS.eight.v)||{},e=spawnEnemy(S,'pool',x,y,{hp:P.hp*S.hs*(big?pv.bigHpX:1)*(n>8?(pv.stripeHpX||1):1)*(EV.ballHpPercent||100)/100,r:P.r*(big?pv.bigRadiusX:1)});if(EV.ballDamagePercent!=null)e.dmgMul=EV.ballDamagePercent/100;   // 12-06: longer, not harder
 e.num=n;e.stripe=n>8;if(e.stripe)e.armor+=(pv.stripeArmor||0)*S.ds;e.col=cols[(n>8?n-9:n-1)%cols.length];
 e.impact=e.stripe?pv.stripeImpact:pv.solidImpact;e.big=!!big;e.vx=e.vy=0;e.pause=pv.rackPause;if(big)e.m=e.r*e.r/324;return e}
function ramWall(S,b,v){if(b.ram&&++b.ram.n>=v.ramBounces)endRam(b)}
const ENEMY_CODE={
 pool:{tick(S,b,dt,v){if(b.big)ramTick(S,b,dt,v,1)},onWall(S,b,v){ramWall(S,b,v)}},
 grunt:{tick(S,b,dt){const v=RAMV();if(S.endlessFight&&v)ramTick(S,b,dt,v,v.ramEvery/(v.gruntRamEvery||v.ramEvery))},onWall(S,b){if(RAMV())ramWall(S,b,RAMV())}},   // endless mode: Grunts ram along marked paths
 swarm:{tick(S,b,dt,v){let x=0,y=0,n=0;for(const o of S.balls)if(o!==b&&o.alive&&o.kind==='swarm'&&Math.abs(o.x-b.x)<v.flockRange&&Math.abs(o.y-b.y)<v.flockRange){x+=o.x;y+=o.y;n++}
  if(n){b.vx+=(x/n-b.x)*v.flock*dt;b.vy+=(y/n-b.y)*v.flock*dt}}},
 slasher:{tick(S,b,dt,v){if(b.pause>0||b.frozen>0||b.stun>0)return;b.ait=(b.ait||0)+dt;
  if(!b.wind&&b.ait>=v.every){b.ait=0;b.wind=1;b.pause=v.windup;b.tele=v.windup;return}
  if(b.wind){b.wind=0;towards(b,S.player,b.spd*v.dashMult);b.dashT=v.dashSeconds;b.dashX=v.dashMult}}},
 stabber:{tick(S,b,dt,v){b.ready=S.t>=(b.dodgeT||0);if(!b.ready||b.frozen>0||b.stun>0)return;const p=S.player;
  for(const w of p.ws){if(w.type==='bow'||w.type==='shield')continue;if(dSegPt(seg(p,w),b.x,b.y)<b.r+v.dodgeRange){const dx=b.x-p.x,dy=b.y-p.y,d=Math.hypot(dx,dy)||1,side=rnd(S.rsrc)<.5?1:-1;
   b.vx=(-dy/d*side+dx/d*.4)*b.spd*v.dodgeMult;b.vy=(dx/d*side+dy/d*.4)*b.spd*v.dodgeMult;b.dashT=v.dodgeSeconds;b.dashX=v.dodgeMult;b.dodgeT=S.t+v.cooldown;b.tele=.15;count(S,'dodges');return}}}},
 lancer:{tick(S,b,dt,v){const w=b.ws[0];if(!w)return;const p=S.player;let d=Math.atan2(p.y-b.y,p.x-b.x)-w.ang;d=Math.atan2(Math.sin(d),Math.cos(d));w.mult=Math.abs(d)<v.braceArc?v.braceMult:1}},
 brute:{tick(S,b,dt,v){if(b.frozen>0||b.stun>0||b.pause>0)return;if(b.charging){if(b.dashT<=0)b.charging=0;return}b.ait=(b.ait||0)+dt;
  if(!b.wind&&b.ait>=v.every){b.ait=0;b.wind=1;b.pause=v.windup;b.tele=v.windup;return}
  if(b.wind){b.wind=0;b.charging=1;towards(b,S.player,b.spd*v.chargeMult);b.dashT=v.chargeSeconds;b.dashX=v.chargeMult}},
  onWall(S,b,v){if(!b.charging)return;b.charging=0;b.dashT=0;b.stun=v.stunSeconds;fx(S,{k:'ring',x:b.x,y:b.y,r:b.r+16,col:DATA.theme.effects.spark});snd(S,'impact');count(S,'bruteStuns')}},
 archer:{tick(S,b,dt,v){const p=S.player,dx=b.x-p.x,dy=b.y-p.y,d=Math.hypot(dx,dy)||1;if(d<v.keepAway){b.noAim=1;b.vx+=dx/d*v.flee*dt;b.vy+=dy/d*v.flee*dt}else b.noAim=0}},
 bomber:{tick(S,b,dt,v){if(b.fuse!=null){b.fuse-=dt;b.tele=.1;if(b.fuse<=0&&b.alive){b.fuse=null;b.hp=0;kill(S,b)}return}
  for(const o of S.balls)if(o.alive&&o.team===0&&Math.hypot(o.x-b.x,o.y-b.y)<v.triggerRange+o.r+b.r){b.fuse=v.fuseSeconds;snd(S,'zap');return}}},
 medic:{tick(S,b,dt,v){const m=b.healT;if(!m||!m.alive||b.cutT>S.t)return;
  for(const o of S.balls){if(!o.alive||o.team!==0)continue;for(const w of o.ws){if(w.type==='bow')continue;if(segX(seg(o,w),[b.x,b.y,m.x,m.y])){b.cutT=S.t+v.cutSeconds;b.healT=null;fx(S,{k:'spark',x:(b.x+m.x)/2,y:(b.y+m.y)/2});snd(S,'parry');count(S,'tethersCut');return}}}}},
 guard:{tick(S,b,dt,v){const p=S.player;let m=null;for(const o of S.balls)if(o.alive&&o.team===1&&o!==b&&o.kind!=='guard'&&o.hp<o.maxhp*v.hurtPercent/100&&(!m||o.hp/o.maxhp<m.hp/m.maxhp))m=o;   // only guards allies that are hurt
  for(const w of b.ws){if(w.spin0==null)w.spin0=w.spin;w.spin=m?0:w.spin0;   // alone: the shield spins as normal, so it can always be hit
   if(m){let d=Math.atan2(p.y-b.y,p.x-b.x)-w.ang;d=Math.atan2(Math.sin(d),Math.cos(d));const mx=v.turn*dt;w.ang+=clamp(d,-mx,mx)}}   // guarding: turns its shield toward you, not instantly
  if(!m||b.frozen>0||b.stun>0){b.noAim=0;return}b.noAim=1;const dx=p.x-m.x,dy=p.y-m.y,d=Math.hypot(dx,dy)||1,tx=m.x+dx/d*(m.r+b.r+v.gap),ty=m.y+dy/d*(m.r+b.r+v.gap);
  const ex=tx-b.x,ey=ty-b.y,ed=Math.hypot(ex,ey);if(ed>4){b.vx+=ex/ed*v.steer*dt;b.vy+=ey/ed*v.steer*dt}}},
 crusher:{tick(S,b,dt,v){if(b.frozen>0||b.stun>0)return;b.ait=(b.ait||0)+dt;if(b.ait<v.every)return;b.ait=0;b.pause=v.warning;b.tele=v.warning;
  S.marks.push({x:b.x,y:b.y,r:v.slamRadius,t:v.warning,t0:v.warning,pow:v.slamDamage*S.ds,src:b})}},
};
/* Elite enemies (rules.elites): from fromTier on, a normal fight may give one enemy a modifier, shown on the fight preview. */
const ELITE=Object.assign({fromTier:3,chancePercent:35,gold:2,armor:3,swiftPercent:40,vampiricPercent:20,volatileDamage:12,volatileRadius:70,wardSeconds:5},RULES.elites||{});
const ELITE_MODS=['armored','swift','vampiric','volatile','warded'];
function makeElite(S,b,mod){b.elite=mod;if(mod==='armored')b.armor+=ELITE.armor*S.ds;else if(mod==='swift')b.spd*=1+ELITE.swiftPercent/100;else if(mod==='vampiric')b.vamp=ELITE.vampiricPercent/100;else if(mod==='volatile')b.volatile=1;else if(mod==='warded')b.ward=S.t+ELITE.wardSeconds}
/* Special behaviour for bosses, by id. A boss in the data with no entry here is a plain big enemy.
   Hooks: onSpawn(S,b,v) once; tick(S,b,dt,v) every step; onDeath(S,b,v); onPlayerBounce(S,playerBall,v). v is the boss's "values". */
const crackArmor=(S,b,v)=>{if(!(b.armor>0))return;b.armor=Math.max(0,b.armor-v.crack*S.ds);fx(S,{k:'burst',x:b.x,y:b.y,col:'#c9bfdc',n:10});snd(S,'parry');count(S,'cracks');S.bossNote=tpl(DATA.text.armorLeft||'Armor {n}',{n:Math.round(b.armor/S.ds*10)/10})};
/* Boss weapon ramp (rules.scaling.bossRampPercent): a boss weapon that hits one of your balls ramps like the player's weapon of the same type.
   Power steps are a share of the boss weapon's own Power (the player weapon's step over its base Power), so they keep pace with tier scaling.
   A boss with no weapons ramps like Bare Fists: +Speed and body damage per wall bounce. A boss's data "ramp" can name another weapon or "none". */
const RAMP_OF={katana:'sword'},BRAMP={};
for(const k of dkeys(DATA.weapons)){const w=DATA.weapons[k],key=w.fists?'fists':w.type;if(!BRAMP[key])BRAMP[key]=Object.assign({base:w.power},w.ramp||{})}
const bossRampX=()=>{const p=RULES.scaling.bossRampPercent;return(p==null?100:p)/100};
function bossRampOn(S,b){return!!(b&&b.boss&&S.bossDef&&S.bossDef.ramp!=='none'&&bossRampX()>0)}
// Bosses keep a Ramp cap (Spin ×4, Reach 220, Speed +180%): they have no stat caps, unlike you.
function bossRamp(S,b,w){if(!bossRampOn(S,b))return;const D=BRAMP[RAMP_OF[w.type]||w.type];if(!D)return;const x=bossRampX()*(b.rampX||1);   // rampX: Perpetual Motion on The Reflection
 if(w.pow0==null){w.pow0=w.pow;w.spin0b=w.spin}
 if(D.power)w.pow+=w.pow0*D.power/Math.max(1,D.base)*x;
 if(D.mult)w.rmult=(w.rmult||0)+D.mult*x;
 if(D.spinPercent)w.spin=Math.min(w.spin0b*(D.maxSpinMultiplier||4),w.spin+w.spin0b*D.spinPercent/100*x);
 if(D.reach)w.len=Math.min(D.maxReach||220,w.len+D.reach*x);
 if(D.hitsPerArrow)w.arr=(w.arr||0)+x/D.hitsPerArrow;
 count(S,'bossRamp')}
function bossFistRamp(S,b){if(!bossRampOn(S,b)||b.ws.length||(S.bossDef.ramp&&S.bossDef.ramp!=='fists'))return;const D=BRAMP.fists;if(!D||!D.speedPercentPerBounce)return;
 const f0=1+(b.rspd||0),f1=Math.min(1+(D.maxSpeedBonusPercent||180)/100,f0+D.speedPercentPerBounce/100*bossRampX()*(b.rampX||1));if(f1<=f0)return;b.rspd=f1-1;b.spd*=f1/f0;b.body*=f1/f0}
/* Shock on your side (The Storm's lightning arrow): each stack cuts the damage of your hits by shockPercent, up to shockMax. The Talisman blocks it. */
function addPlayerShock(S,t,n){if(!t.alive||t.team!==0||S.talisman||n<=0)return;t.shock=Math.min(ST.shockMax,(t.shock||0)+n);count(S,'shockTaken',n)}
/* Random spots spread over the table for The Eight Ball's balls: away from your ball, the pockets, each other and the other enemies. */
function spreadSpots(S,n,r,skip){const out=[],p=S.player,pk=(S.pockets&&S.pockets.r)||40;
 for(let i=0;i<n;i++){let best=null,bs=-1e9;
  for(let k=0;k<40;k++){const x=r+8+rnd(S.rsrc)*(AW-2*r-16),y=r+8+rnd(S.rsrc)*(AH-2*r-16);let m=Math.hypot(x-p.x,y-p.y)-p.r-r-50;
   for(const c of[[0,0],[AW,0],[0,AH],[AW,AH]])m=Math.min(m,Math.hypot(x-c[0],y-c[1])-pk-r-14);
   for(const o of out)m=Math.min(m,Math.hypot(x-o[0],y-o[1])-2*r-12);
   for(const o of S.balls)if(o.alive&&o.team===1&&o!==skip)m=Math.min(m,Math.hypot(x-o.x,y-o.y)-o.r-r-12);
   if(m>bs){bs=m;best=[x,y]}}
  out.push(best)}
 return out}
const BOWL_PIN=(DATA.theme.page&&DATA.theme.page.chalk)||'#f6f0e4',bowlBall=(S,o)=>o.pin||o.player||o.twin||o===S.boss;   // The Bowling Ball's pins, and the balls whose collisions count for its mult
const nearestWall=b=>{const d=[b.x,AW-b.x,b.y,AH-b.y];return d.indexOf(Math.min.apply(null,d))};   // 0 left, 1 right, 2 top, 3 bottom
const BOSS_CODE={
 /* Hooks a boss can have (all optional): onSpawn, tick, phase2 (once, at half HP), onDeath, onPlayerBounce(S,p,v), onWall(S,b,v) when it hits a wall,
    taken(S,b,amt,kind,type,v) -> the damage it really takes, hitTaken(S,b,hit,v) after one of your hits, blocks(S,b,attacker,v) -> true to stop a blade,
    onEnemyCollide(S,a,b,v), noChill (immune to Chill and Freeze), offAtStart(run,v) -> augments switched off at the start. */
 /* The Bowling Ball (6 Dec 2026, David; a final boss since 12-12). Every every s it stops time (S.bowl.stop: step() then moves nothing; only damage over time,
    Regen and this tick run) and racks pins behind your ball (your ball is the front pin, the rack points at it). It rolls straight at you while
    time is still stopped, and the strike starts time again: damage by distance rolled x its mult, and your ball and the pins fly for
    flightSeconds. Each collision between it, the pins and your ball or twin in that window (and their wall bounces, with wallsCount) adds to its
    mult for the rest of the fight; the mult multiplies all its damage, body hits too. Pins: team 2, b.pin, no HP, no damage (see step()). */
 bowling:{onSpawn(S,b,v){b.bt=Math.max(0,v.every-(v.firstBowl==null?v.every:v.firstBowl));b.bmult=1;b.body0=b.body;S.bowl=null;S.bossNote=''},
  start(S,b,v){const p=S.player;if(!p.alive)return;
   let ux=b.x-p.x,uy=b.y-p.y;const d=Math.hypot(ux,uy)||1;ux/=d;uy/=d;const px=-uy,py=ux;   // u: from your ball toward it; the rack sits behind you
   const pr=Math.min(p.r,v.pinMaxRadius||p.r),g=v.pinGap||0,s=2*pr+g,rg=s*Math.sqrt(3)/2,a1=Math.sqrt(Math.max(0,Math.pow(p.r+pr+g,2)-s*s/4)),n=(b.p2?v.pinsPhase2:v.pins)-1;
   const spots=[];for(let k=1;spots.length<n&&k<9;k++)for(let j=0;j<=k&&spots.length<n;j++){const ax=a1+(k-1)*rg,lat=(j-k/2)*s;spots.push([p.x-ux*ax+px*lat,p.y-uy*ax+py*lat])}   // rows of 2, 3, 4 (5) behind you
   const q=[];for(const[x,y]of spots){if(x<pr||x>AW-pr||y<pr||y>AH-pr){count(S,'bowlSkipWall');continue}   // a pin in a wall, an enemy (it too), a Mitosis twin or a Mini Hut doesn't appear
    if(S.balls.some(o=>o.alive&&(o.team===1||o.twin||o.hut)&&Math.hypot(o.x-x,o.y-y)<o.r+pr)){count(S,'bowlSkipBall');continue}q.push([x,y])}
   S.bowl={stop:true,phase:'freeze',t:0,dx:-ux,dy:-uy,dist:0,q,qi:0,pr,pins:[],hits:0,walls:0,pair:{},n:q.length,x0:b.x,y0:b.y};
   b.vx=b.vy=0;S.bossNote=DATA.text.bowlStop||'Time stop';fx(S,{k:'ring',x:b.x,y:b.y,r:AW*.7,col:'#b9a7ff'});snd(S,'timestop');count(S,'bowlStops')},
  pop(S,W,x,y){for(const o of S.balls)if(o.alive&&o.mini&&!o.hut&&Math.hypot(o.x-x,o.y-y)<o.r+W.pr){o.alive=false;fx(S,{k:'burst',x:o.x,y:o.y,col:o.col,n:8});count(S,'bowlMinis')}   // a Mini under a pin is destroyed
   const m=mkBall({team:2,pin:true,kind:'pin',x,y,r:W.pr,hp:1,spd:0,aim:0,col:BOWL_PIN});m.born=S.t;S.balls.push(m);W.pins.push(m);fx(S,{k:'ring',x,y,r:W.pr+6,col:'#ffffff'});snd(S,'clack')},
  strike(S,b,v){const W=S.bowl,p=S.player;W.stop=false;W.phase='flight';W.t=0;
   if(!p.alive)return;
   const dx=p.x-b.x,dy=p.y-b.y,d=Math.hypot(dx,dy)||1,nx=dx/d,ny=dy/d,dmg=v.bowlDamage*S.ds*(1+W.dist/100*v.perHundredPercent/100)*b.bmult,hp0=p.hp;
   if(IMP&&S.juice){S.fx.push({k:'impact',pct:1e4,x:p.x,y:p.y,dmg});S.hold=true}   // the biggest impact frame
   S.esrc='bowl';enemyHit(S,b,p,dmg);S.esrc=null;b.bcd=Math.max(b.bcd||0,.6);count(S,'bowlStrikes');count(S,'bowlDamage',Math.max(0,hp0-p.hp));W.dmg=dmg;
   if(p.alive){p.vx=nx*v.launchSpeed;p.vy=ny*v.launchSpeed;p.dashT=v.flightSeconds;p.dashX=v.launchSpeed/Math.max(1,p.spd);p.stall=null;p.knockT=S.t}   // sent flying for the whole window
   const ro=Math.max(b.spd,v.rollSpeed*(v.rollOnPercent||0)/100);b.vx=W.dx*ro;b.vy=W.dy*ro;b.dashT=.6;b.dashX=ro/Math.max(1,b.spd);b.noAim=1;   // it ploughs on into the pins
   fx(S,{k:'ring',x:p.x,y:p.y,r:p.r+46,col:'#ffffff'});fx(S,{k:'burst',x:p.x,y:p.y,col:'#ffffff',n:26});fx(S,{k:'strike',x:p.x,y:p.y,dmg});snd(S,'strike');
   S.bossNote=tpl(DATA.text.bowlStrike||'Strike! {n} hits',{n:0})},
  count(S,a,b,vn){   // vn below minImpact: two balls resting together, not a knock
   const W=S.bowl,k=a.id<b.id?a.id+'-'+b.id:b.id+'-'+a.id;if(vn<(S.bossDef.v.minImpact||0)||S.t<(W.pair[k]||0))return;W.pair[k]=S.t+(S.bossDef.v.pairCooldown||0);W.hits++;count(S,'bowlPair:'+[a,b].map(o=>o.pin?'pin':o===S.boss?'boss':'you').sort().join('-'));
   S.bossNote=tpl(DATA.text.bowlStrike||'Strike! {n} hits',{n:W.hits});fx(S,{k:'spark',x:(a.x+b.x)/2,y:(a.y+b.y)/2})},
  wall(S,o){const W=S.bowl,v=S.bossDef.v,k='w'+o.id;if(!v.wallsCount||S.t<(W.pair[k]||0))return;W.pair[k]=S.t+(v.pairCooldown||0);W.walls++},
  end(S,b,v){const W=S.bowl;if(!W)return;S.bowl=null;b.noAim=0;
   for(const m of W.pins)if(m.alive){m.alive=false;fx(S,{k:'burst',x:m.x,y:m.y,col:'#ffffff',n:5})}   // the pins vanish when the flight ends
   if(!b.alive)return;
   const gain=W.hits*v.multPerCollision+(v.wallsCount?W.walls*(v.multPerWall||0):0);b.bmult+=gain;b.body=b.body0*b.bmult;count(S,'bowlHits',W.hits);count(S,'bowlWalls',W.walls);
   if(S.bowlLog)S.bowlLog.push({t:S.t,dist:Math.round(W.dist),dmg:W.dmg||0,hits:W.hits,walls:W.walls,pins:W.n,mult:b.bmult});   // tests
   S.bossNote=tpl(DATA.text.bowlMult||'Mult ×{mult}',{mult:Math.round(b.bmult*10)/10});if(gain>0)fx(S,{k:'ring',x:b.x,y:b.y,r:b.r+30,col:DATA.theme.page.mult})},
  tick(S,b,dt,v){const W=S.bowl,C=BOSS_CODE.bowling;
   if(W&&W.phase==='freeze'){W.t+=dt;const F=v.freezeSeconds,k=Math.min(W.q.length,Math.floor(W.t/(F*.6)*W.q.length)+1);   // pins pop in over the first 60% of the stop
    while(W.qi<k){const s=W.q[W.qi++];C.pop(S,W,s[0],s[1])}
    if(W.t>=F){W.phase='roll';W.rt=0;S.bossNote=DATA.text.bowlRoll||'Bowling'}return}
   if(W&&W.phase==='roll'){const p=S.player;W.rt+=dt;if(!p.alive){C.end(S,b,v);return}
    const st=v.rollSpeed*dt,gap=Math.hypot(p.x-b.x,p.y-b.y)-p.r-b.r,mv=Math.max(0,Math.min(st,gap));   // stops at the touch
    b.x=clamp(b.x+W.dx*mv,b.r,AW-b.r);b.y=clamp(b.y+W.dy*mv,b.r,AH-b.r);W.dist+=mv;b.vx=W.dx*v.rollSpeed;b.vy=W.dy*v.rollSpeed;
    if(gap<=st||W.rt>=v.rollMaxSeconds)C.strike(S,b,v);return}
   if(W&&W.phase==='flight'){W.t+=dt;if(W.t>=v.flightSeconds)C.end(S,b,v);return}
   if(b.frozen>0||b.stun>0||!S.player.alive)return;b.bt+=dt;if(b.bt>=(b.p2?v.everyPhase2:v.every)){b.bt=0;C.start(S,b,v)}},
  onDeath(S,b,v){BOSS_CODE.bowling.end(S,b,v)},
  phase2(S,b,v){}},
 /* The Pinball (12-06 David; a final boss since 12-12). Bare Fists-like ramp with no cap: every wall bounce adds speedPercentPerBounce% of its base Speed,
    and its body damage grows with its Speed (body0 x speed / base speed). Bumpers (S.bumpers, static discs; every ball bounces off them, kicked
    to bumperKick x its speed): when it hits one it gains bumperSpeedPercent% more Speed and its next hit on you deals +nextHitPercent%
    (b.pnext, used in enemyHit). Phase 2 adds bumpers up to bumpersPhase2, and your ball hitting a bumper stuns it for stunSeconds (then
    stunCooldown before the next): stunned, your ball deals no damage with its weapon, body hits, shots or effects (playerHit), and your blades
    pass through enemies. The Talisman does not stop it. */
 pinballboss:{onSpawn(S,b,v){b.spd0=b.spd;b.body0=b.body;b.pramp=0;b.pnext=0;S.bumpers=[];S.pinStun=0;S.pinStunCd=0;BOSS_CODE.pinballboss.add(S,v,v.bumpers);S.bossNote=''},
  add(S,v,n){const L=[[.5,.25],[.5,.75],[.25,.5],[.75,.5]];while(S.bumpers.length<Math.min(n,L.length)){const q=L[S.bumpers.length],B={x:AW*q[0],y:AH*q[1],r:v.bumperRadius,hit:-9};S.bumpers.push(B);fx(S,{k:'ring',x:B.x,y:B.y,r:B.r+16,col:'#ffd34d'})}},
  bump(S,o,B,v,imp,nx,ny){B.hit=S.t;B.imp=imp||0;B.nx=nx||1;B.ny=ny||0;   // B.imp/nx/ny: how hard and from where, for the squash (ui.js)
   const sp=Math.hypot(o.vx,o.vy),k=v.bumperKick||1;if(sp>0){o.vx*=k;o.vy*=k}if(o.player||o===S.boss)snd(S,'clack');
   if(o===S.boss){o.pramp+=v.bumperSpeedPercent/100;o.pnext=v.nextHitPercent/100;count(S,'pinBumps');fx(S,{k:'ring',x:B.x,y:B.y,r:B.r+14,col:'#ffd34d'});if(!(S.pinStun>S.t))S.bossNote=DATA.text.pinCharged||'Charged';return}
   if(o.player&&S.boss&&S.boss.alive&&S.boss.p2&&S.t>=S.pinStunCd){o.stun=v.stunSeconds;S.pinStun=S.t+v.stunSeconds;S.pinStunCd=S.pinStun+(v.stunCooldown||0);count(S,'pinStuns');
    fx(S,{k:'ring',x:o.x,y:o.y,r:o.r+20,col:'#ffd34d'});snd(S,'zap');S.bossNote=DATA.text.pinStunned||'Stunned: no damage'}},
  onWall(S,b,v){b.pramp+=v.speedPercentPerBounce/100},
  tick(S,b,dt,v){b.spd=b.spd0*(1+b.pramp);const sp=Math.max(b.spd,Math.hypot(b.vx,b.vy));b.body=b.body0*(1+(sp/b.spd0-1)*(v.damageSpeedPercent==null?100:v.damageSpeedPercent)/100);   // damage from Speed (damageSpeedPercent% of the Speed gain), no cap
   S.bossNote2=tpl(DATA.text.pinSpeed||'Speed {n}',{n:Math.round(b.spd)});
   if(S.pinStun&&S.t>=S.pinStun){S.pinStun=0;S.bossNote=''}if(S.ach)S.ach.pinTop=Math.max(S.ach.pinTop||0,sp)},
  phase2(S,b,v){BOSS_CODE.pinballboss.add(S,v,v.bumpersPhase2);S.bossNote=DATA.text.pinTilt||'Tilt'}},
 bulwark:{onSpawn(S,b,v){S.bossNote=tpl(DATA.text.armorLeft||'Armor {n}',{n:Math.round(b.armor/S.ds*10)/10})},
  hitTaken(S,b,c,v){if(c.crit)crackArmor(S,b,v)},onWall(S,b,v){if(b.knockT!=null&&S.t-b.knockT<v.slamWindow){b.knockT=null;crackArmor(S,b,v)}},
  phase2(S,b,v){b.sc=0},tick(S,b,dt,v){if(!b.p2)return;b.sc+=dt;b.shieldOn=(b.sc%v.shieldEvery)<v.shieldSeconds},
  blocks(S,b,att,v){if(!b.shieldOn)return false;let d=Math.atan2(att.y-b.y,att.x-b.x)-Math.atan2(b.vy,b.vx);d=Math.atan2(Math.sin(d),Math.cos(d));return Math.abs(d)<v.shieldArc}},
 hydra:{onDeath(S,b,v){const g=b.gen||0;if(g<v.generations)for(let i=0;i<v.children;i++){const c=spawnEnemy(S,b.kind,b.x+(i%2?14:-14),b.y+(i>1?14:0),{hp:b.maxhp*v.childHpPercent/100,r:b.r*v.childSizePercent/100,gen:g+1,spd:b.spd*v.childSpeedPercent/100,body:b.body*v.childBodyDamagePercent/100,noBoss:true});c.boss=true}},
  onEnemyCollide(S,a,b,v){if(a.kind!=='hydra'||b.kind!=='hydra'||!a.alive||!b.alive||(a.gen||0)!==(b.gen||0)||S.t-a.born<v.mergeAfter||S.t-b.born<v.mergeAfter)return;   // same-size heads only
   const k=a.hp>=b.hp?a:b,l=k===a?b:a;k.hp+=l.hp;k.maxhp+=l.maxhp;k.r=Math.min(BOSS.hydra.r,k.r/(v.childSizePercent/100));k.m=k.r*k.r/324;k.gen=Math.max(0,Math.min(k.gen||0,l.gen||0)-1);k.born=S.t;
   l.alive=false;fx(S,{k:'ring',x:k.x,y:k.y,r:k.r+18,col:k.col});snd(S,'clack');count(S,'merges')}},
 reflect:{offAtStart:run=>[run.augs[0]],
  /* Copies your weapon, then takes your top augment and uses it (see ECHO below); at half HP it gives it back and takes your second, at 25% your third. */
  onSpawn(S,b,v){const P=S.P,W=P.W;b.spd=P.spd*v.speedPercent/100;if(W.fist||S.talisman){b.body=Math.max(4,P.pow*v.fistBodyPercent/100)}else for(let i=0;i<P.blades;i++)b.ws.push(mkW(W.type,Math.max(3,P.pow*v.powerPercent/100),Math.min(P.reach,v.maxReach),Math.min(P.spin,v.maxSpin),{ang:Math.PI+i*TAU/P.blades,dir:-1,every:v.bowFireEvery}));
   b.refl=true;b.hpK=b.maxhp/Math.max(1,P.hp);S.rK=b.hpK;b.rampX=1;b.rk=1;S.echo=null;BOSS_CODE.reflect.copy(S,b,v,0)},
  copy(S,b,v,i){let a=S.lock?null:S.run.augs[i];if(a&&isVoid(a.id))a=null;   // never a Void augment
  if(i>0)setOff(S,[a]);const d=a&&AUG[a.id];b.rk=1+(d?(rarRank(d)+1)*(v.perRarityPercent||0)/100:0);if(d&&S.ach&&d.rar!==MYTH_RAR&&d.rar>S.ach.reflRar)S.ach.reflRar=d.rar;
   echoSet(S,b,d?a:null);const E=S.echo;S.bossNote=d?tpl(DATA.text.copying||'Took {name}',{name:d.name}):'';S.bossNote2='';   // David 12-10: no line saying what the stolen augment does for it (was echoLine(...))
   if(d)fx(S,{k:'zap',x1:S.player.x,y1:S.player.y,x2:b.x,y2:b.y})},
  phase2(S,b,v){BOSS_CODE.reflect.copy(S,b,v,1);b.ph=2},
  tick(S,b,dt,v){if(b.ph===2&&b.hp<b.maxhp*.25){b.ph=3;BOSS_CODE.reflect.copy(S,b,v,2);fx(S,{k:'ring',x:b.x,y:b.y,r:110,col:b.col})}if(S.echo&&b.alive)echoCall(S,b,'tick',dt)},
  onWall(S,b,v){if(b!==S.boss)return;const n=echoIs(S,'hyper')?S.echo.v.count||2:1;for(let k=0;k<n;k++){if(k)bossFistRamp(S,b);echoCall(S,b,'wall')}},   // Hyperbounce: its bounces count twice
  taken(S,b,amt,kind,type,v){return b===S.boss&&S.echo&&S.echo.h.taken?echoCall(S,b,'taken',amt,kind,type):amt},
  onPlayerBounce(S,p,v){if(S.boss&&S.boss.alive)echoCall(S,S.boss,'slam',p)},
  onDeath(S,b,v){if(b===S.boss&&S.echo)echoSet(S,b,null)}},
 /* The Magnet. Phase 1: pulls your ball in, harder up close. Phase 2: every flipEvery seconds it pushes, and a push is its hold move: your ball is
    held in place (the Talisman blocks it) while your projectiles in flight (and any you fire meanwhile) and your Minis are sucked onto it. When they
    have all arrived, or after holdSeconds if you have none, or at holdMaxSeconds at the latest, it shoots your ball away at launchSpeed. Each wall
    bounce of the launch (launchBounces of them) hurts you for launchDamage (scaled by tier), +perCaughtPercent% for each projectile and Mini caught.
    Caught projectiles are used up; Minis are let go. Meanwhile it pulls its allies in. */
 magnet:{tick(S,b,dt,v){const p=S.player,dx=b.x-p.x,dy=b.y-p.y,d=Math.hypot(dx,dy)||1,M=BOSS_CODE.magnet,T=DATA.text;
   if(b.hold){M.holding(S,b,dt,v);return}
   if(b.launchN>0&&S.t>b.launchEnd)b.launchN=0;
   if(b.p2&&!(b.launchN>0)){b.ft=(b.ft||0)+dt;if(b.ft>=v.flipEvery&&!(b.frozen>0)){b.ft=0;M.startHold(S,b,v);return}}
   let f=v.pull*(1+v.closeBonusPercent/100*Math.max(0,1-d/v.closeRange));if(b.launchN>0)f=0;
   p.vx+=dx/d*f*dt;p.vy+=dy/d*f*dt},
  startHold(S,b,v){const p=S.player;if(S.talisman){S.bossNote=DATA.text.talismanBlocked||'Talisman';fx(S,{k:'ring',x:b.x,y:b.y,r:150,col:'#7fdcff'});return}
   b.hold={t:0,caught:0,mini:new Set(),hv:[p.vx,p.vy]};p.held=1;fx(S,{k:'ring',x:p.x,y:p.y,r:p.r+30,col:'#7fdcff'});fx(S,{k:'zap',x1:b.x,y1:b.y,x2:p.x,y2:p.y});snd(S,'zap');count(S,'magnetHolds');
   S.bossNote=DATA.text.magnetHold||'Held'},
  holding(S,b,dt,v){const H=b.hold,p=S.player,R=p.r+(v.clumpRadius||22);H.t+=dt;p.pause=Math.max(p.pause||0,dt*2);p.vx=p.vy=0;
   if(!p.alive){b.hold=null;return}
   let left=0;
   for(const q of S.projs){if(q.dead||q.team!==0)continue;const qx=p.x-q.x,qy=p.y-q.y,qd=Math.hypot(qx,qy)||1;
    if(qd<R){q.dead=true;H.caught++;fx(S,{k:'spark',x:q.x,y:q.y});continue}
    left++;const sp=Math.max(v.suckSpeed,Math.hypot(q.vx,q.vy));q.vx=qx/qd*sp;q.vy=qy/qd*sp;q.ang=Math.atan2(q.vy,q.vx);q.life=Math.max(q.life,1);q.bn=Math.max(q.bn||0,1)}
   for(const m of S.balls){if(!m.alive||!m.mini)continue;const mx=p.x-m.x,my=p.y-m.y,md=Math.hypot(mx,my)||1;
    if(md<R+m.r){if(!H.mini.has(m.id)){H.mini.add(m.id);H.caught++}m.vx*=.5;m.vy*=.5;continue}
    left++;m.vx=mx/md*v.suckSpeed;m.vy=my/md*v.suckSpeed}
   for(const e of S.balls)if(e.alive&&e.team===1&&e!==b){const ex=b.x-e.x,ey=b.y-e.y,ed=Math.hypot(ex,ey)||1;e.vx+=ex/ed*v.pull*dt;e.vy+=ey/ed*v.pull*dt}
   if(H.t%.5<dt)fx(S,{k:'ring',x:p.x,y:p.y,r:p.r+14+Math.min(30,H.caught*3),col:'#7fdcff'});
   S.bossNote=H.caught?tpl(DATA.text.magnetCaught||'Held: {n} caught',{n:H.caught}):(DATA.text.magnetHold||'Held');
   const done=H.t>=v.holdMaxSeconds||(left===0&&(H.caught>0?H.t>=v.holdMinSeconds:H.t>=v.holdSeconds));
   if(done)BOSS_CODE.magnet.launch(S,b,v)},
  launch(S,b,v){const H=b.hold,p=S.player;b.hold=null;p.held=0;p.pause=0;
   const dx=p.x-b.x,dy=p.y-b.y,d=Math.hypot(dx,dy)||1;p.vx=dx/d*v.launchSpeed;p.vy=dy/d*v.launchSpeed;p.dashT=v.launchSeconds;p.dashX=v.launchSpeed/Math.max(1,p.spd);p.stall=null;
   b.launchN=v.launchBounces;b.launchEnd=S.t+v.launchSeconds;b.launchDmg=v.launchDamage*S.ds*(1+v.perCaughtPercent/100*H.caught);b.ft=0;
   fx(S,{k:'ring',x:p.x,y:p.y,r:p.r+40,col:b.col});fx(S,{k:'burst',x:p.x,y:p.y,col:'#7fdcff',n:20});snd(S,'impact');count(S,'magnetLaunches');if(H.caught)count(S,'magnetCaught',H.caught);
   S.bossNote=''},
  onPlayerBounce(S,p,v){const b=S.boss;if(!b||!(b.launchN>0)||S.t>b.launchEnd)return;b.launchN--;const hp=p.hp;enemyHit(S,b,p,b.launchDmg);
   fx(S,{k:'ring',x:p.x,y:p.y,r:p.r+20,col:b.col});snd(S,'impact');count(S,'launchHits');if(b.launchN<=0)p.dashT=Math.min(p.dashT,.2)},
  phase2(S,b,v){b.ft=v.flipEvery-1}},
 nullb:{disablesTopAugment:true,offAtStart:run=>[run.augs[0]],
  onSpawn(S,b,v){b.idx=0;S.bossNote=S.lock?DATA.text.padlocked||'Padlocked':tpl(DATA.text.nullSocket||'Socket {n} off',{n:1})},
  tick(S,b,dt,v){const n=S.run.augs.length;if(n<2||S.lock)return;b.mt=(b.mt||0)+dt;if(b.mt<v.moveEvery)return;b.mt=0;b.idx=(b.idx+1)%n;
   const list=[S.run.augs[b.idx]];if(b.p2)list.push(S.run.augs[(b.idx+1)%n]);setOff(S,list);fx(S,{k:'ring',x:b.x,y:b.y,r:90,col:b.col});snd(S,'zap');
   S.bossNote=tpl(DATA.text.nullSocket||'Socket {n} off',{n:b.p2?(b.idx+1)+'+'+((b.idx+1)%n+1):b.idx+1})},
  phase2(S,b,v){const n=S.run.augs.length;if(n<2||S.lock)return;setOff(S,[S.run.augs[b.idx],S.run.augs[(b.idx+1)%n]]);S.bossNote=tpl(DATA.text.nullSocket||'Socket {n} off',{n:(b.idx+1)+'+'+((b.idx+1)%n+1)})}},
 glacier:{noChill:true,   // your own hits on it slow you: a stack each, all gone slowSeconds after your last hit (the Talisman blocks it)
  /* Touching it Chills your ball (contactChill stacks, at most every contactCooldown s; Chill slows your ball and blades); at freezeAt stacks you are
     Frozen for contactFreeze s. Your Chill fades like an enemy's. The Talisman blocks it. */
  onContact(S,b,p,v){if(S.talisman||!p.alive||p.frozen>0||S.t<(p.gcd||0))return;p.gcd=S.t+v.contactCooldown;p.chill=(p.chill||0)+v.contactChill;count(S,'chillTaken',v.contactChill);
   fx(S,{k:'ring',x:p.x,y:p.y,r:p.r+8,col:DATA.theme.effects.freeze||'#d9f4ff'});
   if(p.chill>=v.freezeAt){p.chill=0;p.frozen=v.contactFreeze;count(S,'frozenTaken');fx(S,{k:'burst',x:p.x,y:p.y,col:DATA.theme.effects.freeze||'#d9f4ff',n:16});snd(S,'zap')}},
  hitTaken(S,b,c,v){if(S.talisman||!/^(weapon|body|proj)$/.test(c.src)||S.hitOwner)return;b.slowN=(b.slowN||0)+1;b.slowT=S.t+(v.slowSeconds||3);S.chill=Math.max(v.slowestPercent/100,1-b.slowN*v.slowPercent/100);if(b.slowN===1||b.slowN%3===0)fx(S,{k:'ring',x:S.player.x,y:S.player.y,r:S.player.r+12,col:DATA.theme.effects.freeze||'#d9f4ff'})},
  tick(S,b,dt,v){if(b.slowN&&S.t>=b.slowT){b.slowN=0;S.chill=1}},
  taken(S,b,amt,kind,type,v){return kind==='burn'?amt*v.burnTakenX:amt},
  onWall(S,b,v){if(b.p2&&S.ice.length<v.maxPatches)S.ice.push({x:b.x,y:b.y,r:v.iceRadius,t:v.iceSeconds,t0:v.iceSeconds,freeze:v.freezeSeconds,cd:v.iceCooldown})},phase2(){}},
 queen:{tick(S,b,dt,v){{let n=0;for(const e of S.balls)if(e.alive&&e.kind==='swarm')n++;if(b.arm0==null)b.arm0=b.armor;b.armor=b.arm0+n*(v.armorPerSwarm||0)*S.ds;b.dmgMul=1+n*(v.damagePerSwarmPercent||0)/100;b.swarmN=n}   // 12-06: per Swarmling alive
  b.st=(b.st||0)+dt;if(b.st>=v.spawnEvery/(b.p2?2:1)){b.st=0;let n=0;for(const e of S.balls)if(e.alive&&e.team===1)n++;if(n<v.maxEnemiesAlive&&b.def.spawns)spawnEnemy(S,b.def.spawns,b.x,b.y+b.r)}
   for(const e of S.balls)if(e.alive&&e.kind==='swarm'&&S.t-(e.born||0)>=v.growAfter){e.alive=false;const g=spawnEnemy(S,'grunt',e.x,e.y,{hp:ENEMY.grunt.hp*S.hs*v.grownHpPercent/100});fx(S,{k:'ring',x:g.x,y:g.y,r:g.r+10,col:g.col});count(S,'grown')}},
  taken(S,b,amt,kind,type,v){if(b.p2&&S.balls.some(e=>e.alive&&e.kind==='swarm'))return amt*(1+v.frenzyTakenPercent/100);return amt},
  phase2(S,b,v){S.bossNote=DATA.text.queenFrenzy||'Frenzy'}},
 furnace:{onPlayerBounce(S,p,v){if(p.inv>0)return;const hot=S.hotWalls&&S.hotWalls.includes(nearestWall(p)),d=p.maxhp*(hot&&v.hotPercent!=null?v.hotPercent:v.hpPercent*(hot?v.hotMult||1:1))/100;
   p.hp-=d;p.flash=.1;if(S.ach)S.ach.furnaceHp+=d/p.maxhp;text(S,p.x,p.y-p.r,d,'burn');if(hot)fx(S,{k:'ring',x:p.x,y:p.y,r:p.r+14,col:DATA.theme.damageText.burn});if(p.hp<=0){S.achBy='furnace';playerDown(S);S.achBy=null}},
  taken(S,b,amt,kind,type,v){if(kind==='burn'){if(v.burnHealPercent>0)heal(S,b,amt*v.burnHealPercent/100);return 0}return amt},   // burnHealPercent above 0 makes Burn heal it
  phase2(S,b,v){b.wt=v.rotateEvery},tick(S,b,dt,v){if(!b.p2)return;b.wt+=dt;if(b.wt<v.rotateEvery)return;b.wt=0;const a=rnd(S.rsrc)*4|0;let c=rnd(S.rsrc)*3|0;if(c>=a)c++;S.hotWalls=[a,c]}},
 storm:{tick(S,b,dt,v){b.st=(b.st||0)+dt;if(b.st>=v.strikeEvery){b.st=0;const p=S.player,n=(v.strikeCount||1)+Math.min(v.maxExtra,b.extra||0)+(b.p2?1:0);b.extra=0;
   for(let i=0;i<n;i++)S.marks.push({x:clamp(p.x+p.vx*.5+(rnd(S.rsrc)-.5)*(90+i*40),40,AW-40),y:clamp(p.y+p.vy*.5+(rnd(S.rsrc)-.5)*(90+i*40),40,AH-40),r:v.radius,t:v.warning,t0:v.warning,pow:v.damage*S.ds,src:b})}
   /* Lightning arrow: bounces off walls, passes through your balls, hits and Shocks them. Its Ramp is the Bow's: more arrows per volley. */
   if(v.arrowEvery&&!(b.frozen>0)){b.at=(b.at||0)+dt;if(b.at>=v.arrowEvery&&S.player.alive){b.at=0;const p=S.player,a0=Math.atan2(p.y-b.y,p.x-b.x),nv=Math.min(RULES.projectiles.maxPerVolley,(v.arrowCount||1)+Math.floor(b.arr||0));
    for(let i=0;i<nv;i++){const a=a0+(i-(nv-1)/2)*(v.arrowSpread||.3),c=Math.cos(a),s=Math.sin(a);S.projs.push({x:b.x+c*(b.r+6),y:b.y+s*(b.r+6),vx:c*v.arrowSpeed,vy:s*v.arrowSpeed,r:6,team:1,pow:v.arrowDamage*S.ds,owner:b,bn:v.arrowBounces,life:v.arrowSeconds,ang:a,bolt:true,pierce:true,shock:v.arrowShock,rehit:v.arrowRehit||.6,hitT:{},stormRamp:true})}
    snd(S,'zap');count(S,'stormArrows')}}},
  hitTaken(S,b,c,v){if(hasTag(c,'shock'))b.extra=(b.extra||0)+1},taken(S,b,amt,kind,type,v){if(kind==='shock')b.extra=(b.extra||0)+1;return amt},
  phase2(S,b,v){S.bossNote=DATA.text.stormPairs||'Double strikes'}},
 /* The Gavel: its hammer knocks far harder than normal. If your ball hits a wall soon after one of its blows, you lose a share of Max HP.
    Max HP (knockback resistance) and size keep you from flying as far. Phase 2: leaps and slams, knocking every ball away. */
 gavel:{onSpawn(S,b,v){for(const w of b.ws)w.kb*=v.knockMult},
  onPlayerBounce(S,p,v){const hm=p.knockT!=null&&S.t-p.knockT<=v.window,jp=p.gavJ!=null&&S.t-p.gavJ<=(v.jumpWindow||v.window);if(!(hm||jp)||p.inv>0)return;p.knockT=null;p.gavJ=null;if(jp)count(S,'gavelJumpSlams');const d=p.maxhp*v.hpPercent/100;p.hp-=d;p.flash=.12;if(S.ach)S.ach.gavelSlams++;
   text(S,p.x,p.y-p.r,d,'hurt');fx(S,{k:'ring',x:p.x,y:p.y,r:p.r+22,col:DATA.theme.page.mult});snd(S,'impact');count(S,'hurt');if(p.hp<=0)playerDown(S)},
  phase2(S,b,v){b.slt=v.slamEvery-1},tick(S,b,dt,v){if(!b.p2||b.frozen>0)return;b.slt+=dt;if(b.slt<v.slamEvery)return;b.slt=0;b.pause=v.slamWarning;b.tele=v.slamWarning;b.jump={t0:S.t,T:v.slamWarning};   // ui.js draws the leap from b.jump
   S.marks.push({x:b.x,y:b.y,r:v.slamRadius,t:v.slamWarning,t0:v.slamWarning,pow:v.slamDamage*S.ds,knock:v.slamKnock,src:b,gavel:true,launch:v.jumpLaunchSpeed,flight:v.jumpFlightSeconds})}},
 /* The Samurai: every v.every seconds it draws and slashes v.slashes times (more in phase 2). Each slash winds up with its path shown, then dashes along it.
    Each of your balls it passes through loses hpPercent of its own Max HP through Armor (enemyHit with pierce), with the biggest impact frame on your ball.
    Burst damage staggers it (taken). Debuff while it lives: no lifesteal (S.noLeech) and Regen cut (S.regenX); the Talisman blocks it. */
 samurai:{onSpawn(S,b,v){b.ait=v.every*.5;b.seq=0;b.dlog=[];if(S.talisman){S.bossNote=DATA.text.talismanBlocked||'Talisman';return}S.noLeech=true;S.noHealAll=true},   // 12-06 (David): no healing of any kind, Regen included
  endSlash(b){b.slash=null;b.wind=0;b.ramPts=null;b.dashT=0},
  start(S,b,v){const w=b.p2?v.windupPhase2:v.windup;b.wind=1;b.pause=w;b.tele=w;b.windT=w;BOSS_CODE.samurai.aim(S,b,v,w)},
  /* Aim (6 Dec 2026, David: more accurate): where your ball will be when the dash can reach it, following its bounces off the walls
     (the dash leaves after rem more seconds of wind-up, then travels at dashSpeed). leadPercent: 100 = that point, 0 = straight at you.
     During the first trackPercent of the wind-up the marked path keeps following you; after that it is locked, so the warning stays fair. */
  aim(S,b,v,rem){const p=S.player,k=stallF(S,p),fold=(x,lo,hi)=>{const L=hi-lo;if(L<=0)return lo;let u=(x-lo)%(2*L);if(u<0)u+=2*L;return lo+(u>L?2*L-u:u)},
   at=t=>[fold(p.x+p.vx*k*t,p.r,AW-p.r),fold(p.y+p.vy*k*t,p.r,AH-p.r)];let tx=p.x,ty=p.y;
   for(let t=0;t<=2.5;t+=1/60){const q=at(rem+t);if(Math.hypot(q[0]-b.x,q[1]-b.y)<=v.dashSpeed*t+b.r*.5||t+1/60>2.5){tx=q[0];ty=q[1];break}}
   const ld=(v.leadPercent==null?100:v.leadPercent)/100;tx=p.x+(tx-p.x)*ld;ty=p.y+(ty-p.y)*ld;
   const dx=tx-b.x,dy=ty-b.y,d=Math.hypot(dx,dy)||1;b.sDir=[dx/d,dy/d];b.ramPts=ramTrace(b,dx/d,dy/d,v.dashBounces)},
  next(S,b,v){BOSS_CODE.samurai.endSlash(b);b.seq--;if(b.seq>0)b.gap=v.between;else if(S.bossNote===(DATA.text.samuraiDraw||'Drawing'))S.bossNote=''},
  cut(S,b,o,v){const amt=o.maxhp*v.hpPercent/100;if(o.inv>0)return;
   if(IMP&&S.juice&&o.player){S.fx.push({k:'impact',pct:1e4,x:o.x,y:o.y,dmg:amt});S.hold=true}   // the biggest impact frame on your ball
   enemyHit(S,b,o,amt,true);if(o.alive&&b.body>0&&!(b.bcd>0)){S.esrc='body';enemyHit(S,b,o,b.body);S.esrc=null;b.bcd=RULES.combat.enemyBodyHitCooldown}count(S,'slashHits');   // the body hit it used to land by ramming into you (it passes through now)
 if(o.player)count(S,'slashHitsYou');fx(S,{k:'ring',x:o.x,y:o.y,r:o.r+22,col:b.col});fx(S,{k:'burst',x:o.x,y:o.y,col:b.col,n:16});snd(S,'impact');
   if(o.alive){if(v.stallSeconds!=null){o.stall=S.t;o.stallS=v.stallSeconds;o.stallC=v.climbSeconds;o.knockT=null}else{knock(S,o,b.x,b.y,v.knock);o.knockT=S.t}}},   // stopped dead, then speeds back up (faster than a pocket)
  tick(S,b,dt,v){const C=BOSS_CODE.samurai,stag=S.t<(b.stagUntil||0);
   if(!stag&&S.bossNote===(DATA.text.samuraiStagger||'Staggered'))S.bossNote='';
   if(b.frozen>0||stag){if(b.slash||b.wind)C.endSlash(b);if(stag)b.seq=0;return}   // staggered or Frozen: the slashes are cancelled
   if(b.slash){b.slash.t+=dt;
    for(const o of S.balls.slice())if(b.slash&&o.alive&&o.team===0&&!b.slash.hit.has(o.id)&&Math.hypot(o.x-b.x,o.y-b.y)<o.r+b.r+4){b.slash.hit.add(o.id);C.cut(S,b,o,v);if(S.done)return}
    if(b.slash&&b.slash.t>v.dashMaxSeconds)C.next(S,b,v);return}
   if(b.wind){if(b.pause>0&&b.windT&&b.pause>b.windT*(1-(v.trackPercent||0)/100))C.aim(S,b,v,b.pause);if(b.pause>0||b.stun>0)return;b.wind=0;b.ramPts=ramTrace(b,b.sDir[0],b.sDir[1],v.dashBounces);b.vx=b.sDir[0]*v.dashSpeed;b.vy=b.sDir[1]*v.dashSpeed;b.dashT=99;b.dashX=v.dashSpeed/Math.max(1,b.spd);b.slash={n:0,t:0,hit:new Set()};snd(S,'parry');return}
   if(b.stun>0)return;
   if(b.seq>0){b.gap-=dt;if(b.gap<=0)C.start(S,b,v);return}
   b.ait+=dt;if(b.ait>=v.every&&S.player.alive){b.ait=0;b.seq=b.p2?v.slashesPhase2:v.slashes;S.bossNote=DATA.text.samuraiDraw||'Drawing';C.start(S,b,v)}},
  onWall(S,b,v){if(b.slash&&++b.slash.n>=v.dashBounces)BOSS_CODE.samurai.next(S,b,v)},
  taken(S,b,amt,kind,type,v){if(S.t<(b.stagUntil||0))amt*=1+v.staggerTakenPercent/100;
   b.dlog.push([S.t,amt]);while(b.dlog.length&&b.dlog[0][0]<S.t-v.staggerWindow)b.dlog.shift();
   if(v.staggerPercent>0&&S.t>=(b.stagCd||0)){let s=0;   // staggerPercent 0 (since 12-01): The Samurai can't be staggered
    for(const q of b.dlog)s+=q[1];
    if(s>=b.maxhp*v.staggerPercent/100){b.stagUntil=S.t+v.staggerSeconds;b.stagCd=S.t+v.staggerCooldown;b.stun=Math.max(b.stun||0,v.staggerSeconds);b.dlog.length=0;BOSS_CODE.samurai.endSlash(b);b.seq=0;b.ait=0;
     S.bossNote=DATA.text.samuraiStagger||'Staggered';fx(S,{k:'ring',x:b.x,y:b.y,r:b.r+30,col:DATA.theme.page.gold});fx(S,{k:'burst',x:b.x,y:b.y,col:DATA.theme.page.gold,n:20});snd(S,'impact');count(S,'staggers');
     if(IMP&&S.juice){S.fx.push({k:'impact',pct:IMP_MIN,x:b.x,y:b.y,dmg:amt});S.hold=true}}}
   return amt},
  phase2(S,b,v){}},
 /* The Clockwork: open (no arms, can be hurt) for openSeconds, then spins: invulnerable and immune to statuses, with clockarm blades out. The spin lasts
    from maxSpin (you dealt nothing while it was open) down to minSpin (you dealt fullDamagePercent of its Max HP or more). Its arms are three clock hands:
    hour (short, slow, hits hardest), minute (twice as long, faster) and second (reaches past the arena, fastest, weakest). Hands can't be parried and
    don't stop arrows: they pass through your ball, hitting it (ghost weapons, no knockback). Phase 2: the hands spin faster. */
 clockwork:{onSpawn(S,b,v){b.cs='open';b.ct=v.openSeconds;b.dealt=0},
  arms(S,b,v){const k=b.p2?1+(v.phase2SpinPercent||0)/100:1,far=Math.hypot(AW,AH);b.ws=[];
   [['hour',0],['minute',TAU/3],['second',2*TAU/3]].forEach(([h,a])=>{const len=v[h+'Reach']>0?v[h+'Reach']:far;
    b.ws.push(mkW('clockarm',v[h+'Power']*S.ds,len,v[h+'Spin']*k,{ang:a,dir:1,hand:h,ghost:1,kb:0,th:v[h+'Thickness']||WDEF.clockarm.th}))})},
  tick(S,b,dt,v){b.ct-=dt;const T=DATA.text;
   if(b.cs==='open'){if(b.ct<=v.windSeconds)b.tele=Math.max(b.tele||0,.05);S.bossNote=tpl(T.clockOpen||'Open {s}s',{s:Math.max(0,Math.ceil(b.ct))});
    if(b.ct<=0){const f=Math.min(1,b.dealt/Math.max(1,b.maxhp*v.fullDamagePercent/100));b.cs='spin';b.ct=v.maxSpin-(v.maxSpin-v.minSpin)*f;b.spinFor=b.ct;b.dealt=0;BOSS_CODE.clockwork.arms(S,b,v);
     b.inv=.05;b.ward=S.t+.05;fx(S,{k:'ring',x:b.x,y:b.y,r:b.r+v.hourReach,col:b.col});snd(S,'zap');count(S,'clockSpins');count(S,'clockSpinTime',b.ct)}}
   else{b.inv=Math.max(b.inv||0,.05);b.ward=S.t+.05;S.bossNote=tpl(T.clockSpin||'Winding {s}s',{s:Math.max(0,Math.ceil(b.ct))});
    if(v.gravity>0&&!(b.frozen>0))for(const o of yours(S)){if(o.fixed||o.held||!o.alive)continue;const dx=b.x-o.x,dy=b.y-o.y,d=Math.hypot(dx,dy)||1,f=v.gravity*(1+(v.gravityClosePercent||0)/100*Math.max(0,1-d/(v.gravityCloseRange||1)));o.vx+=dx/d*f*dt;o.vy+=dy/d*f*dt}   // gravity while it spins (David 12-06): pulls your balls into its hands, harder up close
    if(b.ct<=0){b.cs='open';b.ct=v.openSeconds;b.ws=[];b.inv=0;b.ward=0;fx(S,{k:'ring',x:b.x,y:b.y,r:b.r+20,col:DATA.theme.page.gold});snd(S,'clack')}}},
  taken(S,b,amt,kind,type,v){if(b.cs==='open')b.dealt+=amt;return amt},
  phase2(S,b,v){}},
 /* The Thief: takes your bonus weapons (more than your weapon starts with) off your ball for the fight and swings them as your weapon type, with its Ramp.
    Nothing to steal (or a Talisman): fights with its own dagger. Phase 2: faster. */
 thief:{onSpawn(S,b,v){const P=S.P,W=P.W,p=S.player,n=W.fist?0:Math.max(0,p.ws.length-W.blades);
   if(n>0&&!S.talisman){p.ws.splice(p.ws.length-n,n);P.blades=p.ws.length;bonusSpinLost(S,P,P.blades-W.blades);if(W.type==='bow')p.ws.forEach((w,i)=>{w.side=wOpt(W,i,p.ws.length,0).side});else p.ws.forEach((w,i)=>{w.ang=i*TAU/p.ws.length});
    for(let i=0;i<n;i++)b.ws.push(mkW(W.type,Math.max(3,P.pow*v.stealPowerPercent/100),Math.min(P.reach,v.maxReach),Math.min(P.spin,v.maxSpin),{ang:Math.PI+i*TAU/n,dir:-1,every:v.bowFireEvery}));
    b.stole=n;S.bossNote=n===1?(DATA.text.thiefStoleOne||'Stole 1 weapon'):tpl(DATA.text.thiefStole||'Stole {n} weapons',{n});fx(S,{k:'zap',x1:p.x,y1:p.y,x2:b.x,y2:b.y});count(S,'stolen',n)}
   else{const bw=DATA.bosses.thief.baseWeapon||{type:'dagger',power:9,reach:38,spin:8};b.ws.push(mkW(bw.type,bw.power*S.ds,bw.reach,bw.spin,{ang:rnd(S.rsrc)*TAU}));
    let a=null;if(!S.lock&&!(n>0))for(const x of S.run.augs)if(AUG[x.id]&&(!a||rarRank(AUG[x.id])>rarRank(AUG[a.id])))a=x;   // no bonus weapon: your highest-rarity augment, the top one on a tie
    if(a){setOff(S,[a]);const k=1+(rarRank(AUG[a.id])+1)*v.augPerRarityPercent/100;for(const w of b.ws)w.pow*=k;b.body*=k;b.stoleAug=a.id;S.bossNote=tpl(DATA.text.thiefStoleAug||'Stole {name}',{name:AUG[a.id].name});fx(S,{k:'zap',x1:p.x,y1:p.y,x2:b.x,y2:b.y});count(S,'stolenAug')}
    else S.bossNote=n>0?(DATA.text.talismanBlocked||'Talisman'):S.lock&&S.run.augs.length?(DATA.text.padlocked||'Padlocked'):(DATA.text.thiefOwn||'Nothing to steal')}},
  phase2(S,b,v){const k=1+v.ragePercent/100;b.spd*=k;for(const w of b.ws){w.spin*=k;if(w.spin0b)w.spin0b*=k}}},
 /* The Eight Ball: invulnerable while any of its balls live. It racks with the 7 solids; clearing them costs it clearPercent of its Max HP and the
    7 stripes arrive (bigCount of them big, ramming along marked paths). Once they are gone it is alone, and can be pocketed. */
 eight:{onSpawn(S,b,v){S.pockets={r:v.pocketRadius,window:v.pocketWindow,bossPercent:v.bossPercent,bossCooldown:v.bossCooldown,stall:v.stallSeconds,climb:v.climbSeconds};b.dmgT={};b.phase='alone';
   if(!v.rack||!ENEMY.pool)return;b.phase='solids';
   const pv=ENEMY.pool.v,d=pv.rackSpacing,ax=AW*pv.rackX,rows=[[1],[2,3],[4,8,5],[6,7]];   // the solids' rack, apex toward you, the Eight Ball in the middle
   if(v.spread){const sp=spreadSpots(S,8,Math.max(b.r,ENEMY.pool.r),b);b.x=sp[0][0];b.y=sp[0][1];b.vx=b.vy=0;b.pause=pv.rackPause;for(let n=1;n<=7;n++)poolBall(S,n,sp[n][0],sp[n][1],false);return}   // spread: every ball at its own spot
   rows.forEach((row,i)=>row.forEach((n,j)=>{const x=ax+i*d*.866,y=AH/2+(j-(row.length-1)/2)*d;if(n===8){b.x=x;b.y=y;b.vx=b.vy=0;b.pause=pv.rackPause}else poolBall(S,n,x,y,false)}))},
  taken(S,b,amt,kind,type,v){if(!b.rage){b.dmgT[type]=(b.dmgT[type]||0)+amt;return amt}return type===b.resist?amt*(1-v.resistPercent/100):amt},
  tick(S,b,dt,v){
   const allies=S.balls.some(e=>e.alive&&e.team===1&&!e.boss);
   if(allies){b.inv=Math.max(b.inv||0,.1);b.ward=S.t+.1;S.bossNote=DATA.text.eightShielded||'Invulnerable'}   // shielded while its balls live
   else if(b.phase==='solids'){b.phase='stripes';S.bossNote='';b.inv=0;b.ward=0;   // rack cleared: it loses a share of Max HP and the stripes arrive
    const amt=Math.min(b.maxhp*v.clearPercent/100,b.hp-1),ar=b.armor;b.armor=0;S.hitKey='src:rackclear';damage(S,b,amt,'aoe');S.hitKey=null;b.armor=ar;fx(S,{k:'ring',x:b.x,y:b.y,r:110,col:DATA.theme.page.gold});snd(S,'impact');
    const pv=ENEMY.pool.v,d=pv.rackSpacing,left=S.player.x>AW/2,ax=left?AW*(1-pv.rackX)-30:AW*pv.rackX+30,rows=[[9],[10,11],[12,13,14,15]],big=[];
    const nums=[9,10,11,12,13,14,15];while(big.length<v.bigCount&&nums.length)big.push(nums.splice(rnd(S.rsrc)*nums.length|0,1)[0]);
    if(v.spread){const sp=spreadSpots(S,7,ENEMY.pool.r*pv.bigRadiusX,null);[9,10,11,12,13,14,15].forEach((n,i)=>{const e=poolBall(S,n,sp[i][0],sp[i][1],big.includes(n));fx(S,{k:'ring',x:e.x,y:e.y,r:e.r+12,col:e.col})})}
    else rows.forEach((row,i)=>row.forEach((n,j)=>{const x=clamp(ax+(left?-1:1)*i*d*.866,30,AW-30),y=AH/2+(j-(row.length-1)/2)*d,e=poolBall(S,n,x,y,big.includes(n));fx(S,{k:'ring',x:e.x,y:e.y,r:e.r+12,col:e.col})}))}
   else if(b.phase==='stripes'){b.phase='alone';S.bossNote=''}
   if(!b.rage&&b.hp<b.maxhp*v.rageAtHpPercent/100){b.rage=1;b.spd*=v.rageSpeedPercent/100;for(const w of b.ws)w.spin*=v.rageSpinPercent/100;
   fx(S,{k:'ring',x:b.x,y:b.y,r:120,col:DATA.theme.page.mult});
   let best=null;for(const k in b.dmgT)if(!best||b.dmgT[k]>b.dmgT[best])best=k;b.resist=best;if(best)S.bossNote=tpl(DATA.text.resisting||'Resists {type}',{type:(DATA.text.damageTypes||{})[best]||best})}}},
};
/* ---------- The Reflection's stolen augment (since 2026-12-03) ----------
   The augment The Reflection takes works for it the way it works for you, with the same numbers (David: "each augment should do what it does on the
   player to the boss"). Your side becomes its enemies: Poison, Burn, Chill, Shock, stuns and Freezes it applies land on your balls; its Minis are
   Swarmlings. A few conversions keep the two sides comparable:
   - Power: +x Power on your card is +x × powerPercent% on it (it copies your weapon at powerPercent% of your Power).
   - "% Power" effects use its strongest weapon (or its body hit for Fists).
   - Max HP: it counts its Max HP as yours (it is your reflection). HP-sized amounts (heals, regen, Max HP gains, damage turned back at you) move between
     the two sides in proportion: hpK = its Max HP / your Max HP at the start of the fight.
   - Crit: it has your ball's base Crit (rules.player critChancePercent and critMult), so crit augments have something to add to.
   Augments that need something it can't have (gold, sockets, a stat cap, a fight won, a status it can't apply, another augment) do nothing for it.
   The line shown to the player for each augment is in bosses.reflect.echo (data); "none" is used for augments with no effect here.
   Hooks (all optional), each called as h(S,b,E,v,...) with E the echo state (E.st is wiped when it takes a new augment) and v that augment's values:
     gain, lose, tick(dt), wall (its wall bounces), hit(c) before one of its hits lands (c.pow, c.mult, c.crit, c.critP, c.critM, c.miss, c.src),
     after(c,d) once it has landed (d = damage dealt), taken(amt,kind,type) -> damage it takes, contact(o,impact) when it collides with one of your
     balls, kill(o) when it takes one of your balls down, parried(o) when its blade parries one of yours, slam(o) when your ball hits a wall. */
const RFV=()=>DATA.bosses.reflect.values;
const rbp=x=>x*(RFV().powerPercent||100)/100;   // your Power -> its Power
function rPow(b){let m=b.body||0;for(const w of b.ws)m=Math.max(m,w.pow*(w.mult||1)*(1+(w.rmult||0)));return Math.max(m,b.rpow0||0)}   // its Power, for "% Power" effects
const rHp=b=>b.maxhp/(b.hpK||1);   // its Max HP in your units
const yours=S=>S.balls.filter(o=>o.alive&&o.team===0&&!o.preview);
const rMinis=(S,b)=>S.balls.filter(o=>o.alive&&o.rmini===b).length;
/* An effect hit on one of your balls (not one of its hits: no On hit effects), optionally with a Shock stack. */
function rZap(S,b,o,amt,shock,col){if(!o.alive||!(amt>0))return;fx(S,{k:'zap',x1:b.x,y1:b.y,x2:o.x,y2:o.y});const pf=S.echoFx;S.echoFx=1;enemyHit(S,b,o,amt);S.echoFx=pf;if(shock)addPlayerShock(S,o,1);count(S,'echoFx')}
/* A status on one of your balls. The Talisman blocks them, as it blocks the other boss debuffs. */
function rStatus(S,o,k,n){if(!o.alive||o.team!==0||S.talisman||!(n>0))return;
 if(k==='poison')o.poison=(o.poison||0)+n;else if(k==='burn')o.burn=(o.burn||0)+n;
 else if(k==='chill'){if(o.frozen>0)return;o.chill=(o.chill||0)+n;if(o.chill>=ST.chillMax){o.chill=0;o.frozen=ST.freezeSeconds;fx(S,{k:'burst',x:o.x,y:o.y,col:DATA.theme.effects.freeze||'#d9f4ff',n:10})}}
 else if(k==='freeze')o.frozen=Math.max(o.frozen||0,n);else if(k==='stun')o.stun=Math.max(o.stun||0,n);
 count(S,'echo:'+k,n)}
/* HP lost without a hit (Poison, Burn and the like on your balls): ignores Armor, not while immune. */
function rDrain(S,o,d,kind){if(!o.alive||o.inv>0||!(d>0)||S.done)return;o.hp-=d;o.flash=.1;text(S,o.x,o.y-o.r,d,kind);count(S,'taken:'+kind,d);if(o.player)lowHp(S,o);
 if(o.hp<=0){if(o.player){S.achBy='reflect';playerDown(S);S.achBy=null}else{o.alive=false;fx(S,{k:'burst',x:o.x,y:o.y,col:o.col,n:8});if(o.twin)dropHalf(S,o)}}}
function rMini(S,b,x,y,mul){const e=ENEMY.swarm;if(!e)return null;let n=0;for(const o of S.balls)if(o.alive&&o.team===1)n++;if(n>=(RULES.scaling.maxEnemiesPerFight||40)+8)return null;
 const m=spawnEnemy(S,'swarm',x==null?b.x:x,y==null?b.y:y);m.rmini=b;if(mul)m.body*=mul;fx(S,{k:'ring',x:m.x,y:m.y,r:m.r+8,col:b.col});count(S,'echoMinis');return m}
const eMul=(E,o,k,f)=>{if(o[k]==null)return;o[k]*=f;E.undo.push(()=>{o[k]/=f})};
const eAdd=(E,o,k,d)=>{o[k]=(o[k]||0)+d;E.undo.push(()=>{o[k]-=d})};
function eHp(E,b,f){b.maxhp*=f;b.hp*=f;E.undo.push(()=>{b.maxhp/=f;b.hp/=f})}   // keeps its HP share
function eSize(E,b,f){b.r*=f;b.m=b.r*b.r/324;E.undo.push(()=>{b.r/=f;b.m=b.r*b.r/324})}
const wSpin=(E,b,f)=>{for(const w of b.ws){if(w.type==='bow')eMul(E,w,'every',1/f);else{eMul(E,w,'spin',f);if(w.spin0b!=null)eMul(E,w,'spin0b',f)}}};
const wSpd=w=>w.type==='bow'?1/Math.max(.05,w.every)*RFV().bowFireEvery:w.spin;   // the Bow's Spin is its Attack Speed
const spinOf=b=>b.ws.length?Math.max(...b.ws.map(wSpd)):0;
const reachOf=(S,b)=>b.ws.length?Math.max(...b.ws.map(w=>w.type==='bow'?S.P.W.reach*(w.pspd||1):w.len)):0;
const hitSrc=c=>c.src==='weapon'||c.src==='body'||c.src==='proj';
function slowTo(b,E,f){const o=E.st.sf||1;if(f!==o){b.spd*=f/o;E.st.sf=f}}   // a live Speed factor it can take back
function pullIn(S,b,dt,radius,pull){for(const o of yours(S)){if(o.fixed||o.held)continue;const dx=b.x-o.x,dy=b.y-o.y,d=Math.hypot(dx,dy)||1;if(radius&&d>radius+o.r+b.r)continue;o.vx+=dx/d*pull*dt;o.vy+=dy/d*pull*dt}}
const ECHO={
 rubber:{wall(S,b,E,v){E.st.n=Math.min(v.max,(E.st.n||0)+1)},hit(S,b,E,v,c){if(hitSrc(c)&&E.st.n){c.pow+=rbp(v.power*E.st.n);E.st.n=0}}},
 pinball:{wall(S,b,E,v){const o=E.st.s||0,n=Math.min(v.maxPercent,o+v.speedPercent);if(n>o){b.spd*=(1+n/100)/(1+o/100);E.st.s=n}},lose(S,b,E){b.spd/=1+(E.st.s||0)/100}},
 echo:{wall(S,b,E,v){E.st.n=(E.st.n||0)+1;if(E.st.n%v.every)return;fx(S,{k:'ring',x:b.x,y:b.y,r:v.radius,col:DATA.theme.damageText.area});snd(S,'boom');
  for(const o of yours(S))if(Math.hypot(o.x-b.x,o.y-b.y)<v.radius+o.r)rZap(S,b,o,rPow(b)*v.powerPercent/100,1)}},
 corner:{wall(S,b,E,v){E.st.t=S.t},hit(S,b,E,v,c){if(E.st.t!=null&&S.t-E.st.t<=v.window)c.mult*=v.mult}},
 battery:{wall(S,b,E,v){E.st.m=(E.st.m||0)+v.mult},hit(S,b,E,v,c){c.mult+=E.st.m||0}},
 hyper:{},   // handled in the wall hook: its bounces count twice (Fists' Ramp)
 momentum:{hit(S,b,E,v,c){if(hitSrc(c))c.pow+=rbp(Math.hypot(b.vx,b.vy)/v.speedPer)}},
 whet:{hit(S,b,E,v,c){c.pow+=rbp(v.power)}},
 gyro:{gain(S,b,E,v){wSpin(E,b,1+v.percent/100)}},
 carousel:{gain(S,b,E,v){const n=Math.max(0,b.ws.length-S.P.W.blades);if(n)wSpin(E,b,1+n*v.percent/100)}},   // its bonus weapons: more than your weapon starts with
 torque:{gain(S,b,E,v){const W=S.P.W,x=rPow(b)-rbp(W.pow);const bow=W.type==='bow',per=bow&&v.bowPer?v.bowPer:v.per;if(x>0&&W.spin>0&&per>0)wSpin(E,b,1+Math.min(bow&&v.bowMax!=null?v.bowMax:v.max,x/per)/W.spin)}},   // its Power above its copy of your weapon's base, as flat Spin
 handle:{gain(S,b,E,v){for(const w of b.ws){if(w.type==='bow'){if(w.pspd==null)w.pspd=1;eMul(E,w,'pspd',1+v.percent/100)}else eMul(E,w,'len',1+v.percent/100)}}},
 combo:{hit(S,b,E,v,c){if(!hitSrc(c))return;if(E.st.t==null||S.t-E.st.t>v.window)E.st.m=0;c.mult+=E.st.m;E.st.m+=v.mult;E.st.t=S.t}},
 twin:{gain(S,b,E,v){if(!b.ws.length)return;const w0=b.ws[0],n=b.ws.length+v.blades;for(let i=0;i<v.blades;i++){const w=Object.assign({},w0,{cd:0,pcd:0,hitT:undefined,sw:undefined});b.ws.push(w)}
   if(w0.type!=='bow')b.ws.forEach((w,i)=>{w.ang=w0.ang+i*TAU/n});const add=b.ws.slice(-v.blades);E.undo.push(()=>{b.ws=b.ws.filter(w=>!add.includes(w))})},
  wall(S,b,E,v){if(b.ws.length||!bossRampOn(S,b))return;const D=BRAMP.fists,f0=1+(b.rspd||0),f1=Math.min(1+((D&&D.maxSpeedBonusPercent)||180)/100,f0+v.fistRamp/100*bossRampX());if(f1>f0){b.rspd=f1-1;b.spd*=f1/f0;b.body*=f1/f0}}},   // Fists: Quick Hands
 centri:{hit(S,b,E,v,c){const s=spinOf(b);if(s>0)c.pow+=rbp(Math.min(v.max,s*v.power))}},
 parry:{parried(S,b,E,v,o){rZap(S,b,o,rPow(b)*v.powerPercent/100);snd(S,'parry')}},
 glass:{gain(S,b,E,v){eHp(E,b,v.hpPercent/100)},hit(S,b,E,v,c){c.mult*=v.mult}},
 coin:{hit(S,b,E,v,c){c.critP+=v.percent/100}},
 spindoc:{hit(S,b,E,v,c){c.critP+=Math.min(v.max,spinOf(b)*v.percent)/100}},
 eye:{hit(S,b,E,v,c){c.critM+=v.bonus}},
 dice:{hit(S,b,E,v,c){if(!hitSrc(c))return;E.st.n=(E.st.n||0)+1;if(E.st.n%v.every===0)c.crit=true}},
 venom:{after(S,b,E,v,c){if(hitSrc(c))rStatus(S,c.t,'poison',v.stacks)}},
 miasma:{wall(S,b,E,v){for(const o of yours(S))rStatus(S,o,'poison',v.stacks)}},
 match:{after(S,b,E,v,c){if(hitSrc(c))rStatus(S,c.t,'burn',v.stacks)}},
 kindling:{gain(S,b,E,v){for(const o of yours(S))rStatus(S,o,'burn',v.stacks)}},
 afterburner:{wall(S,b,E,v){const o=nearestFoe(S,b);if(o)rStatus(S,o,'burn',v.stacks)}},
 coil:{after(S,b,E,v,c,d){if(!hitSrc(c)||!(d>0))return;E.st.n=(E.st.n||0)+1;if(E.st.n%v.every)return;const t=c.t,o=yours(S).filter(x=>x!==t).sort((p,q)=>Math.hypot(p.x-t.x,p.y-t.y)-Math.hypot(q.x-t.x,q.y-t.y)).slice(0,v.targets);
  if(o.length)for(const x of o)rZap(S,b,x,d*v.percent/100,1);else rZap(S,b,t,d*v.soloPercent/100,1)}},
 capacitor:{wall(S,b,E,v){E.st.c=Math.min(v.max,(E.st.c||0)+1)},after(S,b,E,v,c){if(!hitSrc(c)||!E.st.c)return;const n=E.st.c;E.st.c=0;snd(S,'zap');for(const o of yours(S))rZap(S,b,o,rPow(b)*v.powerPercent/100*n,1)}},
 tesla:{tick(S,b,E,v,dt){E.st.t=(E.st.t||0)+dt;if(E.st.t<v.interval)return;E.st.t=0;const o=nearestFoe(S,b);if(o){snd(S,'zap');rZap(S,b,o,rPow(b)*v.powerPercent/100,1)}}},
 quake:{wall(S,b,E,v){E.st.n=(E.st.n||0)+1;if(E.st.n%v.every)return;fx(S,{k:'ring',x:b.x,y:b.y,r:220,col:DATA.theme.effects.shock||'#8fe3ff'});snd(S,'boom');
  for(const o of yours(S)){rZap(S,b,o,rPow(b)*v.percent/100,1);rStatus(S,o,'stun',v.stunSeconds)}}},
 stoneheart:{gain(S,b,E,v){eAdd(E,b,'armor',Math.floor(rHp(b)/v.hpPer))}},
 ironclad:{hit(S,b,E,v,c){c.pow+=rbp(v.power*(b.armor||0))}},
 iron:{gain(S,b,E,v){eAdd(E,b,'armor',v.armor)}},
 herd:{gain(S,b,E,v){eAdd(E,b,'armor',v.armor)}},
 lead:{gain(S,b,E,v){eAdd(E,b,'armor',v.armor);eSize(E,b,1+v.sizePercent/100)}},
 big:{gain(S,b,E,v){const h=rHp(b);eHp(E,b,(h+v.hp)/h);eSize(E,b,1+v.sizePercent/100)}},
 spike:{contact(S,b,E,v,o){if(S.t<(o.spkT||0))return;o.spkT=S.t+RULES.combat.bodyHitCooldown;rZap(S,b,o,rHp(b)*v.hpPercent/100)}},
 thorn:{taken(S,b,E,v,amt,kind,type){if(type==='hit'&&amt>0){const p=S.myBall&&S.myBall.alive?S.myBall:S.player;rZap(S,b,p,amt*v.percent/100/(b.hpK||1))}return amt}},
 jugg:{hit(S,b,E,v,c){c.pow+=rbp(rHp(b)/v.hpPer)}},
 heavy:{hit(S,b,E,v,c){c.pow+=rbp(rHp(b)/v.hpPer)}},
 fang:{after(S,b,E,v,c,d){if(d>0&&hitSrc(c))heal(S,b,Math.min(d*v.percent/100*(b.hpK||1),b.maxhp*v.maxHealPercentOfMaxHpPerHit/100))}},
 wind:{taken(S,b,E,v,amt){if(E.st.u||!(amt>=b.hp+(b.armor||0)))return amt;E.st.u=1;b.hp=Math.ceil(b.maxhp*v.hpPercent/100);b.inv=v.seconds;fx(S,{k:'ring',x:b.x,y:b.y,r:90,col:DATA.theme.page.gold});snd(S,'impact');count(S,'echoWind');return 0}},
 bers:{hit(S,b,E,v,c){c.mult*=1+(v.maxMult-1)*(1-b.hp/b.maxhp)}},
 under:{hit(S,b,E,v,c){let mine=0;for(const o of S.balls)if(o.alive&&o.team===1)mine++;if(yours(S).length>mine)c.mult*=v.mult}},
 lifeline:{tick(S,b,E,v,dt){heal(S,b,v.regen*(b.hpK||1)*dt,true)}},
 skin:{taken(S,b,E,v,amt){if(amt>0&&!(b.inv>0))E.st.inv=1;return amt},tick(S,b,E,v){if(E.st.inv){E.st.inv=0;b.inv=Math.max(b.inv||0,v.seconds)}}},   // immune just after the hit lands
 mitosis:{gain(S,b,E,v){for(let i=0;i<v.count;i++)rMini(S,b,b.x+(i%2?16:-16),b.y+(i>1?16:0))}},
 brood:{kill(S,b,E,v,o){rMini(S,b,o.x,o.y)}},
 hive:{hit(S,b,E,v,c){c.mult+=v.mult*rMinis(S,b)}},
 hut:{gain(S,b,E,v){const h=mkBall({team:1,hut:true,fixed:true,kind:'rhut',name:'Hut',def:{name:'Hut',v:{},w:[]},x:clamp(AW-b.x,v.radius+2,AW-v.radius-2),y:clamp(AH-b.y,v.radius+2,AH-v.radius-2),r:v.radius,hp:b.maxhp*v.hpPercent/100,spd:0,col:b.col});
   h.m=1e6;h.vx=h.vy=0;h.born=S.t;S.balls.push(h);E.st.hut=h;E.st.t=0;fx(S,{k:'ring',x:h.x,y:h.y,r:h.r+16,col:b.col})},
  tick(S,b,E,v,dt){const h=E.st.hut;if(!h||!h.alive)return;E.st.t=Math.min(v.every,E.st.t+dt);if(E.st.t<v.every)return;let n=0;for(const o of S.balls)if(o.alive&&o.hutOf===h)n++;if(n>=v.max)return;E.st.t=0;const m=rMini(S,b,h.x,h.y+h.r+12);if(m)m.hutOf=h},
  lose(S,b,E){const h=E.st.hut;if(h&&h.alive){h.alive=false;fx(S,{k:'burst',x:h.x,y:h.y,col:h.col,n:12})}}},   // the Hut goes when it gives the augment back (or falls); its Minis stay
 fission:{gain(S,b,E,v){if(b.split)return;b.split=1;eHp(E,b,v.hpPercent/100);E.undo.pop();   // the split stays for the fight
   const t=spawnEnemy(S,'reflect',b.x+30,b.y,{noBoss:true,hp:b.maxhp,r:b.r,spd:b.spd,body:b.body});t.boss=true;t.refl=true;t.hpK=b.hpK;t.armor=b.armor;t.ws=b.ws.map(w=>Object.assign({},w,{cd:0,pcd:0,ang:w.ang+Math.PI}));t.twinOf=b;b.twinR=t;
   fx(S,{k:'burst',x:b.x,y:b.y,col:b.col,n:16});count(S,'echoSplit')},
  hit(S,b,E,v,c){}},   // the damage cut applies while both halves live (see rHitPow)
 sidearm:{tick(S,b,E,v,dt){E.st.t=(E.st.t||0)+dt;if(E.st.t<v.interval)return;E.st.t=0;const o=nearestFoe(S,b);if(!o)return;const PR=RULES.projectiles,a=Math.atan2(o.y-b.y,o.x-b.x),c=Math.cos(a),s=Math.sin(a);
   S.projs.push({x:b.x+c*(b.r+6),y:b.y+s*(b.r+6),vx:c*PR.enemySpeed,vy:s*PR.enemySpeed,r:4,team:1,pow:rPow(b)*v.powerPercent/100,owner:b,bn:b.projBounce||0,life:PR.lifetime,ang:a,d:0});snd(S,'shot')}},
 rico:{gain(S,b,E,v){eAdd(E,b,'projBounce',v.bounces)}},
 multi:{gain(S,b,E,v){eAdd(E,b,'projExtra',v.count)}},
 hunter:{kill(S,b,E,v){E.st.p=(E.st.p||0)+v.power},hit(S,b,E,v,c){c.pow+=rbp(E.st.p||0)}},
 heavyswing:{gain(S,b,E,v){for(const w of b.ws)eMul(E,w,'kb',1+v.percent/100);if(!b.ws.length)eMul(E,b,'impact',1+v.percent/100)},hit(S,b,E,v,c){c.pow+=rbp(v.power)}},
 pike:{hit(S,b,E,v,c){if(c.src==='weapon'||c.src==='proj'&&b.ws.length)c.pow+=rbp(reachOf(S,b)/v.reachPer)}},
 sweetspot:{hit(S,b,E,v,c){if(c.src==='weapon'&&Math.hypot(c.t.x-b.x,c.t.y-b.y)-b.r-c.t.r>=v.reach||c.src==='proj'&&(S.eprojD||0)>=v.arrowRange)c.mult*=v.mult}},
 sweep:{},   // its blade hits every ball it touches and can't be parried (weapon and parry loops)
 horizon:{hit(S,b,E,v,c){if(c.src!=='weapon'&&c.src!=='proj')return;const m=1+v.mult*Math.max(0,reachOf(S,b)-S.P.W.reach)/v.reachPer;if(m>1)c.mult*=m}},
 frost:{after(S,b,E,v,c){if(hitSrc(c))rStatus(S,c.t,'chill',v.stacks)}},
 adrenaline:{taken(S,b,E,v,amt){if(amt>0)E.st.until=S.t+v.seconds;return amt},tick(S,b,E,v){slowTo(b,E,S.t<(E.st.until||0)?1+v.percent/100:1)},lose(S,b,E){slowTo(b,E,1)}},
 wallslam:{after(S,b,E,v,c){if(c.src==='weapon'||c.src==='body')c.t.rkT=S.t},slam(S,b,E,v,o){if(o.rkT!=null&&S.t-o.rkT<=v.window){o.rkT=null;rZap(S,b,o,rPow(b)*v.percent/100)}}},
 chainrx:{mates(S,b,E,v,p,q,imp){if(imp<v.minImpact||S.t<(p.crT||0)||S.t<(q.crT||0))return;p.crT=q.crT=S.t+v.cooldown;rZap(S,b,p,rPow(b)*v.percent/100);rZap(S,b,q,rPow(b)*v.percent/100)}},
 undertow:{tick(S,b,E,v,dt){pullIn(S,b,dt,v.radius,v.pull)}},
 tagteam:{hit(S,b,E,v,c){c.mult*=1+v.percent/100*(AUG.tagteam?AUG.tagteam.tags.length:1)}},
 specialist:{hit(S,b,E,v,c){c.mult*=1+v.percent/100}},
 breakshot:{contact(S,b,E,v,o,imp){rZap(S,b,o,rPow(b)*v.percent/100*imp/100)}},
 velocity:{hit(S,b,E,v,c){c.pow+=rbp(b.spd/v.speedPer)}},
 stasis:{tick(S,b,E,v,dt){E.st.t=(E.st.t||0)+dt;if(E.st.t<v.interval)return;E.st.t=0;snd(S,'zap');for(const o of yours(S)){rStatus(S,o,'freeze',v.seconds);fx(S,{k:'ring',x:o.x,y:o.y,r:o.r+10,col:DATA.theme.effects.freeze||'#d9f4ff'})}}},
 battering:{gain(S,b,E,v){eAdd(E,b,'impact',v.impact)}},
 followthrough:{hit(S,b,E,v,c){if(c.t.knockT!=null&&S.t-c.t.knockT<=v.window)c.mult+=v.mult}},
 wrecking:{gain(S,b,E,v){const k=Math.floor(rHp(b)/v.hpPer);for(const w of b.ws)eMul(E,w,'kb',1+k*v.percent/100);eAdd(E,b,'impact',k*v.impact)}},
 cradle:{mates(S,b,E,v,p,q){for(const [x,y] of[[p,q],[q,p]])if(x.knockT!=null&&S.t-x.knockT<=v.window&&S.t>=(y.cdT||0)){y.cdT=S.t+v.cooldown;rZap(S,b,y,rPow(b)*v.percent/100);knock(S,y,x.x,x.y,(b.ws[0]?b.ws[0].kb:b.impact||0)*v.knockPercent/100);y.knockT=S.t}}},
 rack:{contact(S,b,E,v){E.st.n=(E.st.n||0)+1},hit(S,b,E,v,c){if(E.st.n)c.mult*=Math.pow(v.mult,E.st.n)}},
 terminal:{hit(S,b,E,v,c){const m=1+v.mult*Math.max(0,b.spd-S.P.W.spd)/v.speedPer;if(m>1)c.mult*=m}},
 colossus:{hit(S,b,E,v,c){c.mult*=1+v.mult*rHp(b)/v.hpPer}},
 ambi:{hit(S,b,E,v,c){if(!S.P.W.fist&&b.ws.length>S.P.W.blades)c.mult*=v.mult}},
 singularity:{wall(S,b,E,v){E.st.w=(E.st.w||0)+1},after(S,b,E,v,c){if(hitSrc(c))E.st.h=(E.st.h||0)+1},hit(S,b,E,v,c){const k=Math.floor(Math.max(E.st.w||0,E.st.h||0)/10);if(k)c.mult*=Math.pow(v.mult,k)}},
 perpetual:{gain(S,b,E,v){if(b.rampX==null)b.rampX=1;eMul(E,b,'rampX',v.mult)}},
 retrib:{taken(S,b,E,v,amt,kind,type){if(type==='hit'||type==='effect'){const bl=Math.min(b.armor||0,Math.max(0,amt-1));if(bl>0){const p=S.myBall&&S.myBall.alive?S.myBall:S.player;rZap(S,b,p,bl*v.percent/100/(b.hpK||1))}}return amt}},
 cushion:{taken(S,b,E,v,amt,kind){if(!(amt>0)||E.st.busy)return amt;const h=amt*v.percent/100;E.st.pool=(E.st.pool||0)+h;E.st.rate=(E.st.rate||0)+h/v.seconds;return amt-h},
  tick(S,b,E,v,dt){if(!(E.st.pool>0)||b.inv>0)return;const d=Math.min(E.st.pool,E.st.rate*dt);E.st.pool-=d;if(E.st.pool<=1e-6){E.st.pool=0;E.st.rate=0}b.hp-=d;if(b.hp<=0){b.hp=0;kill(S,b)}},
  lose(S,b,E){if(E.st.pool>0){b.hp-=E.st.pool;E.st.pool=0;if(b.hp<=0){b.hp=0;kill(S,b)}}}},   // what it still holds lands when it gives the augment back
 vhands:{gain(S,b,E,v){E.st.ws=b.ws;E.st.body=b.body;b.rpow0=rPow(b);b.ws=[];b.body=0;eAdd(E,b,'impact',v.impact)},lose(S,b,E){b.ws=E.st.ws;b.body=E.st.body;b.rpow0=0},
  contact(S,b,E,v,o){o.rkT=S.t},slam(S,b,E,v,o){if(o.rkT!=null&&S.t-o.rkT<=v.window&&S.t>=(o.vhT||0)){o.rkT=null;o.vhT=S.t+v.cooldown;rZap(S,b,o,rPow(b)*v.percent/100)}},
  mates(S,b,E,v,p,q){for(const x of[p,q])if(x.rkT!=null&&S.t-x.rkT<=v.window&&S.t>=(x.vhT||0)){x.rkT=null;x.vhT=S.t+v.cooldown;rZap(S,b,x,rPow(b)*v.percent/100)}}},
 vglut:{gain(S,b,E,v){eHp(E,b,v.hpPercent/100);E.st.r0=b.r},kill(S,b,E,v){const n=(E.st.k||0)+1;if(n*v.size>v.sizeMax)return;E.st.k=n;const f=(1+n*v.size/100)/(1+(n-1)*v.size/100),g=(1-Math.min(v.speedMax,n*v.speed)/100)/(1-Math.min(v.speedMax,(n-1)*v.speed)/100);b.r*=f;b.m=b.r*b.r/324;b.spd*=g},
  hit(S,b,E,v,c){const s=((E.st.k||0)*v.size)/10;if(s>0)c.mult*=1+v.mult*s},lose(S,b,E,v){const n=E.st.k||0;if(n){b.r/=1+n*v.size/100;b.m=b.r*b.r/324;b.spd/=1-Math.min(v.speedMax,n*v.speed)/100}}},
 vpull:{tick(S,b,E,v,dt){pullIn(S,b,dt,0,v.pull)},hit(S,b,E,v,c){c.mult*=v.mult}},
 vbleed:{tick(S,b,E,v,dt){if(b.inv>0)return;b.hp-=b.maxhp*v.drain/100*dt;if(b.hp<=0){b.hp=0;kill(S,b)}},after(S,b,E,v,c){if(hitSrc(c))E.st.h=(E.st.h||0)+1},hit(S,b,E,v,c){c.mult*=1+v.mult*(E.st.h||0)}},
 vbrood:{gain(S,b,E,v){for(let i=0;i<v.count;i++){const m=rMini(S,b,b.x+16,b.y,v.mult);if(m)m.vbrood=1}},hit(S,b,E,v,c){if(hitSrc(c))c.miss=true}},
 vdice:{hit(S,b,E,v,c){c.critP+=v.crit/100;c.critM+=v.bonus;c.orMiss=true}},
 vplate:{gain(S,b,E,v){const a=b.armor||0;eAdd(E,b,'armor',a);eAdd(E,b,'noHeal',1)}},
 vstar:{hit(S,b,E,v,c){if(c.src==='weapon'){if(Math.hypot(c.t.x-b.x,c.t.y-b.y)-b.r-c.t.r<v.reach){c.miss=true;return}c.mult*=v.mult}else if(c.src==='proj'&&b.ws.some(w=>w.type==='bow')){if((S.eprojD||0)<v.arrowRange){c.miss=true;return}c.mult*=v.mult}}},
 mass:{hit(S,b,E,v,c){if(!hitSrc(c))return;E.st.h=(E.st.h||0)+1;c.critP+=v.percent/100*E.st.h;if(c.critP>1)c.critM+=(c.critP-1)*v.critMultPerOverflow}},
};
/* The echo it holds, or null. Mirror Ball: the augment below it in your sockets (not another Mirror Ball). */
/* 12-12: a Mythic is copied as the Common it came from; a weapon variant uses its base augment's echo with its own values. */
function echoId(id){let a=AUG[id],n=0;while(a&&a.mythicOf&&AUG[a.mythicOf]&&n++<3){id=a.mythicOf;a=AUG[id]}return id}
const echoH=id=>ECHO[id]||(AUG[id]&&AUG[id].base&&ECHO[AUG[id].base])||null;
function echoFor(S,a){if(!a||!AUG[a.id])return null;let id=a.id,via=null;
 if(id==='mirror'){const i=S.run.augs.indexOf(a),nb=S.run.augs[i+1];if(!nb||nb.id==='mirror'||!AUG[nb.id])return{id:'mirror',via:null,h:{},v:{}};via='mirror';id=nb.id}
 id=echoId(id);return{id,via,h:echoH(id)||{},v:AUG[id].v||{}}}
const echoIs=(S,id)=>!!(S.echo&&S.echo.id===id);
/* The line shown for what an augment does for The Reflection (data: bosses.reflect.echo). */
function echoLine(id,via){id=echoId(id);const R=DATA.bosses.reflect,L=R.echo||{},a=AUG[id];let s=L[id]||L.none||'';if(a)s=tpl(s,a.v||{});if(via==='mirror'&&a)s=tpl(DATA.text.reflectMirror||'Mirror Ball: {name}. {text}',{name:a.name,text:s});return s}
function echoCall(S,b,name,...a){const E=S.echo;if(!E||!b||!b.alive&&name!=='lose')return;const f=E.h[name];if(!f)return;return f(S,b,E,E.v,...a)}
/* echoOff (bosses.reflect.values, unset): tester switch for the old behaviour, no effects. */
function echoSet(S,b,a){const E0=S.echo;if(E0){echoCall(S,b,'lose');for(let i=E0.undo.length-1;i>=0;i--)E0.undo[i]();S.echo=null}
 const e=RFV().echoOff?null:echoFor(S,a);if(!e)return;const E=Object.assign(e,{st:{},undo:[],aug:a});S.echo=E;echoCall(S,b,'gain');count(S,'echo:'+e.id)}
/* What The Reflection would take from a run's sockets 1 to 3 and what each does for it (the next-fight card). */
function reflectPlan(run){const out=[];for(let i=0;i<3;i++){const a=run.augs[i];if(!a||!AUG[a.id]){out.push(null);continue}let id=a.id,via=null;
 if(id==='mirror'){const nb=run.augs[i+1];if(nb&&nb.id!=='mirror'&&AUG[nb.id]){via='mirror';id=nb.id}}
 out.push({id:a.id,name:AUG[a.id].name,line:echoLine(id,via),none:!echoH(echoId(id))})}return out}
/* One of its hits on one of your balls: c is worked out here; returns the damage to deal, or null for a miss. */
function rHitPow(S,b,t,pow){const src=S.esrc||'effect',rv=RFV(),pr=RULES.player;
 const c={t,src,pow,mult:1,crit:false,critP:(rv.critChancePercent!=null?rv.critChancePercent:pr.critChancePercent)/100,critM:rv.critMult||pr.critMult,miss:false};
 if(S.echo)echoCall(S,b,'hit',c);
 if(c.miss){if(S.vis)fx(S,{k:'miss',x:t.x,y:t.y-t.r});count(S,'echoMiss');return null}
 if(src!=='effect'&&!c.crit)c.crit=rnd(S.rsrc)<c.critP;
 if(c.orMiss&&!c.crit&&src!=='effect'){if(S.vis)fx(S,{k:'miss',x:t.x,y:t.y-t.r});count(S,'echoMiss');return null}   // Snake Eyes
 if(c.crit){c.mult*=c.critM;count(S,'echoCrits');if(echoIs(S,'exec')&&(t.mini||t.hut)&&t.hp/t.maxhp<S.echo.v.hpPercent/100)c.kill=true;else if(echoIs(S,'exec'))c.mult*=S.echo.v.bossMult;fx(S,{k:'burst',x:t.x,y:t.y,col:DATA.theme.damageText.crit||'#ffd166',n:6})}
 let p=c.pow*c.mult*(b.rk||1);if(b.twinR&&b.twinR.alive||b.twinOf&&b.twinOf.alive)p*=(AUG.fission?AUG.fission.v.damagePercent:50)/100;   // Mitosis: while both halves live
 if(c.kill)p=t.hp+t.armor+1;
 S.rc=c;return p}
const BOSS={};
for(const k of dkeys(DATA.bosses)){const d=DATA.bosses[k];BOSS[k]=Object.assign(unitFromData(d),{rule:tpl(d.rule,d.values),p2:d.phase2?tpl(d.phase2,d.values):'',debuff:d.debuff?tpl(d.debuff,d.values):'',weak:d.weak||[],resists:d.resists||[],endless:!!d.endless,code:BOSS_CODE[k]||{}})}
const BOSS_POOL=DATA.bossPool.slice(),FINAL_BOSS=[].concat(DATA.finalBoss).filter(id=>BOSS[id]),ENDLESS_POOL=(DATA.endlessBossPool||[]).filter(id=>BOSS[id]);
/* The boss for tier T. Normal tiers: bossPool and finalBoss. Endless tiers (6 Dec 2026): the first endless boss of a run is always an endless-only
   boss (endlessBossPool); after that bossPool, finalBoss and the endless-only bosses are drawn together. */
/* Final bosses (12-12, David): finalBoss is a list (The Eight Ball, The Bowling Ball, The Pinball); the tier 8 boss is one of them at random. */
function pickBoss(run,T){const all=BOSS_POOL.concat(FINAL_BOSS);if(T<=RULES.run.tiersToWin||!ENDLESS_POOL.length)return pick(run,all);
 const G=RULES.run.tiersToWin,had=run.bosses.some((id,i)=>i>=G&&i!==T-1&&ENDLESS_POOL.includes(id));return pick(run,had?all.concat(ENDLESS_POOL):ENDLESS_POOL)}

function spawnEnemy(S,id,x,y,o){
 const d=BOSS[id]||ENEMY[id],boss=!!BOSS[id];o=o||{};
 const b=mkBall({team:1,def:d,kind:id,name:d.name,col:d.col,x,y,r:o.r||d.r,hp:o.hp||(boss?d.hp*BH0*S.bhs:d.hp*S.hs),spd:o.spd||d.spd,body:o.body!=null?o.body:(d.body||0)*S.ds,armor:(d.armor||0)*S.ds,boss,gen:o.gen||0});
 d.w.forEach((w,i)=>b.ws.push(mkW(w[0],w[1]*S.ds,w[2],w[3],Object.assign({ang:rnd(S.rsrc)*TAU+i*Math.PI,dir:rnd(S.rsrc)<.5?1:-1,ft:.8+rnd(S.rsrc),every:w[4]||1.9},w[5]?{th:w[5]}:{}))));   // optional thickness (big hammers)
 b.x=clamp(b.x,b.r+2,AW-b.r-2);b.y=clamp(b.y,b.r+2,AH-b.r-2);
 if(b.maxhp>S.refHp)S.refHp=b.maxhp;   // strongest enemy seen this fight: the yardstick for impact frames
 b.born=S.t;b.aim0=b.aim;launch(S,b);S.balls.push(b);
 if(boss&&!o.noBoss){S.boss=b;S.bossDef=d;if(d.code.onSpawn)d.code.onSpawn(S,b,d.v)}
 return b;
}

/* ---------- 3. augments ---------- */
/* Behaviour of each augment, by id. Names, text, rarity and numbers come from DATA.augments[id].
   Every hook is called as hook(a, S, x, v):
     a = this augment's own state. a.n persists for the whole run, a.f is wiped at the start of every fight.
     S = the fight state.   x = the event payload (see fire()).   v = this augment's "values" from the data file.
   A hook returns true when it did something, which makes the augment's card flash.
   Hooks: stats(P) at fight start; onStart; preHit(c); onHit(c); afterHit(c); onBounce(ball); onTouch(enemy); onParry(enemy);
          onHurt({att,raw,d}); onLethal(x); onKill(enemy); onBurn(enemy); onTick(dt); onWin(payoutLines).
   Extra: live(a,S,v) returns a short counter shown during fights; info(a,v) returns a line shown on the card. */
const enemies=S=>S.balls.filter(b=>b.alive&&b.team===1);
/* The count of whichever event this fight has had most of: hits, bounces, crits, collisions or kills (Singularity). */
/* How many different statuses your side has applied this fight (Convergence): Burn, Chill or Freeze, Poison, Shock. */
const statusesApplied=S=>{const C=S.count||{};return(C.burn>0)+(C.chill>0||C.freezes>0)+(C.poison>0)+(C.shock>0)+(C.siphon>0)+(C.bleed>0)};
/* How many kinds of damage over time an enemy has on it right now (Catalyst): Poison, Burn, and Siphon if it was siphoned in the last second. */
const dotKinds=(S,e)=>(e.poison>0)+(e.burn>0)+(e.bleed>0)+(S.t-(e.siphT==null?-9:e.siphT)<1);
const topEvent=S=>{const C=S.count||{};return Math.max(C.hits||0,C.bounces||0,C.crits||0,(C.collisions||0)+(C.enemyCollisions||0),C.kills||0)};
/* How many Minis you have, for effects that count them (Hive Mind, Underdog). With Mitosis, each of your other halves counts as miniCount. */
const minis=S=>{let n=0;for(const b of S.balls)if(b.alive){if(b.mini)n++;else if(b.miniCount&&b!==S.player)n+=b.miniCount}return n};
/* Mitosis halves. Every half is a ball of yours with its own ramp (b.ramp), its own copy of your augments' fight state (b.st) and its own Minis
   (b.owner). Everything a half does runs "as" that half: S.player, S.ramp, S.lastBounce and S.hitCount point at it, and fire() uses its augment
   copies, so its hooks react to its own bounces, hits, kills and timers. halfOf(ball) is the twin that owns a ball, or null for your main ball. */
const halfOf=b=>!b?null:b.twin?b:(b.owner&&b.owner.twin?b.owner:null);
function enterHalf(S,h){const cur=S.player;if(!h||h===cur||!h.alive)return null;cur.lb=S.lastBounce;cur.hc=S.hitCount;S.player=h;S.ramp=h.ramp;S.lastBounce=h.lb==null?-9:h.lb;S.hitCount=h.hc||0;return cur}
function exitHalf(S,prev){if(!prev)return;const h=S.player;h.lb=S.lastBounce;h.hc=S.hitCount;S.player=prev;S.ramp=prev.ramp;S.lastBounce=prev.lb==null?-9:prev.lb;S.hitCount=prev.hc||0}
function asHalf(S,h,fn){const t=enterHalf(S,h);try{return fn()}finally{exitHalf(S,t)}}
/* A half is gone: its Minis, Mini-Yous, clones and Hut go with it. */
function dropHalf(S,h){for(const b of S.balls)if(b.alive&&b.owner===h){b.alive=false;fx(S,{k:'burst',x:b.x,y:b.y,col:b.col,n:6})}}
/* Mitosis damage cut: while two or more of your halves live, everything your side deals (not Minis' rams) is cut to S.splitCut. */
const splitOn=S=>!!(S.twins&&S.twins.some(t=>t.alive));
/* How hard your side pushes on a passed-on or Mini knock: your Knockback, or Impact on Bare Fists (they have no blade, so no Knockback). */
const pushStat=S=>S.P.W.fist?S.P.impact:S.P.kb;   // Bare Fists: Impact is their Knockback
const nearestEnemy=S=>{const p=S.player;return enemies(S).sort((x,y)=>Math.hypot(x.x-p.x,x.y-p.y)-Math.hypot(y.x-p.x,y.y-p.y))[0]};
/* Live-stat helpers for augments whose bonus is worked out from another stat (Velocity, Ironclad): the change since fight start. */
/* Torque (12-10 fix): its Spin follows your live Power in a fight (Ramp, Juggernaut...). torqAmt: flat Spin for a Power. torqLive: the extra flat Spin
   over what statsFinal gave at fight start, for Power pow, times Carousel's factor; with log, noted per source in S.dynStat (Mirror Ball, Resonator copies). */
function torqAmt(P,pow,per,max){const x=pow-P.W.pow;return x>0?Math.min(max,x/per):0}
function torqLive(S,P,pow,log){if(!P.torq)return 0;let e=0;for(const t of P.torq){const d=torqAmt(P,pow,t.per,t.max)-t.base;e+=d;if(log&&S.dynStat){const R=S.dynStat[t.key]||(S.dynStat[t.key]={}),q=R.spin||(R.spin={tot:0,peak:0});q.tot=d;if(d>q.peak)q.peak=d}}
 const cx=P.spinCarX||1;if(log&&S.dynStat&&cx!==1){const ck=P.spinCarKey||'carousel',R=S.dynStat[ck]||(S.dynStat[ck]={}),q=R.spin||(R.spin={tot:0,peak:0}),d=e*(cx-1);q.tot=d;if(d>q.peak)q.peak=d}
 return e*cx}
function velExtra(a,S,v){const s0=a.f.s;if(!s0||!S.P||!S.ramp||!S.balls)return 0;const s1=Math.min(capOf(S.run,'spd'),S.P.spd*(1+S.ramp.spd)*(S.chill||1));return Math.floor(s1/v.speedPer)-Math.floor(Math.min(s0,capOf(S.run,'spd'))/v.speedPer)}
function ironExtra(a,S,v){const r=S.ramp&&S.ramp.armor||0;if(a.f.ar==null||!r)return 0;return Math.floor(Math.max(0,a.f.ar+r)*v.power)-Math.floor(Math.max(0,a.f.ar)*v.power)}
const AUG_CODE={
 // bounce
 rubber:{onBounce(a,S,b,v){a.f.c=Math.min(v.max,(a.f.c||0)+1);return true},
  onHit(a,S,c,v){if(a.f.c&&c.src!=='aoe'){c.power+=v.power*a.f.c;a.f.c=0;return true}},live:(a,S,v)=>a.f.c?'+'+f1(v.power*a.f.c):''},
 pinball:{onBounce(a,S,b,v){if(S.ramp.spd<v.maxPercent/100){S.ramp.spd+=v.speedPercent/100;return true}}},
 echo:{onBounce(a,S,b,v){a.f.c=(a.f.c||0)+1;if(a.f.c%v.every===0){wave(S,b.x,b.y,v.radius,v.powerPercent/100,DATA.theme.damageText.area);return true}}},
 corner:{onHit(a,S,c,v){if(S.t-S.lastBounce<v.window){c.mult*=v.mult;return true}}},
 battery:{onBounce(a,S,b,v){a.f.m=(a.f.m||0)+v.mult},onHit(a,S,c){if(a.f.m){c.mult+=a.f.m;return true}},live:a=>a.f.m?'+'+f1(a.f.m)+' '+DATA.text.statNames.mult:''},
 hyper:{stats(a,S,P,v){P.bounceX+=v.count-1}},
 momentum:{onHit(a,S,c,v){const s=S.player.spd;if(s>0){c.power+=s/v.speedPer;return true}},live:(a,S,v)=>'+'+f1(S.player.spd/v.speedPer)},
 // blade
 whet:{stats(a,S,P,v){P.pow+=v.power}},
 gyro:{stats(a,S,P,v){P.spin*=1+v.percent/100}},
 handle:{stats(a,S,P,v){P.reach*=1+v.percent/100}},
 combo:{onHit(a,S,c,v){if(S.t-(a.f.t==null?-9:a.f.t)<v.window)a.f.m=(a.f.m||0)+v.mult;else a.f.m=0;a.f.t=S.t;if(a.f.m){c.mult+=a.f.m;return true}},live:(a,S,v)=>a.f.m&&S.t-a.f.t<v.window?'+'+f1(a.f.m)+' '+DATA.text.statNames.mult:''},
 twin:{stats(a,S,P,v){if(P.W.fist){for(const k in P.W.rampDef)if(k!=='maxSpeedBonusPercent'){P.rampAdd[k]=(P.rampAdd[k]||0)+v.fistRamp;break}}else P.blades+=v.blades}},   // Bare Fists: +fistRamp to its Ramp step
 /* Carousel and Torque (12-04) run in statsFinal: after every stats hook and the layers, so they see your finished weapon count and Power. */
 carousel:{statsFinal(a,S,P,v){if((P.bonusW||0)>0){(P.spinBonusW||(P.spinBonusW=[])).push(v.percent);P.spinCarKey=S.curKey||'carousel'}}},   // per bonus weapon; applied once statsFinal is done (calcPlayer), so it multiplies Torque's Spin too. Thief: bonusSpinLost
 torque:{statsFinal(a,S,P,v){const bow=P.W.type==='bow',per=bow&&v.bowPer?v.bowPer:v.per,max=bow&&v.bowMax!=null?v.bowMax:v.max;if(!(per>0))return;const t={key:S.curKey||'torque',per,max,base:torqAmt(P,P.pow,per,max)};(P.torq||(P.torq=[])).push(t);P.spin+=t.base}},   // flat Spin per Power above the weapon's base Power, after every augment
 centri:{onHit(a,S,c,v){const w=S.player.ws[0];if(w&&w.spin>0){c.power+=Math.min(v.max,w.spin*v.power);return true}},live:(a,S,v)=>{const w=S.player.ws[0];return w&&w.spin>0?'+'+f1(Math.round(Math.min(v.max,w.spin*v.power)*10)/10):''}},   // capped at max
 parry:{onParry(a,S,e,v){playerHit(S,e,'aoe',v.powerPercent/100);return true}},
 glass:{stats(a,S,P,v){P.hp*=v.hpPercent/100},onHit(a,S,c,v){c.mult*=v.mult;return true}},
 // crit
 coin:{stats(a,S,P,v){P.crit+=v.percent/100}},
 /* Spin Doctor: Crit from your weapon's live Spin (Bow: Attack Speed). Kept in the fight's ramp Crit and updated every tick, so it follows Spin up
    and down during the fight (Daggers' Ramp, Chill...). a.f.b: what it has added right now. */
 spindoc:{onTick(a,S,dt,v){const w=S.player&&S.player.ws[0],b=w&&w.spin>0?Math.min(v.max,w.spin*v.percent)/100:0,d=b-(a.f.b||0);if(Math.abs(d)>1e-9){S.ramp.crit+=d;a.f.b=b}},
  live:(a,S,v)=>a.f.b?'+'+Math.round(a.f.b*100)+'%':''},
 eye:{stats(a,S,P,v){P.critMult+=v.bonus}},
 jackpot:{onHit(a,S,c,v){if(!c.crit)return;const my=S.myBall;   // a Mini-You (Mini Me) earns its own Jackpot gold, with its own cap
  if(my){const m=my.jg||(my.jg=new Map()),g=m.get(a)||0;if(g<v.max){m.set(a,g+v.gold);S.gold+=v.gold;S.myGold=(S.myGold||0)+v.gold;return true}return}
  if((a.f.g||0)<v.max){a.f.g=(a.f.g||0)+v.gold;S.gold+=v.gold;return true}}},
 exec:{onHit(a,S,c,v){const t=c.target;if(c.crit&&t.hp/t.maxhp<v.hpPercent/100){if(t.boss)c.mult*=v.bossMult;else c.kill=true;return true}}},
 dice:{preHit(a,S,c,v){if(c.n%v.every===0){c.crit=true;return true}}},
 // poison
 venom:{afterHit(a,S,c,v){addPoison(S,c.target,v.stacks*c.status);return true}},
 fester:{stats(a,S,P,v){P.poisonX*=v.mult}},
 neuro:{onHit(a,S,c,v){const p=c.target.poison+(S.P&&S.P.contract?c.target.bleed||0:0);if(p>0){c.mult+=v.mult*p;return true}}},
 plague:{onKill(a,S,e){if(S.P&&S.P.contract&&e.bleed>0){let any=false;for(const o of enemies(S)){o.bleed=(o.bleed||0)+e.bleed;any=true}return any}if(e.poison>0){let any=false;for(const o of enemies(S)){o.poison+=e.poison;any=true}return any}}},
 miasma:{onBounce(a,S,b,v){for(const e of enemies(S))addPoison(S,e,v.stacks);return true}},
 // burn
 match:{afterHit(a,S,c,v){addBurn(S,c.target,v.stacks*c.status);return true}},
 accel:{stats(a,S,P,v){P.burnDecay*=v.fadeMult;P.burnX*=1+v.damagePercent/100}},
 flash:{onBurn(a,S,t,v){if(t.burn>=v.threshold&&t.alive){const n=t.burn;t.burn=0;fx(S,{k:'ring',x:t.x,y:t.y,r:v.radius,col:DATA.theme.damageText.burn});snd(S,'boom');for(const e of enemies(S))if(Math.hypot(e.x-t.x,e.y-t.y)<v.radius+e.r)damage(S,e,n*v.powerPercent/100*(S.P.pow+S.ramp.pow)*S.P.burnX*S.overtime,'burn');return true}}},
 streak:{onHit(a,S,c,v){if(c.crit){c.status*=v.mult;return true}}},
 // shock
 coil:{afterHit(a,S,c,v){if(c.src==='aoe'||c.n%v.every!==0||!c.dealt)return;const t=c.target,o=enemies(S).filter(e=>e!==t).sort((p,q)=>Math.hypot(p.x-t.x,p.y-t.y)-Math.hypot(q.x-t.x,q.y-t.y)).slice(0,v.targets);
  if(o.length)for(const e of o){fx(S,{k:'zap',x1:t.x,y1:t.y,x2:e.x,y2:e.y});damage(S,e,c.dealt*v.percent/100,'shock')}else if(t.alive){fx(S,{k:'zap',x1:S.player.x,y1:S.player.y,x2:t.x,y2:t.y});damage(S,t,c.dealt*v.soloPercent/100,'shock')}snd(S,'zap');return true}},
 capacitor:{onBounce(a,S,b,v){a.f.c=Math.min(v.max,(a.f.c||0)+1)},
  afterHit(a,S,c,v){if(c.src==='aoe'||!a.f.c)return;const n=a.f.c;a.f.c=0;snd(S,'zap');for(const e of enemies(S)){fx(S,{k:'zap',x1:S.player.x,y1:S.player.y,x2:e.x,y2:e.y});playerHit(S,e,'aoe',v.powerPercent/100*n)}return true},live:a=>a.f.c?a.f.c+' '+DATA.text.charge:''},
 tesla:{onTick(a,S,dt,v){a.f.t=(a.f.t||0)+dt;if(a.f.t>=v.interval){a.f.t=0;const p=S.player,e=nearestEnemy(S);if(e){fx(S,{k:'zap',x1:p.x,y1:p.y,x2:e.x,y2:e.y});snd(S,'zap');playerHit(S,e,'aoe',v.powerPercent/100);return true}}}},
 // body
 iron:{stats(a,S,P,v){P.armor+=v.armor}},
 /* Armor build (16 Nov 2026): Tempered Plate grows each won fight (a.n), Stone Heart turns Max HP into Armor, Ironclad turns Armor into Power. */
 forged:{stats(a,S,P){P.armor+=a.n||0},onWin(a,S,lines,v){a.n=(a.n||0)+v.armor},info:a=>tpl(DATA.text.currently,{value:'+'+f1(a.n||0)+' '+DATA.text.statNames.armor})},
 stoneheart:{stats(a,S,P,v){P.armor+=Math.floor(P.hp/v.hpPer)}},
 /* Ironclad: Power from Armor. Armor gained during the fight (Fists' Ramp) adds Power too. a.f.ar: Armor at this socket at fight start. */
 ironclad:{stats(a,S,P,v){a.f.ar=P.armor;if(P.armor>0)P.pow+=Math.floor(P.armor*v.power)},
  onHit(a,S,c,v){const x=ironExtra(a,S,v);if(x){c.power+=x;return true}},
  live:(a,S,v)=>a.f.ar!=null?'+'+(Math.floor(Math.max(0,a.f.ar)*v.power)+ironExtra(a,S,v)):''},
 /* ---------- Void augments (Night Market, 16 Nov 2026). They take no socket, can't be sold, run after every augment (source kind 'void'). ---------- */
 /* Empty Hands: no weapon (Bare Fists: no body-hit damage) and no On hit effects, except on slams: an enemy you knocked that hits a wall or another
    enemy within window takes percent% Power x Mult as a hit that triggers On hit effects. Contacts push with Impact + Knockback, like Bare Fists. */
 vhands:{stats(a,S,P,v){P.noWeapon=1;P.noOnHit=1;P.blades=0;P.impact+=v.impact},
  onEnemyWall(a,S,x,v){const b=x.ball;if(b.knockT==null||S.t-b.knockT>v.window||S.t<(b.vhT||0))return;b.vhT=S.t+v.cooldown;voidSlam(S,b,v);return true},
  onCollide(a,S,x,v){const p=x.a,q=x.b;if(p.team!==1||q.team!==1)return;const fresh=b=>b.knockT!=null&&S.t-b.knockT<v.window;if(!fresh(p)&&!fresh(q))return;
   let any=false;for(const b of[p,q])if(S.t>=(b.vhT||0)){b.vhT=S.t+v.cooldown;voidSlam(S,b,v);any=true}return any}},
 /* Gluttony: each kill grows you (Size) and slows you, up to sizeMax/speedMax over the run (a.n kills). Max HP cut to hpPercent. ×Mult grows with
    Size above normal from any source: +mult per 10%. */
 vglut:{stats(a,S,P,v){const k=a.n||0;P.size*=1+Math.min(v.sizeMax,k*v.size)/100;P.spd*=1-Math.min(v.speedMax,k*v.speed)/100;P.hp*=v.hpPercent/100},
  onKill(a,S,e,v){const k=a.n||0;if(k*v.size>=v.sizeMax&&k*v.speed>=v.speedMax)return;const f=n=>1+Math.min(v.sizeMax,n*v.size)/100,g=n=>1-Math.min(v.speedMax,n*v.speed)/100;
   a.n=k+1;const p=S.player,r=f(k+1)/f(k);S.P.size*=r;p.r=S.P.size;p.m=p.r*p.r/324;S.P.spd*=g(k+1)/g(k);return true},
  onHit(a,S,c,v){const m=1+v.mult*Math.max(0,S.player.r/RULES.player.radius-1)*10;if(m>1.001){c.mult*=m;return true}},
  info:(a,v)=>tpl(DATA.text.currently,{value:'+'+f1(Math.min(v.sizeMax,(a.n||0)*v.size))+'% '+(DATA.text.statNamesExtra.size||'Size')}),
  live:(a,S,v)=>'×'+f1(1+v.mult*Math.max(0,S.player.r/RULES.player.radius-1)*10)},
 /* Cursed Gold: fight payouts cut by cut%; ×Mult +per for each $1 you hold. */
 vgold:{onWin(a,S,lines,v){for(const l of lines)l[1]=Math.floor(l[1]*(1-v.cut/100))},onHit(a,S,c,v){if(S.run.gold>0){c.mult*=1+v.per*S.run.gold;return true}},live:(a,S,v)=>'×'+f1(1+v.per*S.run.gold)},
 /* Event Horizon: every enemy is pulled toward you all fight; ×mult Mult. */
 vpull:{onTick(a,S,dt,v){const p=S.player;for(const e of enemies(S)){const dx=p.x-e.x,dy=p.y-e.y,d=Math.hypot(dx,dy);if(d>1){e.vx+=dx/d*v.pull*dt;e.vy+=dy/d*v.pull*dt}}},onHit(a,S,c,v){c.mult*=v.mult;return true}},
 /* Echoing Void: sockets past keep are switched off; sockets 1 to keep trigger twice (handled in fire()). */
 vecho:{},
 /* Bleeding Edge: you lose drain% Max HP per second; every hit this fight adds +mult to a ×Mult. */
 vbleed:{onTick(a,S,dt,v){const p=S.player;if(!p.alive||p.inv>0)return;p.hp-=p.maxhp*v.drain/100*dt;if(p.hp<=0){S.achBy='bleed';playerDown(S);S.achBy=null}},
  onHit(a,S,c,v){a.f.k=(a.f.k||0)+1;c.mult*=1+v.mult*a.f.k;return true},live:(a,S,v)=>a.f.k?'×'+f1(1+v.mult*a.f.k):''},
 /* Void batch 2 (26 Nov 2026). Hollow Brood: your own hits (weapon, body, projectiles, Mitosis halves) deal no damage and trigger nothing; fight start +count Minis;
    Minis deal ×mult damage and trigger your On hit effects (like Pack Tactics). Mini-Yous are Minis, so they still deal damage. */
 vbrood:{stats(a,S,P,v){P.noOwnDmg=1;P.miniDmgX*=v.mult;P.miniProc=1},onStart(a,S,x,v){for(let i=0;i<v.count;i++)spawnMini(S);return true}},
 /* Snake Eyes: +crit% Crit, +bonus Crit multiplier; every hit that doesn't Crit misses (no damage, no On hit effects; checked in playerHit). */
 vdice:{stats(a,S,P,v){P.critOrMiss=1;P.crit+=v.crit/100;P.critMult+=v.bonus}},
 /* Abyssal Plate: Armor ×2 (late source, so after every socket), no healing (heal()), each hit taken at the Armor cap adds +mult to a ×Mult this fight. */
 /* Vampiric Contract (Void, 12-06): Poison and Burn you apply become Bleed (addPoison/addBurn -> addBleed); Bleed ticks in the status loop.
    Bleed kills are executions (S.cStore, committed in payout). The toll is charged in payout after each boss (contractPay). a.lost: Max HP
    taken for good, removed in statsFinal (after every stats hook and layer). a.store: stored Max HP. a.tiers: tolls paid. */
 vcontract:{statsFinal(a,S,P,v){P.contract=v;if(a.lost>0)P.hp=Math.max(1,P.hp-a.lost)}},   // 12-06 (David): store, toll and losses show in the Max HP hover, not on the card
 vplate:{stats(a,S,P,v){P.armor*=2;P.rampArmorX=(P.rampArmorX||1)*2;P.noHeal=1},   // 12-11 (David): Fists' Ramp Armor counts double too
 onHurt(a,S,x,v){if(!x.capped)return;a.f.k=(a.f.k||0)+1;return true},
  onHit(a,S,c,v){const k=a.f.k||0;if(k){c.mult*=1+v.mult*k;return true}},live:(a,S,v)=>a.f.k?'×'+f1(1+v.mult*a.f.k):''},
 /* Distant Star: weapon blades and projectiles pass through enemies closer than reach (edge to edge, from the ball that swings or shot them; step());
    every weapon and projectile hit that lands gets ×mult. */
 vstar:{stats(a,S,P,v){P.minReach=v.reach;P.minArrow=v.arrowRange==null?null:v.arrowRange},onHit(a,S,c,v){if(c.src==='weapon'||c.src==='proj'){c.mult*=v.mult;return true}}},
 /* Retribution: what your Armor blocked from a hit (raw - taken) goes back to the attacker, times percent and your Mult on that enemy (dotMult). */
 retrib:{onHurt(a,S,x,v){const at=x.att;if(!at||!at.alive||at.team!==1||!(x.raw>x.d))return;const amt=(x.raw-x.d)*v.percent/100*dotMult(S,at);
  const k=S.hitKey;S.hitKey='aug:retrib';damage(S,at,amt,'aoe');S.hitKey=k;fx(S,{k:'spark',x:at.x,y:at.y});return true}},
 bastion:{onHurt(a,S,x,v){if(!x.capped||(a.f.n||0)>=v.max)return;a.f.n=(a.f.n||0)+1;S.P.pow+=v.power;return true},live:(a,S,v)=>a.f.n?'+'+f1(a.f.n*v.power):''},   // Power from hits taken at the Armor cap, this fight
 big:{stats(a,S,P,v){P.hp+=v.hp;P.size*=1+v.sizePercent/100}},
 spike:{onTouch(a,S,e,v){playerHit(S,e,'aoe',1,S.player.maxhp*v.hpPercent/100);return true}},
 thorn:{onHurt(a,S,x,v){if(x.att&&x.att.alive&&x.att.team===1){damage(S,x.att,x.raw*v.percent/100,'aoe');return true}}},
 jugg:{stats(a,S,P,v){P.pow+=Math.floor(P.hp/v.hpPer)}},
 heavy:{onHit(a,S,c,v){c.power+=S.player.maxhp/v.hpPer;return true},live:(a,S,v)=>'+'+f1(S.player.maxhp/v.hpPer)},   // reads Max HP at the moment of the hit, so socket order does not matter
 fang:{afterHit(a,S,c,v){if(c.dealt>0&&!S.noLeech){heal(S,S.player,Math.min(c.dealt*v.percent/100,S.player.maxhp*v.maxHealPercentOfMaxHpPerHit/100));return true}}},
 wind:{onLethal(a,S,x,v){if(!a.f.u&&!x.saved){a.f.u=1;x.saved=true;const p=S.player;p.hp=Math.ceil(p.maxhp*v.hpPercent/100);p.inv=v.seconds;fx(S,{k:'ring',x:p.x,y:p.y,r:90,col:DATA.theme.page.gold});return true}}},
 bers:{onHit(a,S,c,v){const p=S.player,m=1+(v.maxMult-1)*(1-p.hp/p.maxhp);if(m>1.02){c.mult*=m;return true}}},
 under:{onHit(a,S,c,v){if(enemies(S).length>1+minis(S)){c.mult*=v.mult;return true}}},
 // swarm
 /* Mini augments, round 2. Windows (Pack Bounce, Pack Contact, Pack Hunt) open at fight start and then every interval seconds. */
 /* Quests: once done, the reward is kept for the run even if the card is sold (run.questsDone; the 'quest' source kind applies reward()). */
 packquest:{reward(t,S,P,v){P.miniSpd=1;P.miniKb=Math.max(P.miniKb,v.knockPercent/100)},
  stats(a,S,P,v){if((a.n||0)>=v.need)AUG.packquest.reward(a,S,P,v)},
  onTick(a,S,dt,v){if(a.f.done||(a.n||0)>=v.need||(a.n||0)+(S.count.minis||0)<v.need)return;a.f.done=1;S.P.miniSpd=1;S.P.miniKb=Math.max(S.P.miniKb,v.knockPercent/100);
   for(const b of S.balls)if(b.alive&&b.mini&&!b.miniYou)b.spd=Math.max(b.spd,S.P.spd);fx(S,{k:'ring',x:S.player.x,y:S.player.y,r:80,col:DATA.theme.page.gold});return true},
  onWin(a,S,lines,v){if((a.n||0)<v.need)a.n=Math.min(v.need,(a.n||0)+(S.count.minis||0));if(a.n>=v.need)(S.run.questsDone||(S.run.questsDone={})).packquest=1},
  info:(a,v)=>(a.n||0)>=v.need?DATA.text.questDone||'Quest complete':tpl(DATA.text.questProgress||'Quest: {n}/{need}',{n:a.n||0,need:v.need}),
  live:(a,S,v)=>{const n=Math.min(v.need,(a.n||0)+(S.count.minis||0));return n>=v.need?'':n+'/'+v.need}},
 afterimage:{onTick(a,S,dt,v){a.f.t=(a.f.t||0)+dt;if(a.f.t<v.interval)return;a.f.t=0;let made=0,live=0,all=0;const lim=RULES.minis.safetyLimit||60;for(const b of S.balls)if(b.alive&&b.mini){all++;if(b.clone)live++}
   for(const m of S.balls.slice()){if(live>=v.maxClones||all>=lim)break;   // clones count toward the 60-Mini safety limit (matters once Bolt Cutter removes maxClones)
   if(!m.alive||!m.mini||m.clone||m.miniYou||m.owner!==S.player)continue;
    const c=mkBall({team:0,mini:true,clone:true,kind:'mini',x:clamp(m.x+(rnd(S.rsrc)-.5)*30,12,AW-12),y:clamp(m.y+(rnd(S.rsrc)-.5)*30,12,AH-12),r:m.r,hp:m.maxhp,spd:m.spd,armor:m.armor,col:m.col});
    c.life=v.seconds;c.owner=m.owner;launch(S,c);S.balls.push(c);count(S,'clones');live++;all++;made++}return made>0},
  live:(a,S,v)=>f1(Math.ceil((v.interval-(a.f.t||0))*10)/10)+'s'},
 nursery:{onStart(a,S,x,v){if(!a.n)return;for(let i=0;i<a.n;i++)spawnMini(S);return true},
  onWin(a,S,lines,v){let k=0;for(const b of S.balls)if(b.alive&&b.mini&&!b.clone&&!b.miniYou&&b.hp>=b.maxhp*v.percent/100)k++;a.n=Math.min(v.max,(a.n||0)+k)},
  info:a=>tpl(DATA.text.currently,{value:'+'+(a.n||0)+' '+(DATA.text.miniWord||'Minis')})},
 packbounce:{onTick(a,S,dt,v){a.f.t=(a.f.t==null?v.interval:a.f.t)+dt;if(a.f.t>=v.interval){a.f.t=0;S.miniBounce=S.t+v.seconds;return true}},live:(a,S,v)=>S.t<S.miniBounce?DATA.text.active||'On':f1(Math.ceil((v.interval-(a.f.t||0))*10)/10)+'s'},
 packhunt:{onTick(a,S,dt,v){a.f.t=(a.f.t==null?v.interval:a.f.t)+dt;if(a.f.t>=v.interval){a.f.t=0;S.miniHunt=S.t+v.seconds;S.miniHuntShare=Math.max(S.miniHuntShare,v.powerPercent/100);return true}},live:(a,S,v)=>S.t<S.miniHunt?DATA.text.active||'On':f1(Math.ceil((v.interval-(a.f.t||0))*10)/10)+'s'},
 lifeline:{stats(a,S,P,v){P.regen+=v.regen;P.miniRegen=Math.max(P.miniRegen,v.sharePercent/100)}},
 herd:{stats(a,S,P,v){P.armor+=v.armor;P.miniArmor=Math.max(P.miniArmor,v.sharePercent/100)}},
 skin:{stats(a,S,P,v){P.hurtInv=Math.max(P.hurtInv,v.seconds)}},
 mitosis:{onStart(a,S,x,v){for(let i=0;i<v.count;i++)spawnMini(S);return true}},
 brood:{onKill(a,S,e){spawnMini(S,e.x,e.y);return true}},
 hive:{onHit(a,S,c,v){const n=minis(S);if(n){c.mult+=v.mult*n;return true}}},
 eightball:{stats(a,S,P,v){const n=S&&S.balls?minis(S):0;if(n>0)P.hp+=v.hp*n},   // Eight Ball (12-06, David): Max HP per Mini alive, live
  onTick(a,S,dt,v){const n=minis(S);if(n!==(a.f.n||0)){a.f.n=n;refreshStats(S)}},live:(a,S,v)=>'+'+v.hp*minis(S)+' '+((DATA.text.statNames||{}).hp||'Max HP')},
 /* Pack Tactics: Minis' rams trigger your On hit effects (without it they deal plain Power × Mult; see playerHit). */
 packtactics:{stats(a,S,P){P.miniProc=1}},
 /* Mini Hut: at fight start a Hut stands near you (a fixed ball on your side that enemies can attack). It makes a Mini every few seconds until it is
    destroyed. Minis alive at the end of a won fight are kept (a.n, up to keep) and come back at the start of the next fight. */
 hut:{onStart(a,S,x,v){const p=S.player,h=mkBall({team:0,hut:true,fixed:true,kind:'hut',x:clamp(p.x-p.r-v.radius-12,v.radius+2,AW-v.radius-2),y:clamp(p.y-70,v.radius+2,AH-v.radius-2),r:v.radius,hp:S.P.hp*v.hpPercent/100,spd:0,col:DATA.theme.balls.hut||'#c08552'});
   h.m=1e6;h.vx=h.vy=0;h.owner=S.player;S.balls.push(h);a.f.hut=h;for(let i=0;i<Math.min(a.n||0,v.max||99);i++){const m=spawnMini(S);if(m)m.hutOf=h}return true},
  onTick(a,S,dt,v){const h=a.f.hut;if(!h||!h.alive)return;a.f.t=Math.min(v.every,(a.f.t||0)+dt);if(a.f.t<v.every)return;
   let n=0;for(const b of S.balls)if(b.alive&&b.hutOf===h)n++;if(n>=(v.max||99))return;   // full: waits, and makes the next one as soon as one of its Minis falls
   a.f.t=0;const m=spawnMini(S,h.x,h.y+h.r);if(m)m.hutOf=h;return true},
  onWin(a,S,lines,v){let k=0;for(const b of S.balls)if(b.alive&&b.mini&&!b.clone&&!b.miniYou)k++;a.n=Math.min(v.keep,k)},
  info:a=>tpl(DATA.text.currently,{value:'+'+(a.n||0)+' '+(DATA.text.miniWord||'Minis')}),
  live:(a,S,v)=>{const h=a.f.hut;return h&&h.alive?f1(Math.ceil((v.every-(a.f.t||0))*10)/10)+'s':''}},
 /* Mitosis (id fission): at fight start (in your main ball only) a twin appears: your weapon and stats, its own ramp, its own copy of every augment's
    fight state (run-long state, a.n, is shared). It then runs every augment's onStart as itself (its own Minis, its own Hut...). While two or more
    halves live, each deals damagePercent. Mirror Ball or Resonator on it makes more twins. Each twin counts as countsAs Minis for the others. */
 fission:{stats(a,S,P,v){if(P.splitHp)return;P.splitHp=1;more(P,'hp',v.hpPercent/100)},   // every half has hpPercent of your Max HP (once, even with Mirror Ball or Resonator on it)
  onStart(a,S,x,v){const p=S.player;if(!p.player)return;S.twins=S.twins||[];S.splitCut=v.damagePercent/100;p.miniCount=v.countsAs;
   const P=S.P,W=P.W,k=S.twins.length,side=(k%2?-1:1)*(1+Math.floor(k/2));
   const t=mkBall({team:0,twin:true,miniCount:v.countsAs,kind:'player',x:clamp(p.x+(k>1?side*20:0),p.r+2,AW-p.r-2),y:clamp(p.y+side*(p.r*2+16),p.r+2,AH-p.r-2),r:p.r,hp:P.hp,spd:P.spd,armor:P.armor,col:p.col});
   t.ramp={pow:0,mult:0,spin:1,reach:0,arrows:0,hits:0,spd:0,crit:0,critOver:2};t.lb=-9;t.hc=0;
   t.st=S.run.augs.map(o=>{const s={id:o.id,f:{}};Object.defineProperty(s,'n',{get:()=>o.n,set:x_=>{o.n=x_},enumerable:true});return s});   // own fight state, shared run-long state
   if(!W.fist)for(let i=0;i<P.blades;i++)t.ws.push(mkW(W.type,0,P.reach,P.spin,Object.assign({every:W.fireEvery},wOpt(W,i,P.blades,.7),W.type==='bow'?{}:{ang:Math.PI+i*TAU/P.blades})));
   launch(S,t);S.balls.push(t);S.twins.push(t);fx(S,{k:'ring',x:t.x,y:t.y,r:t.r+16,col:DATA.theme.page.gold});
   asHalf(S,t,()=>fire(S,'onStart',null));return true}},
 // shot
 sidearm:{onTick(a,S,dt,v){const p=S.player,g=p.gun||(p.gun={t:-9,ang:0,on:0});g.on=S.t;   // p.gun: the pistol drawn on your ball (ui.js drawSidearm; no hitbox)
  a.f.t=(a.f.t||0)+dt*rapidOn(S);if(a.f.t>=v.interval){a.f.t=0;const e=nearestEnemy(S);if(e){const an=Math.atan2(e.y-p.y,e.x-p.x),n=S.P.sideGuns||1;g.t=S.t;g.ang=an;g.n=n;snd(S,'sidearm');for(let k=0;k<n;k++)shoot(S,p,an,v.powerPercent/100,false,1,{quiet:true,side:n>1?(k-(n-1)/2)*2*(S.P.sideSpread||7):0});return true}}},   // Dual Holster: one pellet per pistol, side by side
  live:(a,S,v)=>f1(Math.max(0,Math.ceil((v.interval-(a.f.t||0))*10)/10))+'s'},
 trigger:{onTick(a,S,dt,v){a.f.t=(a.f.t==null?v.interval:a.f.t)+dt;if(a.f.t>=v.interval){a.f.t=0;S.rapidX=S.rapidT>S.t?Math.max(S.rapidX||1,v.rate):v.rate;S.rapidT=Math.max(S.rapidT||0,S.t+v.seconds);return true}},   // Trigger Happy: Bow shots and Sidearm fire ×rate as fast
  live:(a,S,v)=>S.rapidT>S.t?DATA.text.active||'On':f1(Math.ceil((v.interval-(a.f.t||0))*10)/10)+'s'},
 blastcap:{onTick(a,S,dt,v){a.f.t=(a.f.t==null?v.interval:a.f.t)+dt;if(a.f.t>=v.interval){a.f.t=0;const on=S.blastT>S.t;S.blastF=on?Math.max(S.blastF,v.powerPercent/100):v.powerPercent/100;S.blastR=on?Math.max(S.blastR,v.radius):v.radius;S.blastT=Math.max(S.blastT||0,S.t+v.seconds);return true}},   // Blast Caps: projectile hits explode (step: projectile hits)
  live:(a,S,v)=>S.blastT>S.t?DATA.text.active||'On':f1(Math.ceil((v.interval-(a.f.t||0))*10)/10)+'s'},
 hourglass:{stats(a,S,P,v){P.cdX*=Math.max(0,1-v.percent/100)}},
 holster:{reward(t,S,P,v){P.sideGuns=Math.max(P.sideGuns||1,v.guns);P.sideSpread=v.spread},   // Dual Holster: Sidearm fires from v.guns pistols
  stats(a,S,P,v){const run=S.run;if(run&&!(run.questsDone&&run.questsDone.holster)&&(run.void||[]).includes('vgun')&&run.augs.some(x=>x.id==='sidearm'))(run.questsDone||(run.questsDone={})).holster=1;   // done as soon as you own all three
   if(run&&run.questsDone&&run.questsDone.holster){if(a&&typeof a==='object')a.qd=1;AUG.holster.reward(a,S,P,v)}},
  info:a=>a&&a.qd?DATA.text.questDone||'Quest complete':''},
 vgun:{stats(a,S,P,v){P.noWeapon=1;P.blades=0;P.projPow=v.powerPercent/100},   // Phantom Barrel: no weapons, projectiles hit for powerPercent% Power
  onTick(a,S,dt,v){a.f.t=(a.f.t==null?v.interval:a.f.t)+dt;if(a.f.t>=v.interval){a.f.t=0;S.trailT=S.t+v.seconds;S.trailV=v;return true}},
  live:(a,S,v)=>S.trailT>S.t?DATA.text.active||'On':f1(Math.ceil((v.interval-(a.f.t||0))*10)/10)+'s'},
 rico:{stats(a,S,P,v){P.projBounce+=v.bounces}},
 skewer:{stats(a,S,P){P.pierceShots=(P.pierceShots||0)+1}},   // Skewer: your projectiles Pierce
 multi:{stats(a,S,P,v){P.projExtra+=v.count}},
 // gold and scaling
 piggy:{onWin(a,S,lines,v){lines.push([DATA.augments.piggy.name,v.gold]);   // and the same again for each Mini-You still standing (Mini Me)
  let n=0;for(const b of S.balls)if(b.alive&&b.miniYou&&b.owner===S.player)n++;if(n)lines.push([tpl(DATA.text.payMiniYou||'{name} (Mini-You ×{n})',{name:DATA.augments.piggy.name,n}),v.gold*n])}},
 plating:{stats(a,S,P,v){P.pow+=Math.floor(S.run.gold/v.goldPer)}},
 hunter:{stats(a,S,P){P.pow+=a.n||0},onKill(a,S,e,v){a.n=(a.n||0)+v.power;S.P.pow+=v.power;return true},info:a=>tpl(DATA.text.currently,{value:'+'+f1(a.n||0)+' '+DATA.text.statNames.power})},
 bloom:{onWin(a,S,lines,v){a.n=(a.n||0)+v.mult},onHit(a,S,c){if(a.n){c.mult+=a.n;return true}},info:a=>tpl(DATA.text.currently,{value:'+'+f1(a.n||0)+' '+DATA.text.statNames.mult})},
 // epic
 /* Earthquake: every few bounces, the wall it hit shakes and every enemy takes a share of Power (through playerHit as 'aoe', so Mult and other augments apply) and is stunned for a moment (bosses less). */
 quake:{onBounce(a,S,b,v){a.f.c=(a.f.c||0)+1;if(a.f.c%v.every)return;
   const dl=b.x,dr=AW-b.x,dt=b.y,db=AH-b.y,m=Math.min(dl,dr,dt,db);   // the nearest wall is the one it just hit
   fx(S,{k:'quake',x:m===dl?0:m===dr?AW:b.x,y:m===dt?0:m===db?AH:b.y,shake:v.shake});snd(S,'boom');
   for(const e of enemies(S)){e.stun=Math.max(e.stun||0,v.stunSeconds*(e.boss?.4:1));playerHit(S,e,'aoe',v.percent/100)}return true},
  live:(a,S,v)=>((a.f.c||0)%v.every)+'/'+v.every},

 /* ---------- added 15 Nov 2026 (augment draft 1). Shared helpers: addChill, freeze, knockBy, count, inc, more (section 4 and 5). ---------- */
 // collisions and knockback
 lead:{stats(a,S,P,v){P.size*=1+v.sizePercent/100;P.armor+=v.armor}},
 heavyswing:{stats(a,S,P,v){inc(P,'kb',v.percent/100);P.pow+=v.power}},
 // reach (added with the Spear rework): Pike and Horizon read the blade's live length, so the Spear's Reach ramp feeds them
 pike:{onHit(a,S,c,v){if(c.src!=='weapon'&&!(c.src==='proj'&&S.arrow))return;   // blade hits and Bow arrows
  const w=S.player.ws[0];if(w&&w.len>0){c.power+=w.len/v.reachPer;return true}},live:(a,S,v)=>{const w=S.player.ws[0];return w&&w.len>0?'+'+f1(Math.floor(w.len/v.reachPer*10)/10):''}},
 sweetspot:{onHit(a,S,c,v){if((c.src==='weapon'&&S.bladeAt>=v.reach)||(c.src==='proj'&&S.arrow&&S.arrowD>=v.arrowRange)){c.mult*=v.mult;return true}}},
 sweep:{stats(a,S,P){P.sweep++}},
 horizon:{onHit(a,S,c,v){const w=S.player.ws[0];if(!w)return;const m=1+v.mult*Math.max(0,w.len-S.P.W.reach)/v.reachPer;if(m>1){c.mult*=m;return true}},
  live:(a,S,v)=>{const w=S.player.ws[0];return w?'×'+f1(1+v.mult*Math.max(0,w.len-S.P.W.reach)/v.reachPer):''}},
 wallslam:{onEnemyWall(a,S,x,v){const b=x.ball;if(b.knockT==null||S.t-b.knockT>v.window)return;b.knockT=null;
   fx(S,{k:'ring',x:b.x,y:b.y,r:b.r+18,col:DATA.theme.effects.spark});snd(S,'impact');playerHit(S,b,'aoe',v.percent/100);return true}},
 chainrx:{onCollide(a,S,x,v){const p=x.a,q=x.b;if(p.team!==1||q.team!==1||x.impact<v.minImpact||S.t<(p.crT||0)||S.t<(q.crT||0))return;
   p.crT=q.crT=S.t+v.cooldown;fx(S,{k:'spark',x:(p.x+q.x)/2,y:(p.y+q.y)/2});playerHit(S,p,'aoe',v.percent/100);playerHit(S,q,'aoe',v.percent/100);return true}},
 undertow:{onTick(a,S,dt,v){const p=S.player;for(const e of enemies(S)){const dx=p.x-e.x,dy=p.y-e.y,d=Math.hypot(dx,dy);if(d<v.radius&&d>1){e.vx+=dx/d*v.pull*dt;e.vy+=dy/d*v.pull*dt}}}},
 breakshot:{onCollide(a,S,x,v){const p=x.a.player?x.a:x.b.player?x.b:null;if(!p)return;const e=p===x.a?x.b:x.a;if(e.team!==1)return;
   playerHit(S,e,'aoe',v.percent/100*x.impact/100);return true}},
 /* knockback family (added 15 Nov 2026): Knockback = blade hits (P.kb), Impact = ball bumps (P.impact); both mark enemies with knockT */
 battering:{stats(a,S,P,v){P.impact+=v.impact}},
 followthrough:{onHit(a,S,c,v){const t=c.target;if(t.knockT!=null&&S.t-t.knockT<v.window){c.mult+=v.mult;return true}}},
 wrecking:{stats(a,S,P,v){const n=Math.floor(P.hp/v.hpPer);if(n>0){inc(P,'kb',n*v.percent/100);P.impact+=n*v.impact}}},   // counts Max HP from augments above
 /* Newton's Cradle: an enemy knocked in the last moment that hits another enemy passes the knock on (which can chain) and that enemy takes a share of Power. */
 /* Newton's Cradle: a freshly knocked enemy that hits another passes the knock on and deals percent% Power. Each pass adds one to the chain
    (t.ncN; a knock from you starts a new chain). From showAt passes "Chain ×n" floats over the hit; heavyAt and massiveAt play the impact frames. */
 cradle:{onKnock(a,S,t){if(!a.f.busy)t.ncN=0},
  onCollide(a,S,x,v){const p=x.a,q=x.b;if(p.team!==1||q.team!==1)return;const fresh=b=>b.knockT!=null&&S.t-b.knockT<v.window;
   const src=fresh(p)&&(!fresh(q)||p.knockT>=q.knockT)?p:fresh(q)?q:null;if(!src)return;const dst=src===p?q:p;if(S.t<(dst.ncT||0))return;dst.ncT=S.t+v.cooldown;
   a.f.busy=1;knockBy(S,dst,src.x,src.y,pushStat(S)*v.knockPercent/100);a.f.busy=0;const n=dst.ncN=(src.ncN||0)+1;
   fx(S,{k:'spark',x:(p.x+q.x)/2,y:(p.y+q.y)/2});snd(S,'clack');const d=playerHit(S,dst,'aoe',v.percent/100);
   if(n>(a.f.best||0))a.f.best=n;count(S,'cradleChain');if(n>=v.showAt)fx(S,{k:'streak',x:dst.x,y:dst.y,n});
   if(IMP&&S.juice&&(n===v.heavyAt||n===v.massiveAt)){const L=IMP.levels.map(l=>l.minPercentOfMaxHp).sort((m,k)=>m-k);S.fx.push({k:'impact',pct:n===v.massiveAt?L[L.length-1]:L[0],x:dst.x,y:dst.y,dmg:d});S.hold=true}
   return true},
  live:a=>a.f.best>1?tpl(DATA.text.chainBest||'Best ×{n}',{n:a.f.best}):''},
 rack:{onHit(a,S,c,v){const n=(S.count.collisions||0)+(S.count.enemyCollisions||0);if(n){c.mult*=Math.pow(v.mult,n);return true}},
  live:(a,S,v)=>{const n=(S.count.collisions||0)+(S.count.enemyCollisions||0);return n?'×'+f1(Math.pow(v.mult,n)):''}},
 // chill and freeze
 frost:{afterHit(a,S,c,v){addChill(S,c.target,v.stacks*c.status);return true}},
 shatter:{onHit(a,S,c,v){const t=c.target;if(t.frozen>0){c.mult*=v.mult;t.frozen=0;fx(S,{k:'burst',x:t.x,y:t.y,col:DATA.theme.effects.freeze||'#d9f4ff',n:16});return true}}},
 glacial:{stats(a,S,P,v){P.frozenX*=v.mult}},
 stasis:{onTick(a,S,dt,v){a.f.t=(a.f.t||0)+dt;if(a.f.t>=v.interval){a.f.t=0;for(const e of enemies(S))freeze(S,e,v.seconds);snd(S,'zap');return true}},
  live:(a,S,v)=>f1(Math.ceil((v.interval-(a.f.t||0))*10)/10)+'s'},
 // burn
 kindling:{onStart(a,S,x,v){for(const e of enemies(S))addBurn(S,e,v.stacks);return true}},
 thermal:{onBurn(a,S,t,v){if(a.f.busy||!t.alive||!(t.chill>0)||!(t.burn>0))return;   // busy: its own hit can add Chill and Burn again, which must not loop
   const n=t.burn+t.chill;t.burn=0;t.chill=0;a.f.busy=1;fx(S,{k:'ring',x:t.x,y:t.y,r:t.r+20,col:DATA.theme.damageText.burn});snd(S,'boom');
   playerHit(S,t,'aoe',v.percent/100*n);a.f.busy=0;return true}},
 fuel:{onHit(a,S,c,v){const b=c.target.burn+(S.P&&S.P.contract?c.target.bleed||0:0);if(b>0){c.mult+=v.mult*b;return true}}},
 afterburner:{onBounce(a,S,b,v){if(!b.player&&!b.twin)return;const e=nearestEnemy(S);if(e){addBurn(S,e,v.stacks);return true}}},
 wildfire:{onCollide(a,S,x,v){const p=x.a,q=x.b;if(p.team!==1||q.team!==1)return;const k=S.P&&S.P.contract?'bleed':'burn',src=(p[k]||0)>=(q[k]||0)?p:q,dst=src===p?q:p;   // Vampiric Contract: passes Bleed
   if(!(src[k]>0)||S.t<(dst.wfT||0))return;dst.wfT=S.t+v.cooldown;addBurn(S,dst,Math.ceil(src[k]*v.percent/100));return true}},
 inferno:{stats(a,S,P,v){P.burnDecay=0;P.burnGrow+=v.percent/100}},
 // speed, size, sockets
 adrenaline:{onHurt(a,S,x,v){if(!a.f.on){S.ramp.spd+=v.percent/100;a.f.on=1}a.f.until=S.t+v.seconds;return true},
  onTick(a,S,dt,v){if(a.f.on&&S.t>a.f.until){S.ramp.spd-=v.percent/100;a.f.on=0}}},
 /* Velocity: Power from Speed. Fight start: your Speed at this socket (counts augments above). During the fight it follows your live Speed: Speed
    gained or lost since the start (Pinball, Fists' Ramp, Chill, up to the Speed cap) changes the Power on each hit. a.f.s: Speed at this socket. */
 velocity:{stats(a,S,P,v){a.f.s=P.spd;P.pow+=Math.floor(P.spd/v.speedPer)},
  onHit(a,S,c,v){const x=velExtra(a,S,v);if(x){c.power+=x;return true}},
  live:(a,S,v)=>a.f.s?'+'+(Math.floor(a.f.s/v.speedPer)+velExtra(a,S,v)):''},
 terminal:{onHit(a,S,c,v){const sp=S.player.spd+S.over.spd,m=1+v.mult*Math.max(0,sp-S.P.W.spd)/v.speedPer;if(m>1){c.mult*=m;return true}},
  live:(a,S,v)=>'×'+f1(1+v.mult*Math.max(0,S.player.spd+S.over.spd-S.P.W.spd)/v.speedPer)},
 colossus:{onHit(a,S,c,v){c.mult*=1+v.mult*S.player.maxhp/v.hpPer;return true},live:(a,S,v)=>'×'+f1(1+v.mult*S.player.maxhp/v.hpPer)},
 overclock:{onHit(a,S,c,v){const CB=RULES.combat,o=S.over.spd/CB.maxPlayerSpeed+S.over.spin/CB.maxSpin+S.P.over.blades/4;if(o>0){c.mult+=v.mult*o*10;return true}}},
 spare:{stats(a,S,P,v){P.mult+=v.mult*Math.max(0,S.run.slots-S.run.augs.length)}},
 tagteam:{stats(a,S,P){const t=new Set();for(const x of S.run.augs){const d=AUG[x.id];if(d)for(const g of d.tags)t.add(g)}a.f.k=t.size},
  onHit(a,S,c,v){if(a.f.k){inc(c,'power',v.percent/100*a.f.k);return true}},live:(a,S,v)=>a.f.k?'+'+f1(v.percent*a.f.k)+'%':''},
 specialist:{stats(a,S,P){const n={};let m=0;for(const x of S.run.augs){const d=AUG[x.id];if(d)for(const g of d.tags){n[g]=(n[g]||0)+1;if(n[g]>m)m=n[g]}}a.f.k=m},
  onHit(a,S,c,v){if(a.f.k){inc(c,'power',v.percent/100*a.f.k);return true}},live:(a,S,v)=>a.f.k?'+'+f1(v.percent*a.f.k)+'%':''},
 // wild cards
 resonator:{},   // handled in fire(): the augment below it triggers twice
 singularity:{onHit(a,S,c,v){const k=Math.floor(topEvent(S)/10);if(k){c.mult*=Math.pow(v.mult,k);return true}},live:(a,S,v)=>{const k=Math.floor(topEvent(S)/10);return k?'×'+f1(Math.pow(v.mult,k)):''}},
 /* Maw: in real fights, before stats, it eats the augment below it and keeps ×Mult for good: perGold per $1 of that augment's price (a Maw eaten by a Maw hands over what it had stored). */
 maw:{beforeFight(a,S,i,v){const run=S.run,nb=run.augs[i+1];if(!nb||isOff(S,a)||S.lock||(a.n||0)>=v.max)return;const d=AUG[nb.id];if(!d)return;   // full: it stops eating
   const gain=Math.min(v.max-(a.n||0),v.perEat+(nb.id==='maw'?(nb.n||0):0));a.n=(a.n||0)+gain;run.augs.splice(i+1,1);S.ate.push({id:nb.id,gain});
   fx(S,{k:'eat',by:AUG.maw.name,name:d.name,gain})},
  onHit(a,S,c){if(a.n){c.mult*=1+a.n;return true}},info:(a,v)=>tpl(DATA.text.currently,{value:'×'+f1(1+(a.n||0))+' '+DATA.text.statNames.mult})+((a.n||0)>=v.max?' · '+(DATA.text.full||'Full'):'')},
 // legendary
 /* Mini Me: Minis lose hpCut% of their Max HP (and Minis' rams deal miniDamagePercent). A Mini that stays alive for seconds in a fight turns into a
    Mini-You on the spot (up to max alive at once). Clones and Mini-Yous don't transform. */
 minime:{stats(a,S,P,v){P.miniHpX*=1-v.hpCut/100;P.miniDmgX*=v.miniDamagePercent/100},
  onTick(a,S,dt,v){let n=0,did=false;for(const b of S.balls)if(b.alive&&b.miniYou&&b.owner===S.player)n++;
   for(const b of S.balls.slice()){if(n>=v.max)break;if(!b.alive||!b.mini||b.miniYou||b.clone||b.owner!==S.player||S.t-(b.born||0)<v.seconds)continue;
    b.alive=false;const m=spawnMiniYou(S,v,b.x,b.y);fx(S,{k:'ring',x:m.x,y:m.y,r:m.r+16,col:DATA.theme.page.gold});n++;did=true}
   return did},
  live:(a,S)=>{let n=0;for(const b of S.balls)if(b.alive&&b.miniYou)n++;return n?'×'+n:''}},
 domino:{stats(a,S,P,v){P.domino={v,a}},live:a=>a.f.best>1?tpl(DATA.text.chainBest||'Best ×{n}',{n:a.f.best}):'',info:a=>a.n>1?tpl(DATA.text.chainRecord||'Record ×{n}',{n:a.n}):''},
 mirror:{},   // handled inside fire(): it runs the hooks of the augment below it
 /* Ambidextrous: ×mult on every hit while you carry need or more weapons (S.P.blades, after caps). */
 ambi:{onHit(a,S,c,v){if(S.P.blades>S.P.W.blades){c.mult*=v.mult;return true}},live:(a,S,v)=>S.P.blades>S.P.W.blades?'×'+f1(v.mult):''},   // a bonus weapon: more than your weapon starts with
 /* Convergence: ×Mult +per for each status applied this fight: Burn, Chill (or Freeze), Poison, Shock. */
 converge:{onHit(a,S,c,v){const n=statusesApplied(S);if(n){c.mult*=1+v.per*n;return true}},live:(a,S,v)=>{const n=statusesApplied(S);return n?'×'+f1(1+v.per*n):''}},
 /* Cap Legendaries: owning one removes that cap (uncapped()); selling it brings the cap back. */
 uncapspd:{uncap:'spd'},uncapspin:{uncap:'spin'},uncapblades:{uncap:'blades'},uncapvolley:{uncap:'volley'},uncaparmor:{uncap:'armor'},
 perpetual:{stats(a,S,P,v){P.rampX*=v.mult}},
 catalyst:{stats(a,S,P,v){P.cat={mult:v.mult,both:v.bothMult}}},
 /* Seeping Wounds: Poison and Burn ticks are multiplied by your current Mult on that enemy (dotMult(), the same Mult a hit on it would get, crits
    aside); percent scales how much of the Mult above ×1 counts. */
 /* Siphon (19 Nov 2026): turns Regen into damage over time on the nearest enemy; the damage itself is in step() (search "Siphon"). */
 siphon:{stats(a,S,P){P.siphon=(P.siphon||0)+1}},
 /* Cushion (19 Nov 2026): holds back percent% of each hit you take and deals it to you over seconds instead (a.f.pool, drained at a.f.rate per second).
    The drain pauses while you are immune. Regen heals against it. Resonator or Mirror Ball on it hold back percent% of what is left as well. */
 cushion:{onHurt(a,S,x,v){const left=x.d-(x.held||0);if(!(left>0))return;const h=left*v.percent/100;x.held=(x.held||0)+h;a.f.pool=(a.f.pool||0)+h;a.f.rate=(a.f.rate||0)+h/v.seconds;return true},
  onTick(a,S,dt,v){const p=S.player;if(!(a.f.pool>0)||!p.alive||p.inv>0)return;const amt=Math.min(a.f.pool,a.f.rate*dt);a.f.pool-=amt;if(a.f.pool<=1e-6){a.f.pool=0;a.f.rate=0}
   p.hp-=amt;a.f.sh=(a.f.sh||0)+amt;if(a.f.sh>=1&&S.t-(a.f.st||0)>=.5){text(S,p.x,p.y-p.r,a.f.sh,'hurt');a.f.sh=0;a.f.st=S.t}
   if(p.hp<=0){if(p.twin){p.alive=false;fx(S,{k:'burst',x:p.x,y:p.y,col:p.col,n:8});dropHalf(S,p)}else playerDown(S)}},
  live:a=>a.f.pool>=1?tpl(DATA.text.held||'{n} held',{n:short(a.f.pool)}):''},
 /* Pedigree (19 Nov 2026): +Power for each Rare, Epic and Legendary augment in your sockets (switched-off ones don't count; Void augments have no socket).
    values are keyed by rarity name in lower case. a.n keeps the last total for the card. */
 pedigree:{stats(a,S,P,v){let n=0;for(const x of S.run.augs){if(isOff(S,x))continue;const d=AUG[x.id];if(d)n+=v[RAR[d.rar].toLowerCase()]||0}a.n=n;P.pow+=n},
  info:a=>tpl(DATA.text.currently,{value:'+'+f1(a.n||0)+' '+DATA.text.statNames.power})},
 seep:{stats(a,S,P,v){P.dotMult=Math.max(P.dotMult||0,v.percent/100)}},
 mass:{preHit(a,S,c,v){S.ramp.crit+=v.percent/100;S.ramp.critOver=v.critMultPerOverflow}},
 /* ---------- Mythic augments (12-12, David): the Common Quest turns your Commons into these (data: "mythicOf" the Common) ---------- */
 myrubber:{onBounce(a,S,b,v){a.f.n=(a.f.n||0)+1;S.P.pow+=v.power;return true},live:(a,S,v)=>a.f.n?'+'+f1(a.f.n*v.power):''},   // no max: Power for the rest of the fight
 myflip:{onBounce(a,S,b,v){S.ramp.spd+=v.speedPercent/100;return true},   // no max; Speed over the cap (S.over.spd, live) is Power
  onHit(a,S,c,v){const o=S.over&&S.over.spd||0;if(o>0&&v.speedPer>0){c.power+=o/v.speedPer;return true}},live:(a,S,v)=>S.over&&S.over.spd>0?'+'+f1(S.over.spd/v.speedPer):''},
 mywhet:{stats(a,S,P,v){P.pow+=v.power},onHit(a,S,c){more(c,'power',2);return true}},   // ×2 Power after every flat and % Power the hit got
 mygyro:{stats(a,S,P,v){P.spin*=1+v.percent/100},   // Quickdraw (Bow) runs this too: Spin is Attack Speed there
  onHit(a,S,c,v){const o=(S.over&&S.over.spin||0)/RULES.combat.maxSpin;if(o>0){c.mult+=v.mult*o*10;return true}}},
 myhandle:{stats(a,S,P,v){P.reach*=1+v.percent/100},
  preHit(a,S,c,v){const w=S.player&&S.player.ws[0];if(c.src==='weapon'&&!c.crit&&w&&w.len>0&&S.bladeAt>=w.len*v.tipPercent/100){c.crit=true;return true}}},
 myfletch:{stats(a,S,P,v){P.reach*=1+v.percent/100;P.pierceShots=(P.pierceShots||0)+1}},   // Bow: Reach is Projectile Speed
 mycoin:{stats(a,S,P,v){P.crit+=v.percent/100},onHit(a,S,c,v){const o=S.P.crit+S.ramp.crit-1;if(o>0){c.mult+=v.mult*o*10;return true}}},
 /* Venom Gland's Mythics (12-12, David): picked on the toxin screen when the Common Quest completes (data "mythicPick"). All add Poison on hit. */
 mycono:{afterHit(a,S,c,v){addPoison(S,c.target,v.stacks*c.status);return true},stats(a,S,P,v){P.conoSlow={per:v.slowPercent/100,max:v.maxPercent/100}}},   // slow: step() movement
 mycyto:{afterHit(a,S,c,v){addPoison(S,c.target,v.stacks*c.status);return true},
  onKill(a,S,e,v){if(S.dotKill!=='poison'||!(e.poison>0))return;const n=e.poison,dmg=n*v.blastPercent/100*RULES.combat.poisonDamagePerStackPerSecond*S.P.poisonX*S.overtime,was=S.dotKill,hk=S.hitKey;
   S.dotKill=null;S.hitKey='aug:'+a.id;fx(S,{k:'ring',x:e.x,y:e.y,r:v.radius,col:DATA.theme.effects.poisonRing||'#7bd66b'});snd(S,'boom');
   for(const o of enemies(S))if(Math.hypot(o.x-e.x,o.y-e.y)<v.radius+o.r){addPoison(S,o,n);damage(S,o,dmg,'aoe')}
   S.hitKey=hk;S.dotKill=was;return true}},   // a Poison kill bursts: its Poison and a blast to enemies nearby (no chain: the blast is not Poison damage)
 myhemo:{afterHit(a,S,c,v){addPoison(S,c.target,v.stacks*c.status);return true},stats(a,S,P,v){P.hemo={pct:v.hpPercent/100,boss:v.bossPercent/100}}},   // %Max HP: poisonDmg()
 mymyo:{afterHit(a,S,c,v){addPoison(S,c.target,v.stacks*c.status);return true},stats(a,S,P,v){P.myo={per:v.reducePercent/100,max:v.maxPercent/100}}},   // enemyHit() cuts poisoned attackers' damage
 mycardio:{afterHit(a,S,c,v){addPoison(S,c.target,v.stacks*c.status);return true},
  onEnemyWall(a,S,x){const b=x.ball;if(!b.alive||!(b.poison>0)||S.t<(b.cardT||0))return;b.cardT=S.t+.2;poisonDmg(S,b,1);return true}},   // an extra Poison tick per wall bounce (at most 5 a second)
 mymatch:{afterHit(a,S,c,v){addBurn(S,c.target,v.stacks*c.status);return true},
  onCollide(a,S,x,v){const p=x.a,q=x.b;if(p.team!==1||q.team!==1)return;const k=S.P&&S.P.contract?'bleed':'burn';let ok=false;
   for(const [s,d] of[[p,q],[q,p]])if(s[k]>0&&d.alive&&S.t>=(d.flT||0)){d.flT=S.t+v.cooldown;addBurn(S,d,v.spread);ok=true}return ok}},   // a burning enemy sets the one it touches alight
 mybastion:{stats(a,S,P){more(P,'armor',2)},onHurt(a,S,x,v){if(!x.capped)return;a.f.n=(a.f.n||0)+1;S.P.pow+=v.power;return true},live:(a,S,v)=>a.f.n?'+'+f1(a.f.n*v.power):''},   // no max
 myiron:{stats(a,S,P,v){P.armor+=v.armor},onTouch(a,S){a.f.p=1;return true},
  onHit(a,S,c){if(a.f.p&&c.src!=='aoe'){a.f.p=0;const r=S.player&&S.player.armor||0;if(r>0){c.power+=r;return true}}},live:(a,S)=>a.f.p?'+'+f1(S.player&&S.player.armor||0):''},
 mybig:{stats(a,S,P,v){P.hp+=v.hp;P.size*=1+v.sizePercent/100},statsFinal(a,S,P,v){const x=Math.floor(Math.max(0,P.size/RULES.player.radius-1)*100/v.sizePer+1e-9);if(x>0)P.pow+=x}},   // after every augment's Size
 myheavy:{stats(a,S,P){P.unmoved=1},onHit(a,S,c,v){c.power+=S.player.maxhp/v.hpPer;return true},live:(a,S,v)=>'+'+f1(S.player.maxhp/v.hpPer)},   // unmoved: knock() leaves your ball (and twin) alone
 myunder:{onHit(a,S,c,v){c.mult*=v.mult;return true}},   // Top Dog (David 12-12 20:49): just ×Mult
 mymitosis:{stats(a,S,P){P.miniSplit=1},onStart(a,S,x,v){for(let i=0;i<v.count;i++)spawnMini(S);return true}},   // miniSplit: enemyHit splits a dying Mini once
 mylead:{stats(a,S,P,v){P.size*=1+v.sizePercent/100;P.armor+=v.armor;P.impact+=v.impact},
  onHurt(a,S,x){const e=x.att,t=x.t;if(!e||!e.alive||e.team!==1||!t||e.pin||Math.hypot(e.x-t.x,e.y-t.y)>e.r+t.r+40||S.t<(e.tsT||0))return;e.tsT=S.t+.3;knockBy(S,e,t.x,t.y,S.P.impact);return true}},   // shoves an enemy that hits you up close
 myswing:{stats(a,S,P,v){inc(P,'kb',v.percent/100)},statsFinal(a,S,P,v){if(!(P.W.kb>0))return;const x=Math.floor(Math.max(0,P.kb/P.W.kb-1)*100/v.kbPer+1e-9);if(x>0)P.pow+=x}},   // % Knockback above the weapon's base, after every augment
 myhaymaker:{stats(a,S,P,v){inc(P,'kb',v.percent/100);P.pow+=v.power},   // Bare Fists: +% Knockback is +% Impact
  onKnock(a,S,t,v){if(!t.alive||S.t<(t.koT||0))return;const s=t.boss?v.stun*.4:v.stun;t.stun=Math.max(t.stun||0,s);t.koT=S.t+s+.6;return true}},   // a stunned enemy can be stunned again 0.6 s after it wears off
 myfrost:{afterHit(a,S,c,v){addChill(S,c.target,v.stacks*c.status);return true},
  onFreeze(a,S,t,v){let ok=false;for(const e of enemies(S))if(e!==t&&!(e.frozen>0)&&Math.hypot(e.x-t.x,e.y-t.y)-e.r-t.r<=v.radius){freeze(S,e,ST.freezeSeconds);ok=true}return ok}},   // spreads on from each one it freezes
 myadren:{onHurt(a,S,x,v){if(!a.f.on){S.ramp.spd+=v.percent/100;a.f.on=1}a.f.until=S.t+v.seconds;return true},
  onTick(a,S,dt,v){if(a.f.on&&S.t>a.f.until){S.ramp.spd-=v.percent/100;a.f.on=0}},onHit(a,S,c,v){if(a.f.on){c.mult*=v.mult;return true}},
  live:(a,S)=>a.f.on?f1(Math.max(0,Math.ceil((a.f.until-S.t)*10)/10))+'s':''},
 mykindling:{onStart(a,S,x,v){for(const e of enemies(S))addBurn(S,e,v.stacks);a.f.t=0;return true},
  onTick(a,S,dt,v){a.f.t=(a.f.t||0)+dt;if(a.f.t<v.every)return;a.f.t=0;for(const e of enemies(S))addBurn(S,e,v.tick);return true},live:(a,S,v)=>f1(Math.max(0,Math.ceil((v.every-(a.f.t||0))*10)/10))+'s'},
 mybatter:{stats(a,S,P,v){P.impact+=v.impact;P.noKbResist=1}},   // knockBy: no resistance from an enemy's size or Max HP
 /* Common Quest (12-12, David): reach tier 8 with only Common augments in your sockets; then every Common you own becomes its Mythic (cqDone). */
 cquest:{info:(a,v,run)=>{if(!run)return'';if(run.questsDone&&run.questsDone.cquest)return DATA.text.questDone||'Quest complete';if(run.cqFail)return DATA.text.questFailed||'Quest failed';
   const T=DATA.text,n=Math.min(v.tier,run.tier),bad=run.augs.some(x=>!cqOk(x.id));return tpl(T.questTier||'Quest: tier {n}/{need}',{n,need:v.tier})+(bad?' · '+(T.questAtRisk||'Fails at the next fight: a socketed augment is not Common'):'')}},
};
/* ---------- what the Your ball card shows (stat view) ----------
   Three hooks, run through fire() like a real hit so socket order, Mirror Ball, Resonator, Echoing Void and switched-off sockets all count:
   showPow (Power a hit gets on top of your Power stat), showMult (the +Mult and ×Mult, in socket order), showCrit.
   x.live: in a fight (timers and counters read live; the target is the nearest enemy, x.tgt). x.all: the second pass that assumes every conditional
   bonus with a fixed value applies, for the \"(+x)\" beside a stat. x.lines (first pass only): one line per source for the stat's hover list.
   A hook passes cond = a short reason when its bonus is not applying right now; val null means it has no fixed value (it grows in a fight). */
function shNote(x,stat,txt,cond){if(x.lines)x.lines.push({stat,key:x._key,id:x._id,txt,cond:cond||''})}
function shm(x,op,val,cond,txt){if(val!=null&&(!cond||x.all)){if(op==='+')x.m+=val;else x.m*=val}shNote(x,'mult',txt||(op==='+'?'+'+f1(val)+' Mult':'×'+f1(val)+' Mult'),cond)}
function shp(x,val,cond,txt){if(val!=null&&(!cond||x.all))x.p+=val;shNote(x,'pow',txt||'+'+f1(Math.round(val*10)/10)+' Power',cond)}
const TXC=k=>(DATA.text.condReasons||{})[k]||k;   // short reasons, data text.condReasons
const SHOW_POW={
 heavy(a,S,x,v){shp(x,S.player.maxhp/v.hpPer)},
 momentum(a,S,x,v){shp(x,S.player.spd/v.speedPer)},
 centri(a,S,x,v){const w=S.player.ws[0];if(w&&w.spin>0)shp(x,Math.min(v.max,w.spin*v.power))},
 pike(a,S,x,v){const w=S.player.ws[0];if(w&&w.len>0)shp(x,w.len/v.reachPer,TXC('weaponHits'))},
 rubber(a,S,x,v){if(x.live&&a.f.c)shp(x,v.power*a.f.c);else shp(x,null,TXC('afterBounces'),'+'+f1(v.power)+' Power per bounce, max +'+f1(v.power*v.max))},
 bastion(a,S,x,v){if(!x.live)shp(x,null,TXC('atArmorCap'),'+'+f1(v.power)+' Power per hit taken, max +'+f1(v.maxPower))},
 tagteam(a,S,x,v){const k=a.f.k||0;if(k){x.pinc+=v.percent/100*k;shNote(x,'pow','+'+f1(v.percent*k)+'% Power')}},
 specialist(a,S,x,v){const k=a.f.k||0;if(k){x.pinc+=v.percent/100*k;shNote(x,'pow','+'+f1(v.percent*k)+'% Power')}},
 // Mythics (12-12): Rubber Heart and Citadel add to your Power stat in a fight, so they only show a line before it
 myrubber(a,S,x,v){if(!x.live)shp(x,null,TXC('afterBounces'),'+'+f1(v.power)+' Power per bounce')},
 mybastion(a,S,x,v){if(!x.live)shp(x,null,TXC('atArmorCap'),'+'+f1(v.power)+' Power per hit taken')},
 myflip(a,S,x,v){const o=x.live&&S.over?S.over.spd:0;if(o>0)shp(x,o/v.speedPer);else shp(x,null,TXC('overflow'),'+1 Power per '+f1(v.speedPer)+' Speed Overflow')},
 myiron(a,S,x){const r=S.player&&S.player.armor||0;if(x.live&&a.f.p)shp(x,r);else shp(x,r,TXC('afterContact'),'+'+f1(r)+' Power (your Armor)')},
 myheavy(a,S,x,v){shp(x,S.player.maxhp/v.hpPer)},
 mywhet(a,S,x){x.pmore=(x.pmore||1)*2;shNote(x,'pow','×2 Power')},
};
const SHOW_CRIT={
 spindoc(a,S,x,v){if(x.live)return;const w=S.player.ws[0];if(w&&w.spin>0)x.c+=Math.min(v.max,w.spin*v.percent)/100},   // in a fight it is already in the ramp Crit
 dice(a,S,x,v){if(x.live&&(S.hitCount+1)%v.every===0){x.c=Math.max(x.c,1);shNote(x,'crit','100% (this hit)')}else shNote(x,'crit','100% every '+v.every+' hits',TXC('everyN'))},
 mass(a,S,x,v){if(!x.live)shNote(x,'crit','+'+f1(v.percent)+'% Crit per hit',TXC('thisFight'))},
 myhandle(a,S,x){shNote(x,'crit','100% on hits at full Reach',TXC('farHits'))},
 vdice(a,S,x,v){shNote(x,'crit',tpl(DATA.text.snakeEyesNote||'+{bonus} Crit multiplier. Hits that don\'t Crit miss',{bonus:f1(v.bonus)}))},
};
const SHOW_MULT={
 glass(a,S,x,v){shm(x,'×',v.mult)},
 horizon(a,S,x,v){const w=S.player.ws[0];if(!w)return;const m=1+v.mult*Math.max(0,w.len-S.P.W.reach)/v.reachPer;if(m>1.0001)shm(x,'×',m);else shm(x,'×',null,TXC('moreReach'),'+'+f1(v.mult)+' ×Mult per '+v.reachPer+' Reach')},
 terminal(a,S,x,v){const m=1+v.mult*Math.max(0,S.player.spd+S.over.spd-S.P.W.spd)/v.speedPer;if(m>1.0001)shm(x,'×',m);else shm(x,'×',null,TXC('moreSpeed'),'+'+f1(v.mult)+' ×Mult per '+v.speedPer+' Speed')},
 colossus(a,S,x,v){shm(x,'×',1+v.mult*S.player.maxhp/v.hpPer)},
 maw(a,S,x){if(a.n)shm(x,'×',1+a.n);else shm(x,'×',null,TXC('mawEats'),'×1 Mult')},
 bloom(a,S,x){if(a.n)shm(x,'+',a.n)},
 mygyro(a,S,x,v){const o=S.over?S.over.spin/RULES.combat.maxSpin:0;if(o>0)shm(x,'+',v.mult*o*10);else shm(x,'+',null,TXC('overflow'),'+'+f1(v.mult)+' Mult per 10% Overflow')},
 mycoin(a,S,x,v){const o=x.c-1;if(o>0)shm(x,'+',v.mult*o*10);else shm(x,'+',null,TXC('overflow'),'+'+f1(v.mult)+' Mult per 10% Crit Overflow')},
 overclock(a,S,x,v){const CB=RULES.combat,o=S.over.spd/CB.maxPlayerSpeed+S.over.spin/CB.maxSpin+S.P.over.blades/4;if(o>0)shm(x,'+',v.mult*o*10);else shm(x,'+',null,TXC('overflow'),'+'+f1(v.mult)+' Mult per 10% Overflow')},
 battery(a,S,x,v){if(x.live&&a.f.m)shm(x,'+',a.f.m);else shm(x,'+',null,TXC('perBounce'),'+'+f1(v.mult)+' Mult per bounce')},
 hive(a,S,x,v){const n=x.live?minis(S):0;if(n)shm(x,'+',v.mult*n);else shm(x,'+',null,TXC('perMini'),'+'+f1(v.mult)+' Mult per Mini')},
 bers(a,S,x,v){const p=S.player,m=1+(v.maxMult-1)*(1-p.hp/p.maxhp);if(x.live&&m>1.02)shm(x,'×',m);else shm(x,'×',null,TXC('lowHp'),'up to ×'+f1(v.maxMult)+' Mult')},
 rack(a,S,x,v){const n=x.live?(S.count.collisions||0)+(S.count.enemyCollisions||0):0;if(n)shm(x,'×',Math.pow(v.mult,n));else shm(x,'×',null,TXC('perCollision'),'×'+f1(v.mult)+' Mult per Collision')},
 singularity(a,S,x,v){const k=x.live?Math.floor(topEvent(S)/10):0;if(k)shm(x,'×',Math.pow(v.mult,k));else shm(x,'×',null,TXC('topEvent'),'×'+f1(v.mult)+' Mult per 10 events')},
 ambi(a,S,x,v){if(S.P.blades>S.P.W.blades)shm(x,'×',v.mult);else shm(x,'×',v.mult,TXC('bonusWeapon'))},
 converge(a,S,x,v){const n=x.live?statusesApplied(S):0;if(n)shm(x,'×',1+v.per*n);else shm(x,'×',null,TXC('perStatus'),'+'+f1(v.per)+' ×Mult per Status')},
 corner(a,S,x,v){if(x.live&&S.t-S.lastBounce<v.window)shm(x,'×',v.mult);else shm(x,'×',v.mult,TXC('afterBounce'))},
 combo(a,S,x,v){if(x.live&&a.f.t!=null&&S.t-a.f.t<v.window)shm(x,'+',(a.f.m||0)+v.mult);else shm(x,'+',null,TXC('combo'),'+'+f1(v.mult)+' Mult per hit in a combo')},
 under(a,S,x,v){if(x.live&&enemies(S).length>1+minis(S))shm(x,'×',v.mult);else shm(x,'×',v.mult,TXC('outnumbered'))},
 myunder(a,S,x,v){shm(x,'×',v.mult)},
 neuro(a,S,x,v){const t=x.tgt,n=t?t.poison+(S.P&&S.P.contract?t.bleed||0:0):0;if(n>0)shm(x,'+',v.mult*n);else shm(x,'+',null,TXC('perPoison'),'+'+f1(v.mult)+' Mult per Poison on the target')},
 fuel(a,S,x,v){const t=x.tgt,n=t?t.burn+(S.P&&S.P.contract?t.bleed||0:0):0;if(n>0)shm(x,'+',v.mult*n);else shm(x,'+',null,TXC('perBurn'),'+'+f1(v.mult)+' Mult per Burn on the target')},
 followthrough(a,S,x,v){const t=x.tgt,own=!x.dot&&(S.P.W.fist?S.P.impact>0:S.P.kb>0);if(own||(t&&t.knockT!=null&&S.t-t.knockT<v.window))shm(x,'+',v.mult);else shm(x,'+',v.mult,TXC('knocked'))},   // your weapon hit (or Fists' bump with Impact) knocks the enemy just before it lands
 shatter(a,S,x,v){const t=x.tgt;if(t&&t.frozen>0)shm(x,'×',v.mult);else shm(x,'×',v.mult,TXC('frozen'))},
 sweetspot(a,S,x,v){shm(x,'×',v.mult,TXC('farHits'))},
 exec(a,S,x,v){shm(x,'×',v.bossMult,TXC('bossCrits'))},
 vglut(a,S,x,v){const r=S.player.r||S.P.size,m=1+v.mult*Math.max(0,r/RULES.player.radius-1)*10;if(m>1.001)shm(x,'×',m);else shm(x,'×',null,TXC('moreSize'),'+'+f1(v.mult)+' ×Mult per 10% Size')},
 vgold(a,S,x,v){if(S.run.gold>0)shm(x,'×',1+v.per*S.run.gold);else shm(x,'×',null,TXC('goldHeld'),'+'+f1(v.per)+' ×Mult per $1')},
 vpull(a,S,x,v){shm(x,'×',v.mult)},
 vstar(a,S,x,v){shm(x,'×',v.mult,TXC('farHits'))},
 vplate(a,S,x,v){const k=x.live?a.f.k||0:0;if(k)shm(x,'×',1+v.mult*k);else shm(x,'×',null,TXC('atArmorCap'),'+'+f1(v.mult)+' ×Mult per hit at the cap')},
 vbleed(a,S,x,v){const k=x.live?a.f.k||0:0;if(k)shm(x,'×',1+v.mult*k);else shm(x,'×',null,TXC('perHit'),'+'+f1(v.mult)+' ×Mult per hit')},
};
/* Your Mult on one enemy for damage over time (Seeping Wounds): like shownMult, but no Fists Speed factor and no knock from a weapon hit (x.dot). */
function dotMult(S,e){const x={m:S.P.mult+S.ramp.mult+(OVF_ON?overflowMult(S):0),live:true,tgt:e,dot:true};fire(S,'showMult',x);return x.m}
/* The Mult shown in a fight: what your next hit would get right now (crits aside), against the nearest enemy. */
function shownMult(S){return statView(S).mult}
/* A stand-in fight state for the shop, so the same hooks can be read outside a fight. */
function shopState(run){const P=calcPlayer(run,null),CB=RULES.combat;
 return{run,P,player:{maxhp:P.hp,hp:P.hp,spd:P.spd,r:P.size,ws:P.W.fist||P.noWeapon?[]:[{len:P.reach,spin:P.spin}]},over:{spd:Math.max(0,P.raw.spd-CB.maxPlayerSpeed),spin:Math.max(0,P.raw.spin-CB.maxSpin)},
  count:{},balls:[],src:null,cur:null,t:0,lastBounce:-9,hitCount:0,ramp:{pow:0,mult:0,crit:0,spd:0,spin:1,reach:0,arrows:0,armor:0}}}
function shopMult(run){return statView(shopState(run)).mult}
/* The stat view. S is a fight (live) or shopState(run). Returns the main numbers (what your next hit gets now; in the shop, every always-on bonus),
   the extra if every fixed-value conditional bonus applied (powB, multB, hitB, critB) and, with withLines, the source lines of Power, Mult and Crit. */
function statView(S,withLines){
 const P=S.P,R=S.ramp,live=!!(S.balls&&S.balls.length&&S.player&&S.player.team===0&&S.player.alive);
 const fist=P.W.fist&&P.W.spd>0?Math.max(1,(live?Math.max(P.spd,S.player.spd):P.spd)/P.W.spd):1,tgt=live?nearestEnemy(S):null,lines=withLines?[]:null;
 const pass=all=>{const x={p:P.pow+(R.pow||0),pinc:0,m:(P.mult+(R.mult||0)+(OVF_ON&&S.over?overflowMult(S):0))*fist,c:P.crit+(R.crit||0),live,tgt,all,lines:all?null:lines};
  fire(S,'showPow',x);fire(S,'showMult',x);fire(S,'showCrit',x);x.p*=(1+x.pinc)*(x.pmore||1);return x};   // pmore: Grindstone's ×2
 const a=pass(false),b=pass(true);
 return{pow:a.p,powB:b.p-a.p,mult:a.m,multB:b.m-a.m,hit:a.p*a.m,hitB:b.p*b.m-a.p*a.m,crit:Math.min(1,a.c),fist,lines,live}
}
const RAR=DATA.rarities.map(r=>r.name),COST=DATA.rarities.map(r=>r.cost);
/* Mythic (12-12, David): a rarity only the Common Quest gives (never rolled by the shop). For power it ranks as a Legendary (rarRank). */
const MYTH_RAR=DATA.rarities.findIndex(r=>r.mythic),isMythic=id=>!!AUG[id]&&MYTH_RAR>=0&&AUG[id].rar===MYTH_RAR,rarRank=d=>d?(d.rar===MYTH_RAR?4:d.rar):0;
const cqOk=id=>!AUG[id]||AUG[id].rar===0||AUG[id].rar===MYTH_RAR;   // Common Quest and Commoner: Common (or a Mythic it became) is fine
/* Bolt Cutter (consumable "cutter"): an augment with "cap" in the data can have its cap lifted for the rest of the run (a.unc on that socketed
   augment). Its hooks then get vU, a copy of its values with the cap values set very high. augV(a,def) is the values a hook should read. */
const UNCAP_BIG=1e9;
const augV=(a,def)=>a&&a.unc&&def.vU?def.vU:def.v;
const canCut=a=>!!(a&&!a.unc&&AUG[a.id]&&AUG[a.id].capKeys);
const cutOk=a=>!!(a&&(a.curse||canCut(a)));   // 12-11 (David): the Bolt Cutter also lifts a curse (Cursed Stock)
function useCutter(run,i,k){const b=run.bag&&run.bag[i],a=run.augs[k];if(!b||b.id!=='cutter'||!cutOk(a))return false;run.bag.splice(i,1);if(a.curse)delete a.curse;else a.unc=1;return true}   // a cursed augment loses its curse first (cut again for the cap)
const AUG={};
for(const id of dkeys(DATA.augments)){const d=DATA.augments[id];
 const code=AUG_CODE[id]||(d.base&&AUG_CODE[d.base]);   // 12-12 (David): a weapon variant (Bow, Fists) is its own augment with "base": the augment whose code it runs
 if(!code)CORE_PROBLEMS.push('augments.'+id+' is in game-data.json but has no code in core.js (AUG_CODE). A new augment needs code as well as data.');
 AUG[id]=Object.assign({id,name:d.name,rar:Math.max(0,RAR.indexOf(d.rarity)),tags:d.tags||[],desc:tpl(d.text,d.values),v:d.values||{},cdKey:d.cooldown||null,base:d.base||null,mythic:d.mythic||null,mythicPick:Array.isArray(d.mythicPick)?d.mythicPick.slice():null,mythicOf:d.mythicOf||null},code||{});   // mythic: this Common's Mythic (Common Quest); mythicOf: the Common a Mythic comes from   // cdKey: the value that is a Cooldown (Every Xs)
 wVariants(AUG[id],d,d.values||{});   /* name and card text while playing that weapon */
 if(d.cap&&Array.isArray(d.cap.keys)){AUG[id].capKeys=d.cap.keys.slice();AUG[id].capText=tpl(d.cap.text,d.values);capVariants(AUG[id],d.cap,d.values||{});const u=Object.assign({},AUG[id].v),lim=d.cap.limit||null;for(const k of d.cap.keys)u[k]=lim&&lim[k]!=null?lim[k]:UNCAP_BIG;AUG[id].vU=u;if(lim)AUG[id].capTextU=tpl(d.cap.text,Object.assign({},d.values,lim));if(d.cap.textU!=null)AUG[id].capTextU=tpl(d.cap.textU,d.values)}   // cap.limit: a cut cap rises to this instead of vanishing (Mini Me: frame rate)   // Bolt Cutter: values with the caps lifted
const sk=SHOW_POW[id]||SHOW_MULT[id]||SHOW_CRIT[id]?id:d.base||id;if(SHOW_MULT[sk])AUG[id].showMult=SHOW_MULT[sk];if(SHOW_POW[sk])AUG[id].showPow=SHOW_POW[sk];if(SHOW_CRIT[sk])AUG[id].showCrit=SHOW_CRIT[sk]}

const TUNE={},TUNE_IDS=['hp','pow','spd','spin','reach','armor','crit','regen','knock','impact','mini'];
/* The eleven fixed ids, then any cap tune-ups (an entry with "cap": spd, spin, blades, volley or armor). */
for(const k of Object.keys(DATA.tuneUps))if(k[0]!=='_'&&!TUNE_IDS.includes(k)&&DATA.tuneUps[k]&&(CAP_KEYS.includes(DATA.tuneUps[k].cap)||k==='blade'||k==='size'||k==='slot'||k==='cd'))TUNE_IDS.push(k);   // 'cd': Hairspring, -% Cooldowns   // 'slot': Expansion Pack, +amount sockets now   // 'blade': +1 weapon per purchase
for(const k of TUNE_IDS){const d=DATA.tuneUps[k];TUNE[k]=wVariants({name:d.name,desc:tpl(d.text,{amount:d.amount}),tip:d.tip==null?null:d.tip,amount:d.amount,weight:d.weight==null?1:d.weight,cap:d.cap||null,cost:d.cost,costStep:d.costStep,costGrowth:d.costGrowth||0},d,{amount:d.amount})}   // weight: how often it shows up in the shop (1 = normal)
/* Trophy behaviour by id. Trophies are a source (section 4): they can use any hook an augment can, with the same signature, and run before
   every augment. stats(t,S,P,v) runs when the player's stats are worked out. Rule changes (weak, coupon...) are checked by id where they apply. */
const TROPHY_CODE={
 socket:{many:1},shelf:{},banker:{},coupon:{},weak:{},recycle:{},taste:{},
 engine:{stats(t,S,P,v){P.spd*=1+v.percent/100;P.spin*=1+v.percent/100}},
 hide:{stats(t,S,P,v){P.hp+=v.hp;P.armor+=v.armor}},
 edge:{stats(t,S,P,v){P.mult+=v.mult}},
 might:{stats(t,S,P,v){P.pow+=v.power}},   // Strong Arm: flat Power
 tonic:{stats(t,S,P,v){P.crit+=v.critPercent/100;P.regen+=v.regen}},
 pack:{onStart(t,S,x,v){for(let i=0;i<v.count;i++)spawnMini(S);return true}},
 /* Legendary trophies ("legendary": true in the data): offered only after a boss in endless mode. many: can be taken again. Gold, the ticket,
    the satchel and sockets act when picked (pickTrophy); the rest are big versions of the normal trophies, checked by id where those are. */
 arm:{many:1,stats(t,S,P,v){if(P.W.fist){for(const k in P.W.rampDef)if(k!=='maxSpeedBonusPercent'){P.rampAdd[k]=(P.rampAdd[k]||0)+v.fistRamp;break}}else P.blades+=v.blades}},
 chest:{many:1},ticket:{many:1},satchel:{many:1},socketL:{many:1},shelfL:{},bankerL:{},couponL:{},weakL:{},tasteL:{},
 engineL:{stats(t,S,P,v){P.spd*=1+v.percent/100;P.spin*=1+v.percent/100}},
 hideL:{stats(t,S,P,v){P.hp+=v.hp;P.armor+=v.armor}},
 edgeL:{stats(t,S,P,v){P.mult+=v.mult}},
 mightL:{stats(t,S,P,v){P.pow+=v.power}},   // Titan Grip
 tonicL:{stats(t,S,P,v){P.crit+=v.critPercent/100;P.regen+=v.regen}},
 packL:{onStart(t,S,x,v){for(let i=0;i<v.count;i++)spawnMini(S);return true}},
};
const TROPHY={};
for(const id of dkeys(DATA.trophies)){const d=DATA.trophies[id];
 if(!TROPHY_CODE[id])CORE_PROBLEMS.push('trophies.'+id+' is in game-data.json but has no code in core.js (TROPHY_CODE).');
 TROPHY[id]=wVariants(Object.assign({id,name:d.name,desc:tpl(d.text,d.values),v:d.values||{},tags:d.tags||[],weight:d.weight==null?1:d.weight,legendary:!!d.legendary},TROPHY_CODE[id]||{}),d,d.values||{})}
const has=(run,id)=>run.trophies.includes(id)&&!!TROPHY[id];
const nHas=(run,id)=>TROPHY[id]?run.trophies.filter(x=>x===id).length:0;   // how many times a trophy was taken (legendary ones can repeat)

/* ---------- 4. sources and hook dispatch ---------- */
/* A source is anything that changes the player's stats or reacts to fight events: augments, trophies, and later passives, relics, consumables...
   Every hook has one signature, hook(st, S, x, v): st is the entry's own state ({n, f}: n lasts the run, f is wiped every fight), S the fight,
   x the event payload, v the entry's "values". Return true when it did something (an augment's card flashes).
   Order on every hook: 'early' source kinds, then augments top to bottom (socket order is the core puzzle), then 'late' source kinds.
   'late' runs after every augment, the strongest position for a ×Mult, so keep it for rare effects.
   To add a system: addSourceKind({kind, stage:'early'|'late', list(run) -> [{def, st, v}]}) and give each entry hooks. Store run-long state with srcState(). */
const SOURCE_KINDS=[];
function addSourceKind(k){SOURCE_KINDS.push(k)}
/* Persistent state for one entry of a source (plain JSON on the run, so it survives snapshots). */
function srcState(run,key){const m=run.src||(run.src={});return m[key]||(m[key]={n:0,f:{}})}
/* Consumable items (DATA.consumables). Bought in the shop into the bag (run.bag, up to rules.consumables.bagSize), switched on for the next fight
   with "Use", and used up when that fight starts (run.active, cleared by advance()). Each item is a source, like trophies, so it can use any hook. */
const CONS=Object.assign({bagSize:3,shopItems:2},RULES.consumables||{});
const ITEM_CODE={
 padlock:{},   // checked by id where sockets are switched off or eaten (S.lock)
 talisman:{},   // checked by id in boss code (S.talisman): The Thief, The Samurai, The Glacier, The Storm's arrow
 tonic:{stats(t,S,P,v){inc(P,'pow',v.percent/100)}},
 draught:{stats(t,S,P,v){inc(P,'hp',v.percent/100)}},
 stoneskin:{stats(t,S,P,v){inc(P,'armor',v.percent/100)}},
 quickstep:{stats(t,S,P,v){inc(P,'spd',v.percent/100)}},
 aegis:{onTick(t,S,dt,v){const p=S.player;if(t.f.u||p.hp>p.maxhp*v.hpPercent/100)return;t.f.u=1;p.inv=Math.max(p.inv,v.seconds);fx(S,{k:'ring',x:p.x,y:p.y,r:p.r+30,col:DATA.theme.page.gold});snd(S,'coin');return true}},
 sweepoil:{stats(t,S,P){P.sweep++}},   // one fight of Sweep (12-06)
 smoke:{onStart(t,S,x,v){for(const e of enemies(S))freeze(S,e,v.seconds,true);return true}},   // 12-06: bosses frozen for the full time
 bodkin:{stats(t,S,P){P.pierceShots=(P.pierceShots||0)+1}},   // Bodkin Tips: your projectiles Pierce for one fight
 crystal:{},   // used from the bag in the shop: opens the Night Market (openMarket)
 cutter:{},   // Bolt Cutter: used from the bag in the shop on one augment with a cap (useCutter)
 ticket:{},   // Free Shop Ticket (legendary trophy): used from the bag in the shop (useTicket)
 growth:{stats(t,S,P,v){inc(P,'size',v.percent/100)}},
 minibox:{onStart(t,S,x,v){for(let i=0;i<v.count;i++)spawnMini(S);return true}},
 twinkit:{stats(t,S,P,v){P.bladesPastCap=(P.bladesPastCap||1)*v.mult}},   // applied after the blade cap in calcPlayer
 /* Ramp Oil: adds a flat amount to each part of your weapon's ramp (only the parts it has). hitsPerArrow counts down (fewer hits per arrow). */
 rampoil:{stats(t,S,P,v){for(const k in P.W.rampDef)if(typeof v[k]==='number')P.rampAdd[k]=(P.rampAdd[k]||0)+v[k]}},
};
/* Your weapon's ramp with flat additions (Ramp Oil), for the hint in the shop: the weapon's ramp text filled with the new numbers. */
function rampWith(W,add){const r=Object.assign({},W.rampDef);for(const k in add)if(k in r)r[k]=k==='hitsPerArrow'?Math.max(1,r[k]-add[k]):+(r[k]+add[k]).toFixed(2);return tpl(DATA.weapons[W.id].rampText,r)}
const ITEM={};
for(const id of dkeys(DATA.consumables||{})){const d=DATA.consumables[id];if(!ITEM_CODE[id])CORE_PROBLEMS.push('consumables.'+id+' is in game-data.json but has no code in core.js (ITEM_CODE).');
 ITEM[id]=wVariants(Object.assign({id,name:d.name,desc:tpl(d.text,d.values),cost:d.cost,costGrowth:d.costGrowth||1,v:d.values||{},tags:[],weight:d.weight==null?1:d.weight},ITEM_CODE[id]||{}),d,d.values||{})}
addSourceKind({kind:'item',stage:'early',list:run=>(run.active||[]).filter(id=>ITEM[id]).map(id=>({def:ITEM[id],st:srcState(run,'item:'+id),v:ITEM[id].v}))});
function buyItem(run,i){const o=run.shop.items&&run.shop.items[i];if(!o||o.sold)return false;run.bag=run.bag||[];if(run.bag.length>=bagSize(run))return false;const c=itemCost(run,o.id);if(run.gold<c)return false;run.gold-=c;o.sold=true;run.bag.push({id:o.id,use:false});run.itemBuys=run.itemBuys||{};run.itemBuys[o.id]=(run.itemBuys[o.id]||0)+1;return true}
function toggleItem(run,i){const b=run.bag&&run.bag[i];if(!b||b.aug||b.id==='cutter'||b.id==='crystal'||b.id==='ticket')return false;b.use=!b.use;return true}
function sellItem(run,i){const b=run.bag&&run.bag[i];if(!b)return false;if(b.sealedNew||(b.keep&&b.keep.sealedNew))modStat(run,'sealedSold');run.gold+=b.aug?sellValue(run,b.aug):Math.floor(ITEM[b.id].cost/2);run.bag.splice(i,1);return true}
/* Bagging an augment: buy a shop augment into the item bag instead of a socket (one bagged augment at a time; it takes a bag slot and does nothing
   there). Socket it later from the bag when there is room (unbagAug). Bag entry: {aug: id}. */
function bagAug(run,i){const o=run.shop.offers[i];run.bag=run.bag||[];if(!o||o.sold||run.bag.length>=bagSize(run)||run.bag.some(x=>x.aug))return false;const c=augCost(run,o.id);if(run.gold<c)return false;
 run.gold-=c;o.sold=true;const e={aug:o.id};if(o.curse)e.curse=o.curse;if(o.sealed)e.sealedNew=1;run.bag.push(e);noteSealed(run,o);return true}
function unbagAug(run,i){const b=run.bag&&run.bag[i];if(!b||!b.aug||run.augs.length>=run.slots)return false;run.bag.splice(i,1);run.augs.push(b.keep||newAug({id:b.aug,curse:b.curse,sealed:b.sealedNew}));return true}
function canBag(run){run.bag=run.bag||[];return run.bag.length<bagSize(run)&&!run.bag.some(x=>x.aug)}   // room in the bag, and no augment bagged yet
function bagOwned(run,i){const a=run.augs[i];if(!a||!canBag(run))return false;run.augs.splice(i,1);run.bag.push({aug:a.id,keep:a});return true}   // an owned augment into the bag (keeps its growth)
/* The Free Shop Ticket (legendary trophy, used from the bag in the shop): everything in the current shop costs $0 until it is rerolled or replaced. */
function useTicket(run,i){const b=run.bag&&run.bag[i];if(!b||b.id!=='ticket'||!run.shop||run.shop.free)return false;run.bag.splice(i,1);run.shop.free=true;return true}
/* Void augments (run.void, ids): no socket, can't be sold, run after every augment. The Night Market (Crystal Ball item) offers up to 4 of them. */
const VOID_RAR=DATA.rarities.findIndex(r=>r.void);
const isVoid=id=>!!AUG[id]&&AUG[id].rar===VOID_RAR;
const echoKeep=run=>run&&run.void&&run.void.includes('vecho')&&AUG.vecho?AUG.vecho.v.keep:0;
addSourceKind({kind:'void',stage:'late',list:run=>(run.void||[]).filter(id=>AUG[id]).map(id=>({def:AUG[id],st:srcState(run,'void:'+id),v:AUG[id].v}))});
function voidPool(run){return Object.keys(AUG).filter(k=>isVoid(k)&&!(run.void||[]).includes(k)&&fits(run,DATA.augments[k])&&needsAugOk(run,DATA.augments[k]))}
const needsAugOk=(run,d)=>!(d&&Array.isArray(d.needsAug)&&d.needsAug.length)||d.needsAug.some(id=>run.augs.some(a=>a.id===id));   // needsAug: only offered while you own one of these (Phantom Barrel: Sidearm)
/* Using a Crystal Ball from the bag (index i): it is used up and the Night Market opens with up to 'offers' random Void augments (run.market). */
function openMarket(run,i){const b=run.bag&&run.bag[i];if(!b||b.id!=='crystal'||run.market)return false;const pool=voidPool(run);if(!pool.length)return false;
 run.bag.splice(i,1);const n=Math.min(pool.length,(ITEM.crystal&&ITEM.crystal.v.offers)||4),m=[];while(m.length<n){const k=pick(run,pool.filter(x=>!m.includes(x)));m.push(k)}run.market=m;return true}
function pickVoid(run,id){if(!run.market||!run.market.includes(id))return false;(run.void||(run.void=[])).push(id);run.market=null;return true}
/* Finished quests whose card you no longer own still give their reward (an owned card gives it itself). */
addSourceKind({kind:'quest',stage:'early',list:run=>Object.keys(run.questsDone||{}).filter(id=>AUG[id]&&AUG[id].reward&&!run.augs.some(a=>a.id===id)).map(id=>({def:{id,name:AUG[id].name,tags:[],stats:AUG[id].reward},st:srcState(run,'quest:'+id),v:AUG[id].v}))});
addSourceKind({kind:'trophy',stage:'early',list:run=>run.trophies.filter(id=>TROPHY[id]).map(id=>({def:TROPHY[id],st:srcState(run,'trophy:'+id),v:TROPHY[id].v}))});
/* The non-augment entries of a run, split by stage. Built once per fight and cached on S (trophies and the like do not change mid-fight). */
function sourceLists(run){const L={early:[],late:[]};for(const k of SOURCE_KINDS)for(const e of k.list(run))L[k.stage==='late'?'late':'early'].push(e);return L}
/* Calls one hook on every source in order. S.cur is the definition whose hook is running, so a hit it causes knows where it came from (tags, below).
   Mirror Ball borrows the hooks of the augment below it. */
/* Cooldown (12-11, David): every augment with "cooldown" in its data (an Every Xs timer) waits that many seconds × P.cool.
   P.cdr: stat boosts (Hairspring), added up and capped at rules.player.cooldownCapPercent. P.cdX: multipliers after the cap (Hourglass).
   cdV gives a hook the values with the timer scaled (cached per Cooldown); the card text and live countdown use the same numbers. */
function coolFrom(P){const cap=(RULES.player.cooldownCapPercent==null?60:RULES.player.cooldownCapPercent)/100;return Math.max(0,(1-Math.min(cap,Math.max(0,P.cdr||0)))*(P.cdX==null?1:P.cdX))}
const cdMin=()=>RULES.player.cooldownMinSeconds==null?.2:RULES.player.cooldownMinSeconds;
function cdScale(def,v,c){if(!def||!def.cdKey||c==null||Math.abs(c-1)<1e-9||!v||typeof v[def.cdKey]!=='number')return v;
 let m=v._cdm;if(!m){m=new Map();Object.defineProperty(v,'_cdm',{value:m,enumerable:false})}
 let o=m.get(c);if(!o){o=Object.assign({},v);o[def.cdKey]=Math.max(cdMin(),v[def.cdKey]*c);if(m.size>32)m.clear();m.set(c,o)}return o}
const cdV=(S,def,v)=>cdScale(def,v,S&&S.P?S.P.cool:null);
function hasCooldownAug(run){return run.augs.some(a=>AUG[a.id]&&AUG[a.id].cdKey)||(run.void||[]).some(id=>AUG[id]&&AUG[id].cdKey)}
function fire(S,hook,x){
 const L=S.src||(S.src=sourceLists(S.run)),prev=S.cur;
 const track=(hook==='stats'||hook==='statsFinal'||hook==='preHit'||hook==='onHit')&&x&&x.inc,st_=hook==='stats'||hook==='statsFinal';
 /* call: runs one hook, notes how much it raised the damage of this hit (or of every hit, for stats) in x.bst, and counts triggers (S.trig).
    These feed the damage breakdown after a fight. key is the id shown there: Mirror Ball and Resonator get the credit for what they copy or repeat. */
 const hitRec=(hook==='preHit'||hook==='onHit')&&x&&x.inc&&S.hitStat,dynRec=S.dynStat&&hook!=='stats'&&hook!=='statsFinal'&&!/^show/.test(hook);
 if(hook==='onHit'&&S.hitStat)S.hookHits=(S.hookHits||0)+1;   // hits that ran On hit effects, for "on 23/60 hits"
 const call=(key,def,fn,st,v)=>{S.cur=def;S.curKey=key;if(x&&x.lines!==undefined){x._key=key;x._id=def.id}const e0=track?boostEff(x,st_):0,s0=st_&&x.log?statSnap(x):null;
  const p0=hitRec?layerVal(x,'power'):0,m0=hitRec?layerVal(x,'mult'):0,d0=dynRec?dynOpen(S):null,ok=fn(st,S,x,v);
  if(s0)statDiff(x,key,s0);
  if(hitRec){const dp=layerVal(x,'power')-p0,m1=layerVal(x,'mult'),dm=m1-m0;if(Math.abs(dp)>1e-9||Math.abs(dm)>1e-9){const r=S.hitStat[key]||(S.hitStat[key]={n:0,dp:0,dpMax:0,dm:0,dmMax:0,lr:0,rMax:1});
   r.n++;r.dp+=dp;r.dpMax=Math.max(r.dpMax,dp);r.dm+=dm;r.dmMax=Math.max(r.dmMax,dm);const q=m0>0&&m1>0?m1/m0:1;r.lr+=Math.log(q);r.rMax=Math.max(r.rMax,q)}}
  if(d0)dynClose(S,key,d0);
  if(track){const e1=boostEff(x,st_);if(e0>0&&e1>e0*1.0001)(x.bst||(x.bst=[])).push([key,e1/e0])}
  if(ok&&S.trig)S.trig[key]=(S.trig[key]||0)+1;return ok};
 const half=S.player&&S.player.st,tw=S.player&&S.player.twin;   // a Mitosis twin uses its own augment copies, and trophies and items are not doubled
 if(!tw)for(const e of L.early){const fn=e.def[hook];if(fn)call(e.def.id,e.def,fn,e.st,cdV(S,e.def,e.v))}
 const augs=S.run.augs,echo=echoKeep(S.run);
 for(let i=0;i<augs.length;i++){if(echo&&i>=echo)continue;   // Echoing Void
  if(isOff(S,augs[i]))continue;let a=half&&half[i]?half[i]:augs[i];
  if(hook==='stats'&&augs[i].curse&&CURSES[augs[i].curse]&&AUG[augs[i].id])call('curse:'+augs[i].id,AUG[augs[i].id],applyCurse,augs[i],null);   // Cursed Stock: the augment's curse, logged as its own stat line
  let def=AUG[a.id];if(!def)continue;
  if(augs[i].id==='mirror'){const nb=augs[i+1];if(!nb||nb.id==='mirror'||isOff(S,nb)||!AUG[nb.id])continue;def=AUG[nb.id];if(!a.sh||a.sh.id!==nb.id)a.sh={id:nb.id,n:0,f:{}};a=a.sh}
  const fn=def[hook];if(!fn)continue;
  const rep_=(i>0&&augs[i-1].id==='resonator'&&!isOff(S,augs[i-1])?2:1)*(echo?(AUG.vecho.v.times||2):1);   // Resonator: the augment below it triggers twice; Echoing Void repeats the kept sockets
  const key=augs[i].id==='mirror'?'mirror':def.id,vv=cdV(S,def,augV(augs[i].id==='mirror'?augs[i+1]:augs[i],def));   // Cooldown scales Every Xs timers   // Bolt Cutter: a Mirror Ball copy is uncapped when the augment it copies is
  for(let r=0;r<rep_;r++){if(call(r?'resonator':key,def,fn,a,vv)&&S.pulses){S.pulses[i]=S.t||0;if(r)S.pulses[i-1]=S.t||0}}
 }
 if(!tw)for(const e of L.late){const fn=e.def[hook];if(fn)call(e.def.id,e.def,fn,e.st,cdV(S,e.def,e.v))}
 S.cur=prev;
}
/* Per-hit and in-fight stats, for the damage breakdown. layerVal: a hit's Power or Mult with its pending layers. Every hook call outside 'stats' notes
   how it changed your live stats (DYN) and keeps only its own share: a hook that causes a hit, a kill or another hook passes the nested changes to
   the source that made them (dynOpen/dynClose keep a stack). S.dynStat[id][stat] = {tot, peak}: net change this fight and the highest it reached. */
const layerVal=(o,k)=>o[k]*(1+(o.inc[k]||0))*(o.more[k]==null?1:o.more[k]);
const DYN=[['pow',S=>S.P.pow+S.ramp.pow],['mult',S=>S.P.mult+S.ramp.mult],['crit',S=>S.P.crit+S.ramp.crit],['spd',S=>S.ramp.spd],['reach',S=>S.ramp.reach],['armor',S=>S.P.armor],['regen',S=>S.P.regen]];
function dynOpen(S){const f={v:DYN.map(d=>d[1](S)),inner:DYN.map(()=>0)};(S.dynStack||(S.dynStack=[])).push(f);return f}
function dynClose(S,key,f){S.dynStack.pop();const par=S.dynStack[S.dynStack.length-1];
 DYN.forEach((d,i)=>{const all=d[1](S)-f.v[i],own=all-f.inner[i];if(par)par.inner[i]+=all;if(Math.abs(own)<1e-9)return;
  const R=S.dynStat[key]||(S.dynStat[key]={}),q=R[d[0]]||(R[d[0]]={tot:0,peak:0});q.tot+=own;if(q.tot>q.peak)q.peak=q.tot})}
/* Stats added, for the damage breakdown: each stats hook's change to the player's stats, by source id (P.log). Plain changes are logged as amounts,
   inc() as +%, more() as ×. */
const LOG_KEYS=['cdr','cdX','hp','pow','mult','crit','critMult','spd','spin','reach','armor','regen','kb','impact','blades','size','projExtra','projBounce','bounceX','rampX','poisonX','burnX','frozenX'],LOG_RATIO=new Set(['cdX','rampX','poisonX','burnX','frozenX']);   // ratio keys are logged as ×
function statSnap(P){const o={};for(const k of LOG_KEYS)o[k]=P[k];o.inc=Object.assign({},P.inc);o.more=Object.assign({},P.more);return o}
function statDiff(P,key,s){const L=P.log[key]||(P.log[key]={});
 for(const k of LOG_KEYS){if(LOG_RATIO.has(k)){if(s[k]&&Math.abs(P[k]/s[k]-1)>1e-9)L['more.'+k]=(L['more.'+k]==null?1:L['more.'+k])*P[k]/s[k];continue}const d=P[k]-s[k];if(Math.abs(d)>1e-9)L[k]=(L[k]||0)+d}
 for(const k in P.inc){const d=P.inc[k]-(s.inc[k]||0);if(Math.abs(d)>1e-9)L['inc.'+k]=(L['inc.'+k]||0)+d}
 for(const k in P.more){const a=P.more[k],b=s.more[k]==null?1:s.more[k];if(Math.abs(a/b-1)>1e-9)L['more.'+k]=(L['more.'+k]==null?1:L['more.'+k])*a/b}}
/* Modifier layers. Inside a stats hook, a plain change (P.pow += 4, P.spin *= 1.3) applies at once, in hook order.
   inc(P,'pow',.2) adds +20% to that stat's increases; all increases on a stat are added together. more(P,'pow',1.5) multiplies; all are multiplied.
   After every stats hook: stat = (result of the plain changes) × (1 + sum of increases) × (product of multipliers). Admin overrides and caps come last.
   The same helpers work on a hit inside preHit/onHit, for 'power' and 'mult': c.power and c.mult are adjusted after every onHit hook, before the crit. */
/* Damage a hit (or the player's stats, st true) would deal from Power and Mult, counting the layers still waiting to apply. */
function boostEff(o,st){const a=st?'pow':'power',I=o.inc,M=o.more;return o[a]*o.mult*(1+(I[a]||0))*(M[a]==null?1:M[a])*(1+(I.mult||0))*(M.mult==null?1:M.mult)}
/* Sockets switched off this fight (The Null, The Reflection). S.off is a Set of owned augments; S.disabled is the first, for older code. */
function isOff(S,a){return!!(S.off&&S.off.has(a))||crackedAug(S.run,a)}
function crackedAug(run,a){if(!run||!run.cracks||!run.cracks.length)return false;const i=run.augs.indexOf(a);return i>=0&&run.cracks.includes(i)}   // Fragile Sockets: an augment in a cracked socket does nothing
/* Works the player's stats out again mid-fight (after a socket is switched off or back on). Keeps the HP share. */
function refreshStats(S){const pl=S.player;if(pl.blood)bloodSync(pl);const bl=pl.blood||0,f=pl.maxhp-bl>0?Math.max(0,pl.hp-bl)/(pl.maxhp-bl):1,P=calcPlayer(S.run,S);P.bst=P.bst||null;S.P=P;pl.maxhp=P.hp+bl;pl.hp=bl+(bl>0?Math.min(P.hp,P.hp*f):Math.max(1,Math.min(P.hp,P.hp*f)));pl._bh=pl.hp;   // Vampiric Contract: stored health keeps its place
 pl.armor=P.armor+(S.ramp&&S.ramp.armor||0);
 if(!P.W.fist&&pl.ws.length!==P.blades){pl.ws=[];for(let i=0;i<P.blades;i++)pl.ws.push(mkW(P.W.type,0,P.reach,P.spin,Object.assign({every:P.W.fireEvery},wOpt(P.W,i,P.blades,.5))))}}
function setOff(S,list){if(S.lock)return;S.off=new Set(list.filter(Boolean));S.disabled=[...S.off][0]||null;refreshStats(S)}
function inc(o,k,x){if(k==='kb'&&o.W&&o.W.fist)k='impact';o.inc[k]=(o.inc[k]||0)+x}   // Bare Fists: Knockback and Impact are one stat, so +% Knockback is +% Impact
function more(o,k,x){if(k==='kb'&&o.W&&o.W.fist)k='impact';o.more[k]=(o.more[k]==null?1:o.more[k])*x}
function applyLayers(o,map){for(const k in o.inc){const t=map?map[k]:k;if(typeof o[t]==='number')o[t]*=1+o.inc[k]}for(const k in o.more){const t=map?map[k]:k;if(typeof o[t]==='number')o[t]*=o.more[k]}}
/* Tags. Every hit carries tags: what made it (src) plus the tags of the source whose hook caused it, and c.from, that source's id.
   Future effects can then say "+20% damage on bounce hits" without knowing every augment: hasTag(c,'bounce'). */
const SRC_TAGS={weapon:['hit','weapon'],body:['hit','body','contact'],proj:['hit','projectile'],mini:['hit','mini','contact'],aoe:['hit','effect']};
const hasTag=(c,t)=>!!c.tags&&c.tags.includes(t);
/* Counters for this fight (S.count) and the whole run (run.count, added up at each payout). Effects that scale "per bounce", "per crit"...
   read these. Kept: hits, crits, kills, bounces, wallHits, collisions (your side vs an enemy), enemyCollisions, enemyWallHits, parries, hurt,
   poison and burn (stacks applied), shots, minis, and overflow counts (see OVERFLOW). */
function count(S,k,n){if(S.count)S.count[k]=(S.count[k]||0)+(n==null?1:n)}
/* Overflow: stats past their caps (Speed, Spin, blades, projectiles per volley, Minis alive) are not lost. P.over (fight start) and S.over (live,
   Speed and Spin) hold the amount above the cap; blocked projectiles and Minis are counted. rules.overflow can turn every 100% over a cap into +Mult
   on each hit. All rates are 0 in the shipped data, so nothing changes until an effect uses it. */
const OVF=(RULES.overflow&&typeof RULES.overflow==='object')?RULES.overflow:{};
const OVF_ON=['speed','spin','blades'].some(k=>+OVF[k+'ToMult']>0);
function overflowMult(S){const P=S.P,cb=RULES.combat,o=S.over;let m=0;
 if(+OVF.speedToMult>0)m+=o.spd/cb.maxPlayerSpeed*OVF.speedToMult;
 if(+OVF.spinToMult>0)m+=o.spin/cb.maxSpin*OVF.spinToMult;
 if(+OVF.bladesToMult>0)m+=P.over.blades/4*OVF.bladesToMult;
 return m}
/* Works out the player's stats for a fight: weapon + tune-ups, then every source's stats hook (trophies, augments top to bottom, late sources), then the layers. */
/* Max HP from bosses beaten: run.bossHp adds up what each boss gave (hpPerBossBeaten; endless bosses endlessHpPerBoss + endlessHpStepPerTier per
   endless tier after the first). Runs saved before this only have run.grown (bosses beaten), at hpPerBossBeaten each. */
function bossHp(run){return run.bossHp!=null?run.bossHp:RULES.player.hpPerBossBeaten*(run.grown||0)}
function bossHpFor(tier){const pr=RULES.player,k=tier-RULES.run.tiersToWin;return k>0&&pr.endlessHpPerBoss!=null?pr.endlessHpPerBoss+(pr.endlessHpStepPerTier||0)*(k-1):pr.hpPerBossBeaten}
/* Bonus weapons the ball will carry this fight: weapons past what the weapon starts with, after the Weapons cap and Twin Kit (as calcPlayer ends). */
function bonusWeapons(run,P){if(P.W.fist||P.noWeapon)return 0;let n=Math.min(P.blades,capOf(run,'blades'));if(P.bladesPastCap)n=Math.min((RULES.uncapped||{}).blades||16,Math.round(n*P.bladesPastCap));return Math.max(0,Math.round(n)-P.W.blades)}
/* The Thief took n bonus weapons: Carousel's Spin for them goes too (P.spinBonusW holds each Carousel call's percent). */
function bonusSpinLost(S,P,left){const L=P.spinBonusW;if(!L||!L.length)return;const n0=P.bonusW||0,n1=Math.max(0,left);let f=1;for(const pc of L)f*=(1+n1*pc/100)/(1+n0*pc/100);
 P.raw.spin*=f;P.bonusW=n1;const cR=capOf(S.run,'spin');P.spin=Math.min(P.raw.spin,cR);P.over.spin=Math.max(0,P.raw.spin-cR)}
function calcPlayer(run,S){
 const W=WEAPONS[run.weapon],t=run.tune,pr=RULES.player;
 const P={W,hp:pr.baseHp+TUNE.hp.amount*t.hp+bossHp(run),pow:W.pow+TUNE.pow.amount*t.pow,mult:1,spd:W.spd*(1+TUNE.spd.amount/100*t.spd),spin:W.spin*(1+TUNE.spin.amount/100*t.spin),reach:W.reach*(1+TUNE.reach.amount/100*t.reach),size:pr.radius*(1+(TUNE.size?TUNE.size.amount/100*(t.size||0):0)),armor:TUNE.armor.amount*t.armor,
  crit:pr.critChancePercent/100+TUNE.crit.amount/100*t.crit,critMult:pr.critMult,regen:TUNE.regen.amount*t.regen,blades:W.blades+(TUNE.blade&&!W.fist?TUNE.blade.amount*(t.blade||0):0),bounceX:1,rampX:1,projBounce:0,projExtra:0,poisonX:1,burnX:1,burnDecay:1,cat:null,kb:W.kb*(1+TUNE.knock.amount/100*(t.knock||0)),impact:(RULES.player.impact||0)+W.impact+TUNE.impact.amount*(t.impact||0),frozenX:1,rampAdd:{},burnGrow:0,domino:null,sweep:0,miniHpX:1,miniDmgX:1,miniArmor:0,miniRegen:0,hurtInv:0,miniSpd:0,miniKb:0,miniProc:0,cdr:TUNE.cd?TUNE.cd.amount/100*(t.cd||0):0,cdX:1};
 P.inc={};P.more={};P.log={};
 if(W.fist&&t.knock)P.inc.impact=TUNE.knock.amount/100*t.knock;   // Bare Fists: Counterweight adds +% Impact (Knockback is Impact there)
 fire(S||{run,disabled:null},'stats',P);   // trophies and other early sources first, then augments top to bottom
 applyLayers(P);
 P.bonusW=bonusWeapons(run,P);fire(S||{run,disabled:null},'statsFinal',P);   // Carousel, Torque: see the finished weapon count and Power
 if(P.spinBonusW){const s0=P.spin;for(const pc of P.spinBonusW)P.spin*=1+P.bonusW*pc/100;P.spinCarX=P.spin/Math.max(1e-9,s0);const ck=P.spinCarKey||'carousel',L=P.log[ck]||(P.log[ck]={});L.spin=(L.spin||0)+P.spin-s0}   // Carousel: after Torque's flat Spin, whatever the socket order
 if(W.fist&&!(run.override&&run.override.kb!=null))P.kb=0;   // Bare Fists push with Impact only
 // admin overrides (Admin panel in ui.js): absolute values that replace the computed stat
 if(run.override)for(const k of Object.keys(run.override)){const v=run.override[k];if(typeof v==='number'&&isFinite(v)&&typeof P[k]==='number')P[k]=v}
 P.raw={spd:P.spd,spin:P.spin,blades:P.blades};   // before the caps, for overflow
 const cS=capOf(run,'spd'),cR=capOf(run,'spin'),cB=capOf(run,'blades');   // one Speed cap now (was 560 here and 760 in the fight)
 P.over={spd:Math.max(0,P.spd-cS),spin:Math.max(0,P.spin-cR),blades:Math.max(0,P.blades-cB)};
 P.hp=Math.max(1,Math.round(P.hp));P.spin=Math.min(P.spin,cR);P.spd=Math.min(P.spd,cS);P.blades=Math.min(P.blades,cB);if(P.bladesPastCap)P.blades=Math.min((RULES.uncapped||{}).blades||16,Math.round(P.blades*P.bladesPastCap));   // Twin Kit: past the cap
 P.bounceX=Math.max(1,Math.round(P.bounceX));
 P.cool=coolFrom(P);   // Cooldown: × on every Every Xs timer
 return P;
}

/* ---------- 5. fight simulation ---------- */
/* Visual and sound events are queued on S and drawn by ui.js. They are skipped in headless runs (S.vis false). */
function fx(S,e){if(S.vis)S.fx.push(e)}
function snd(S,k){if(S.vis)S.snd.push(k)}
function text(S,x,y,v,kind){if(S.vis&&S.texts.length<90)S.texts.push({x,y,v,kind})}

/* Achievement probes (read by ach.js). Plain numbers on S.ach, written next to the moments they describe. Nothing in the fight reads them,
   so gameplay is unchanged (checked with tools/fingerprint.js). */
function achBlank(){return{poison:0,burn:0,frozen:0,minis:0,shock:0,shT:-1,shSet:null,domino:0,capOver:0,furnaceHp:0,gavelSlams:0,strikeHits:0,iceFrozen:0,hurt:false,reflRar:-1,deathBy:null,interest:0,uncap:null}}
function achWatch(S){const A=S.ach;if(!A)return;const P=S.P,pl=S.player;let fr=0,mi=0;
 for(const b of S.balls){if(!b.alive)continue;
  if(b.team===1){if(b.poison>A.poison)A.poison=b.poison;if(b.burn>A.burn)A.burn=b.burn;if(b.frozen>0)fr++}
  else if(b.mini)mi++;else if((b.player||b.twin)&&b.hp<b.maxhp-1e-9)A.hurt=true}
 if(!pl.alive)A.hurt=true;if(fr>A.frozen)A.frozen=fr;if(mi>A.minis)A.minis=mi;
 if(!A.uncap)A.uncap=CAP_KEYS.filter(k=>k!=='armor'&&uncapped(S.run,k));
 for(const k of A.uncap){const v=k==='spd'?pl.spd/(stallF(S,pl)||1):k==='spin'?(pl.ws[0]?pl.ws[0].spin:0):k==='blades'?pl.ws.length:1+(P.projExtra||0),o=v/baseCap(k)-1;if(o>A.capOver)A.capOver=o}}
function newFight(run,o){
 o=o||{};
 const S={run,rsrc:o.rsrc||run,t:0,balls:[],projs:[],fx:[],texts:[],snd:[],marks:[],hitCount:0,overtime:1,done:null,freeze:0,statusAcc:0,
  vis:!!(o.juice||o.preview),juice:!!o.juice,preview:!!o.preview,kills:0,dmg:0,bestHit:0,pulses:[],last:null,bounces:0,lastBounce:-9,gold:0,chill:1,disabled:null,boss:null,bossDef:null,
  ramp:{pow:0,mult:0,spin:1,reach:0,arrows:0,hits:0,spd:0,crit:0,critOver:2,armor:0},count:{},over:{spd:0,spin:0},src:null,cur:null,dmgBy:{},trig:{},hitStat:{},dynStat:{},hookHits:0,hitKey:null,hitOwner:null,miniBounce:0,miniTouch:0,miniHunt:0,miniHuntShare:0,ice:[],pockets:null,bossNote:'',hotWalls:null,off:null,ach:achBlank(),minHpF:1};
 if(!o.preview)cqCheck(run);   // Common Quest: a fight with a socketed augment that is not Common fails it
 const T=run.tier,enc=run.enc;
 {const wk=(has(run,'weak')?1-TROPHY.weak.v.percent/100:1)*(has(run,'weakL')?1-TROPHY.weakL.v.percent/100:1),Z=tierScale(T);S.hs=Z.hs*wk;S.bhs=Z.bhs*wk*(T===1?(RULES.scaling.firstBossHpPercent||100)/100:1);S.ds=Z.ds}
 S.refHp=IMP?(IMP.minReferenceHp||0)*S.hs:0;S.hold=false;S.endlessFight=T>RULES.run.tiersToWin;
 if(!S.preview&&!o.keepItems){run.active=(run.bag||[]).filter(x=>x.use&&ITEM[x.id]&&x.id!=='crystal'&&x.id!=='cutter').map(x=>x.id);run.bag=(run.bag||[]).filter(x=>!x.use||x.id==='crystal'||x.id==='cutter')}   // bagged augments (x.aug) are never "used"   // items switched on are used up now
 S.lock=!S.preview&&(run.active||[]).includes('padlock');S.talisman=!S.preview&&(run.active||[]).includes('talisman');
 S.off=new Set();{const bc=enc.boss&&BOSS[enc.boss]&&BOSS[enc.boss].code;if(bc&&bc.offAtStart&&!S.preview&&!S.lock)for(const a of bc.offAtStart(run,BOSS[enc.boss].v))if(a)S.off.add(a)}S.disabled=[...S.off][0]||null;   // The Null and The Reflection switch sockets off
 for(const a of run.augs){a.f={};if(a.sh)a.sh.f={};if(!S.preview&&a.sealedNew)delete a.sealedNew}   // a sealed buy counts as used once it goes into a fight
 if(run.src)for(const k in run.src)run.src[k].f={};   // per-fight state of trophies and other sources
 S.ate=[];if(!S.preview)for(let i=0;i<run.augs.length;i++){const a=run.augs[i],d=AUG[a.id];if(d&&d.beforeFight)d.beforeFight(a,S,i,d.v)}   // Maw: may remove the augment below it
 S.src=sourceLists(run);
 const P=S.P=calcPlayer(run,S),W=P.W;
 S.ach.blades=P.W.fist?0:P.blades;   // ach: weapons carried, before The Thief takes any
 const pl=S.player=mkBall({team:0,player:true,kind:'player',x:AW*.2,y:AH/2,r:P.size,hp:P.hp,spd:P.spd,armor:P.armor,col:ballCol(run)});
 for(let i=0;i<P.blades;i++)pl.ws.push(mkW(W.type,0,P.reach,P.spin,Object.assign({every:W.fireEvery},wOpt(W,i,P.blades,.5))));
 pl.ramp=S.ramp;pl.lb=-9;pl.hc=0;launch(S,pl);S.balls.push(pl);
 if(P.contract&&!S.preview){const st=srcState(run,'void:vcontract'),bl=Math.floor(Math.min(st.store||0,contractCap(P.contract)));if(bl>0){pl.blood=bl;pl.maxhp+=bl;pl.hp+=bl;pl._bh=pl.hp}}   // Vampiric Contract: stored health
 const spots=[];
 const place=r=>{for(let k=0;k<40;k++){const x=AW*.45+r+rnd(S.rsrc)*(AW*.55-2*r-6),y=r+6+rnd(S.rsrc)*(AH-2*r-12);if(spots.every(s=>Math.hypot(s[0]-x,s[1]-y)>s[2]+r+4)||k===39){spots.push([x,y,r]);return[x,y]}}};
 if(enc.boss&&BOSS[enc.boss]){const r=BOSS[enc.boss].r;spots.push([AW*.75,AH/2,r]);spawnEnemy(S,enc.boss,AW*.75,AH/2)}
 enc.list.forEach((id,i)=>{if(!ENEMY[id])return;const p=place(ENEMY[id].r),b=spawnEnemy(S,id,p[0],p[1]);if(enc.elite&&enc.elite.i===i)makeElite(S,b,enc.elite.mod)});
 if(!S.preview){for(let i=0;i<(run.tune.mini||0)*TUNE.mini.amount;i++)spawnMini(S);fire(S,'onStart',null)}   // Hatchling tune-ups: Minis at fight start
 return S;
}
/* Mini-You (Mini Me): a Mini with your weapon, blades and Speed. Its blade hits go through playerHit as 'weapon' hits for share% damage, so your
   augments apply to them; it never feeds the weapon ramp. It counts as a Mini (Hive Mind, Underdog) but ignores the Mini cap. */
function spawnMiniYou(S,v,x,y){
 const p=S.player,P=S.P,W=P.W,share=v.damagePercent/100;
 const b=mkBall({team:0,mini:true,miniYou:true,kind:'miniyou',x:clamp(x==null?p.x+(rnd(S.rsrc)-.5)*70:x,v.radius,AW-v.radius),y:clamp(y==null?p.y+(rnd(S.rsrc)-.5)*70:y,v.radius,AH-v.radius),r:v.radius,hp:P.hp*v.hpPercent/100,spd:P.spd,armor:P.armor*Math.max(RULES.minis.armorPercent/100,P.miniArmor),col:ballCol(S.run)});
 if(!W.fist)for(let i=0;i<P.blades;i++)b.ws.push(mkW(W.type,0,P.reach*v.reachPercent/100,P.spin,{ang:i*TAU/P.blades+rnd(S.rsrc)*TAU,every:W.fireEvery,ft:.6+i*.35,share,kb:P.kb*share}));
 b.share=share;b.owner=S.player;launch(S,b);S.balls.push(b);return b;
}
function spawnMini(S,x,y){
 const M=RULES.minis;let alive=0;for(const o of S.balls)if(o.alive&&o.mini)alive++;if(alive>=(M.safetyLimit||60)){count(S,'overflowMinis');return}const p=S.player;count(S,'minis');   // no game cap on Minis; safetyLimit only keeps the frame rate up
 const b=mkBall({team:0,mini:true,kind:'mini',x:x==null?p.x+(rnd(S.rsrc)-.5)*50:x,y:y==null?p.y+(rnd(S.rsrc)-.5)*50:y,r:M.radius,hp:S.P.hp*M.hpPercent/100*S.P.miniHpX,spd:S.P.miniSpd?Math.max(M.speed,S.P.spd):M.speed,armor:S.P.armor*Math.max(M.armorPercent/100,S.P.miniArmor),col:DATA.theme.balls.mini});
 b.owner=S.player;b.born=S.t;b.x=clamp(b.x,12,AW-12);b.y=clamp(b.y,12,AH-12);launch(S,b);S.balls.push(b);return b;
}
function shoot(S,from,ang,f,main,vol,o){   // o (Bow arrows): {spdX: speed multiplier from Reach, kb: Knockback each arrow pushes with}
 o=o||{};
 const P=S.P,PR=RULES.projectiles,want=(vol||1)+P.projExtra,n=Math.min(capOf(S.run,'volley'),want);
 if(want>n)count(S,'overflowShots',want-n);count(S,'shots',n);
 for(let i=0;i<n;i++){const a=ang+(i-(n-1)/2)*PR.spread,c=Math.cos(a),s=Math.sin(a);
  const sx=-Math.sin(ang)*(o.side||0),sy=Math.cos(ang)*(o.side||0);   // a side-by-side bow's arrows start from its side
  S.projs.push({trail:S.trailT>S.t&&!(from&&from.miniYou)?1:0,from,bow:o.bow||null,half:halfOf(from),x:from.x+c*(from.r+6)+sx,y:from.y+s*(from.r+6)+sy,vx:c*PR.playerSpeed*(o.spdX||1),vy:s*PR.playerSpeed*(o.spdX||1),r:4,team:0,f,main,bn:P.projBounce,life:PR.lifetime,ang:a,arrow:!!o.arrow,kb:o.kb||0,d:0})}
 if(!o.quiet)snd(S,'shot');   // Sidearm plays its own fire sound
}
/* Domino Effect: a projectile that kills flies on to the nearest enemy with more damage (p.f grows), as many times as it keeps killing.
   Each link shows "Chain xn"; long chains play impact frames; the run's longest chain is kept on the card. */
function dominoArrow(S,p,dead,dealt){
 const D=S.P.domino,v=D.v,n=(p.chain||0)+1;if(S.ach&&n>S.ach.domino)S.ach.domino=n;if(n>v.max)return;let best=null,bd=1e9;
 for(const e of S.balls)if(e.alive&&e.team===1&&e!==dead){const d=Math.hypot(e.x-p.x,e.y-p.y);if(d<bd){bd=d;best=e}}
 if(!best)return;
 const sp=Math.hypot(p.vx,p.vy)||RULES.projectiles.playerSpeed,dx=best.x-p.x,dy=best.y-p.y,d=Math.hypot(dx,dy)||1;
 p.dead=false;p.chain=n;p.f*=1+v.percent/100;p.vx=dx/d*sp;p.vy=dy/d*sp;p.ang=Math.atan2(dy,dx);p.life=Math.max(p.life,1.5);
 if(dealt>0&&S.dmgBy)S.dmgBy['boost:domino']=(S.dmgBy['boost:domino']||0)+dealt*(1-Math.pow(1+v.percent/100,-(n-1)));   // breakdown: the extra damage this chain added
 count(S,'dominoChain');const a=D.a;if(n>(a.f.best||0))a.f.best=n;if(n>(a.n||0))a.n=n;if(S.trig)S.trig.domino=(S.trig.domino||0)+1;if(S.pulses){const i=S.run.augs.indexOf(a);if(i>=0)S.pulses[i]=S.t}
 fx(S,{k:'zap',x1:dead.x,y1:dead.y,x2:best.x,y2:best.y});if(n>=v.showAt)fx(S,{k:'streak',x:dead.x,y:dead.y,n});
 if(IMP&&S.juice&&(n===v.heavyAt||n===v.massiveAt)){const L=IMP.levels.map(l=>l.minPercentOfMaxHp).sort((m,k)=>m-k);S.fx.push({k:'impact',pct:n===v.massiveAt?L[L.length-1]:L[0],x:dead.x,y:dead.y,dmg:dealt});S.hold=true}
}
function voidSlam(S,b,v){if(!b.alive)return;fx(S,{k:'ring',x:b.x,y:b.y,r:b.r+16,col:DATA.theme.effects.void||'#b06cff'});snd(S,'impact');const k=S.slam;S.slam=1;playerHit(S,b,'aoe',v.percent/100);S.slam=k}
/* Bleed (Vampiric Contract): each stack deals bleedPercent% of the target's Max HP per second (bosses bossPercent% of that), ignores Armor,
   loses fadePercent% of its stacks per second, gone under 1 stack. */
function addBleed(S,t,n){if(t.alive&&t.team===1&&!(t.ward>S.t)&&n>0){t.bleed=(t.bleed||0)+n;count(S,'bleed',n)}}
/* One half-second Poison tick on enemy e (cx: the tick's boosts). Hemotoxin adds a share of Max HP per stack; S.dotKill tells onKill (Cytotoxin) that Poison killed it. */
function poisonDmg(S,e,cx){const P=S.P,H=P.hemo;let amt=e.poison*.5*RULES.combat.poisonDamagePerStackPerSecond;if(H)amt+=e.poison*.5*H.pct*e.maxhp*(e.boss?H.boss:1);
 S.dotKill='poison';const d=damage(S,e,amt*P.poisonX*cx*S.overtime,'poison');S.dotKill=null;return d}
function addPoison(S,t,n){if(S.P&&S.P.contract&&t.team===1){addBleed(S,t,n);return}if(t.alive&&!(t.ward>S.t)){t.poison+=n;count(S,'poison',n)}}
/* Chill stacks on an enemy. At ST.chillMax it is Frozen. Frozen enemies take no more Chill until they thaw. */
function addChill(S,t,n){if(!t.alive||t.team!==1||t.frozen>0||n<=0||t.ward>S.t||(t.boss&&S.bossDef&&S.bossDef.code.noChill))return;t.chill=(t.chill||0)+n;count(S,'chill',n);if(t.chill>=ST.chillMax){t.chill=0;freeze(S,t,ST.freezeSeconds)}}
function freeze(S,t,secs,full){if(!t.alive||t.team!==1||t.ward>S.t||(t.boss&&S.bossDef&&S.bossDef.code.noChill))return;const d=secs*(t.boss&&!full?ST.bossFreezePercent/100:1);   // full: bosses too (Smoke Bomb)
 if(d<=(t.frozen||0))return;
 t.frozen=d;count(S,'freezes');fx(S,{k:'ring',x:t.x,y:t.y,r:t.r+14,col:DATA.theme.effects.freeze||'#d9f4ff'});fire(S,'onFreeze',t)}
/* Your side knocks an enemy: Knockback stat applies, and the enemy is marked so a wall it hits soon after counts as a slam. */
function knockBy(S,t,fx_,fy_,kb){knock(S,t,fx_,fy_,kb,!!(S.P&&S.P.noKbResist&&t.team===1));t.knockT=S.t;if(t.alive&&t.team===1)fire(S,'onKnock',t)}
/* Shock: each stack cuts the damage that enemy deals by shockPercent, up to shockMax stacks. Fades by shockFadePerSecond. */
function addShock(S,t,n){if(!t.alive||t.team!==1||t.ward>S.t||n<=0)return;t.shock=Math.min(ST.shockMax,(t.shock||0)+n);count(S,'shock',n);const A=S.ach;if(A){if(A.shT!==S.t){A.shT=S.t;A.shSet=new Set()}A.shSet.add(t.id);if(A.shSet.size>A.shock)A.shock=A.shSet.size}}   // ach: enemies Shocked in the same step
/* A Lightning kill: the bolt jumps to the nearest living enemy in range for more damage. Chains through damage() (kind 'shock'); S.lnk is the link. */
function lightningKill(S,dead,dealt){
 const n=(S.lnk||0)+1;if(n>LTN.max||!(dealt>0)||S.done)return;let best=null,bd=LTN.range;
 for(const e of S.balls)if(e.alive&&e.team===1&&e!==dead){const d=Math.hypot(e.x-dead.x,e.y-dead.y);if(d<bd){bd=d;best=e}}
 if(!best)return;
 fx(S,{k:'zap',x1:dead.x,y1:dead.y,x2:best.x,y2:best.y});snd(S,'zap');count(S,'lightningChain');if(n>(S.lbest||0))S.lbest=n;
 if(n>=LTN.showAt)fx(S,{k:'streak',x:dead.x,y:dead.y,n});
 const amt=dealt*(1+LTN.percent/100);
 if(IMP&&S.juice&&(n===LTN.heavyAt||n===LTN.massiveAt)){const L=IMP.levels.map(l=>l.minPercentOfMaxHp).sort((m,k)=>m-k);S.fx.push({k:'impact',pct:n===LTN.massiveAt?L[L.length-1]:L[0],x:best.x,y:best.y,dmg:amt});S.hold=true}
 const pl=S.lnk,hk=S.hitKey;S.lnk=n;S.hitKey='src:lightning';damage(S,best,amt,'shock');S.hitKey=hk;S.lnk=pl;
}
function addBurn(S,t,n){if(S.P&&S.P.contract&&t.team===1){addBleed(S,t,n);return}if(t.alive&&!(t.ward>S.t)){t.burn+=n;count(S,'burn',n);fire(S,'onBurn',t)}}
function heal(S,b,amt,quiet){if(!b.alive||amt<=0||b.noHeal)return;if(b.blood)bloodSync(b);if(S.noHealAll&&b.team===0)return;   // The Samurai
 if(S.P&&S.P.noHeal&&(b.player||b.twin))return;   // Abyssal Plate (a comment had swallowed this check)
const h=Math.min(amt,b.maxhp-b.hp);if(h<=0)return;b.hp+=h;if(b.blood)b._bh=b.hp;if(!quiet&&h>=1)text(S,b.x,b.y-b.r,h,'heal')}
/* Phantom Barrel trails: S.trails holds segments {x1,y1,x2,y2,t} dropped behind your projectiles while the window is on. An enemy touching one
   takes trailPercent% Power as an effect hit credited to Phantom Barrel, once per trailCooldown seconds. */
function trailDrop(S,p){const T=S.trails||(S.trails=[]);if(p.tx==null){p.tx=p.x;p.ty=p.y;return}const d=Math.hypot(p.x-p.tx,p.y-p.ty);if(d<12)return;if(T.length<600)T.push({x1:p.tx,y1:p.ty,x2:p.x,y2:p.y,t:S.t,u:p.tu||0});p.tu=(p.tu||0)+d;p.tx=p.x;p.ty=p.y}   // u: distance along this projectile's path (the trail art repeats along it)
function trailTick(S){const v=S.trailV||AUG.vgun.v,T=S.trails,life=v.trailSeconds||1.5;let k=0;for(const g of T)if(S.t-g.t<life)T[k++]=g;T.length=k;if(!k||S.preview)return;
 for(const e of enemies(S)){if(!e.alive||(e.trailCd||0)>S.t)continue;for(const g of T){if(dSegPt([g.x1,g.y1,g.x2,g.y2],e.x,e.y)<e.r+(v.trailWidth||10)/2){e.trailCd=S.t+(v.trailCooldown||.4);
  const pc=S.cur,pk=S.curKey;S.cur=AUG.vgun;S.curKey='vgun';playerHit(S,e,'aoe',v.trailPercent/100);if(S.trig)S.trig.vgun=(S.trig.vgun||0)+1;S.cur=pc;S.curKey=pk;if(S.vis)fx(S,{k:'spark',x:e.x,y:e.y});break}}if(S.done)return}}
const rapidOn=S=>S.rapidT>S.t?(S.rapidX||1):1;   // Trigger Happy: how many times as fast your projectiles fire right now
/* Blast Caps: one of your projectiles hit something while it is on. The blast is an effect hit credited to Blast Caps. */
function projBlast(S,x,y){if(!(S.blastT>S.t)||!(S.blastF>0))return;const pc=S.cur,pk=S.curKey;S.cur=AUG.blastcap;S.curKey='blastcap';
 wave(S,x,y,S.blastR||70,S.blastF,(DATA.theme.effects&&DATA.theme.effects.blast)||'#ffb347');if(S.trig)S.trig.blastcap=(S.trig.blastcap||0)+1;S.cur=pc;S.curKey=pk}
function wave(S,x,y,r,f,col){fx(S,{k:'ring',x,y,r,col});snd(S,'boom');for(const e of enemies(S))if(Math.hypot(e.x-x,e.y-y)<r+e.r)playerHit(S,e,'aoe',f)}
/* Pushes ball t away from a point. Size (mass) and Max HP both resist. Enemy HP is compared with its tier's scaling, so a Brute resists more than a
   Grunt at every tier instead of everything becoming immune late; the player's side uses plain Max HP. rules.knockback holds the numbers. */
const KB=Object.assign({resistHp:150,enemyReferenceHp:40,playerReferenceHp:100},RULES.knockback||{});
function knockResist(S,t){const enemy=t.team===1,hp=enemy?t.maxhp/((t.boss?BH0*S.bhs:S.hs)||1):t.maxhp,ref=enemy?KB.enemyReferenceHp:KB.playerReferenceHp;return(1+ref/KB.resistHp)/(1+hp/KB.resistHp)}
/* Empty Hands / Bound Hands: bosses are pushed harder (rules.knockback.emptyHandsBossPercent, hidden). */
function knock(S,t,fx_,fy_,kb,full){if(!(kb>0))return;if(t.team===0&&(t.player||t.twin)&&S.P&&S.P.unmoved)return;   // Champion (Mythic): enemy knockback can't move you
 const dx=t.x-fx_,dy=t.y-fy_,d=Math.hypot(dx,dy)||1,k=kb/Math.max(.6,full?Math.min(1,t.m):t.m)*(full?Math.max(1,knockResist(S,t)):knockResist(S,t))*(t.boss&&t.team===1&&S.P&&S.P.noWeapon?(KB.emptyHandsBossPercent||100)/100:1);t.vx+=dx/d*k;t.vy+=dy/d*k}

/* The kind of damage for boss rules: 'poison', 'burn', 'hit' (your weapon, body, projectiles, Minis) or 'effect' (augment effects, shocks). */
function dmgType(S,kind){if(kind==='poison'||kind==='burn'||kind==='siphon'||kind==='bleed')return kind;const k=S.hitKey||'';return/^src:(weapon|body|proj|mini|miniyou|twin)$/.test(k)?'hit':'effect'}
/* Deals damage to an enemy. kind decides the colour of the number; poison and burn ignore armor. */
function damage(S,t,amt,kind){
 if(!t.alive||t.inv>0||S.done)return 0;
 if(amt!==amt)return 0;   // never let a broken number (NaN) into HP; Infinity is fine and simply kills
 if(t.frozen>0&&S.P&&S.P.frozenX!==1)amt*=S.P.frozenX;   // Glacial Core
 const status=kind==='poison'||kind==='burn'||kind==='siphon'||kind==='bleed';
 if(t.boss&&S.bossDef&&S.bossDef.code.taken){amt=S.bossDef.code.taken(S,t,amt,kind,dmgType(S,kind),S.bossDef.v);if(!(amt>0))return 0}   // boss rules: immunities, weaknesses, adapting
 if(!S.hitKey&&t.team===1&&splitOn(S))amt*=S.splitCut;   // Mitosis cut on damage dealt outside a hit (Poison, Burn, shocks, blasts)
 if(!status)amt=Math.max(1,amt-t.armor);
 // a hit worth a big share of the strongest enemy's Max HP asks the interface for an impact frame
 if(IMP&&S.juice&&!status&&t.team===1&&S.refHp>0){const pct=amt/S.refHp*100;if(pct>=IMP_MIN){S.fx.push({k:'impact',pct,x:t.x,y:t.y,dmg:amt,crit:kind==='crit'});S.hold=true}}
 t.hp-=amt;t.flash=.12;S.dmg+=amt;
 if(S.dmgBy&&t.team===1){const k=S.hitKey||(status?'src:'+kind:S.cur&&S.cur.id?'aug:'+S.cur.id:'src:other');S.dmgBy[k]=(S.dmgBy[k]||0)+amt}   // who dealt it, for the breakdown
 text(S,t.x,t.y-t.r,amt,kind);
 if(t.hp<=0)kill(S,t);
 if(kind==='shock'&&t.team===1){if(t.alive)addShock(S,t,1);else lightningKill(S,t,amt)}   // Lightning
 return amt;
}
function kill(S,t){
 if(!t.alive)return;t.alive=false;t.hp=0;
 fx(S,{k:'burst',x:t.x,y:t.y,col:t.col,n:t.boss?30:12});snd(S,t.boss?'bossdie':'pop');
 if(t.team!==1)return;
 S.kills++;count(S,'kills');const d=t.def;
 if(d.split&&ENEMY[d.split])for(let i=0;i<d.splitN;i++)spawnEnemy(S,d.split,t.x+(i%2?10:-10),t.y+(i>1?10:0));
 const bomb=d.bomb||(t.volatile?ELITE.volatileDamage:0),bR=d.bomb?d.bombR:ELITE.volatileRadius;
 if(bomb){fx(S,{k:'ring',x:t.x,y:t.y,r:bR,col:t.col});snd(S,'boom');for(const b of S.balls)if(b.alive&&b.team===0&&Math.hypot(b.x-t.x,b.y-t.y)<bR+b.r)enemyHit(S,null,b,bomb*S.ds);
  const ff=(d.v.allyPercent||0)/100;if(ff>0){S.hitKey='src:bomb';for(const e of S.balls)if(e.alive&&e.team===1&&e!==t&&Math.hypot(e.x-t.x,e.y-t.y)<bR+e.r)damage(S,e,bomb*S.hs*ff,'aoe');S.hitKey=null}}   // a Bomber's blast hurts enemies too
 if(d.code&&d.code.onDeath)d.code.onDeath(S,t,d.v);
 fire(S,'onKill',t);
}
function playerDown(S){
 const p=S.player;if(!p.alive)return;if(p.blood)bloodSync(p);
 const x={saved:false};fire(S,'onLethal',x);
 if(!x.saved){const tw=S.balls.find(b=>b.twin&&b.alive);   // Fission: while your twin lives, you carry on in it
  if(tw){dropHalf(S,p);for(const b of S.balls)if(b.owner===tw)b.owner=p;tw.alive=false;p.x=tw.x;p.y=tw.y;p.vx=tw.vx;p.vy=tw.vy;p.hp=Math.max(1,tw.hp);p.inv=Math.max(p.inv,.5);
   p.st=tw.st;p.ramp=tw.ramp;if(S.player===p)S.ramp=tw.ramp;p.ws=tw.ws;fx(S,{k:'burst',x:p.x,y:p.y,col:p.col,n:14});fx(S,{k:'ring',x:p.x,y:p.y,r:p.r+18,col:DATA.theme.page.gold});snd(S,'pop');return}}
 if(!x.saved){p.alive=false;p.hp=0;S.done='lose';if(S.ach)S.ach.deathBy=S.achBy||'other';fx(S,{k:'burst',x:p.x,y:p.y,col:p.col,n:30});snd(S,'lose')}
}
/* An enemy source hits a ball on the player's side. */
function enemyHit(S,att,t,pow,pierce){   // pierce: ignores Armor (The Samurai's slashes)
 if(!t.alive||t.inv>0||S.preview||S.done)return;
 let rc=null;if(att&&att.refl&&!S.echoFx){S.rc=null;pow=rHitPow(S,att,t,pow);if(pow==null)return;rc=S.rc;S.rc=null}   // The Reflection: the augment it holds
 if(att&&att.shock>0)pow*=1-Math.min(ST.shockMax,att.shock)*ST.shockPercent/100;if(att&&att.poison>0&&S.P.myo)pow*=1-Math.min(S.P.myo.max,att.poison*S.P.myo.per);   // Shock
 if(att&&att.dmgMul>0)pow*=att.dmgMul;   // b.dmgMul: Brood Queen (per Swarmling), Eight Ball's pool balls
 if(att&&att.pnext>0&&S.esrc==='body'&&(t.player||t.twin)){pow*=1+att.pnext;att.pnext=0;count(S,'pinCharged')}   // The Pinball: the hit after a bumper
 const raw=pow*S.overtime,capd=raw*(1-capOf(S.run,'armor')/100),d=pierce?Math.max(1,raw):Math.max(1,capd,raw-t.armor);
 const atCap=!pierce&&raw>0&&raw-t.armor<=capd;if(t.player&&raw>0){count(S,'hitsTaken');if(atCap)count(S,'hitsCapped')}   // how often your Armor reaches its cap (tests, breakdown)
 let held=0;if(t.player||t.twin){const x={att,raw,d,capped:atCap,held:0,t};if(t.twin)asHalf(S,t,()=>fire(S,'onHurt',x));else fire(S,'onHurt',x);held=Math.min(d,x.held||0)}   // x.held: damage an augment takes off now (Cushion deals it later)
 if(t.player)count(S,'taken:'+(att?(att.ram?'ram':att.kind):'other'),d);   // damage taken by source (tests)
 count(S,'hurt');if(att&&att.vamp&&att.alive)heal(S,att,d*att.vamp,true);   // Vampiric elite
 t.hp-=d-held;t.flash=.12;text(S,t.x,t.y-t.r,d-held,'hurt');snd(S,'hurt');if(t.player)lowHp(S,t);
 if(S.P.hurtInv>0&&(t.player||t.mini||t.twin))t.inv=Math.max(t.inv,S.P.hurtInv);   // Second Skin: a moment of immunity after a hit
 if(t.hp<=0){if(t.player)playerDown(S);else{t.alive=false;fx(S,{k:'burst',x:t.x,y:t.y,col:t.col,n:8});if(t.twin)dropHalf(S,t);
  if(t.kind==='mini'&&S.P.miniSplit&&!t.splitDone)for(let i=0;i<2;i++){const m=spawnMini(S,t.x+(i?6:-6),t.y);if(m)m.splitDone=1}}}   // Chain Fission (Mythic): a Mini splits in two the first time it dies
 if(att&&att.refl&&S.echo){if(rc)echoCall(S,att,'after',rc,d-held);if(t.hp<=0)echoCall(S,att,'kill',t)}
}
/* THE HIT PIPELINE. Every hit from the player's side goes through here.
   src: 'weapon' | 'body' | 'proj' | 'mini' | 'aoe'.  f: fraction of Power.  base: use this instead of Power.  main: true when it is the weapon's own hit (drives the ramp).
   Order: preHit hooks -> crit roll -> onHit hooks (top to bottom) -> crit multiplier -> damage -> weapon ramp -> afterHit hooks.
   'aoe' hits still run onHit, but augments that create more hits must ignore src 'aoe' or they loop forever. */
function playerHit(S,t,src,f,base,main){
 if(!t.alive||S.done||S.preview)return 0;
 const P=S.P,R=S.ramp,pl=S.player;
 const from=S.cur,tags=(SRC_TAGS[src]||['hit']).concat(from&&from.tags?from.tags:[]);
 const c={target:t,src,power:(base!=null?base:P.pow+R.pow)*f,mult:P.mult+R.mult,crit:false,status:1,n:++S.hitCount,kill:false,dealt:0,tags,from:from?from.id:null,inc:{},more:{}};
 if(P.noOwnDmg&&(src==='weapon'||src==='body'||src==='proj')&&S.hitOwner!=='miniyou'&&!S.projMY)return 0;   // Hollow Brood: your own hits deal nothing
 if(S.pinStun>S.t&&!S.hitOwner&&!S.projMY&&(src==='weapon'||src==='body'||src==='proj'||src==='aoe')){count(S,'pinStunBlocked');return 0}   // The Pinball's stun: your ball deals no damage
 count(S,'hits');
 if(OVF_ON)c.mult+=overflowMult(S);
 if(src==='body'&&main)c.mult*=Math.max(1,Math.max(P.spd,pl.spd)/P.W.spd);   // Bare Fists: Speed above the weapon's base Speed (bought or ramped) raises body hits
 const hooks=!(src==='mini'&&S.hitOwner!=='miniyou'&&!P.miniProc)&&!(P.noOnHit&&!S.slam);   // Empty Hands: only its slams trigger On hit effects   // Minis' rams skip your On hit effects unless you own Pack Tactics (Mini-Yous always trigger them)
 if(hooks)fire(S,'preHit',c);
 const cc=P.crit+R.crit;
 if(!c.crit)c.crit=rnd(S.rsrc)<cc;
 if(P.critOrMiss&&!c.crit){count(S,'misses');if(S.vis)fx(S,{k:'miss',x:t.x,y:t.y-t.r});return 0}   // Snake Eyes: no Crit, no hit
 if(hooks)fire(S,'onHit',c);
 applyLayers(c);   // % increases and multipliers that hooks added with inc() and more()
 let critF=1;if(c.crit){critF=P.critMult+Math.max(0,cc-1)*R.critOver;c.mult*=critF;count(S,'crits')}
 let dmg=c.power*c.mult*S.overtime*(splitOn(S)&&src!=='mini'&&S.hitOwner!=='miniyou'?S.splitCut:1);   // Mitosis: each half deals damagePercent
 if(pl.shock>0)dmg*=1-Math.min(ST.shockMax,pl.shock)*ST.shockPercent/100;   // Shock on your ball (The Storm's lightning arrow)
 if(c.kill)dmg=Math.max(dmg,t.hp+t.armor+1);
 S.hitKey=c.from?'aug:'+c.from:'src:'+(S.hitOwner||src);c.dealt=damage(S,t,dmg,c.crit?'crit':src);S.hitKey=null;
 if(t.boss&&S.bossDef&&S.bossDef.code.hitTaken)S.bossDef.code.hitTaken(S,t,c,S.bossDef.v);
 if(t.team===1&&hasTag(c,'shock')){if(t.alive)addShock(S,t,1);else if(c.dealt>0)lightningKill(S,t,c.dealt)}   // a hit from a shock augment is Lightning
 if(S.dmgBy&&c.dealt>0){const D=c.dealt,B=S.dmgBy,add=b=>{if(b[1]>1)B['boost:'+b[0]]=(B['boost:'+b[0]]||0)+D*(1-1/b[1])};   // what each boost added to this hit
  if(P.bst)P.bst.forEach(add);if(c.bst)c.bst.forEach(add);add(['crit',critF]);
  if(base==null)add(['ramp',(P.pow+R.pow)/Math.max(1e-9,P.pow)*(P.mult+R.mult)/Math.max(1e-9,P.mult)])}
 S.last={p:c.power,m:c.mult,d:c.dealt,c:c.crit,n:S.hitCount,t};   // t: the ball hit (tests)
 if(c.dealt>S.bestHit)S.bestHit=c.dealt;
 if(S.juice&&src!=='aoe')S.freeze=c.crit?RULES.feel.critHitStop:RULES.feel.hitStop;
 snd(S,c.crit?'crit':'hit');
 if(main){const x=P.rampX,D=P.W.rampDef,A=P.rampAdd||{};R.hits++;   // A: flat additions (Ramp Oil)
  if(D.power)R.pow+=(D.power+(A.power||0))*x;
  if(D.mult)R.mult+=(D.mult+(A.mult||0))*x;
  if(D.spinPercent)R.spin+=(D.spinPercent+(A.spinPercent||0))/100*x;   // your Ramp has no cap of its own (12-01): the Spin stat cap still applies in step
  if(D.reach)R.reach+=(D.reach+(A.reach||0))*x;
  if(D.hitsPerArrow){const g=x/Math.max(1,D.hitsPerArrow-(A.hitsPerArrow||0)),bw=S.rampBow;if(bw){bw.arr=(bw.arr||0)+g;R.arrows=Math.max(R.arrows,bw.arr)}else R.arrows+=g}}   // a bow's arrows feed that bow's own ramp; R.arrows shows the highest
 if(hooks){fire(S,'afterHit',c);if(c.crit)fire(S,'onCrit',c)}
 return c.dealt;
}
/* A wall bounce in the shop's warm-up fight, which triggers nothing: dmgfx.js gives it the shake and puff of a real fight. */
function wallLook(S,b){}
function bounceEvent(S,b){
 S.lastBounce=S.t;const D=S.P.W.rampDef;
 for(let k=0;k<S.P.bounceX;k++){S.bounces++;count(S,'bounces');fire(S,'onBounce',b);if(D.speedPercentPerBounce&&(b.player||b.twin))S.ramp.spd+=(D.speedPercentPerBounce+((S.P.rampAdd||{}).speedPercentPerBounce||0))/100*S.P.rampX;
  if(D.armorPerBounce&&b.player){const g=(D.armorPerBounce+((S.P.rampAdd||{}).armorPerBounce||0))*S.P.rampX*(S.P.rampArmorX||1);if(g>0){S.ramp.armor=(S.ramp.armor||0)+g;b.armor+=g}}}   // Bare Fists: Armor per bounce too
 if(b.player&&S.boss&&S.boss.alive&&S.bossDef.code.onPlayerBounce)S.bossDef.code.onPlayerBounce(S,b,S.bossDef.v);
}
/* Geometry helpers. seg() gives a weapon's blade as a line [x1,y1,x2,y2]. */
function seg(b,w){const c=Math.cos(w.ang),s=Math.sin(w.ang);
 if(w.type==='shield'){const d=b.r+7,cx=b.x+c*d,cy=b.y+s*d,h=w.len/2;return[cx-s*h,cy+c*h,cx+s*h,cy-c*h]}
 const a=b.r*.8,e=b.r+w.len;return[b.x+c*a,b.y+s*a,b.x+c*e,b.y+s*e]}
function dSegPt(q,px,py){const dx=q[2]-q[0],dy=q[3]-q[1];let t=((px-q[0])*dx+(py-q[1])*dy)/(dx*dx+dy*dy||1);t=clamp(t,0,1);return Math.hypot(px-q[0]-dx*t,py-q[1]-dy*t)}
function segX(a,b){const d=(x1,y1,x2,y2,x3,y3)=>(x2-x1)*(y3-y1)-(y2-y1)*(x3-x1);
 const d1=d(a[0],a[1],a[2],a[3],b[0],b[1]),d2=d(a[0],a[1],a[2],a[3],b[2],b[3]),d3=d(b[0],b[1],b[2],b[3],a[0],a[1]),d4=d(b[0],b[1],b[2],b[3],a[2],a[3]);return d1*d2<0&&d3*d4<0}
function nearestFoe(S,b){let best=null,bd=1e18;for(const o of S.balls)if(o.alive&&o.team!==b.team&&!o.pin){const dx=o.x-b.x,dy=o.y-b.y,d=dx*dx+dy*dy;if(d<bd){bd=d;best=o}}return best}   // squared distance: same pick, cheaper with many balls

/* Advances the fight by dt seconds (always 1/120). Order matters:
   timers and status ticks -> move balls and bounce off walls -> ball/ball collisions -> blades vs balls -> blade parries -> projectiles -> clean up -> win check. */
function step(S,dt){
 if(S.done)return;
 S.t+=dt;if(S.player&&S.player.blood)bloodSync(S.player);
 const pl=S.player,P=S.P,live=!S.preview,CB=RULES.combat;
 if(live){
  if(S.t>CB.overtimeStartsAt)S.overtime=1+(S.t-CB.overtimeStartsAt)*CB.overtimePercentPerSecond/100;
  if(S.t>CB.timeLimit){S.done='lose';return}
 if(S.player&&S.player.alive&&S.player.player)lowHp(S,S.player);   // Fragile Sockets: lowest HP this fight
  const TS=!!(S.bowl&&S.bowl.stop);   // The Bowling Ball's time stop: nothing moves or acts but it; damage over time and Regen keep ticking
  if(!TS){fire(S,'onTick',dt);if(S.twins)for(const t of S.twins)if(t.alive)asHalf(S,t,()=>fire(S,'onTick',dt))}   // each Mitosis half ticks its own augments
  if(S.boss&&S.boss.alive&&S.bossDef.code.tick)S.bossDef.code.tick(S,S.boss,dt,S.bossDef.v);
  if(S.boss&&S.boss.alive&&!S.boss.p2&&S.bossDef.code.phase2&&S.boss.hp<S.boss.maxhp*.5){S.boss.p2=1;fx(S,{k:'ring',x:S.boss.x,y:S.boss.y,r:130,col:DATA.theme.page.mult});snd(S,'boom');S.bossDef.code.phase2(S,S.boss,S.bossDef.v)}   // phase 2 at half HP
  if(!TS)for(const e of S.balls)if(e.alive&&e.team===1&&!e.boss){const ec=ENEMY_CODE[e.kind];if(ec&&ec.tick)ec.tick(S,e,dt,e.def.v)}   // enemy behaviours
  if(S.ice.length&&!TS){const pl_=S.player;for(let i=S.ice.length-1;i>=0;i--){const z=S.ice[i];z.t-=dt;if(z.t<=0){S.ice.splice(i,1);continue}
   if(!S.talisman&&pl_.alive&&!(pl_.frozen>0)&&S.t>=(pl_.iceT||0)&&Math.hypot(pl_.x-z.x,pl_.y-z.y)<z.r+pl_.r*.5){pl_.frozen=z.freeze;pl_.iceT=S.t+z.cd;if(S.ach)S.ach.iceFrozen++;fx(S,{k:'ring',x:pl_.x,y:pl_.y,r:pl_.r+12,col:DATA.theme.effects.freeze||'#d9f4ff'})}}}   // The Glacier's ice patches
  if(S.pockets&&!TS){const PK=S.pockets;let others=0;for(const e of S.balls)if(e.alive&&e.team===1&&!e.boss)others++;   // The Eight Ball's pockets
   for(const e of S.balls){if(!e.alive||e.knockT==null||S.t-e.knockT>PK.window||S.t<(e.pocketT||0))continue;
    const cx=e.x<AW/2?0:AW,cy=e.y<AH/2?0:AH;if(Math.hypot(e.x-cx,e.y-cy)>=Math.max(PK.r,e.r*Math.SQRT2+6))continue;   // a big ball pressed into the corner counts too
    const bx=cx?cx-8:8,by=cy?cy-8:8;
    if(e.team===1&&!e.boss){fx(S,{k:'burst',x:bx,y:by,col:e.col,n:18});snd(S,'pop');S.hitKey='src:pocket';damage(S,e,e.hp+e.armor+1,'aoe');S.hitKey=null;count(S,'pocketed')}
    else if(e.team===1){if(others)continue;e.pocketT=S.t+PK.bossCooldown;e.knockT=null;   // the Eight Ball: only when it is the last ball; hurts, never kills
     const amt=Math.min(e.maxhp*PK.bossPercent/100,e.hp-1);if(amt>0){const ar=e.armor;e.armor=0;S.hitKey='src:pocket';damage(S,e,amt,'aoe');S.hitKey=null;e.armor=ar}
     const dx=AW/2-e.x,dy=AH/2-e.y,dd=Math.hypot(dx,dy)||1;e.vx=dx/dd*e.spd*2;e.vy=dy/dd*e.spd*2;fx(S,{k:'burst',x:bx,y:by,col:DATA.theme.page.chalk,n:24});fx(S,{k:'ring',x:e.x,y:e.y,r:e.r+20,col:DATA.theme.page.gold});snd(S,'impact');count(S,'bossPocketed')}
    else if(e.player||e.twin){e.knockT=null;e.pocketT=S.t+PK.stall+PK.climb;e.stall=S.t;e.stallS=e.stallC=null;fx(S,{k:'ring',x:e.x,y:e.y,r:e.r+14,col:DATA.theme.page.mult});snd(S,'hurt');count(S,'stalled')}}}   // your ball: stops dead, then speeds back up
  if(P.regen>0){const rg=P.regen*(S.regenX==null?1:S.regenX);heal(S,pl,rg*dt,true);for(const b of S.balls)if(b.twin&&b.alive)heal(S,b,rg*dt,true);if(P.miniRegen>0)for(const b of S.balls)if(b.mini&&b.alive)heal(S,b,rg*P.miniRegen*dt,true)}   // Lifeline: Minis share your Regen. S.regenX: The Samurai's Regen cut
  S.statusAcc+=dt;
  if(S.statusAcc>=.5){S.statusAcc-=.5;
   for(const e of S.balls){if(!e.alive||e.team!==1)continue;
    let cx=P.cat?(dotKinds(S,e)>=2?P.cat.both:P.cat.mult):1;
    const mf=P.dotMult&&(e.poison>0||e.burn>0||e.bleed>0)?Math.max(0,1+(dotMult(S,e)-1)*P.dotMult):1;cx*=mf;   // Seeping Wounds
    const credit=d=>{if(mf>1&&d>0&&S.dmgBy)S.dmgBy['boost:seep']=(S.dmgBy['boost:seep']||0)+d*(1-1/mf)};
    if(e.poison>0)credit(poisonDmg(S,e,cx));
    if(e.alive&&e.burn>0){credit(damage(S,e,e.burn*.5*(CB.burnDamagePerStackPerSecond+(P.pow+S.ramp.pow)*(CB.burnPowerPercentPerStack||0)/100)*P.burnX*cx*S.overtime,'burn'));   // Burn: a flat part plus a share of Power
     e.burn=Math.max(0,e.burn-.5*CB.burnStacksLostPerSecond*P.burnDecay);if(P.burnGrow&&e.burn>0)e.burn*=Math.sqrt(1+P.burnGrow)}   // Inferno: Burn grows each second
    if(e.alive&&e.bleed>0&&P.contract){const BV=P.contract,d=damage(S,e,e.bleed*.5*BV.bleedPercent/100*e.maxhp*(e.boss?BV.bossPercent/100:1)*P.poisonX*P.burnX*cx*S.overtime,'bleed');credit(d);   // Vampiric Contract: Poison and Burn damage boosts count
     if(!e.alive&&d>0)contractExec(S,e,BV);else{e.bleed*=Math.pow(1-BV.fadePercent/100*P.burnDecay,.5);if(P.burnGrow)e.bleed*=Math.sqrt(1+P.burnGrow);if(e.bleed<1)e.bleed=0}}   // Accelerant/Inferno: slower fade, growth
    if(e.alive&&e.chill>0)e.chill=Math.max(0,e.chill-.5*(ST.enemyChillFadePerSecond==null?ST.chillFadePerSecond:ST.enemyChillFadePerSecond));   // 12-11 (David): enemy Chill holds until it Freezes
    if(e.alive&&e.shock>0)e.shock=Math.max(0,e.shock-.5*ST.shockFadePerSecond)}
   /* Poison and Burn on your balls (The Reflection's Venom Gland, Matchstick and the like): the enemy rules (Burn's Power share uses its Power in your
      Power terms), shrunk by S.rK (its Max HP / yours), so a stack costs you the same share of Max HP it costs an enemy. */
   if(S.rK)for(const b of S.balls.slice()){if(S.done)break;if(!b.alive||b.team!==0||!(b.poison>0||b.burn>0))continue;
    if(b.poison>0)rDrain(S,b,b.poison*.5*CB.poisonDamagePerStackPerSecond/S.rK*S.overtime,'poison');
    if(b.alive&&b.burn>0){rDrain(S,b,b.burn*.5*(CB.burnDamagePerStackPerSecond+(S.boss&&S.boss.refl?rPow(S.boss)*100/(RFV().powerPercent||100):0)*(CB.burnPowerPercentPerStack||0)/100)/S.rK*S.overtime,'burn');b.burn=Math.max(0,b.burn-.5*CB.burnStacksLostPerSecond)}}
   for(const b of S.balls)if(b.alive&&b.team===0&&b.shock>0)b.shock=Math.max(0,b.shock-.5*ST.shockFadePerSecond);   // Shock on your side fades too
   for(const b of S.balls)if(b.alive&&b.team===0&&b.chill>0)b.chill=Math.max(0,b.chill-.5*ST.chillFadePerSecond);   // and Chill (The Glacier)
   /* Siphon (augment siphon, P.siphon): each regen tick, every ball of yours that regenerates (your ball, Mitosis twins, and Minis while they share
      your Regen) deals that tick's Regen to the enemy nearest it, as Siphon damage over time: ignores Armor, counts as a Status, boosted by Catalyst. */
   if(P.siphon&&P.regen>0){const tick=b=>{const sh=b.mini?P.miniRegen:1;if(!(sh>0))return;const e=nearestFoe(S,b);if(!e||e.team!==1||!e.alive||e.ward>S.t)return;
     e.siphT=S.t;const cx=P.cat?(dotKinds(S,e)>=2?P.cat.both:P.cat.mult):1;count(S,'siphon');damage(S,e,P.regen*sh*.5*P.siphon*cx*S.overtime,'siphon')};
    if(pl.alive)tick(pl);for(const b of S.balls.slice()){if(S.done)break;if(b.alive&&(b.twin||(b.mini&&P.miniRegen>0)))tick(b)}}}
  if(!TS)for(let i=S.marks.length-1;i>=0;i--){const m=S.marks[i];m.t-=dt;if(m.t<=0){S.marks.splice(i,1);if(m.gavel){m.src.jump=null;if(m.src.alive){m.src.x=m.x;m.src.y=m.y}fx(S,{k:'gavelLand',x:m.x,y:m.y,r:m.r,col:m.src.col});snd(S,'impact');snd(S,'boom');count(S,'gavelLands')}   // The Gavel lands
   else{fx(S,{k:'zap',x1:m.x,y1:0,x2:m.x,y2:m.y});fx(S,{k:'ring',x:m.x,y:m.y,r:m.r,col:m.src.col});snd(S,'zap')}
   for(const b of S.balls)if(b.alive&&b.team===0&&Math.hypot(b.x-m.x,b.y-m.y)<m.r+b.r){if(b.player&&m.pow>0&&m.src&&m.src.kind==='storm'&&S.ach)S.ach.strikeHits++;if(m.pow>0)enemyHit(S,m.src,b,m.pow);if(m.launch&&b.alive&&!(S.P.unmoved&&(b.player||b.twin))){const dx=b.x-m.x,dy=b.y-m.y,dd=Math.hypot(dx,dy)||1,ls=m.launch*knockResist(S,b);b.vx=dx/dd*ls;b.vy=dy/dd*ls;b.dashT=m.flight;b.dashX=ls/Math.max(1,b.spd);b.stall=null;b.knockT=S.t;b.gavJ=S.t}   // The Gavel's landing: sent flying (Max HP resists), a wall in jumpWindow s = slam
    else if(m.knock){knock(S,b,m.x,m.y,m.knock);b.knockT=S.t}}}}
  if(S.done)return;
  if(TS){if(S.balls.some(b=>!b.alive&&b!==pl))S.balls=S.balls.filter(b=>b.alive||b===pl);achWatch(S);if(!S.balls.some(b=>b.alive&&b.team===1)){S.done='win';snd(S,'win')}return}   // time stopped: nothing moves this step
 }
 const capS=capOf(S.run,'spd'),capR=capOf(S.run,'spin');
 pl.spd=Math.min(capS,P.spd*(1+S.ramp.spd)*S.chill)*stallF(S,pl);
 S.over.spd=Math.max(0,P.raw.spd*(1+S.ramp.spd)*S.chill-capS);const tq=P.torq&&!(S.run.override&&S.run.override.spin!=null)?torqLive(S,P,P.pow+S.ramp.pow,true):0,spin0=tq?Math.min(capR,P.raw.spin+tq):P.spin;   // Torque: Spin from live Power
 S.over.spin=Math.max(0,(P.raw.spin+tq)*S.ramp.spin*S.chill-capR);
 for(const w of pl.ws){w.spin=Math.min(capR,spin0*S.ramp.spin*S.chill);w.len=P.reach+S.ramp.reach}
 for(const b of S.balls)if(b.twin&&b.alive){const R=b.ramp,tt=P.torq&&!(S.run.override&&S.run.override.spin!=null)?torqLive(S,P,P.pow+R.pow,false):0,s0=tt?Math.min(capR,P.raw.spin+tt):P.spin;b.spd=Math.min(capS,P.spd*(1+R.spd)*S.chill)*stallF(S,b);for(const w of b.ws){w.spin=Math.min(capR,s0*R.spin*S.chill);w.len=P.reach+R.reach}}   // Mitosis twin: your stats with its own ramp   // Mitosis twin: your stats with its own ramp
 /* Minis follow your live stats: with Pack Training they keep up with your Speed as it ramps, and they get their share of Armor you gain in the
    fight (Fists' Ramp). b.ra: ramp Armor already given to that Mini. */
 if(P.miniSpd||S.ramp.armor){const M=RULES.minis,ms=Math.max(M.speed,Math.min(capS,P.spd*(1+S.ramp.spd)*S.chill)),ra=(S.ramp.armor||0)*Math.max((M.armorPercent||0)/100,P.miniArmor||0);
  for(const b of S.balls)if(b.alive&&b.mini&&!b.miniYou){if(P.miniSpd&&!(b.stall!=null))b.spd=ms;if(ra!==(b.ra||0)){b.armor+=ra-(b.ra||0);b.ra=ra}}}
 // move
 for(const b of S.balls){
  if(!b.alive)continue;
  if(b.inv>0)b.inv-=dt;if(b.bcd>0)b.bcd-=dt;if(b.flash>0)b.flash-=dt;
  if(b.life!=null&&(b.life-=dt)<=0){b.alive=false;fx(S,{k:'burst',x:b.x,y:b.y,col:b.col,n:5});continue}   // Afterimage clones fade
  if(b.fixed){b.vx=b.vy=0;b.sm=0;continue}   // Mini Hut: never moves
  let sm=1;if(b.stun>0){b.stun-=dt;sm=.15}if(b.pause>0){b.pause-=dt;sm=0}if(b.stall!=null)sm*=stallF(S,b);if(b.dashT>0)b.dashT-=dt;if(b.tele>0)b.tele-=dt;   // pause: winding up; dashT: lunging or charging
  if(b.frozen>0){b.frozen-=dt;sm=0}else if(b.chill>0)sm*=Math.max(0,1-b.chill*ST.chillSlowPercent/100);if(b.team===1&&b.poison>0&&S.P&&S.P.conoSlow)sm*=1-Math.min(S.P.conoSlow.max,b.poison*S.P.conoSlow.per);   // Freeze stops the ball, Chill slows it
  b.sm=sm;b.x+=b.vx*dt*sm;b.y+=b.vy*dt*sm;   // b.sm: how much of its velocity the ball really moves this step (ball vs ball uses it)
  let hit=false;
  if(b.x<b.r){b.x=b.r;b.vx=Math.abs(b.vx);hit=true}else if(b.x>AW-b.r){b.x=AW-b.r;b.vx=-Math.abs(b.vx);hit=true}
  if(b.y<b.r){b.y=b.r;b.vy=Math.abs(b.vy);hit=true}else if(b.y>AH-b.r){b.y=AH-b.r;b.vy=-Math.abs(b.vy);hit=true}
  if(hit){const j=b.ram||b.slash?0:(rnd(S.rsrc)-.5)*CB.wallBounceJitter,c=Math.cos(j),s=Math.sin(j),vx=b.vx*c-b.vy*s,vy=b.vx*s+b.vy*c;
   // keep heading into the arena after the nudge
   b.vx=(b.x<=b.r)?Math.abs(vx):(b.x>=AW-b.r)?-Math.abs(vx):vx;b.vy=(b.y<=b.r)?Math.abs(vy):(b.y>=AH-b.r)?-Math.abs(vy):vy;
   if(!live&&S.preview)wallLook(S,b);   // the shop's warm-up fight: no augment triggers, only the look of the bounce (dmgfx.js)
   if(live&&S.bowl&&S.bowl.phase==='flight'&&bowlBall(S,b))BOSS_CODE.bowling.wall(S,b);   // The Bowling Ball: wall bounces in the flight (wallsCount)
   if(b.pin){if(live)wallLook(S,b);continue}
   if(b.player){snd(S,'wall');if(live){count(S,'wallHits');bounceEvent(S,b)}if(S.done)return}
   else if(b.twin){snd(S,'wall');if(live){count(S,'wallHits');asHalf(S,b,()=>bounceEvent(S,b))}if(S.done)return}   // Mitosis twin: its bounces trigger its own augments
   else if(live&&b.mini&&S.t<S.miniBounce){asHalf(S,halfOf(b),()=>bounceEvent(S,b));if(S.done)return}   // Pack Bounce: Minis' bounces count as yours
   else if(live&&b.team===1){count(S,'enemyWallHits');if(b.boss)bossFistRamp(S,b);if(b.boss&&S.bossDef&&S.bossDef.code.onWall)S.bossDef.code.onWall(S,b,S.bossDef.v);else if(ENEMY_CODE[b.kind]&&ENEMY_CODE[b.kind].onWall)ENEMY_CODE[b.kind].onWall(S,b,b.def.v);fire(S,'onEnemyWall',{ball:b,speed:Math.hypot(b.vx,b.vy)});if(S.done)return}}
  if(b.pin){const k=Math.exp(-((S.bossDef&&S.bossDef.v.pinDrag)||0)*dt);b.vx*=k;b.vy*=k;continue}   // pins only roll where they are knocked, slowing down
  const sp=Math.hypot(b.vx,b.vy);
  if(b.stall!=null){}else if(sp<5){if(!(b.frozen>0)&&!(b.pause>0))launch(S,b)}else{const tgt=b.spd*(b.dashT>0?(b.dashX||1):1),ns=sp+(tgt-sp)*Math.min(1,(b.dashT>0?12:4)*dt);b.vx*=ns/sp;b.vy*=ns/sp}
  if(b.aim&&b.stun<=0&&!(b.frozen>0)&&!(b.dashT>0)&&!b.noAim){const tg=nearestFoe(S,b);if(tg){let d=Math.atan2(tg.y-b.y,tg.x-b.x)-Math.atan2(b.vy,b.vx);d=Math.atan2(Math.sin(d),Math.cos(d));const q=clamp(d,-b.aim*dt,b.aim*dt),c=Math.cos(q),s=Math.sin(q),vx=b.vx*c-b.vy*s;b.vy=b.vx*s+b.vy*c;b.vx=vx}}
  for(const w of b.ws){
   if(w.cd>0)w.cd-=dt;if(w.pcd>0)w.pcd-=dt;
   if(w.type==='bow'){
    const tg=nearestFoe(S,b);
    if(tg){let d=Math.atan2(tg.y-b.y,tg.x-b.x)-w.ang;d=Math.atan2(Math.sin(d),Math.cos(d));const mx=Math.max(1.5,w.spin)*1.6*dt*sm;w.ang+=clamp(d,-mx,mx)}
    if(live&&!(b.frozen>0)){w.ft-=dt*(b.team===0?rapidOn(S):1);if(w.ft<=0){
     // your Bow: Spin sets the fire rate (weapon Spin = its listed fireEvery), Reach sets arrow speed, and arrows push with your Knockback
     const BW=RULES.bow||{},WB=P.W;w.ft=b.team===0?Math.max(BW.minFireEvery||.25,w.every*Math.pow(WB.spin/Math.max(.1,w.spin),BW.spinPower==null?1:BW.spinPower)):w.every;
     if(b.team===0){const me=b.player||b.twin;shoot(S,b,w.ang,me?1:w.share||1,me,1+Math.floor(me?(w.arr||0):(b.ramp||S.ramp).arrows),{bow:me?w:null,side:w.side||0,arrow:true,spdX:clamp(w.len/Math.max(1,WB.reach),BW.minSpeedX||.5,BW.maxSpeedX||2.5),kb:me?P.kb:(w.kb||0)})}
     else{const PR=RULES.projectiles,nv=Math.min(PR.maxPerVolley,1+Math.floor(w.arr||0))+(b.projExtra||0),pw=w.pow*(1+(w.rmult||0)),ps=PR.enemySpeed*(w.pspd||1);   // projExtra, projBounce, pspd: The Reflection's Multishot, Ricochet Rounds, Fletching   // w.arr: a boss bow's Ramp (more arrows)
      for(let k=0;k<nv;k++){const a=w.ang+(k-(nv-1)/2)*PR.spread,c=Math.cos(a),s=Math.sin(a);S.projs.push({x:b.x+c*(b.r+6),y:b.y+s*(b.r+6),vx:c*ps,vy:s*ps,r:5,team:1,pow:pw,owner:b,pw:w,bn:b.projBounce||0,life:PR.lifetime,ang:a})}snd(S,'shot')}}}
   }else w.ang+=w.spin*w.dir*dt*sm;
  }
  if(live&&b.def&&b.def.heal&&b.alive&&!(b.cutT>S.t)){let m=null;for(const o of S.balls)if(o.alive&&o.team===1&&o!==b&&o.hp<o.maxhp&&(!m||o.hp/o.maxhp<m.hp/m.maxhp))m=o;if(m){heal(S,m,b.def.heal*S.hs*dt,true);b.healT=m}else b.healT=null}
 }
 if(live&&S.bumpers&&S.bossDef&&S.bossDef.code.bump){const PB=S.bossDef.code,V=S.bossDef.v;   // The Pinball's bumpers
  for(const o of S.balls){if(!o.alive||o.fixed||o.pin)continue;for(const Bm of S.bumpers){const dx=o.x-Bm.x,dy=o.y-Bm.y,m=o.r+Bm.r,d2=dx*dx+dy*dy;if(d2>=m*m||d2===0)continue;
   const d=Math.sqrt(d2),nx=dx/d,ny=dy/d;o.x=clamp(Bm.x+nx*m,o.r,AW-o.r);o.y=clamp(Bm.y+ny*m,o.r,AH-o.r);const vn=o.vx*nx+o.vy*ny;if(vn<0){o.vx-=2*vn*nx;o.vy-=2*vn*ny;PB.bump(S,o,Bm,V,-vn,nx,ny);if(S.done)return}}}}
 // ball vs ball
 const B=S.balls,n=B.length;
 for(let i=0;i<n;i++){const a=B[i];if(!a.alive)continue;
  for(let j=i+1;j<n;j++){const b=B[j];if(!b.alive||!a.alive)continue;
   if((a.slash&&b.team===0)||(b.slash&&a.team===0))continue;   // The Samurai's slash passes through your balls (6 Dec 2026); the cut is in its tick
   const dx=b.x-a.x,dy=b.y-a.y,min=a.r+b.r,d2=dx*dx+dy*dy;if(d2>=min*min||d2===0)continue;
   const d=Math.sqrt(d2),nx=dx/d,ny=dy/d,ov=min-d,tm=a.m+b.m;
   a.x-=nx*ov*b.m/tm;a.y-=ny*ov*b.m/tm;b.x+=nx*ov*a.m/tm;b.y+=ny*ov*a.m/tm;
   /* Bounce on the velocities the balls really move with. A frozen, winding-up, stunned, chilled or stalled ball moves at only part (b.sm) of its
      stored velocity, so judging the bounce on stored velocities let a ball "run away" on paper while it sat still: no bounce, and the other ball
      shoved it along, stuck to it. A slowed ball acts as m/sm heavy (a frozen one as a wall); each ball's stored velocity changes by J/m. */
   const sa=a.sm==null?1:a.sm,sb=b.sm==null?1:b.sm,vn=(a.vx*sa-b.vx*sb)*nx+(a.vy*sa-b.vy*sb)*ny,tk=live?enterHalf(S,halfOf(a)||halfOf(b)):null;   // a Mitosis twin's (or its Minis') collisions run as that half
   const ws=sa/a.m+sb/b.m;
   if(vn>0&&ws>0){const J=2*vn/ws,ia=J/a.m,ib=J/b.m;a.vx-=ia*nx;a.vy-=ia*ny;b.vx+=ib*nx;b.vy+=ib*ny;if(a.player||b.player)snd(S,'clack');if(live&&S.bowl&&S.bowl.phase==='flight'&&bowlBall(S,a)&&bowlBall(S,b))BOSS_CODE.bowling.count(S,a,b,vn);if(live&&S.echo&&a.team===0&&b.team===0&&S.echo.h.mates&&S.boss&&S.boss.alive)echoCall(S,S.boss,'mates',a,b,vn)   // your balls hitting each other (Chain Reaction, Newton's Cradle, Empty Hands on The Reflection)

    if(live&&(a.team===1||b.team===1)&&!a.pin&&!b.pin){count(S,a.team===b.team?'enemyCollisions':'collisions');
     {const push=S.P.impact+(S.P.W.fist||S.P.noWeapon?S.P.kb:0);if(push>0&&(a.player||b.player||a.twin||b.twin)&&a.team!==b.team&&!(S.pinStun>S.t&&(a.player||b.player))){const p=a.team===0?a:b,e=p===a?b:a;knockBy(S,e,p.x,p.y,push)}}   // Impact; Bare Fists' contacts also push with Knockback
     fire(S,'onCollide',{a,b,impact:vn});if(S.echo&&a.team!==b.team&&(a.refl||b.refl)){const rb=a.refl?a:b;echoCall(S,rb,'contact',rb===a?b:a,vn)}if(a.team===1&&b.team===1&&S.bossDef&&S.bossDef.code.onEnemyCollide)S.bossDef.code.onEnemyCollide(S,a,b,S.bossDef.v);if(S.done){exitHalf(S,tk);return}}}
   if(live&&a.team!==b.team&&!a.pin&&!b.pin){   // pins only bump
    const p=a.team===0?a:b,e=a.team===0?b:a;
    if(e.boss&&p.player&&S.bossDef&&S.bossDef.code.onContact)S.bossDef.code.onContact(S,e,p,S.bossDef.v);   // The Glacier's touch
    if(p.bcd<=0){p.bcd=CB.bodyHitCooldown;if(p.player||p.twin){S.hitOwner=p.twin?'twin':null;if(P.W.fist&&!P.noWeapon)playerHit(S,e,'body',1,null,true);S.hitOwner=null;fire(S,'onTouch',e)}else if(p.hut){}else{S.hitOwner=p.miniYou?'miniyou':null;S.myBall=p.miniYou?p:null;const mp=S.t<S.miniHunt?Math.max(RULES.minis.powerPercent/100,S.miniHuntShare):RULES.minis.powerPercent/100;
     playerHit(S,e,'mini',p.miniYou?(P.W.fist?p.share:mp):mp*P.miniDmgX);S.hitOwner=null;S.myBall=null;
     if(e.alive&&P.miniKb>0)knockBy(S,e,p.x,p.y,pushStat(S)*P.miniKb);if(e.alive&&S.t<S.miniTouch)fire(S,'onTouch',e)}}   // Pack Training knock, Pack Hunt and Pack Contact windows
    if(e.alive&&p.alive&&e.body>0&&(e.bcd<=0||e.ram)&&!(e.frozen>0)&&!(e.boss&&e.ws.length&&!e.ram&&CB.armedBossBodyDamage===false&&!(DATA.bosses[e.kind]&&DATA.bosses[e.kind].bodyWhileArmed))){   // 12-10 (David): a boss holding a weapon only hurts with the weapon
    e.bcd=CB.enemyBodyHitCooldown;const rv=e.ram&&RAMV();S.esrc='body';enemyHit(S,e,p,e.body*(rv?(e.kind==='grunt'?rv.gruntRamDamageMult:rv.ramDamageMult):1));S.esrc=null;
     if(rv&&p.alive){knock(S,p,e.x,e.y,rv.ramKnock);p.knockT=S.t;endRam(e);fx(S,{k:'ring',x:p.x,y:p.y,r:p.r+18,col:e.col});snd(S,'impact')}
     else if(e.impact>0&&p.alive){knock(S,p,e.x,e.y,e.impact);p.knockT=S.t}}   // pool balls shove your ball on contact (stripes harder)   // a ram hits hard and knocks you flying
    if(S.done){exitHalf(S,tk);return}
   }
   exitHalf(S,tk)}}
 // weapons
 const segs=[];
 for(const b of S.balls)if(b.alive)for(const w of b.ws)segs.push({b,w,s:seg(b,w)});
 if(live)for(const A_ of segs){const w=A_.w,b=A_.b;
  if(w.type==='shield'||w.type==='bow'||w.cd>0||!b.alive||b.frozen>0)continue;
  if(b.player&&S.pinStun>S.t)continue;   // The Pinball's stun: your blades pass through
  const me=b.player||b.twin,sw=me&&P.sweep>0||b.refl&&echoIs(S,'sweep'),tk=b.team===0?enterHalf(S,halfOf(b)):null;   // Sweep: the player's blade has no shared cooldown; each enemy has its own per blade (w.sw), so one swing hits every enemy it passes
  for(const t of S.balls){if(!t.alive||t.team===b.team||t.pin||(sw&&S.t<((w.sw||(w.sw={}))[t.id]||0)))continue;
   if(dSegPt(A_.s,t.x,t.y)<t.r+w.th){
    if(P.minReach&&b.team===0&&Math.hypot(t.x-b.x,t.y-b.y)-b.r-t.r<P.minReach)continue;   // Distant Star: the blade passes through close enemies
    if(b.team===0&&t.boss&&S.bossDef&&S.bossDef.code.blocks&&S.bossDef.code.blocks(S,t,b,S.bossDef.v)){w.cd=w.cdMax;fx(S,{k:'spark',x:t.x,y:t.y});snd(S,'parry');count(S,'blocked');break}   // The Bulwark's shield
    if(sw)w.sw[t.id]=S.t+w.cdMax;else w.cd=w.cdMax;if(b.team===0)knockBy(S,t,b.x,b.y,me?S.P.kb:w.kb);else if(!w.ghost){knock(S,t,b.x,b.y,w.kb);t.knockT=S.t}if(w.stun)t.stun=t.boss?w.stun*.4:w.stun;
    if(b.team===0)S.bladeAt=Math.hypot(t.x-b.x,t.y-b.y)-b.r-t.r;   // how far from the player's ball the blade met the enemy, in Reach units (Sweet Spot)
    if(b.team===0){S.hitOwner=b.miniYou?'miniyou':b.twin?'twin':null;S.myBall=b.miniYou?b:null;playerHit(S,t,'weapon',me?1:w.share||1,null,me);S.hitOwner=null;S.myBall=null}else{S.esrc='weapon';enemyHit(S,b,t,w.pow*(w.mult||1)*(1+(w.rmult||0)));S.esrc=null;if(b.boss)bossRamp(S,b,w)}
    if(S.done){exitHalf(S,tk);return}if(!sw)break}}exitHalf(S,tk)}
 for(let i=0;i<segs.length;i++){const a=segs[i];if(a.w.pcd>0||!a.b.alive||a.w.ghost)continue;   // ghost weapons (the Clockwork's hands) pass through other weapons
  for(let j=i+1;j<segs.length;j++){const b=segs[j];if(b.b.team===a.b.team||b.w.pcd>0||!b.b.alive||b.w.ghost)continue;
   if(segX(a.s,b.s)){const nop=x=>(x.b.player||x.b.twin)&&P.sweep>0||x.b.refl&&echoIs(S,'sweep');   // Sweep: that blade can't be parried (it keeps turning) but still parries the other
    if(!nop(a))a.w.dir*=-1;if(!nop(b))b.w.dir*=-1;a.w.pcd=b.w.pcd=CB.parryCooldown;if(live&&(a.b.team===0||b.b.team===0))count(S,'parries');
    fx(S,{k:'spark',x:(a.s[2]+b.s[2])/2,y:(a.s[3]+b.s[3])/2});snd(S,'parry');
    if(live){const pw=a.b.team===0?a:b,ew=a.b.team===0?b:a;if(pw.b.player||pw.b.twin)asHalf(S,halfOf(pw.b),()=>fire(S,'onParry',ew.b));if(ew.b.refl&&pw.b.team===0)echoCall(S,ew.b,'parried',pw.b)}
    break}}}
 // projectiles
 if(S.trails&&S.trails.length)trailTick(S);   // Phantom Barrel trails
 for(const p of S.projs){
  if(p.dead)continue;p.life-=dt;if(p.life<=0){p.dead=true;continue}
  if(p.trail)trailDrop(S,p);
  p.x+=p.vx*dt;p.y+=p.vy*dt;if(p.arrow||p.team===1)p.d=(p.d||0)+Math.hypot(p.vx,p.vy)*dt;   // how far an arrow has flown (Sweet Spot)
  let out=false;
  if(p.x<p.r||p.x>AW-p.r){out=true;if(p.bn>0){p.vx=-p.vx;p.x=clamp(p.x,p.r,AW-p.r)}}
  if(p.y<p.r||p.y>AH-p.r){out=true;if(p.bn>0){p.vy=-p.vy;p.y=clamp(p.y,p.r,AH-p.r)}}
  const pc=p.team===0&&P.pierceShots>0;   // Pierce (Skewer, Bodkin Tips): flies through enemies until the first wall
  if(out&&pc){p.dead=true;continue}
  if(pc)for(const q of S.projs)if(!q.dead&&q.team===1&&Math.hypot(q.x-p.x,q.y-p.y)<q.r+p.r+2){q.dead=true;fx(S,{k:'spark',x:q.x,y:q.y});count(S,'pierceShotDown')}
  if(out){if(p.bn>0){p.bn--;p.ang=Math.atan2(p.vy,p.vx);if(p.team===0&&P.projBounce>0)asHalf(S,p.half,()=>bounceEvent(S,p))}else{p.dead=true;continue}}
  if(!p.pierce&&!pc)for(const sg of segs)if(sg.b.alive&&sg.b.team!==p.team&&!sg.w.ghost&&dSegPt(sg.s,p.x,p.y)<p.r+sg.w.th+1){p.dead=true;fx(S,{k:'spark',x:p.x,y:p.y});snd(S,'parry');break}
  if(p.dead)continue;
  for(const t of S.balls){if(!t.alive||t.team===p.team||t.pin)continue;
   if(Math.hypot(t.x-p.x,t.y-p.y)<t.r+p.r){
    if(p.pierce){if(S.t<(p.hitT[t.id]||0))continue;p.hitT[t.id]=S.t+p.rehit;enemyHit(S,p.owner,t,p.pow);if(p.shock)addPlayerShock(S,t,p.shock);   // The Storm's lightning arrow passes through
     fx(S,{k:'ring',x:t.x,y:t.y,r:t.r+10,col:DATA.theme.effects.shock||'#8fe3ff'});if(p.stormRamp&&bossRampOn(S,p.owner)&&BRAMP.bow)p.owner.arr=(p.owner.arr||0)+bossRampX()/BRAMP.bow.hitsPerArrow;if(S.done)return;continue}
    if(p.team===0&&P.minReach&&(p.arrow&&P.minArrow!=null?(p.d||0)<P.minArrow:p.from&&Math.hypot(t.x-p.from.x,t.y-p.from.y)-p.from.r-t.r<P.minReach))continue;   // Distant Star: shots pass through close enemies; Bow arrows until they have flown arrowRange
    if(pc){const h=p.hitT||(p.hitT={});if(h[t.id])continue;h[t.id]=1;count(S,'pierceHits')}else p.dead=true;   // a piercing shot hits each enemy once and keeps going
    if(p.team===0){if(p.kb>0){const sp=Math.hypot(p.vx,p.vy)||1;knockBy(S,t,t.x-p.vx/sp*10,t.y-p.vy/sp*10,p.kb)}asHalf(S,p.half,()=>{S.arrow=p.arrow;S.arrowD=p.d;S.rampBow=p.bow;S.projMY=p.from&&p.from.miniYou;S.myBall=S.projMY?p.from:null;const dealt=playerHit(S,t,'proj',S.P.projPow!=null&&!S.projMY?S.P.projPow:p.f,null,p.main);if(S.blastT>S.t)projBlast(S,p.x,p.y);S.arrow=false;S.projMY=false;S.myBall=null;S.rampBow=null;if(!t.alive&&S.P.domino&&!S.done)dominoArrow(S,p,t,dealt)})}else{S.esrc='proj';S.eprojD=p.d||0;enemyHit(S,p.owner,t,p.pow);S.esrc=null;if(p.pw&&p.owner&&p.owner.boss)bossRamp(S,p.owner,p.pw)}break}}
  if(S.done)return;
 }
 if(S.projs.length&&S.projs.some(p=>p.dead))S.projs=S.projs.filter(p=>!p.dead);
 if(B.some(b=>!b.alive&&b!==pl))S.balls=B.filter(b=>b.alive||b===pl);
 if(live)achWatch(S);
 if(live&&!S.done){let any=false;for(const b of S.balls)if(b.alive&&b.team===1){any=true;break}if(!any){S.done='win';snd(S,'win')}}
}

/* ---------- 6. run and shop ---------- */
/* A run is plain JSON so it can be snapshotted: no functions, no references to fight state. */
function newRun(weapon,seed,mods){
 const RN=RULES.run;
 const run={seed,rs:seed|0,weapon,mods:cleanMods(mods),tier:1,stage:0,gold:RN.startGold,augs:[],slots:RN.startSlots,shelf:0,intCap:RULES.economy.interestCap,tune:Object.fromEntries(TUNE_IDS.map(k=>[k,0])),trophies:[],bosses:[],
  shop:null,enc:null,pending:null,bag:[],active:[],endless:false,grown:0,stats:{fights:0,kills:0,bestHit:0,dmg:0}};
 const pool=BOSS_POOL.slice();for(let i=pool.length-1;i>0;i--){const j=rnd(run)*(i+1)|0;[pool[i],pool[j]]=[pool[j],pool[i]]}
 const need=RN.tiersToWin-1;run.bosses=[];   // a boss with minTier never comes before that tier; the shuffled pool is otherwise used in order
 for(let i=0;i<need;i++){const T=i+1,left=pool.filter(id=>!run.bosses.includes(id)),ok=left.filter(id=>(BOSS[id].minT||1)<=T);run.bosses.push((ok.length?ok:left.length?left:pool)[0])}run.bosses.push(pick(run,FINAL_BOSS));
 planTier(run);rollShop(run);
 return run;
}
function bossFor(run){return run.bosses[run.tier-1]}
/* Builds all three fights of the current tier at once (run.plan), so the shop can preview fights that are still ahead.
   The run then takes run.enc from the plan as it advances, so a preview always shows the fight that will really come. */
function planTier(run){
 const st=run.stage,plan=[];for(let i=0;i<3;i++){run.stage=i;plan.push(genEnc(run))}
 run.stage=st;run.plan=plan;run.planTier=run.tier;run.enc=plan[st];
}
/* The fight at stage i of the current tier, from the plan (or the current fight if there is no plan, as in an old saved run). */
function encAt(run,i){return run.plan&&run.planTier===run.tier&&run.plan[i]?run.plan[i]:run.enc}
/* Builds the enemy list for the current tier and stage by spending a budget on enemy costs. */
function genEnc(run){
 const T=run.tier,st=run.stage,SC=RULES.scaling;
 if(st===2){let id=run.bosses[T-1];if(!id||!BOSS[id]){id=pickBoss(run,T);run.bosses[T-1]=id}
  if(BOSS[id].v.rack)return{boss:id,list:[]};   // The Eight Ball brings its rack instead
  const list=[];let bud=Math.max(0,(T-SC.bossAddsStartTier)*SC.bossAddsBudgetPerTier);const opts=SC.bossAddTypes.filter(k=>ENEMY[k]&&ENEMY[k].min<=T);let guard=0;
  while(bud>=.5&&list.length<SC.bossAddsMax&&opts.length&&guard++<60){const k=pick(run,opts);if(ENEMY[k].cost>bud){if(bud<1&&ENEMY.swarm){list.push('swarm');bud-=.5}continue}list.push(k);bud-=ENEMY[k].cost}
  return{boss:id,list}}
 let bud=(st===0?SC.fight1BudgetBase:SC.fight2BudgetBase)+T*(st===0?SC.fight1BudgetPerTier:SC.fight2BudgetPerTier);
 let all=Object.keys(ENEMY).filter(k=>ENEMY[k].min<=T);if(!all.length)all=Object.keys(ENEMY);
 const feat=[],nf=Math.min(all.length,2+(rnd(run)*2|0));
 while(feat.length<nf){const k=pick(run,all);if(!feat.includes(k))feat.push(k)}
 const cheapest=all.slice().sort((a,b)=>ENEMY[a].cost-ENEMY[b].cost)[0];
 const list=[];let guard=0;
 while(bud>=.5&&list.length<SC.maxEnemiesPerFight&&guard++<80){const k=pick(run,feat),d=ENEMY[k];
  if(d.cost>bud){if(guard>40){if(bud>=1&&ENEMY.grunt){list.push('grunt');bud-=1}else if(ENEMY.swarm){list.push('swarm');bud-=.5}else break}continue}
  if(d.pack){const n=Math.min(2+(rnd(run)*3|0),Math.floor(bud/d.cost),SC.maxEnemiesPerFight-list.length);for(let i=0;i<n;i++)list.push(k);bud-=n*d.cost}else{list.push(k);bud-=d.cost}}
 if(!list.length)list.push(cheapest);
 const enc={list};const EL=ELITE;if(T>=EL.fromTier&&list.length&&rnd(run)*100<EL.chancePercent){const c=list.map((k,i)=>i).filter(i=>list[i]!=='swarm');if(c.length)enc.elite={i:pick(run,c),mod:pick(run,ELITE_MODS)}}
 return enc;
}
function augCost(run,id){if(run.shop&&run.shop.free)return 0;return Math.max(1,COST[AUG[id].rar]-(has(run,'coupon')?TROPHY.coupon.v.discount:0)-(has(run,'couponL')?TROPHY.couponL.v.discount:0))}   // shop.free: a Free Shop Ticket was used on this shop
function sellValue(run,id){const c=COST[AUG[id].rar];return has(run,'recycle')?c:Math.floor(c*RULES.economy.sellPercent/100)}
function itemCost(run,id){const d=ITEM[id];return run.shop&&run.shop.free?0:Math.round(d.cost*Math.pow(d.costGrowth,(run.itemBuys&&run.itemBuys[id])||0))}   // costGrowth (Bolt Cutter): each one bought this run multiplies the next one's price
function bagSize(run){return CONS.bagSize+((run&&run.bagX)||0)}   // the Big Satchel adds slots
function tuneCost(run,k){if(run.shop&&run.shop.free)return 0;if(TUNE[k].costGrowth)return Math.round((TUNE[k].cost||RULES.economy.tuneUpBaseCost)*Math.pow(TUNE[k].costGrowth,run.tune[k]||0));return(TUNE[k].cost!=null?TUNE[k].cost:RULES.economy.tuneUpBaseCost)+(TUNE[k].costStep!=null?TUNE[k].costStep:RULES.economy.tuneUpCostStep)*(run.tune[k]||0)}   // cap tune-ups can set their own starting "cost"
/* needs "blade" (augments and tune-ups in the data): only offered to weapons with a blade or bow, not Bare Fists, where Spin, Reach and Knockback do nothing.
   12-12 (David: weapon variants are their own augments): "melee" blade weapons only (not Bow, not Fists), "bow" Bow only, "fists" Bare Fists only, "notFists", "notBow". */
const fits=(run,d)=>!(d&&((d.needs==='blade'&&WEAPONS[run.weapon].fist)||(d.needs==='bow'&&WEAPONS[run.weapon].type!=='bow')||(d.needs==='fists'&&!WEAPONS[run.weapon].fist)||(d.needs==='notFists'&&WEAPONS[run.weapon].fist)||(d.needs==='notBow'&&WEAPONS[run.weapon].type==='bow')||(d.needs==='melee'&&(WEAPONS[run.weapon].fist||WEAPONS[run.weapon].type==='bow'))||(d.needs==='ranged'&&!(WEAPONS[run.weapon].type==='bow'||run.augs.some(x=>x.id==='sidearm'||x.id==='multi')))));   // ranged: Bow, or Sidearm or Multishot owned
/* The chance weight of each rarity for one shop augment offer at this tier (Rare Taste: the third rarity, Rare, and every rarity above it). */
function shopWeights(run){const w=DATA.rarities.map(r=>r.shopWeight+r.shopWeightPerTier*run.tier);if(has(run,'taste'))for(let i=2;i<w.length;i++)w[i]*=TROPHY.taste.v.mult;if(has(run,'tasteL'))for(let i=2;i<w.length;i++)w[i]*=TROPHY.tasteL.v.mult;return w}
/* The shop odds shown beside the Augments title: the chance (0 to 1) that one offer is each rarity, for the rarities the shop can roll. */
function shopOdds(run){const w=shopWeights(run);let tot=0;for(const x of w)tot+=Math.max(0,x);return w.map((x,i)=>({i,p:tot>0?Math.max(0,x)/tot:0})).filter(o=>o.p>0&&!DATA.rarities[o.i].void)}
/* ---------- Common Quest (12-12, David) ----------
   A Common quest augment (cquest). Reach tier 8 (rules.run.tiersToWin) without ever fighting with a socketed augment that isn't Common (Void
   augments have no socket, so they don't count): as soon as tier 8 starts, if you own the card (socket or bag), every Common you own becomes its
   Mythic ("mythic" in the data). Commons the shop offers after that come as Mythics, even if the card is sold. A fight with a non-Common socketed
   fails it for the run (run.cqFail); the card stays and sells like any Common. run.mythFx: what changed, for the shake and sparkle in ui.js. */
function cqOpen(run){return!run.cqFail&&!run.endless&&run.tier<RULES.run.tiersToWin&&!(run.questsDone&&run.questsDone.cquest)}
function cqCheck(run){if(run&&run.augs&&cqOpen(run)&&run.augs.some(a=>!cqOk(a.id)))run.cqFail=1}
const cqDone=run=>!!(run&&run.questsDone&&run.questsDone.cquest);
function cqMap(run,id){const a=AUG[id],m=a&&(a.mythic||(a.mythicPick&&run&&run.toxin&&a.mythicPick.includes(run.toxin)?run.toxin:null));return cqDone(run)&&m&&AUG[m]&&fits(run,DATA.augments[m])?m:id}
/* A Common with "mythicPick" (Venom Gland, David 12-12) lets you choose its Mythic: once the quest is done and you own it, the toxin screen opens
   (run.toxinPick {from, offers}); the choice (run.toxin) turns it, and any copy the shop offers later, into that Mythic. */
const cqOwned=(run,id)=>run.augs.some(a=>a.id===id)||(run.bag||[]).some(b=>b.aug===id);
function cqPickDue(run){if(!run||!cqDone(run)||run.toxinPick||run.market)return null;for(const id in AUG){const a=AUG[id];if(a.mythicPick&&!(run.toxin&&a.mythicPick.includes(run.toxin))&&cqOwned(run,id))return id}return null}
function openToxin(run){const id=cqPickDue(run);if(!id)return false;const offers=AUG[id].mythicPick.filter(k=>AUG[k]&&fits(run,DATA.augments[k]));if(!offers.length)return false;run.toxinPick={from:id,offers};return true}
function pickToxin(run,id){const t=run.toxinPick;if(!t||!t.offers.includes(id))return false;run.toxin=id;run.toxinPick=null;const fx={socks:[],bag:[]};
 run.augs.forEach((a,i)=>{if(a.id===t.from){fx.socks.push({i,from:a.id,to:id});a.id=id;a.f={}}});
 (run.bag||[]).forEach((b,i)=>{if(b.aug===t.from){fx.bag.push({i,from:b.aug,to:id});b.aug=id;if(b.keep){b.keep.id=id;b.keep.f={}}}});
 if(run.shop)for(const o of run.shop.offers||[])if(!o.sold)o.id=cqMap(run,o.id);
 run.mythFx=fx;return true}
function cqComplete(run){if(!AUG.cquest||run.cqFail||run.endless||cqDone(run))return false;
 const bag=run.bag||[];if(!run.augs.some(a=>a.id==='cquest')&&!bag.some(b=>b.aug==='cquest'))return false;
 (run.questsDone||(run.questsDone={})).cquest=1;const fx={socks:[],bag:[]};
 run.augs.forEach((a,i)=>{const m=cqMap(run,a.id);if(m!==a.id){fx.socks.push({i,from:a.id,to:m});a.id=m;a.f={}}});
 bag.forEach((b,i)=>{if(!b.aug)return;const m=cqMap(run,b.aug);if(m!==b.aug){fx.bag.push({i,from:b.aug,to:m});b.aug=m;if(b.keep){b.keep.id=m;b.keep.f={}}}});
 if(run.shop)for(const o of run.shop.offers||[])if(!o.sold)o.id=cqMap(run,o.id);   // a locked shop's Commons too
 run.mythFx=fx;return true}
function rollShop(run,keepReroll){
 const n=RULES.run.shopAugments+run.shelf,owned=new Set(run.augs.map(a=>a.id).concat((run.bag||[]).filter(x=>x.aug).map(x=>x.aug))),offers=[],ids=Object.keys(AUG).filter(k=>fits(run,DATA.augments[k])&&!isVoid(k)&&!isMythic(k)&&!(run.questsDone&&run.questsDone[k])&&!(k==='cquest'&&!cqOpen(run)));   // a finished quest is not offered again; Mythics only come from the Common Quest
 for(const id of[...owned])if(AUG[id]&&AUG[id].mythicOf)owned.add(AUG[id].mythicOf);   // owning a Mythic counts as owning its Common
 const w=shopWeights(run);
 let tot=0;for(const x of w)tot+=x;
 const first=run.tier===1&&run.stage===0&&!run.endless,afford=c=>!first||c<=run.gold;   // the first shop only offers what you can afford
 for(let i=0;i<n;i++){let x=rnd(run)*tot,r=0;while(r<w.length-1&&x>=w[r]){x-=w[r];r++}
  const free=k=>!owned.has(k)&&!offers.some(o=>o.id===k)&&afford(augCost(run,k));
  let c=ids.filter(k=>AUG[k].rar===r&&free(k));
  if(!c.length)c=ids.filter(free);
  if(!c.length)c=ids.filter(k=>!owned.has(k)&&!offers.some(o=>o.id===k));
  if(c.length){const o={id:cqMap(run,pick(run,c)),sold:false};if(modOn(run,'cursed')&&rnd(run)*100<MODS.cursed.v.chancePercent){const k=rollCurse(run);if(k)o.curse=k}offers.push(o)}}   // Cursed Stock
 if(modOn(run,'sealed')&&offers.length){const ix=offers.map((o,i)=>i);for(let k=0;k<Math.min(MODS.sealed.v.count||1,ix.length);k++){const j=ix.splice(rnd(run)*ix.length|0,1)[0];offers[j].sealed=1}}   // Sealed Shop: face down until bought
 const tk=Object.keys(TUNE).filter(k=>TUNE[k].weight>0&&fits(run,DATA.tuneUps[k])&&!(TUNE[k].cap&&uncapped(run,TUNE[k].cap))&&!(TUNE[k].cap==='armor'&&capRaise(run,'armor')>=95-baseCap('armor'))&&!(k==='slot'&&slotCapped(run))&&!(k==='cd'&&!hasCooldownAug(run))&&afford(tuneCost(run,k))),tunes=[],nt=Math.min(tk.length,RULES.run.shopTuneUps);
 while(tunes.length<nt){const left=tk.filter(k=>!tunes.some(t=>t.k===k));let tw=0;for(const k of left)tw+=TUNE[k].weight;let x=rnd(run)*tw,k=left[0];for(const q of left){x-=TUNE[q].weight;if(x<0){k=q;break}}tunes.push({k,sold:false})}   // weighted: Hatchling is rarer
 const base=rerollBase(run);
 const ik=Object.keys(ITEM).filter(k=>ITEM[k].weight>0&&fits(run,DATA.consumables[k])&&afford(ITEM[k].cost)),items=[];   // weight 0: never in the shop (the Free Shop Ticket)
 for(let i=0;i<Math.min(CONS.shopItems,ik.length);i++){const left=ik.filter(k=>!items.some(x=>x.id===k)&&!(k==='crystal'&&!voidPool(run).length));if(!left.length)break;let tw=0;for(const k of left)tw+=ITEM[k].weight;let x=rnd(run)*tw,k=left[0];for(const q of left){x-=ITEM[q].weight;if(x<0){k=q;break}}items.push({id:k,sold:false})}   // weighted (items' "weight", default 1)
 run.shop={offers,tunes,items,reroll:keepReroll?run.shop.reroll+RULES.economy.rerollCostStep:modOn(run,'leash')&&run.shop?run.shop.reroll:base};   // Short Leash: a new shop keeps the reroll price
}
/* Shop lock: a locked shop comes back after the next fight instead of a new one (sold slots stay sold). A shop that came back (kept) can't be
   locked again; the next new shop can. Rerolling makes a new shop, so it drops the lock. */
function rerollBase(run){return has(run,'couponL')?TROPHY.couponL.v.rerollBase:has(run,'coupon')?TROPHY.coupon.v.rerollBase:RULES.economy.rerollBaseCost}
function toggleLock(run){const sh=run.shop;if(!sh||sh.kept)return false;sh.locked=!sh.locked;return true}
function buyOffer(run,i){const o=run.shop.offers[i];if(!o||o.sold||run.augs.length>=run.slots)return false;const c=augCost(run,o.id);if(run.gold<c)return false;run.gold-=c;o.sold=true;   // cap Legendaries: the cap is gone for the rest of the run
 run.augs.push(newAug(o));noteSealed(run,o);return true}
function buyTune(run,i){const t=run.shop.tunes[i];if(!t||t.sold)return false;const c=tuneCost(run,t.k);if(run.gold<c)return false;run.gold-=c;t.sold=true;run.tune[t.k]=(run.tune[t.k]||0)+1;if(t.k==='slot')run.slots+=TUNE.slot.amount;return true}
/* The socket cap (rules.run.maxSlots). Endless mode has none (David 12-11). */
function slotCapped(run){return!run.endless&&run.slots>=RULES.run.maxSlots}
function reroll(run){const c=run.shop.reroll;if(run.gold<c)return false;run.gold-=c;rollShop(run,true);modStat(run,'rerolls');return true}
function sellAug(run,i){const a=run.augs[i];if(!a)return false;if(a.sealedNew)modStat(run,'sealedSold');   // a sealed buy sold before any fight (secret achievement)
 run.gold+=sellValue(run,a.id);run.augs.splice(i,1);return true}
/* Moves the augment at socket i so it ends up at socket j (drag and drop). */
function moveAugTo(run,i,j){const n=run.augs.length;if(i===j||i<0||j<0||i>=n||j>=n)return false;const a=run.augs.splice(i,1)[0];run.augs.splice(j,0,a);return true}
function moveAug(run,i,d){const j=i+d;if(j<0||j>=run.augs.length)return false;const t=run.augs[i];run.augs[i]=run.augs[j];run.augs[j]=t;return true}
/* Pays out after a won fight. Returns the lines shown on the payout sheet. Call before advance(). */
/* Vampiric Contract: an enemy your Bleed killed is executed and stores storePercent% of its Max HP (kept on S until the fight is won). */
/* Vampiric Contract stored health (12-06, David): your ball starts each fight with the store as extra health (b.blood) in front of your normal HP:
   damage takes it first (bloodSync compares hp with the last synced hp, p._bh, so every damage path counts), p.maxhp counts it, heals can't refill it,
   and what damage takes is gone for the fight. The store itself is only changed by executions and the toll. The store never holds more than tollMax (the fully scaled toll). */
function contractCap(v){return v.tollMax>0?v.tollMax:Infinity}
function contractToll(v,a){const t=v.toll+v.tollStep*(a.tiers||0);return v.tollMax>0?Math.min(t,v.tollMax):t}
function bloodSync(p){if(p.blood>0&&p._bh!=null&&p.hp<p._bh){const t=Math.min(p.blood,p._bh-p.hp);p.blood-=t;p.maxhp-=t}p._bh=p.hp}
function contractExec(S,e,v){const a=srcState(S.run,'void:vcontract'),room=Math.max(0,contractCap(v)-(a.store||0)-(S.cStore||0)),g=Math.min(room,Math.max(1,Math.round(e.maxhp*v.storePercent/100)));S.cStore=(S.cStore||0)+g;count(S,'executions');
 {const p=S.player;if(g>0&&p&&p.alive){bloodSync(p);p.blood=(p.blood||0)+g;p.maxhp+=g;p.hp+=g;p._bh=p.hp}}   // stored health joins your bar at once
 fx(S,{k:'exec',x:e.x,y:e.y,g});fx(S,{k:'burst',x:e.x,y:e.y,col:DATA.theme.damageText.bleed||'#d0283e',n:18})}
/* After a won fight: the store takes this fight's executions; after a boss the toll is paid (toll + tollStep per toll already paid), from the
   store first, the rest off your Max HP for good. Returns what to show on the payout sheet, or null. */
function contractPay(run,S){if(!(run.void||[]).includes('vcontract')||!AUG.vcontract)return null;const v=AUG.vcontract.v,a=srcState(run,'void:vcontract');
 const g=S.cStore||0;a.store=Math.min(contractCap(v),(a.store||0)+g);const o={gained:g,execs:(S.count&&S.count.executions)||0,store:a.store};if(run.stage!==2)return g||o.execs?o:null;
 const toll=contractToll(v,a),empty=!(a.store>=1),from=Math.min(a.store,toll),lost=empty?toll*(v.emptyMult||2):toll-from;a.tiers=(a.tiers||0)+1;a.store-=from;a.lost=(a.lost||0)+lost;   // nothing stored: the toll takes ×emptyMult
 return Object.assign(o,{toll,from,lost,empty,store:a.store})}
function payout(run,S){
 const st=run.stage,E=RULES.economy,TX=DATA.text,lines=[[st===2?TX.payBossBeaten:TX.payFightWon,[E.payoutFight1,E.payoutFight2,E.payoutBoss][st]]];
 const f=S.player.hp/S.player.maxhp*100;if(f>=E.hpBonusHighAtPercent)lines.push([tpl(TX.payHpHigh,{percent:E.hpBonusHighAtPercent}),E.hpBonusHighGold]);else if(f>=E.hpBonusLowAtPercent)lines.push([tpl(TX.payHpLow,{percent:E.hpBonusLowAtPercent}),E.hpBonusLowGold]);
 if(S.gold-(S.myGold||0))lines.push([TX.payJackpot,S.gold-(S.myGold||0)]);if(S.myGold)lines.push([tpl(TX.payMiniYou||'{name} (Mini-You ×{n})',{name:TX.payJackpot,n:new Set([...S.balls].filter(b=>b.jg&&b.jg.size)).size}),S.myGold]);   // Mini-Yous' own Jackpot gold on its own line
 if(run.enc&&run.enc.elite)lines.push([TX.payElite||'Elite defeated',ELITE.gold]);
 fire(S,'onWin',lines);
 const int=Math.min(run.intCap,Math.floor(run.gold/E.interestPerGold));if(int)lines.push([tpl(TX.payInterest,{gold:run.gold}),int]);if(S.ach)S.ach.interest=int;
 let total=0;for(const l of lines)total+=l[1];run.gold+=total;
 const s=run.stats;s.fights++;s.kills+=S.kills;s.dmg+=S.dmg;if(S.bestHit>s.bestHit)s.bestHit=S.bestHit;
 const rc=run.count||(run.count={});for(const k in S.count)rc[k]=(rc[k]||0)+S.count[k];   // run-long counters
 let crack=null;run.lastCrack=null;if(modOn(run,'fragile')&&S.minHpF*100<MODS.fragile.v.belowPercent){crack=crackSocket(run);if(crack!=null){run.lastCrack=crack;modStat(run,'cracks')}}   // Fragile Sockets
 if(S.minHpF<(run.minHpRun==null?1:run.minHpRun))run.minHpRun=S.minHpF;
 return{lines,total,crack,contract:contractPay(run,S)};
}
/* Moves the run to the next fight. After a boss it also queues three trophies to pick from. */
/* Endless mode starts (after the final boss): +endlessSlots sockets, past the socket cap. */
function startEndless(run){if(run.endless)return false;run.endless=true;run.slots+=RULES.run.endlessSlots==null?1:RULES.run.endlessSlots;return true}
function advance(run){
 run.active=[];
 if(run.stage===2){
  const have=new Set(run.trophies),L=!!run.endless,opts=Object.keys(TROPHY).filter(k=>TROPHY[k].legendary===L&&(k==='socket'?!slotCapped(run):TROPHY[k].many||!have.has(k))),p=[];   // after an endless boss: legendary trophies only
  while(p.length<3&&opts.length){let tw=0;for(const q of opts)tw+=TROPHY[q].weight;let x=rnd(run)*tw,i=0;for(;i<opts.length-1;i++){x-=TROPHY[opts[i]].weight;if(x<0)break}p.push(opts.splice(i,1)[0])}   // weighted: Spare Socket shows up a little more often
  run.pending=p.length?p:null;run.pendingL=L&&!!p.length;{const g=bossHpFor(run.tier);run.bossHp=bossHp(run)+g;run.lastBossHp=g}run.tier++;run.stage=0;run.grown=(run.grown||0)+1;if(!run.bosses[run.tier-1])run.bosses[run.tier-1]=pickBoss(run,run.tier);
  if(run.tier===RULES.run.tiersToWin&&!run.endless)cqComplete(run);   // Common Quest: done as soon as tier 8 starts
 }else run.stage++;
 if(run.plan&&run.planTier===run.tier)run.enc=run.plan[run.stage];else planTier(run);
 if(run.shop&&run.shop.locked){run.shop.locked=false;run.shop.kept=true;if(!modOn(run,'leash'))run.shop.reroll=rerollBase(run)}else rollShop(run);   // a locked shop comes back once
}
function pickTrophy(run,id){
 if(!run.pending||!run.pending.includes(id))return false;
 run.trophies.push(id);run.pending=null;run.pendingL=false;const tv=TROPHY[id]&&TROPHY[id].v||{};
 if(id==='socketL')run.slots+=tv.slots;if(id==='chest')run.gold+=tv.gold;if(id==='satchel')run.bagX=(run.bagX||0)+tv.slots;
 if(id==='ticket'){run.bag=run.bag||[];for(let k=0;k<(tv.count||1);k++)run.bag.push({id:'ticket',use:false})}   // goes in the bag even if it is full
 if(id==='bankerL')run.intCap=Math.max(run.intCap,tv.cap);if(id==='couponL')run.shop.reroll=Math.min(run.shop.reroll,tv.rerollBase);
 if(id==='shelfL'){run.shelf+=tv.count-1;id='shelf'}
 if(id==='socket')run.slots++;if(id==='shelf'){run.shelf++;if(run.shop.locked||run.shop.kept){const keep=run.shop;rollShop(run);const extra=run.shop.offers.find(o=>!keep.offers.some(x=>x.id===o.id));run.shop=keep;if(extra)keep.offers.push(extra)}else{const r=run.shop.reroll;rollShop(run);run.shop.reroll=r}}   // a locked or kept shop just gains the extra slot
 if(id==='banker')run.intCap=TROPHY.banker.v.cap;if(id==='coupon')run.shop.reroll=Math.min(run.shop.reroll,TROPHY.coupon.v.rerollBase);
 return true;
}

/* ---------- 7. difficulty modifiers (data: modifiers) ----------
   Picked before a run (run.mods = {id:1}); each has points, and the sum puts the run in a difficulty tier (modifiers.tiers: name, min points, ball colour).
   sealed  one shop augment is face down (offer.sealed) until bought
   leash   reroll prices never reset: a new shop keeps the last reroll price
   cursed  shop augments may carry a curse (offer.curse -> the socketed augment's a.curse), a stat drawback while it works
   fragile a won fight that dropped below belowPercent HP cracks a random socket (run.cracks: socket indexes); an augment there does nothing until repaired */
const MODS=(DATA.modifiers&&DATA.modifiers.list)||{},MOD_IDS=Object.keys(MODS).filter(k=>k[0]!=='_'),CURSES=(DATA.modifiers&&DATA.modifiers.curses)||{},DIFF=(DATA.modifiers&&DATA.modifiers.tiers)||[{name:'Standard',min:0}];
function cleanMods(m){const o={};for(const id of MOD_IDS)if(m&&m[id])o[id]=1;return o}
function modOn(run,id){return!!(run&&run.mods&&run.mods[id]&&MODS[id])}
function modPoints(mods){let p=0;for(const id of MOD_IDS)if(mods&&mods[id])p+=MODS[id].points||0;return p}
function diffIndex(mods){const p=modPoints(mods);let k=0;DIFF.forEach((t,i)=>{if(p>=t.min)k=i});return k}
function diffOf(mods){return DIFF[diffIndex(mods)]}
function ballCol(run){const t=run&&run.mods?diffOf(run.mods):null;return t&&t.ball||DATA.theme.balls.player}
function modStat(run,k,n){const m=run.modStats||(run.modStats={});m[k]=(m[k]||0)+(n==null?1:n)}
function noteSealed(run,o){if(!o.sealed)return;modStat(run,'sealedBought');if(AUG[o.id]&&RAR[AUG[o.id].rar]==='Legendary')modStat(run,'sealedLegendary')}
function newAug(o){const a={id:o.id,n:0,f:{}};if(o.curse)a.curse=o.curse;if(o.sealed)a.sealedNew=1;return a}   // sealedNew: bought sealed, not in a fight yet
const curseFits=(run,k)=>{const c=CURSES[k];if(!c||k[0]==='_')return false;const W=WEAPONS[run.weapon];return!(c.needs==='blade'&&(W.fist||W.type==='bow'))&&!(c.needs==='notFist'&&W.fist)};
function rollCurse(run){const ks=Object.keys(CURSES).filter(k=>curseFits(run,k));return ks.length?pick(run,ks):null}
function applyCurse(a,S,P){const c=CURSES[a.curse];if(!c||typeof P[c.stat]!=='number')return;if(c.mode==='inc')inc(P,c.stat,c.value);else P[c.stat]+=c.value}
function curseText(k){const c=CURSES[k];return c?c.text:''}
function lowHp(S,p){if(p.maxhp>0){const f=Math.max(0,p.hp)/p.maxhp;if(f<S.minHpF)S.minHpF=f}}
function isCracked(run,i){return!!(run&&run.cracks&&run.cracks.includes(i))}
function repairCost(run){const v=(MODS.fragile||{}).v||{};return run.shop&&run.shop.free?0:(v.repairBase||0)+(v.repairPerTier||0)*run.tier}
function repairSocket(run,i){if(!isCracked(run,i))return false;const c=repairCost(run);if(run.gold<c)return false;run.gold-=c;run.cracks=run.cracks.filter(x=>x!==i);modStat(run,'repairs');return true}
function crackSocket(run){const ok=[];for(let i=0;i<run.slots;i++)if(!isCracked(run,i))ok.push(i);if(!ok.length)return null;const i=pick(run,ok);(run.cracks||(run.cracks=[])).push(i);return i}

const CORE={cqOk,cqOpen,cqCheck,cqDone,cqMap,cqComplete,cqPickDue,openToxin,pickToxin,isMythic,MYTH_RAR,rarRank,FINAL_BOSS,cdV,cdScale,coolFrom,hasCooldownAug,slotCapped,ENDLESS_POOL,pickBoss,MODS,MOD_IDS,CURSES,DIFF,cleanMods,modOn,modPoints,diffIndex,diffOf,ballCol,curseText,isCracked,repairCost,repairSocket,crackSocket,crackedAug,WCUR,curWeapon,nameFor,descFor,augV,canCut,cutOk,useCutter,bossHp,bossHpFor,velExtra,ironExtra,startEndless,bagAug,unbagAug,canBag,bagOwned,useTicket,bagSize,itemCost,nHas,toggleLock,rerollBase,statView,shopState,openMarket,pickVoid,voidPool,isVoid,VOID_RAR,rampWith,statusesApplied,LTN,capOf,baseCap,CAP_KEYS,shownMult,shopMult,ITEM,CONS,buyItem,toggleItem,sellItem,ENEMY_CODE,ELITE,isOff,setOff,DATA,RULES,AW,AH,TAU,WEAPONS,ENEMY,BOSS,AUG,TUNE,TROPHY,RAR,COST,CORE_PROBLEMS,tpl,rnd,newRun,newFight,step,calcPlayer,genEnc,planTier,encAt,endlessScale,short,addSourceKind,addChill,freeze,srcState,sourceLists,fire,inc,more,hasTag,count,rollShop,buyOffer,buyTune,reroll,sellAug,moveAug,moveAugTo,payout,advance,pickTrophy,augCost,sellValue,tuneCost,bossFor,seg,enemies,minis};
if(typeof module!=='undefined')module.exports=CORE;
