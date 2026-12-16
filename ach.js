/* Rebound achievements. Loaded after core.js and before ui.js.
   The list lives in game-data.json (achievements.list). Each one has a check:
     stat     a lifetime stat in the save (PROF.stats), by path: 'runsWon', 'weapons.bow.wins', 'bosses.eight'
     best     the best value ever reached of a live measurement (MEASURE below), kept in PROF.ach.best
     collect  ids gathered across all runs (COLLECT below), compared with a list from the current data (POOL below), optional filter
     flag     a one-off moment, decided by the code in FLAGS below, kept in PROF.ach.flags
   Saved: PROF.unlocks {id: time first earned}, PROF.ach.best {measure: number}, PROF.ach.flags {flag: time}, PROF.seen (ids met).
   Nothing saved says "done": done is worked out from the saved progress and the current data every time. So an update that adds
   an augment, boss, weapon or Void augment puts the matching "all" achievement back in progress (its first-earned date is kept),
   an update that changes a number moves the bar, and a removed achievement simply stops showing (its save entries stay put).
   Admin runs never count.
   ui.js runs in its own scope, so it calls makeAchievements() once with what this file needs from it, and gets back the hooks. */

function makeAchievements(U){
const {G,TX,$,esc,fmt,play,renderCtl,closeSettings,saveProfile,seenAdd}=U;
const ACH_DEF=(()=>{const L=(DATA.achievements&&DATA.achievements.list)||{},out=[];
 for(const id in L){if(id[0]==='_')continue;const d=L[id];if(!d||!d.check)continue;out.push(Object.assign({id},d))}return out})();
const ACH_GROUPS=(DATA.achievements&&DATA.achievements.groups)||{};

/* Lists from the current data that "collect" achievements compare with. */
const POOL={
 augments:()=>Object.keys(AUG).filter(id=>!isVoid(id)),
 void:()=>Object.keys(AUG).filter(isVoid),
 allAugments:()=>Object.keys(AUG),
 bosses:()=>Object.keys(BOSS),
 weapons:()=>Object.keys(WEAPONS),
 trophies:()=>Object.keys(TROPHY),
 items:()=>Object.keys(ITEM),
};
/* What a filter can ask: {rarity:'Legendary'}, {legendary:true} (trophies), {id:'ticket'}. */
function achFilter(id,f){
 if(!f)return true;
 if(f.id!=null&&id!==f.id)return false;
 if(f.rarity!=null){const a=AUG[id];if(!a||RAR[a.rar]!==f.rarity)return false}
 if(f.legendary!=null){const t=TROPHY[id];if(!t||!!t.legendary!==!!f.legendary)return false}
 return true;
}
/* The ids a player has gathered, across all runs. */
const COLLECT={
 augs:()=>U.prof().seen.augs, void:()=>U.prof().seen.void, 'augs+void':()=>U.prof().seen.augs.concat(U.prof().seen.void),
 trophies:()=>U.prof().seen.trophies, items:()=>U.prof().seen.items, wonWith:()=>U.prof().seen.wonWith||[],
 bosses:()=>Object.keys(U.prof().stats.bosses).filter(k=>U.prof().stats.bosses[k]>0),
 winsHard:()=>U.prof().seen.winsHard||[], winsExtreme:()=>U.prof().seen.winsExtreme||[], winsInsane:()=>U.prof().seen.winsInsane||[],   // weapons that won a run at that difficulty or higher
 weaponWins:()=>Object.keys(U.prof().stats.weapons).filter(k=>(U.prof().stats.weapons[k].wins||0)>0),
};

/* Live measurements: what the current fight or run is at right now. "best" achievements keep the highest value ever seen. */
const achRack=run=>run.augs.some(a=>a.id==='rack');
const MEASURE={
 tierReached:(run)=>run.tier,
 goldHeld:(run)=>run.gold,
 rerollsInShop:(run)=>achRun(run).rerolls,
 endlessBossesInRun:(run)=>achRun(run).endlessBosses,
 poisonOnOne:(run,S)=>S&&S.ach?Math.floor(S.ach.poison):0,
 burnOnOne:(run,S)=>S&&S.ach?Math.floor(S.ach.burn):0,
 frozenAtOnce:(run,S)=>S&&S.ach?S.ach.frozen:0,
 shockOneHit:(run,S)=>S&&S.ach?S.ach.shock:0,
 minisAtOnce:(run,S)=>S&&S.ach?S.ach.minis:0,
 dominoKills:(run,S)=>S&&S.ach?S.ach.domino:0,
 weaponsAtOnce:(run,S)=>S&&S.ach?S.ach.blades||0:0,
 fistArmor:(run,S)=>S&&S.P&&S.P.W.fist?Math.floor(S.ramp.armor+1e-6):0,
 capOverPercent:(run,S)=>S&&S.ach?Math.floor(S.ach.capOver*100+1e-6):0,
 bowlingCollisions:(run,S)=>S&&S.count&&achRack(run)?S.count.collisions||0:0,
 bouncesInFight:(run,S)=>S&&S.count?S.count.bounces||0:0,
};

/* Per-run achievement state, kept on the run so it survives the autosave. */
function achRun(run){return run.ach||(run.ach={rerolls:0,endlessBosses:0,sweep:0,bought:false,glass:true,armor0:true,common:true})}

/* One-off moments. Each takes the event and its achievement's values, returns true when it happened. */
const isLeg=id=>!!AUG[id]&&RAR[AUG[id].rar]==='Legendary';
const FLAGS={
 // fight won: e = {run, S, enc, won:true, boss, finalWin, hpPct}
 closeCall:(e,v)=>e.won&&e.hpPct<v.percent,
 cleanSweep:(e,v)=>e.won&&e.sweep>=3,
 untouchable:(e)=>e.won&&e.boss&&!e.S.ach.hurt,
 mirrorMatch:(e)=>e.won&&e.boss==='reflect'&&RAR[e.S.ach.reflRar]==='Legendary',
 emptySockets:(e)=>e.won&&e.boss==='nullb'&&e.run.augs.length>=e.run.slots&&!(e.run.active||[]).length,
 iaido:(e,v)=>e.won&&e.boss==='samurai'&&(e.S.count.slashHitsYou||0)<=v.times,   // 12-01: The Samurai can't be staggered any more
 pickpocket:(e,v)=>e.won&&e.boss==='thief'&&(e.S.count.stolen||0)>=v.weapons,
 noMerge:(e)=>e.won&&e.boss==='hydra'&&!(e.S.count.merges||0),
 unmagnetic:(e)=>e.won&&e.boss==='magnet'&&!e.S.talisman&&!(e.S.count.magnetLaunches||0),
 thaw:(e)=>e.won&&e.boss==='glacier'&&!e.S.talisman&&!(e.S.count.frozenTaken||0)&&!e.S.ach.iceFrozen,
 pestControl:(e)=>e.won&&e.boss==='queen'&&!(e.S.count.grown||0),
 coolHead:(e,v)=>e.won&&e.boss==='furnace'&&e.S.ach.furnaceHp*100<v.percent,
 orderCourt:(e)=>e.won&&e.boss==='gavel'&&!e.S.ach.gavelSlams,
 clockStopper:(e,v)=>e.won&&e.boss==='clockwork'&&(e.S.count.clockSpins||0)<=v.spins,
 runTable:(e)=>e.won&&e.boss==='eight'&&!(e.S.count.stalled||0),
 beatBowling:(e)=>e.won&&e.boss==='bowling',   // 12-12: final bosses, in the Bosses group (were secret)
 beatPinball:(e)=>e.won&&e.boss==='pinballboss',
 twoOfMe:(e)=>e.won&&e.S.balls.some(b=>b.twin&&b.alive)&&e.S.player.alive,
 jackpot:(e)=>e.won&&e.run.augs.some(a=>a.id==='jackpot'&&AUG.jackpot&&(a.f.g||0)>=AUG.jackpot.v.max),
 maxInterest:(e)=>e.won&&e.S.ach.interest>0&&e.S.ach.interest>=e.run.intCap,
 scratch:(e)=>e.enc&&e.enc.boss==='eight'&&(e.S.count.stalled||0)>0,
 // run won (the final boss): same event with finalWin
 glassAct:(e)=>e.finalWin&&achRun(e.run).glass,
 paperBall:(e)=>e.finalWin&&achRun(e.run).armor0,
 commoner:(e)=>e.finalWin&&achRun(e.run).common,
 cursedRiches:(e)=>e.finalWin&&(e.run.void||[]).includes('vgold'),
 minimalist:(e,v)=>e.finalWin&&e.run.augs.length<=v.augs,
 // difficulty modifiers (run.mods, core.js section 7): win a run on a tier or with a modifier on
 winHard:(e)=>e.finalWin&&diffIndex(e.run.mods)>=1,
 winExtreme:(e)=>e.finalWin&&diffIndex(e.run.mods)>=2,
 winInsane:(e)=>e.finalWin&&diffIndex(e.run.mods)>=3,
 winSealed:(e)=>e.finalWin&&modOn(e.run,'sealed'),
 winLeash:(e)=>e.finalWin&&modOn(e.run,'leash'),
 winCursed:(e)=>e.finalWin&&modOn(e.run,'cursed'),
 winFragile:(e)=>e.finalWin&&modOn(e.run,'fragile'),
 frugal:(e,v)=>e.finalWin&&modOn(e.run,'leash')&&((e.run.modStats||{}).rerolls||0)<=v.rerolls,
 cursedCrew:(e,v)=>e.finalWin&&e.run.augs.filter(a=>a.curse).length>=v.count,
 noCracks:(e)=>e.finalWin&&modOn(e.run,'fragile')&&!((e.run.modStats||{}).cracks),
 sealedSold:(e)=>e.shop&&((e.run.modStats||{}).sealedSold||0)>0,   // secret: sell a sealed buy before it ever fights
 oneTrick:(e)=>{if(!e.finalWin||e.run.augs.length<e.run.slots||!e.run.augs.length)return false;const tags=e.run.augs.map(a=>(AUG[a.id]&&AUG[a.id].tags)||[]);return tags[0].some(t=>tags.every(l=>l.includes(t)))},
 // fight lost
 burnout:(e)=>e.lost&&e.S.ach.deathBy==='furnace',
 bledDry:(e)=>e.lost&&e.S.ach.deathBy==='bleed',
 cantTakeIt:(e,v)=>e.lost&&e.run.gold>=v.gold,
 // fight start: e = {run, S, start:true}
 seeingDouble:(e)=>e.start&&e.run.augs.some((a,i)=>a.id==='resonator'&&e.run.augs[i+1]&&e.run.augs[i+1].id==='mirror'),
 fullBelly:(e)=>e.start&&e.run.augs.some(a=>a.id==='maw'&&AUG.maw&&(a.n||0)>=AUG.maw.v.max),
 goldStandard:(e)=>e.start&&e.run.augs.length>=e.run.slots&&e.run.augs.every(a=>AUG[a.id]&&AUG[a.id].rar>=2&&!isVoid(a.id)),
 robbedBlind:(e)=>e.start&&e.S.boss&&e.S.boss.stoleAug&&isLeg(e.S.boss.stoleAug),
 bigBoned:(e)=>{const r=e.run;if(!(r.void||[]).includes('vglut')||!AUG.vglut)return false;const n=((r.src||{})['void:vglut']||{}).n||0,v=AUG.vglut.v;return n*v.size>=v.sizeMax},
 // shop: e = {run, shop:true}
 packedBag:(e)=>e.shop&&e.run.bag.length>=bagSize(e.run),
 windowShopper:(e)=>e.won&&e.boss&&!achRun(e.run).bought,
};

/* ---------- progress ---------- */
const achNeed=d=>{const c=d.check;if(c.collect&&c.need==='all')return achPool(d).length;return c.need==null?1:c.need};
function achPool(d){const f=POOL[d.check.of];return f?f().filter(id=>achFilter(id,d.check.filter)):[]}
function achStat(path){let o=U.prof().stats;for(const k of String(path).split('.')){if(o==null||typeof o!=='object')return 0;o=o[k]}return typeof o==='number'&&isFinite(o)?o:0}
let ACH_LIVE={};   // measurements of the run in progress (empty between runs)
/* {have, need, done, bar} for one achievement. bar: false for yes/no achievements. live: this run's value, when there is one. */
function achProgress(d){
 const c=d.check;
 if(c.flag)return{have:U.prof().ach.flags[c.flag]?1:0,need:1,done:!!U.prof().ach.flags[c.flag],bar:false};
 if(c.stat){const need=achNeed(d),have=achStat(c.stat);return{have,need,done:have>=need,bar:need>1}}
 if(c.best){const need=achNeed(d),best=U.prof().ach.best[c.best]||0,live=ACH_LIVE[c.best];return{have:best,need,done:best>=need,bar:true,live}}
 if(c.collect){const pool=achPool(d),need=achNeed(d),got=new Set((COLLECT[c.collect]||(()=>[]))()),have=pool.filter(id=>got.has(id)).length;
  return{have,need,done:need>0&&have>=need,bar:need>1,missing:c.need==='all'?pool.filter(id=>!got.has(id)):null}}
 return{have:0,need:1,done:false,bar:false};
}
/* Done right now (worked out), versus U.prof().unlocks (when it was first earned). */
let ACH_DONE=null;
function achReset(){ACH_DONE=null;achEvaluate(true)}
function achEvaluate(quiet){
 const now=new Set(),fresh=[];
 for(const d of ACH_DEF){if(achProgress(d).done){now.add(d.id);if(!U.prof().unlocks[d.id]){U.prof().unlocks[d.id]=Date.now();fresh.push(d)}else if(ACH_DONE&&!ACH_DONE.has(d.id))fresh.push(d)}}
 ACH_DONE=now;achBadge();
 if(fresh.length){if(!quiet)for(const d of fresh)achToast(d);saveProfile()}
 if(G.achOpen)renderAch();
 return fresh;
}
/* Folds the live measurements into the saved bests. */
function achMeasure(run,S){
 if(!run||run.admin){ACH_LIVE={};return}
 const L={};let up=false;
 for(const k in MEASURE){let v=0;try{v=MEASURE[k](run,S)||0}catch(e){v=0}L[k]=v;if(v>(U.prof().ach.best[k]||0)){U.prof().ach.best[k]=v;up=true}}
 ACH_LIVE=L;return up;
}
function achFlags(e){
 let any=false;
 for(const d of ACH_DEF){const f=d.check.flag;if(!f||U.prof().ach.flags[f]||!FLAGS[f])continue;let ok=false;try{ok=!!FLAGS[f](e,d.check.values||{})}catch(err){ok=false}
  if(ok){U.prof().ach.flags[f]=Date.now();any=true}}
 return any;
}

/* ---------- hooks, called from ui.js ---------- */
function achFightStart(run,S){
 if(!run||run.admin)return;const R=achRun(run);R.rerolls=0;
 if(!run.augs.some(a=>a.id==='glass'))R.glass=false;
 if(S.P.armor>0)R.armor0=false;
 if(run.augs.some(a=>!AUG[a.id]||!cqOk(a.id)))R.common=false;   // 12-12 (David): Void augments (run.void) don't count against Commoner; Mythics (Common Quest) count as Common
 achMeasure(run,S);achFlags({run,S,start:true});achEvaluate();
}
let achTickT=0;
function achTick(run,S){   // during a fight, a few times a second
 if(!run||run.admin)return;const t=performance.now();if(t-achTickT<250)return;achTickT=t;
 achMeasure(run,S);achEvaluate();
}
function achFightEnd(run,S,enc,won,finalWin){
 if(!run||run.admin)return;const R=achRun(run),boss=enc&&enc.boss||null,hpPct=S.player.maxhp>0?S.player.hp/S.player.maxhp*100:0;
 if(won){const ok=hpPct>=((DATA.achievements.list.clean_sweep||{}).check||{values:{}}).values.percent;R.sweep=run.stage===0?(ok?1:0):(ok&&R.sweep===run.stage?R.sweep+1:0);
  if(boss&&run.tier>RULES.run.tiersToWin)R.endlessBosses++;
  if(finalWin){const k=diffIndex(run.mods),S_=U.prof().seen;[['winsHard',1],['winsExtreme',2],['winsInsane',3]].forEach(([key,min])=>{if(k>=min){const a=S_[key]||(S_[key]=[]);if(!a.includes(run.weapon))a.push(run.weapon)}})}   // difficulty: every weapon on Hard+, Extreme+, Insane
  if(finalWin){const w=U.prof().seen.wonWith;for(const id of run.augs.map(a=>a.id).concat(run.void||[]))if(AUG[id]&&!w.includes(id))w.push(id)}}
 achMeasure(run,S);
 achFlags({run,S,enc,won,lost:!won,boss,finalWin:!!finalWin,hpPct,sweep:R.sweep});
 if(won&&boss)R.bought=false;   // a new tier's shopping starts clean
 achEvaluate();saveProfile();
}
const ACH_BUYS={buy:1,'bag-aug':1,tune:1,item:1};
function achShop(run,act,ok){
 if(!run||run.admin||!ok)return;const R=achRun(run);achBought(run);
 if(act==='reroll')R.rerolls++;
 if(ACH_BUYS[act])R.bought=true;
 achMeasure(run,G.S&&G.phase==='fight'?G.S:null);achFlags({run,shop:true});achEvaluate();
}
/* The Unlocks tab: every augment offered in a shop or the Night Market, and every one bought or picked. */
function achShopSeen(run){
 if(!run||run.admin)return;const ids=run.market?run.market.slice():run.shop&&run.shop.offers?run.shop.offers.map(o=>o.id):[];
 const a=U.prof().seen.shop;if(a&&ids.some(id=>id&&!a.includes(id)))seenAdd('shop',ids);
}
function achBought(run){
 const a=U.prof().seen.bought;if(!a)return;const ids=run.augs.map(x=>x.id).concat((run.bag||[]).filter(x=>x.aug).map(x=>x.aug),run.void||[]);
 if(ids.some(id=>id&&!a.includes(id)))seenAdd('bought',ids);
}
/* Free Shop Ticket and Crystal Ball are used from the bag in the shop, not at fight start, so ui.js tells us. */
function achUsed(run,id){if(!run||run.admin)return;seenAdd('items',[id]);achEvaluate()}
function achPayout(run){if(!run||run.admin)return;achMeasure(run,null);achEvaluate()}

/* ---------- display ---------- */
const achFmt=n=>fmt(n);
function achText(d){const c=d.check,v=Object.assign({},c.values||{},{need:achFmt(achNeed(d))});if(c.weapon&&WEAPONS[c.weapon])v.weapon=WEAPONS[c.weapon].name;return tpl(d.text,v)}
function achCounts(){let done=0,total=0;for(const d of ACH_DEF){total++;if(ACH_DONE&&ACH_DONE.has(d.id))done++}return{done,total}}
let achToasts=[];
function achToast(d){
 if(U.toast)return U.toast(d);   // headless tests
 let box=document.getElementById('ach-toasts');if(!box){box=document.createElement('div');box.id='ach-toasts';box.setAttribute('role','status');box.setAttribute('aria-live','polite');document.body.appendChild(box)}
 const el=document.createElement('button');el.className='ach-toast';el.dataset.act='ach';el.dataset.id=d.id;   // clicking it opens the panel at this achievement
 el.innerHTML=`${ACH_ICON}<span><small>${esc(TX.achUnlocked)}</small><b>${esc(d.name)}</b></span>`;
 box.appendChild(el);requestAnimationFrame(()=>el.classList.add('in'));
 setTimeout(()=>{el.classList.remove('in');setTimeout(()=>el.remove(),400)},4200);
 try{play('coin')}catch(e){}
}
/* A pixel trophy (12 x 12 grid), drawn with rects so it stays crisp at any size. */
const ACH_ICON=(()=>{const g=['..oooooooo..','oo.yyyyyy.oo','o..yyyyyy..o','o..yyyyyy..o','.o.yyyyyy.o.','..oyyyyyyo..','...oyyyyo...','.....yy.....','.....yy.....','...oyyyyo...','..bbbbbbbb..','..bbbbbbbb..'];
 let r='';g.forEach((row,y)=>[...row].forEach((c,x)=>{if(c!=='.')r+=`<rect x="${x}" y="${y}" width="1" height="1" class="${c==='y'?'tg':c==='o'?'to':'tb'}"/>`}));
 return`<svg class="ach-ico" viewBox="0 0 12 12" aria-hidden="true" shape-rendering="crispEdges">${r}</svg>`})();
const ACH_SIL=ACH_ICON.replace('class="ach-ico"','class="ach-ico sil"');   // not earned yet: the trophy's silhouette
function achSetup(){
 const ctl=$('.ctl');if(ctl&&!$('#ach-btn')){const b=document.createElement('button');b.id='ach-btn';b.dataset.act='ach';b.setAttribute('aria-haspopup','dialog');b.title=TX.achButton;
  b.innerHTML=`${ACH_ICON}<span class="ach-n" id="ach-n"></span><span class="sr">${esc(TX.achButton)}</span>`;ctl.insertBefore(b,$('#settings-btn')||$('#admin'))}
 if(!$('#achpanel')){const m=document.createElement('div');m.id='achpanel';m.className='modal';m.hidden=true;document.body.appendChild(m);
  m.addEventListener('click',e=>{if(e.target===m)closeAch()})}
 G.achTab=G.achTab||'all';achEvaluate(true);achBadge();
}
function achBadge(){const n=$('#ach-n');if(!n)return;const c=achCounts();n.textContent=c.done+'/'+c.total}
/* openAch(id): from a toast. Shows that achievement's row (switching to the All tab if the current tab hides it), scrolled to the middle and flashing. */
function openAch(id){
 const d=id&&ACH_DEF.find(x=>x.id===id);G.achHit=d?d.id:null;
 if(d&&(G.achTab==='unlocks'||G.achTab==='left'&&ACH_DONE&&ACH_DONE.has(d.id)||G.achTab==='done'&&!(ACH_DONE&&ACH_DONE.has(d.id))))G.achTab='all';
 const was=G.achOpen;
 if(!was){
  if(G.settingsOpen)closeSettings();
  G.achOpen=true;G.achPaused=G.phase==='fight'&&!G.paused;if(G.achPaused){G.paused=true;renderCtl()}
  if(G.run&&G.phase==='fight'&&G.S)achMeasure(G.run,G.S);else if(G.run)achMeasure(G.run,null);
 }
 renderAch();$('#achpanel').hidden=false;const c=$('#achpanel [data-act="ach-close"]');if(c)c.focus({preventScroll:true});
 if(d)achScrollTo(d.id,was);
}
function achScrollTo(id,smooth){
 const l=$('#achpanel .ach-list'),row=l&&l.querySelector(`li[data-id="${CSS.escape(id)}"]`);if(!row)return;
 const lr=l.getBoundingClientRect(),rr=row.getBoundingClientRect(),top=l.scrollTop+(rr.top-lr.top)-(l.clientHeight-rr.height)/2;
 const calm=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
 l.scrollTo({top:Math.max(0,top),behavior:smooth&&!calm?'smooth':'auto'});
}
function closeAch(){
 G.achOpen=false;G.achHit=null;$('#achpanel').hidden=true;
 if(G.achPaused&&G.phase==='fight'){G.paused=false;renderCtl()}G.achPaused=false;
 const b=$('#ach-btn');if(b)b.focus({preventScroll:true});
}
/* A pixel tick (12 x 12), drawn like the trophy. */
const ACH_TICK=(()=>{const g=['............','..........gg','.........ggg','........ggg.','.......ggg..','gg....ggg...','ggg..ggg....','.ggggggg....','..ggggg.....','...ggg......','............','............'];
 let r='';g.forEach((row,y)=>[...row].forEach((c,x)=>{if(c!=='.')r+=`<rect x="${x}" y="${y}" width="1" height="1"/>`}));
 return`<svg class="un-tick" viewBox="0 0 12 12" aria-hidden="true" shape-rendering="crispEdges">${r}</svg>`})();
/* The Unlocks tab: hovering a found augment shows its full text, and the Fists or Bow version when it has one (weaponName / weaponText). */
function unlockTip(id){const d=AUG[id];if(!d)return'';let s=(d.baseName||d.name)+': '+(d.baseDesc||d.desc);
 const ws=new Set([...Object.keys(d.nameW||{}),...Object.keys(d.descW||{})]);
 for(const w of ws){const W=WEAPONS[w];if(!W)continue;const n=nameFor(d,w),x=descFor(d,w);s+=' · '+W.name+(n!==(d.baseName||d.name)?' ('+n+')':'')+': '+x}
 return s}
function achUnlockList(){
 const S=U.prof().seen,bought=new Set([].concat(S.bought||[],S.augs||[],S.void||[])),won=new Set(S.wonWith||[]),seen=new Set([].concat(S.shop||[],[...bought]));
 const all=Object.keys(AUG).filter(id=>!id.startsWith('_')&&AUG[id]&&AUG[id].rar!=null).map((id,k)=>[id,k]).sort((a,b)=>AUG[a[0]].rar-AUG[b[0]].rar||a[1]-b[1]).map(x=>x[0]);   // rarity, then data order: each augment keeps its place
 const mark=(on,tip,svg)=>`<span class="un-mark${on?'':' off'}"${on?` data-tip="${esc(tip)}" aria-label="${esc(tip)}" role="img" tabindex="0"`:' aria-hidden="true"'}>${svg}</span>`;
 let html='<div class="offers un-cards">',n=0;
 for(const id of all){
  if(!seen.has(id)){html+=U.unknownCard?U.unknownCard('<div class="un-marks"></div>'):'<div class="un none">???</div>';continue}
  n++;const foot=`<div class="un-marks">${mark(bought.has(id),TX.achPurchased,ACH_TICK)}${mark(won.has(id),TX.achWon,ACH_ICON)}</div>`;
  const tip=unlockTip(id),q=` data-q="${esc(tip.toLowerCase())}"`;   // data-q: what the search box matches (name and full text, weapon versions too)
  html+=U.augCard?U.augCard({id,kind:'offer',tag:'div',cls:' un-card',foot,attrs:` data-tip="${esc(tip)}"${q}`}):`<div class="un"${q}>${esc(AUG[id].name)}${foot}</div>`}
 html+='</div>';
 return{html,seen:n,total:all.length};
}
function renderAch(){
 const m=$('#achpanel');if(!m)return;achBadge();
 const keepScroll=(m.querySelector('.ach-list')||{}).scrollTop||0,c=achCounts(),tab=G.achTab||'all',un=tab==='unlocks'?achUnlockList():null;
 const date=t=>new Date(t).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
 let h=`<div class="sheet achsheet${un?' unl':''}" role="dialog" aria-modal="true" aria-labelledby="ach-title"><div class="eyebrow">${esc(un?tpl(TX.achSeenCount,{n:un.seen,total:un.total}):tpl(TX.achEyebrow,{done:c.done,total:c.total}))}</div><h2 id="ach-title">${esc(TX.achTitle)}</h2>
  <div class="seg ach-tabs" role="group">${[['all',TX.achAll],['left',TX.achLeft],['done',TX.achDone],['unlocks',TX.achUnlocks]].map(([k,l])=>`<button data-act="ach-tab" data-v="${k}" aria-pressed="${tab===k}">${esc(l)}</button>`).join('')}</div>
  <input type="search" class="ach-search" id="ach-q" placeholder="${esc(TX.achSearch||'Search')}" aria-label="${esc(TX.achSearch||'Search')}" autocomplete="off" spellcheck="false" value="${esc(G.achQ||'')}">
  ${G.run&&G.run.admin?`<p class="set-note">${esc(TX.achAdmin)}</p>`:''}<div class="ach-list">`;
 if(un){h+=un.html+`</div><div class="row end"><button class="go back" data-act="ach-close">${esc(TX.achClose)}</button></div></div>`;achDone(m,h,keepScroll);if(U.fixTips)U.fixTips();return}
 const groups={};for(const d of ACH_DEF)(groups[d.group]||(groups[d.group]=[])).push(d);
 const order=Object.keys(ACH_GROUPS).concat(Object.keys(groups).filter(g=>!(g in ACH_GROUPS)));
 for(const g of order){const list=groups[g];if(!list)continue;let rows='',gd=0;
  for(const d of list){const p=achProgress(d),first=U.prof().unlocks[d.id],done=p.done;if(done)gd++;
   if(tab==='done'&&!done||tab==='left'&&done)continue;
   const hide=d.secret&&!done&&!first,name=hide?TX.achSecretName:d.name,text=hide?TX.achSecretText:achText(d);
   let bar='';
   if(!hide&&p.bar&&!done){const have=Math.min(p.have,p.need),pct=p.need>0?Math.min(100,have/p.need*100):0,lv=p.live!=null&&G.run&&!G.run.admin?Math.min(p.need,p.live):null,lp=lv!=null?Math.min(100,lv/p.need*100):0;
    bar=`<div class="ach-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${p.need}" aria-valuenow="${have}"><i style="width:${pct.toFixed(1)}%"></i>${lv!=null&&lv>0?`<u style="width:${lp.toFixed(1)}%"></u>`:''}</div>
     <div class="ach-num"><span>${esc(achFmt(have))} / ${esc(achFmt(p.need))}</span></div>`}
   const note=!done&&first&&!d.noRedo?`<div class="ach-when redo">${esc(TX.achRedo)}</div>`:'';   // earned before, then an update added more to do (noRedo: never say so, e.g. Rogues' Gallery)
   rows+=`<li class="ach${done?' done':''}${hide?' secret':''}${d.id===G.achHit?' hit':''}" data-id="${esc(d.id)}" data-q="${esc((name+' '+text).toLowerCase())}">${done?ACH_ICON:ACH_SIL}<div class="ach-body"><div class="ach-top"><b>${esc(name)}</b></div><p>${esc(text)}</p>${bar}${note}</div></li>`}
  if(rows)h+=`<h4 class="set-sub ach-grp">${esc(ACH_GROUPS[g]||g)} <span>${gd}/${list.length}</span></h4><ul>${rows}</ul>`}
 h+=`</div><div class="row end"><button class="go back" data-act="ach-close">${esc(TX.achClose)}</button></div></div>`;
 achDone(m,h,keepScroll);
}
/* The search box above every tab (David, 12-16): hides rows and cards whose name and text do not hold every typed word; on the Unlocks tab
   the ??? cards hide too. The words stay when you switch tabs or the panel redraws (G.achQ), and a redraw keeps the box focused. */
function achDone(m,h,keepScroll){const had=document.activeElement&&document.activeElement.id==='ach-q',pos=had?document.activeElement.selectionStart:null;
 m.innerHTML=h;
 const q=$('#ach-q');if(q){q.addEventListener('input',()=>{G.achQ=q.value;achSearch(m)});if(had){q.focus({preventScroll:true});try{q.setSelectionRange(pos,pos)}catch(e){}}}
 achSearch(m);const l=m.querySelector('.ach-list');if(l)l.scrollTop=keepScroll}
function achSearch(m){const words=(G.achQ||'').toLowerCase().split(/\s+/).filter(Boolean),hit=el=>{const s=el.dataset.q;return s!=null&&words.every(w=>s.includes(w))};
 const list=m.querySelector('.ach-list');if(!list)return;let any=false;
 for(const el of list.querySelectorAll('li.ach,.un-cards>*')){const on=!words.length||hit(el);el.hidden=!on;if(on)any=true}
 for(const g of list.querySelectorAll('h4.ach-grp')){const ul=g.nextElementSibling,on=!ul||!!ul.querySelector('li.ach:not([hidden])');g.hidden=!on;if(ul)ul.hidden=!on}
 let none=list.querySelector('.ach-none');if(!any&&words.length){if(!none){none=document.createElement('p');none.className='ach-none';list.appendChild(none)}none.textContent=TX.achNoMatch||'Nothing matches.'}else if(none)none.remove()}
return{achShopSeen,achSetup,achBadge,openAch,closeAch,renderAch,achEvaluate,achFightStart,achFightEnd,achTick,achShop,achUsed,achPayout,achProgress,achReset,live:()=>ACH_LIVE,done:()=>ACH_DONE,MEASURE,FLAGS,ACH_DEF};
}
