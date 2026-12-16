/* Rebound: rendering, sound and interface. Runs after core.js, which defines DATA, RULES, AUG, WEAPONS and the rest.
   Sections: 1 setup and theme, 2 assets and sound, 3 flow between screens, 4 click and key handling, 5 side panel HTML, 6 canvas drawing, 7 main loop.
   All wording comes from DATA.text; all colours from DATA.theme; all art and sound slots from DATA.assets. */
(function(){
const $=s=>document.querySelector(s);
const H=1/120;                       // one simulation step, in seconds
const TX=DATA.text,TH=DATA.theme,AS=DATA.assets,OPT=AS.options||{};
const t=(k,vals)=>tpl(TX[k],vals);   // look up a line of interface text and fill its placeholders
/* G is the whole interface state. phase: title | prep | fight | payout | trophy | victory | over. */
const G={phase:'title',run:null,S:null,speed:1,paused:false,muted:false,best:0,pay:null,demo:null,demoWait:0,assetErrors:[],touched:false,
 hold:0,          // seconds of real time the fight stays frozen (impact frames)
 statsOpen:false, // is the live stats panel in the fight card expanded
 admin:false,     // is the Admin panel shown
 liveBase:null,
 holdR:0,         // time R was pressed, or 0
 sellArm:null,sellTimer:0,sellAt:0,   // the owned augment showing "Sell for $X?", its timeout, and when it was asked
 restartArmed:false,restartTimer:0,
 peek:null,       // stage (0, 1, 2) previewed in the shop
 view:'shop'};    // shop phase: 'shop' shows the shop in the arena box, 'arena' the warm-up       // stage (0, 1, 2) of a later fight in this tier being previewed in the shop, or null for the current one
const cv=$('#cv');let ctx=cv.getContext('2d');const side=$('#side'),left=$('#left'),shopview=$('#shopview'),viewtabs=$('#viewtabs'),overlay=$('#overlay'),chips=$('#chips');
const sysReduce=!!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);   // what the device asks for
let reduce=sysReduce;   // what the game does: false once the owner picks "play effects anyway" in the Admin panel
function setMotion(){reduce=sysReduce&&!G.forceMotion;document.documentElement.classList.toggle('force-motion',!!G.forceMotion)}
let parts=[],floats=[],rings=[],zaps=[],cracks=[],trail=[],shake=0,lastN=0,liveTick=0;

/* ---------- 1. setup and theme ---------- */
const FONT_D='"'+TH.fonts.display+'","Arial Black",sans-serif',FONT_B='"'+TH.fonts.body+'",system-ui,sans-serif';
const DFS=+TH.fonts.displayScale||1;   // scale of the title font on the arena canvas (HP, damage and overtime numbers): theme.fonts.displayScale
function applyTheme(){
 const st=document.documentElement.style;
 for(const k of Object.keys(TH.page))if(k[0]!=='_')st.setProperty('--'+k,TH.page[k]);
 st.setProperty('--felt',TH.arena.floor);
 // each rarity: --c<i> is its tint, --m<i>a/b/c its metal (highlight, main tone, shadow). A rarity with no "metal" gets one mixed from its color.
 DATA.rarities.forEach((r,i)=>{st.setProperty('--c'+i,r.color);
  const m=Array.isArray(r.metal)&&r.metal.length===3?r.metal:['color-mix(in srgb,'+r.color+' 45%,#fff)',r.color,'color-mix(in srgb,'+r.color+' 55%,#000)'];
  'abc'.split('').forEach((k,j)=>st.setProperty('--m'+i+k,m[j]))});
 st.setProperty('--display',FONT_D+',system-ui');st.setProperty('--body',FONT_B);
 st.setProperty('--dfs',DFS);if(+TH.fonts.displaySize)st.setProperty('--dpx',+TH.fonts.displaySize+'px');if(+TH.fonts.bodySize)st.setProperty('--bfs',+TH.fonts.bodySize+'px');
 loadFonts();
 const url=TH.fonts.googleFontsUrl;
 if(url&&/^https:\/\/fonts\.googleapis\.com\//.test(url)){const l=document.createElement('link');l.rel='stylesheet';l.href=url;document.head.appendChild(l)}
 const logo=$('#logo');
 const name=[TX.logoFirst,TX.logoSecond].filter(Boolean).join(' ');   // logoSecond is optional: drawn in the accent colour when set
 if(AS.images.logo)logo.innerHTML='<img class="logo-img" src="'+AS.images.logo+'" alt="'+name+'">';
 else logo.innerHTML='<i></i>'+TX.logoFirst+(TX.logoSecond?' <span>'+TX.logoSecond+'</span>':'');
 document.title=name;
 if(TH.pixelPanels!==false){pixelFrames();document.documentElement.classList.add('pxui')}
}
/* Pixel-art panels (theme.pixelPanels): every card, sheet, stat cell, readout bubble and shop box gets a frame drawn here in the theme's colours:
   a 1-pixel outline with stepped corners, a light inner edge on top and left and a dark one on bottom and right (swapped for sunken cells), and
   for raised boxes a 2-pixel drop shadow. Drawn 3 screen pixels per art pixel, like the card frames, and used as CSS border images (--pf-*;
   the slices are in the "pixel-art panels" section of style.css). */
function pixFrame(o){
 const S=3,pad=o.pad==null?2:o.pad,sh=o.shadow?2:0,e=2+pad,w=e*2+2,h=e*2+2+sh,bh=h-sh;
 const cv_=document.createElement('canvas');cv_.width=w*S;cv_.height=h*S;const g=cv_.getContext('2d');
 const body=(x,y)=>{if(x<0||y<0||x>=w||y>=bh)return false;const cx=Math.min(x,w-1-x),cy=Math.min(y,bh-1-y);return cx+cy>=2};   // stepped corners: the 3 corner pixels are cut
 const line=(x,y)=>body(x,y)&&(!body(x-1,y)||!body(x+1,y)||!body(x,y-1)||!body(x,y+1));
 const oy=o.down?sh:0,px=(x,y,col)=>{if(col){g.fillStyle=col;g.fillRect(x*S,(y+oy)*S,S,S)}};   // o.down: the pressed copy, no shadow, sunk by its height
 if(sh&&!o.down)for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(body(x,y-sh)&&!body(x,y))px(x,y,o.drop||o.line);
 for(let y=0;y<bh;y++)for(let x=0;x<w;x++){if(!body(x,y))continue;
  if(line(x,y)){px(x,y,o.dash&&((x+y)%2)?null:o.line);continue}   // o.dash: every other outline pixel (tiled with border-image-repeat:round)
  const tl=line(x-1,y)||line(x,y-1),br=line(x+1,y)||line(x,y+1);
  px(x,y,tl?(o.inset?o.lo:o.hi):br?(o.inset?o.hi:o.lo):o.fill)}
 return'url('+cv_.toDataURL()+')';
}
const PXF={};   // which per-tune-up frames exist
/* Pixel-art buy buttons (part of theme.pixelPanels): a gold coin for the augment Buy button and a gold pill for the tune-up and item Buy buttons,
   each with a pressed copy (no drop shadow, sunk by it). 3 screen pixels per art pixel. Set as --pb-coin, --pb-coin-down, --pb-pill, --pb-pill-down;
   the CSS is in the "pixel buy buttons" sections of cards.css (coin) and style.css (pill). Colour: theme.page.gold. */
function pixShape(w,bh,inside,o){
 const S=3,sh=o.flat?0:2,h=bh+sh,out={};   // o.flat: no drop shadow
 for(const down of[0,1]){
  const cv_=document.createElement('canvas');cv_.width=w*S;cv_.height=h*S;const g=cv_.getContext('2d'),oy=down?sh:0;
  const body=(x,y)=>x>=0&&y>=0&&x<w&&y<bh&&inside(x,y);
  const line=(x,y)=>body(x,y)&&(!body(x-1,y)||!body(x+1,y)||!body(x,y-1)||!body(x,y+1));
  const px=(x,y,c)=>{g.fillStyle=c;g.fillRect(x*S,(y+oy)*S,S,S)};
  if(!down)for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(body(x,y-sh)&&!body(x,y))px(x,y,o.line);
  for(let y=0;y<bh;y++)for(let x=0;x<w;x++){if(!body(x,y))continue;
   if(line(x,y)){px(x,y,o.line);continue}
   const tl=line(x-1,y)||line(x,y-1),br=line(x+1,y)||line(x,y+1),tl2=line(x-2,y)||line(x,y-2)||line(x-1,y-1);
   px(x,y,tl?o.hi:br?o.lo:(tl2&&o.hi2)?o.hi2:o.fill)}
  if(o.glint)for(const[x,y]of o.glint)if(body(x,y)&&!line(x,y))px(x,y,o.shine);
  if(o.flat){out.up=out.down='url('+cv_.toDataURL()+')';break}
  out[down?'down':'up']='url('+cv_.toDataURL()+')'}
 return out;
}
function pixelButtons(){
 const P=TH.page,st=document.documentElement.style,c=P.gold;
 const o={fill:c,line:P.drop,hi:mixHex(c,'#ffffff',.55),hi2:mixHex(c,'#ffffff',.18),lo:mixHex(c,'#000000',.32),shine:'#ffffff'};
 const D=19,R=D/2-.05,coin=pixShape(D,D,(x,y)=>(x+.5-D/2)**2+(y+.5-D/2)**2<=R*R,Object.assign({glint:[[5,4],[4,5]]},o));
 st.setProperty('--pb-coin',coin.up);st.setProperty('--pb-coin-down',coin.down);
 const W=11,H=10,r=5,pill=pixShape(W,H,(x,y)=>{const cx=Math.min(Math.max(x+.5,r),W-r),cy=Math.min(Math.max(y+.5,r),H-r);return(x+.5-cx)**2+(y+.5-cy)**2<=r*r-.2},o);
 st.setProperty('--pb-pill',pill.up);st.setProperty('--pb-pill-down',pill.down);
 const ring=(D,col,fill,o)=>pixShape(D,D,(x,y)=>(x+.5-D/2)**2+(y+.5-D/2)**2<=(D/2-.05)**2,Object.assign({fill,line:col,hi:mixHex(fill,'#ffffff',.25),lo:mixHex(fill,'#000000',.3),flat:true},o||{})).up;
 const dia=(D,col,fill)=>pixShape(D,D,(x,y)=>Math.abs(x+.5-D/2)+Math.abs(y+.5-D/2)<=D/2,{fill,line:col,hi:mixHex(fill,'#ffffff',.25),lo:mixHex(fill,'#000000',.3),flat:true}).up;
 const D8=8,logo=pixShape(D8,D8,(x,y)=>(x+.5-D8/2)**2+(y+.5-D8/2)**2<=(D8/2-.05)**2,Object.assign({},o,{glint:[[2,2]]}));st.setProperty('--pb-logo',logo.up);   // the logo's coin
 st.setProperty('--px-step',ring(10,P.dim,P.ink,{hi:mixHex(P.ink,'#ffffff',.1),lo:'#000000'}));st.setProperty('--px-step-done',ring(10,P.drop,P.dim));
 st.setProperty('--px-step-now',ring(10,P.drop,P.accent));
 st.setProperty('--px-boss',dia(10,P.mult,P.ink));st.setProperty('--px-boss-done',dia(10,P.drop,P.dim));st.setProperty('--px-boss-now',dia(10,P.drop,P.mult));
 st.setProperty('--px-ord',ring(7,P.drop,P.ink,{hi:mixHex(P.ink,'#ffffff',.12),lo:'#000000'}));
 { const D=26,c=mixHex(P.panel,P.dim,.45),cv_=pixShape(D,D,(x,y)=>{const d=Math.hypot(x+.5-D/2,y+.5-D/2);return d<=D/2-.05&&d>D/2-1.2&&Math.floor((Math.atan2(y+.5-D/2,x+.5-D/2)+Math.PI)/(2*Math.PI)*20)%2===0},{fill:c,line:c,hi:c,lo:c,flat:true});st.setProperty('--px-empty',cv_.up)}   // dashed ring for an empty socket's number
 // the sell needle's round socket in the Shop header: sunken and dark; ringed pink while an augment is dragged; filled pink while one is over it
 const SD=20,SR=SD/2-.05,disc=(x,y)=>(x+.5-SD/2)**2+(y+.5-SD/2)**2<=SR*SR,ink=P.ink,M=P.mult;
 st.setProperty('--pb-socket',pixShape(SD,SD,disc,{fill:mixHex(ink,'#ffffff',.03),line:P.drop,hi:'#000000',lo:mixHex(ink,'#ffffff',.14)}).up);
 st.setProperty('--pb-socket-hot',pixShape(SD,SD,disc,{fill:mixHex(ink,M,.12),line:M,hi:'#000000',lo:mixHex(ink,M,.35)}).up);
 st.setProperty('--pb-socket-on',pixShape(SD,SD,disc,{fill:M,line:P.drop,hi:mixHex(M,'#ffffff',.4),lo:mixHex(M,'#000000',.3)}).up);
 const Y=P.gold;   // the bag's socket beside it: the same, in gold
 st.setProperty('--pb-socket-hot-gold',pixShape(SD,SD,disc,{fill:mixHex(ink,Y,.12),line:Y,hi:'#000000',lo:mixHex(ink,Y,.35)}).up);
 st.setProperty('--pb-socket-on-gold',pixShape(SD,SD,disc,{fill:Y,line:P.drop,hi:mixHex(Y,'#ffffff',.4),lo:mixHex(Y,'#000000',.3)}).up);
}
function pixelFrames(){
 const P=TH.page,st=document.documentElement.style,lt=c=>mixHex(c,'#ffffff',.1),dk=c=>mixHex(c,'#000000',.3);
 const set=(k,o)=>st.setProperty('--pf-'+k,pixFrame(Object.assign({line:P.drop,hi:lt(o.fill),lo:dk(o.fill)},o)));
 set('card',{fill:P.panel,shadow:true});
 set('boss',{fill:mixHex(P.panel,'#5a2440',.35),shadow:true});
 set('sheet',{fill:P.panel,line:P.chalk,drop:P.drop,shadow:true});
 set('cell',{fill:P.ink,pad:1,inset:true,hi:mixHex(P.ink,'#ffffff',.06),lo:'#000000'});
 set('box',{fill:P.panel2,pad:1});
 set('item',{fill:'#1e3833',pad:1});
 set('btn',{fill:P.panel2,pad:1,shadow:true});set('btn-gold',{fill:mixHex(P.panel2,P.gold,.18),line:P.gold,pad:1,shadow:true});   // legendary trophies
 set('pw',{fill:P.pow,pad:1,shadow:true});set('ml',{fill:P.mult,pad:1,shadow:true});set('dm',{fill:P.chalk,pad:1,shadow:true});set('dmhot',{fill:P.gold,pad:1,shadow:true});set('dmcrit',{fill:mixHex(P.gold,'#ffffff',.45),line:P.accent,pad:1,shadow:true});
 set('bar',{fill:P.ink,pad:0,inset:true,lo:'#000000',hi:mixHex(P.ink,'#ffffff',.06)});
 /* buttons (pad 0: slices 6, and 12 at the bottom for the shadow; the pressed copy -down is 12 at the top), chips, the arena rim, the hint bubble and
    the dashed empty socket. Each button colour: --pf-b-<k> and --pf-b-<k>-down; the CSS picks one through --pfb / --pfb-down. */
 const btn=(k,fill,o)=>{const b=Object.assign({fill,pad:0,shadow:true},o||{});set('b-'+k,b);set('b-'+k+'-down',Object.assign({},b,{down:true}))};
 btn('n',P.panel2);btn('on',P.chalk);btn('go',P.accent);btn('gold',P.gold);btn('sell',P.mult);
 set('chip',{fill:P.panel,pad:0});set('chip-gold',{fill:P.panel,line:P.gold,hi:mixHex(P.panel,P.gold,.25),pad:0});
 set('ctag',{fill:'#7ee0b0',pad:0});
 set('arena',{fill:P.chalk,pad:1,shadow:true,hi:'#ffffff',lo:mixHex(P.chalk,'#000000',.32)});
 set('tip',{fill:P.ink,line:P.chalk,drop:P.drop,pad:0,shadow:true,hi:mixHex(P.ink,'#ffffff',.1),lo:'#000000'});
 set('empty',{fill:'transparent',line:mixHex(P.panel,P.dim,.45),hi:'transparent',lo:'transparent',pad:1,dash:true});
 for(const k of Object.keys(DATA.tuneUps)){const c=k[0]!=='_'&&DATA.tuneUps[k]&&DATA.tuneUps[k].color;if(c){set('tu-'+k,{fill:mixHex(P.panel2,c,TH.tuneHue==null?.14:TH.tuneHue),pad:1});PXF['tu-'+k]=1}}   // a faint hue per stat (theme.tuneHue, default 0.14)
 pixelButtons();
}
function loadPrefs(){try{const p=JSON.parse(localStorage.getItem('ricochet-rogue')||'{}');G.muted=!!p.muted;G.noMusic=!!p.noMusic;G.speed=[1,2,4,8].includes(p.speed)?p.speed:1;G.best=p.best||0;G.admin=!!p.admin&&!(DATA.admin&&DATA.admin.showToggle===false);G.statsOpen=p.statsOpen!==false;G.forceMotion=!!p.forceMotion;G.bdOpen=p.bdOpen!==false;G.nextOpen=!!p.nextOpen;G.pick=typeof p.pick==='string'?p.pick:null;if(p.light==='simple'||p.light==='full'){G.lightChosen=true;lightMode=p.light}}catch(e){}setMotion()}
function savePrefs(){try{localStorage.setItem('ricochet-rogue',JSON.stringify({muted:G.muted,noMusic:!!G.noMusic||undefined,speed:G.speed,best:G.best,admin:G.admin,statsOpen:G.statsOpen,forceMotion:!!G.forceMotion,bdOpen:G.bdOpen!==false,nextOpen:!!G.nextOpen,pick:G.pick||undefined,light:G.lightChosen?lightMode:undefined}))}catch(e){}}
/* ---------- Profile save ----------
   One versioned record in localStorage ('rebound-save'), written silently, never asked about. It holds:
     stats    lifetime numbers (admin runs never count), for the Settings page and for achievements later
     seen     ids met across all runs: augments and Void augments owned, trophies taken, items used
     unlocks  achievement id -> date unlocked (empty for now; reserved so achievements need no new save version)
     run      the run in progress: saved between fights after every change, and again the moment a fight starts, so a reload
              goes back into the same seeded fight with the same result (no retrying a lost fight).
   Settings > Save code copies the whole record as text (RB1z.<deflated base64url>.<checksum>) and pastes one back.
   A new field: add it to blankProfile() and fixProfile() fills it in old saves. A change that cannot be filled in: raise SAVE_V and
   convert older saves at the top of fixProfile(). Sound, speed and lighting stay in the per-device prefs above, not in the save. */
const SAVE_KEY='rebound-save',SAVE_V=1,SEEN=['augs','void','trophies','items','wonWith','shop','bought','winsHard','winsExtreme','winsInsane'];   // winsHard/Extreme/Insane: weapons that won a run on Hard or higher, Extreme or higher, Insane
const STAT0={runsStarted:0,runsWon:0,deaths:0,fightsWon:0,bossesBeaten:0,eliteWins:0,kills:0,damage:0,bestHit:0,bestTier:0,bestFight:0,goldEarned:0,goldSpent:0,augsSold:0};
function blankProfile(){return{v:SAVE_V,created:Date.now(),saved:0,stats:Object.assign({},STAT0,{weapons:{},bosses:{}}),seen:{augs:[],void:[],trophies:[],items:[],wonWith:[],shop:[],bought:[],winsHard:[],winsExtreme:[],winsInsane:[]},unlocks:{},ach:{best:{},flags:{}},mods:{},run:null}}   // mods: the difficulty modifiers picked for the next run
/* Checks a parsed save and fills in anything missing. Returns null if it is not a Rebound save or is from a newer version. */
function fixProfile(p){
 const isO=o=>o&&typeof o==='object'&&!Array.isArray(o),N=x=>typeof x==='number'&&isFinite(x)&&x>=0?x:0;
 if(!isO(p)||typeof p.v!=='number'||p.v<1||p.v>SAVE_V||!isO(p.stats))return null;
 const q=blankProfile(),s=p.stats;q.created=N(p.created)||q.created;q.saved=N(p.saved);
 for(const k in STAT0)q.stats[k]=N(s[k]);
 if(isO(s.weapons))for(const w in s.weapons){const o=s.weapons[w];if(isO(o))q.stats.weapons[w]={runs:N(o.runs),wins:N(o.wins),best:N(o.best)}}
 if(isO(s.bosses))for(const b in s.bosses)q.stats.bosses[b]=N(s.bosses[b]);
 if(isO(p.seen))for(const k of SEEN)if(Array.isArray(p.seen[k]))q.seen[k]=[...new Set(p.seen[k].filter(x=>typeof x==='string'))];
 if(isO(p.unlocks))for(const k in p.unlocks)if(N(p.unlocks[k]))q.unlocks[k]=p.unlocks[k];
 if(isO(p.ach)){for(const k of['best','flags'])if(isO(p.ach[k]))for(const m in p.ach[k])if(N(p.ach[k][m]))q.ach[k][m]=p.ach[k][m]}   // achievements: unknown ids are kept, broken values dropped
 if(isO(p.mods))q.mods=cleanMods(p.mods);
 if(isO(p.run)&&isO(p.run.run)&&['prep','trophy','fight','victory'].includes(p.run.phase))q.run={phase:p.run.phase,at:N(p.run.at),run:p.run.run};
 return q;
}
let PROF=blankProfile(),runSaveT=0;
function loadProfile(){
 let p=null;try{p=fixProfile(JSON.parse(localStorage.getItem(SAVE_KEY)||'null'))}catch(e){}
 PROF=p||blankProfile();
 PROF.stats.bestTier=G.best=Math.max(G.best||0,PROF.stats.bestTier);   // older games kept only "best" in the prefs
}
function saveProfile(){PROF.saved=Date.now();PROF.data=DATA.version;try{localStorage.setItem(SAVE_KEY,JSON.stringify(PROF));return true}catch(e){return false}}
/* The run in progress. phase: prep | trophy (between fights), fight (taken just before the fight starts), victory (the final boss beaten). */
function saveRun(phase){clearTimeout(runSaveT);runSaveT=0;const run=G.run;if(!run)return;PROF.run={phase,at:Date.now(),run:JSON.parse(JSON.stringify(run))};saveProfile()}
function saveRunSoon(){clearTimeout(runSaveT);runSaveT=setTimeout(()=>{runSaveT=0;if(G.run&&(G.phase==='prep'||G.phase==='trophy'))saveRun(G.phase)},300)}
function dropRun(){clearTimeout(runSaveT);runSaveT=0;if(PROF.run){PROF.run=null;saveProfile()}}
function flushSave(){if(runSaveT&&G.run&&(G.phase==='prep'||G.phase==='trophy'))saveRun(G.phase)}
addEventListener('pagehide',flushSave);document.addEventListener('visibilitychange',()=>{if(document.hidden)flushSave()});
/* Can this saved run be played with the current data? (A later update may have removed an augment it holds.) */
function runUsable(r){
 try{if(r&&Array.isArray(r.trophies))r.trophies=r.trophies.filter(id=>TROPHY[id]);   // trophies removed by an update (Pawn Shop, 4 Dec) just drop off
  if(r&&Array.isArray(r.pending)){r.pending=r.pending.filter(id=>TROPHY[id]);if(!r.pending.length)r.pending=null}
  return!!(r&&r.enc&&r.shop&&WEAPONS[r.weapon]&&Array.isArray(r.augs)&&r.augs.every(a=>a&&AUG[a.id])&&(r.trophies||[]).every(id=>TROPHY[id])&&(r.void||[]).every(id=>AUG[id])
  &&(r.bag||[]).every(x=>x&&(x.aug?AUG[x.aug]:ITEM[x.id]))&&(r.bosses||[]).every(id=>BOSS[id])&&(!r.enc.boss||BOSS[r.enc.boss])&&(r.enc.list||[]).every(k=>ENEMY[k]))}catch(e){return false}
}
function savedRun(){const s=PROF.run;return s&&runUsable(s.run)?s:null}
/* Lifetime stats. Every hook skips admin runs. */
const LS=()=>PROF.stats,wStat=w=>LS().weapons[w]||(LS().weapons[w]={runs:0,wins:0,best:0});
function seenAdd(k,ids){const a=PROF.seen[k];for(const id of ids)if(id&&!a.includes(id))a.push(id)}
function noteRunStart(run){if(run.admin)return;LS().runsStarted++;wStat(run.weapon).runs++}
function noteFightStart(run){if(run.admin)return;LS().bestFight=Math.max(LS().bestFight||0,run.tier*3+run.stage);   // furthest fight reached: tier*3 + stage (0 Fight 1, 1 Fight 2, 2 Boss)
 seenAdd('augs',run.augs.map(a=>a.id));seenAdd('void',run.void||[]);seenAdd('trophies',run.trophies||[])}
function noteItemsUsed(run){if(!run.admin)seenAdd('items',run.active||[])}
function noteFightEnd(run,S,enc,won,pay){
 if(run.admin)return;const s=LS();
 s.kills+=S.kills||0;s.damage+=S.dmg||0;s.bestHit=Math.max(s.bestHit,S.bestHit||0);
 if(!won){s.deaths++;return}
 s.fightsWon++;if(pay)s.goldEarned+=pay.total||0;if(enc&&enc.elite)s.eliteWins++;
 if(enc&&enc.boss){s.bossesBeaten++;s.bosses[enc.boss]=(s.bosses[enc.boss]||0)+1}
}
function noteBoss(run,tier,finalWin){if(run.admin)return;const w=wStat(run.weapon);w.best=Math.max(w.best,tier);LS().bestTier=Math.max(LS().bestTier,tier);if(finalWin){LS().runsWon++;w.wins++}}
/* Shop spending and selling: called after a shop action with the gold before it. */
function noteShop(run,gold0,act,ok){achShop(run,act,ok);if(!ok||!run||run.admin)return;if(run.gold<gold0)LS().goldSpent+=gold0-run.gold;if(act==='sell')LS().augsSold++}
/* Save codes. Compressed with the browser's deflate when it has one (RB1z), plain otherwise (RB1). The checksum catches a cut or mistyped code. */
const b64u={enc:b=>{let s='';for(let i=0;i<b.length;i+=0x8000)s+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000));return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')},
 dec:s=>{s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';const r=atob(s),b=new Uint8Array(r.length);for(let i=0;i<r.length;i++)b[i]=r.charCodeAt(i);return b}};
const fnv=s=>{let h=0x811c9dc5;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return(h>>>0).toString(16).padStart(8,'0')};
async function pipe(bytes,T){const st=new Blob([bytes]).stream().pipeThrough(new T('deflate-raw'));return new Uint8Array(await new Response(st).arrayBuffer())}
async function makeCode(){
 if(G.run&&(G.phase==='prep'||G.phase==='trophy'))saveRun(G.phase);
 const json=JSON.stringify(PROF),raw=new TextEncoder().encode(json);let z='',body=raw;
 if(window.CompressionStream){try{body=await pipe(raw,CompressionStream);z='z'}catch(e){body=raw}}
 return'RB'+SAVE_V+z+'.'+b64u.enc(body)+'.'+fnv(json);
}
/* Reads a pasted code. Throws an Error whose message is shown to the player. */
async function readCode(str){
 const m=/^RB(\d+)(z?)\.([A-Za-z0-9_-]+)\.([0-9a-f]{8})$/.exec(String(str||'').replace(/\s+/g,''));
 if(!m)throw new Error(TX.saveBadCode);
 if(+m[1]>SAVE_V)throw new Error(TX.saveNewer);
 let bytes;try{bytes=b64u.dec(m[3])}catch(e){throw new Error(TX.saveBadCode)}
 if(m[2]){if(!window.DecompressionStream)throw new Error(TX.saveNoInflate);try{bytes=await pipe(bytes,DecompressionStream)}catch(e){throw new Error(TX.saveBadCode)}}
 let json;try{json=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch(e){throw new Error(TX.saveBadCode)}
 if(fnv(json)!==m[4])throw new Error(TX.saveBadCode);
 let p;try{p=fixProfile(JSON.parse(json))}catch(e){p=null}
 if(!p)throw new Error(TX.saveBadCode);
 return p;
}

/* Font files (assets.fonts.display and .body), registered under the family names in theme.fonts. Optional font descriptors per role come from
   theme.fonts.displayMetrics and bodyMetrics (ascentOverride and so on: Pixel Game needs them to sit centred in its line). A file that fails falls back to
   the next font in the stack and is listed on the title screen. */
const FONT_WAIT=[];   // font downloads, waited on by the loading screen
function loadFonts(){
 const F=AS.fonts||{};if(!window.FontFace||!document.fonts)return;
 for(const role of['display','body']){const src=F[role];if(!src||typeof src!=='string')continue;
  const m=TH.fonts[role+'Metrics']||{},d={};for(const k of Object.keys(m))if(k[0]!=='_')d[k]=m[k];
  try{const ff=new FontFace(TH.fonts[role],'url("'+encodeURI(src)+'")',d);document.fonts.add(ff);FONT_WAIT.push(ff.load().then(()=>fixTips(),()=>assetFail(src)))}catch(e){assetFail(src)}}
}

/* ---------- 2. assets and sound ---------- */
/* Images: IMG['ball.<id>'], IMG['weapon.<type>'], IMG['proj.player'|'proj.enemy'], IMG.floor. A missing or broken file falls back to code drawing. */
const IMG={};
function assetFail(src){if(!G.assetErrors.includes(src)){G.assetErrors.push(src);if(G.phase==='title')render()}}
/* Preloading: every picture and sound in DATA.assets is fetched before the title screen shows (a short "Loading" screen with a count), so a sprite
   or a sound is never missing the first time it is needed. Pictures used by the page itself (card icons, card frames, the sell needle) are kept
   decoded in PRELOADED so the browser serves them from memory. Anything still loading after preloadWaitSeconds just carries on in the background. */
const PRELOADED=[];
function loadImg(key,src){if(!src||typeof src!=='string')return null;const im=new Image();PRELOADED.push(im);
 const p=new Promise(res=>{im.onload=()=>{if(key)IMG[key]=im;(im.decode?im.decode().catch(()=>{}):Promise.resolve()).then(res)};im.onerror=()=>{assetFail(src);res()}});im.src=src;return p}
function loadAssets(){
 const I=AS.images,wait=[],seen=new Set();
 const img=(key,src)=>{if(!src||typeof src!=='string')return;seen.add(src);const p=loadImg(key,src);if(p)wait.push(p)};
 for(const k of Object.keys(I.balls||{}))img('ball.'+k,I.balls[k]);
 for(const k of Object.keys(I.weapons||{}))img('weapon.'+k,I.weapons[k]);
 for(const k of Object.keys(I.projectiles||{}))img('proj.'+k,I.projectiles[k]);
 for(const k of Object.keys(I.effects||{}))if(k[0]!=='_')img('fx.'+k,I.effects[k]);   // effect art: fx.phantomTrail
 img('floor',I.arenaFloor);
 const rest=o=>{for(const k of Object.keys(o||{})){if(k[0]==='_')continue;const v=o[k];if(v&&typeof v==='object')rest(v);else if(typeof v==='string'&&/\.(png|jpe?g|gif|webp|svg)$/i.test(v)&&!seen.has(v))img(null,v)}};
 rest(I);   // card icons, card frames, the sell needle, the logo: everything else under assets.images
 for(const k of Object.keys(AS.sounds||{})){if(k[0]==='_')continue;const v=AS.sounds[k],list=(Array.isArray(v)?v:[v]).filter(x=>typeof x==='string'&&x);if(list.length){SND[k]=[];for(const src of list)wait.push(loadSound(k,src))}}
 return wait;
}
/* A sound file is fetched and decoded once, up front, and played from memory with Web Audio, so it starts at once even the first time.
   Silence at the start of the file is skipped. If the page cannot fetch or decode it, a plain <audio> element is used instead. */
let DEC=null;
function loadSound(k,src){
 const e={src,buf:null,off:0,el:null};SND[k].push(e);
 const fallback=()=>{const a=new Audio();a.preload='auto';a.addEventListener('error',()=>{SND[k]=SND[k].filter(x=>x!==e);if(!SND[k].length)delete SND[k];assetFail(src)});a.src=src;e.el=a};
 try{DEC=DEC||new(window.OfflineAudioContext||window.webkitOfflineAudioContext)(2,1,48000)}catch(err){DEC=null}
 if(!DEC||!window.fetch){fallback();return Promise.resolve()}
 return fetch(src).then(r=>{if(!r.ok)throw new Error('HTTP '+r.status);return r.arrayBuffer()})
  .then(ab=>new Promise((res,rej)=>{const p=DEC.decodeAudioData(ab,res,rej);if(p&&p.then)p.then(res,rej)}))
  .then(buf=>{e.buf=buf;e.off=leadIn(buf)})
  .catch(()=>fallback());
}
function leadIn(buf){   // seconds of near-silence before the sound starts (a little is kept so the attack is not clipped)
 const n=buf.length,ch=[];for(let c=0;c<buf.numberOfChannels;c++)ch.push(buf.getChannelData(c));
 for(let i=0;i<n;i++)for(const d of ch)if(Math.abs(d[i])>.003)return Math.max(0,i/buf.sampleRate-.004);
 return 0}
/* The loading screen: a count of files done, over the page, until everything is in (or preloadWaitSeconds pass). */
function preload(wait){
 const all=wait.concat(FONT_WAIT);if(!all.length)return Promise.resolve();
 let done=0;const el=document.createElement('div');el.id='loading';el.setAttribute('role','status');document.body.appendChild(el);
 const show=()=>{el.innerHTML='<b>'+esc(TX.loading||'Loading')+'</b><i><u style="width:'+Math.round(done/all.length*100)+'%"></u></i><small>'+done+' / '+all.length+'</small>'};show();
 all.forEach(p=>Promise.resolve(p).then(()=>{done++;show()},()=>{done++;show()}));
 const limit=new Promise(res=>setTimeout(res,1000*(+OPT.preloadWaitSeconds||10)));
 return Promise.race([Promise.all(all.map(p=>Promise.resolve(p).catch(()=>{}))),limit]).then(()=>{el.remove()});
}
/* A picture on a card failed. Redrawing the side panel while pictures are still loading can cancel a download and report a false error, so the file is
   tried once more on its own before it is listed as missing. */
document.addEventListener('error',e=>{const el=e.target;if(!el||el.tagName!=='IMG'||!el.classList.contains('icon'))return;const src=el.getAttribute('src');
 const t=new Image();t.onload=()=>{};t.onerror=()=>{assetFail(src);if(el.isConnected)el.remove()};t.src=src},true);
function icon(group,id){const m=AS.images.icons&&AS.images.icons[group],src=m&&m[id];return src?'<img class="icon" src="'+src+'" alt="">':''}

/* Sound: an uploaded file in DATA.assets.sounds wins; otherwise a short synthesised tone plays. */
const SND={};
let AC=null,musicEl=null,musicSrc=null;
function audioOn(){G.touched=true;if(G.muted)return;try{AC=AC||new(window.AudioContext||window.webkitAudioContext)();if(AC.state!=='running'&&!document.hidden)AC.resume();keepAwake()}catch(e){AC=null}syncMusic()}
/* Keep the sound output awake. Many speakers, headsets and Bluetooth links switch off after a few seconds of silence and lose the start of the next
   sound while they wake up, so a short sound (the sell pop) could be swallowed now and then. A very faint hum (about -80 dB, far below hearing) plays
   while the page is open so the output never goes to sleep. It stops while the tab is hidden. */
let awake=null;
function keepAwake(){if(awake||!AC)return;try{const n=AC.sampleRate,b=AC.createBuffer(1,n,n),d=b.getChannelData(0);for(let i=0;i<n;i++)d[i]=(Math.random()*2-1)*1e-4;
 const s=AC.createBufferSource(),g=AC.createGain();s.buffer=b;s.loop=true;g.gain.value=1;s.connect(g);g.connect(AC.destination);s.start();awake=s}catch(e){}}
document.addEventListener('visibilitychange',()=>{if(!AC)return;try{if(document.hidden)AC.suspend();else if(G.touched&&!G.muted)AC.resume()}catch(e){}});
const PLAYING=new Set();   // sounds still playing, held so no browser can drop one early
function tone(f,d,type,v,slide,delay){if(!AC||G.muted)return;try{const t0=AC.currentTime+(delay||0),o=AC.createOscillator(),g=AC.createGain();o.type=type||'sine';o.frequency.setValueAtTime(f,t0);if(slide)o.frequency.exponentialRampToValueAtTime(slide,t0+d);g.gain.setValueAtTime((v||.06)*clamp(OPT.sfxVolume==null?1:OPT.sfxVolume,0,1)*clamp(OPT.toneVolume==null?1:OPT.toneVolume,0,1),t0);g.gain.exponentialRampToValueAtTime(.0001,t0+d);o.connect(g);g.connect(AC.destination);o.start(t0);o.stop(t0+d+.02)}catch(e){}}
const SFX={
 wall:()=>tone(430+Math.random()*150,.05,'triangle',.05),clack:()=>tone(840+Math.random()*220,.04,'square',.03),
 hit:()=>tone(210,.09,'square',.05,95),crit:()=>tone(520,.13,'square',.06,1040),parry:()=>tone(1500+Math.random()*500,.06,'triangle',.045),
 pop:()=>tone(620,.12,'sine',.07,150),hurt:()=>tone(140,.12,'sawtooth',.05,70),zap:()=>tone(1800,.08,'sawtooth',.035,300),
 boom:()=>tone(110,.25,'sawtooth',.07,40),shot:()=>tone(900,.05,'triangle',.03,500),sidearm:()=>tone(900,.05,'triangle',.03,500),   // Sidearm with no file: the shot beep
 win:()=>[523,659,784,1047].forEach((f,i)=>tone(f,.18,'triangle',.06,0,i*.09)),lose:()=>[392,330,262,196].forEach((f,i)=>tone(f,.22,'sawtooth',.05,0,i*.12)),
 bossdie:()=>{tone(90,.5,'sawtooth',.09,30);tone(660,.3,'triangle',.05,1320,.1)},coin:()=>tone(1320,.08,'square',.035,1760),deny:()=>tone(160,.1,'square',.04),
 impact:()=>{tone(65,.4,'sawtooth',.1,28);tone(1400,.07,'square',.05,180)},
 sell:()=>{tone(1100,.04,'square',.05,2200);tone(420,.1,'sine',.09,90,.015)},   // fallback when assets.sounds.sell is not set: a click and a drop
 type:()=>tone(1500+Math.random()*400,.018,'square',.016),   // the post-fight recap typing out
 timestop:()=>{tone(1320,.55,'triangle',.05,140);tone(660,.6,'sine',.05,90,.05);tone(2640,.08,'square',.02,0,.02)},   // The Bowling Ball stops time: a falling sweep
 strike:()=>{tone(70,.4,'sawtooth',.1,28);noise(.5,.11,900);for(let i=0;i<7;i++)tone(700+Math.random()*900,.045,'square',.03,0,.02+i*.035+Math.random()*.02)},   // the strike: a thud, a crash and the pins clattering
};
function noise(d,v,hp){if(!AC||G.muted)return;try{const n=Math.max(1,Math.floor(AC.sampleRate*d)),bf=AC.createBuffer(1,n,AC.sampleRate),x=bf.getChannelData(0);for(let i=0;i<n;i++)x[i]=(Math.random()*2-1)*Math.pow(1-i/n,2.2);
 const s=AC.createBufferSource(),g=AC.createGain(),f=AC.createBiquadFilter();f.type='highpass';f.frequency.value=hp||800;s.buffer=bf;g.gain.value=(v||.08)*clamp(OPT.sfxVolume==null?1:OPT.sfxVolume,0,1)*clamp(OPT.toneVolume==null?1:OPT.toneVolume,0,1);
 s.connect(f);f.connect(g);g.connect(AC.destination);PLAYING.add(s);s.onended=()=>PLAYING.delete(s);s.start()}catch(e){}}
/* options.sfxGap: the shortest time between two plays of one sound. options.sfxInOrder: sounds whose files play in order, one step per play,
   staying on the last file (rerolls; SEQ is reset at every new shop, David 12-07). options.sfxVolumes: a volume per sound. */
const SFX_LAST={},SEQ={};
function play(k){
 if(G.muted)return;
 const gap=(OPT.sfxGap||{})[k];if(gap>0){const now=performance.now();if(SFX_LAST[k]!=null&&now-SFX_LAST[k]<gap*1000)return;SFX_LAST[k]=now}
 const L=SND[k],kv=(OPT.sfxVolumes||{})[k],vol=clamp((OPT.sfxVolume==null?1:OPT.sfxVolume)*(kv==null?1:kv),0,1);let e=null;
 if(L&&L.length){if((OPT.sfxInOrder||[]).includes(k)){const n=SEQ[k]||0;e=L[Math.min(n,L.length-1)];SEQ[k]=n+1}else e=L[Math.floor(Math.random()*L.length)]}   // otherwise a sound with several files plays one at random
 if(e&&e.buf&&AC){try{const s=AC.createBufferSource(),g=AC.createGain();s.buffer=e.buf;g.gain.value=vol;s.connect(g);g.connect(AC.destination);PLAYING.add(s);s.onended=()=>PLAYING.delete(s);
  if(AC.state==='running')s.start(0,e.off);else AC.resume().then(()=>s.start(0,e.off),()=>PLAYING.delete(s));return}catch(err){}}   // a paused output is woken first, so the sound is not lost
 if(e&&e.el){try{const c=e.el.cloneNode();c.volume=vol;const p=c.play();if(p&&p.catch)p.catch(()=>{})}catch(err){}return}
 if(e&&e.buf)return;   // decoded but no audio context yet (no click so far): stay quiet rather than play the stand-in tone
 if(SFX[k])SFX[k]();
}
/* Is any music track set? Without one, Settings hides the Music button. */
function hasMusic(){const M=AS.music||{};return['title','shop','fight','boss'].some(k=>typeof M[k]==='string'&&M[k])}
/* Music follows the screen: title, shop, fight, boss. A missing track falls back to a neighbouring one, then to silence. */
function syncMusic(){
 const M=AS.music||{};let key=G.phase==='title'?'title':G.phase==='fight'?(G.run&&G.run.enc.boss?'boss':'fight'):'shop';
 let src=M[key]||(key==='boss'?M.fight:null)||(key==='title'?M.shop:null)||null;
 if(G.muted||!G.touched||G.noMusic)src=null;   // Settings > Music off (David 12-09) silences only the music
 if(src===musicSrc)return;
 if(musicEl){try{musicEl.pause()}catch(e){}musicEl=null}
 musicSrc=src;if(!src)return;
 try{musicEl=new Audio(src);musicEl.loop=true;musicEl.volume=clamp(OPT.musicVolume==null?.5:OPT.musicVolume,0,1);musicEl.addEventListener('error',()=>assetFail(src));const p=musicEl.play();if(p&&p.catch)p.catch(()=>{})}catch(e){}
}

/* ---------- helpers ---------- */
/* Numbers on screen. fmt: whole numbers, shortened from 1000 up (1.5k, 4.56M, 1.23e15; short() in core.js). num: one decimal for small values (stats, Power, Mult), shortened from 10,000. */
const fmt=n=>short(n);
const num=n=>{if(!(Math.abs(n)<1e4))return short(n);const r=Math.round(n*10)/10;return Number.isInteger(r)?''+r:r.toFixed(1)};
const lumCache={};
function dark(col){if(col in lumCache)return lumCache[col];const h=String(col).replace('#','');const r=parseInt(h.substr(0,2),16),g=parseInt(h.substr(2,2),16),b=parseInt(h.substr(4,2),16);return lumCache[col]=(r*.299+g*.587+b*.114)<140}
function rgba(hex,a){const h=String(hex).replace('#','');return'rgba('+parseInt(h.substr(0,2),16)+','+parseInt(h.substr(2,2),16)+','+parseInt(h.substr(4,2),16)+','+a+')'}
const RC=i=>'c'+i;
function encSummary(enc){const m={};for(const id of enc.list){if(!ENEMY[id])continue;m[ENEMY[id].name]=(m[ENEMY[id].name]||0)+1}return Object.keys(m).map(k=>m[k]>1?k+' ×'+m[k]:k).join(', ')}
/* Planning lines on the next-fight card: what each enemy type does, an elite if there is one, and the next two bosses. */
function encNotes(enc){const seen=new Set(),out=[];for(const id of enc.list){const e=ENEMY[id];const ab=G.run&&G.run.tier>RULES.run.tiersToWin&&e.aboutEndless?e.aboutEndless:e.about;if(!e||seen.has(id)||!ab)continue;seen.add(id);out.push(`<b>${e.name}</b>: ${rich(ab)}`)}
 let h=out.length?`<p class="with">${out.join('<br>')}</p>`:'';
 if(enc.elite&&ENEMY[enc.list[enc.elite.i]])h=`<p class="rule elite-line">${tpl(TX.eliteLine||'Elite: {mod} {name}',{mod:(TX.eliteNames||{})[enc.elite.mod]||enc.elite.mod,name:ENEMY[enc.list[enc.elite.i]].name})}</p>`+h;
 return h}
function bossNotes(b){let h='';if(b.p2)h+=`<p class="with"><b>${TX.phase2Label||'At 50%:'}</b> ${rich(b.p2)}</p>`;
 h+=`<p class="with debuff-line" data-tip="${esc(TX.debuffTip||'')}"><b>${TX.debuffLabel||'Debuff:'}</b> ${b.debuff?rich(b.debuff):(TX.debuffNone||'None')}</p>`;   // what the Talisman blocks (12-06)
 return h}   // weak to / resists lines removed (David, 12-06)
function nextBosses(run){const out=[];for(let k=1;k<=2;k++){const id=run.bosses[run.tier-1+k];const b=id&&BOSS[id];if(b)out.push(`<span data-tip="${esc(b.rule+(b.p2?' '+(TX.phase2Label||'At 50%:')+' '+b.p2:''))}">${tpl(TX.tierShort||'T{tier}',{tier:run.tier+k})} ${b.name}</span>`)}
 return out.length?`<p class="with next-bosses"><b>${TX.nextBosses||'Coming up'}</b> ${out.join(' · ')}</p>`:''}
const stageName=st=>TX.stageNames[st];
const previewSeed=run=>({rs:run.rs^0x5bd1e995});
/* Colours keywords in card text (Power, Mult, Poison...) and money, the way item cards in most games do.
   Words and colours come from theme.keywordColors; hover hints (data-tip, shown by the hint bubble code) from the keywords glossary. Turn off with text.colorKeywords = false. */
const KW=TH.keywordColors||{},KDEF=DATA.keywords||{};
/* Weapon terms (text.weaponTerms): a weapon can call a stat by another name, for clarity. Bow: Spin reads "Attack Speed" and Reach "Projectile Speed";
   Bare Fists: Knockback reads "Impact" (one stat there). Display only: card text, tune-ups, stat boxes and hints. terms(s, weapon) swaps whole words. */
const WTERMS=TX.weaponTerms||{},SN0=Object.assign({},TX.statNames);
const termRe={};for(const w in WTERMS){const ks=Object.keys(WTERMS[w]).filter(k=>k[0]!=='_');if(ks.length)termRe[w]=new RegExp('\\b('+ks.map(k=>k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')\\b','g')}
function terms(s,w){if(w==null)w=G.run&&G.run.weapon;const re=w&&termRe[w];return re&&s!=null?String(s).replace(re,m=>WTERMS[w][m]):s}
function applyTerms(){const o={};for(const k in SN0)o[k]=terms(SN0[k]);TX.statNames=o}   // stat box labels follow the weapon you play
WCUR.f=()=>G.run?G.run.weapon:null;   // names and card text follow the weapon you play (weaponName / weaponText in the data)
const CONTRACT_SKIP={flash:1,thermal:1,vcontract:1};   // Flashpoint and Thermal Shock find no Burn under the contract: their text stays
const contractOn=()=>!!(G.run&&(G.run.void||[]).includes('vcontract'));
const bleedWords=s=>String(s).replace(/\bPoison and Burn\b/g,'Bleed').replace(/\bpoisoned\b/g,'bleeding').replace(/\bBurning\b/g,'Bleeding').replace(/\b(?:Poison|Burn)\b/g,'Bleed');
const augDesc=d=>{const w=G.run&&G.run.weapon,s=d.descW&&w&&d.descW[w]||d.desc;return contractOn()&&!CONTRACT_SKIP[d.id]?bleedWords(s):s};   // Vampiric Contract (12-06, David): Burn/Poison words read Bleed   // weaponText: the card text for your weapon
/* Bolt Cutter: an uncapped augment's card drops the sentence that gave its cap (the Uncapped tag says the rest). */
const uncDesc=d=>{const s=augDesc(d);return d.capText&&s.includes(d.capText)?s.replace(d.capText,d.capTextU||'').trim():s};   // a cap with a hard limit shows the limit instead
const kwWords=Object.keys(KW).filter(k=>k!=='money'&&k[0]!=='_').map(k=>k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
const kwRe=kwWords.length?new RegExp('((?:[+×-]\\s?)?\\d[\\d.]*%?\\s)?\\b('+kwWords.join('|')+')(s?)\\b|[+−-]?\\$\\d+(?:\\.\\d+)?','g'):null;
function kwRich(s){
 if(!kwRe||TX.colorKeywords===false)return s;
 return String(s).replace(kwRe,(m,n,word)=>{
  if(!word)return KW.money?'<b class="kw" style="color:'+KW.money+'">'+m+'</b>':m;
  const W=G.run&&WEAPONS[G.run.weapon],raw=word==='Ramp'&&W?tpl(TX.rampTip||'Your {weapon}: {ramp}.',{weapon:W.name,ramp:W.ramp}):KDEF[word]?tpl(KDEF[word]):'';   // Ramp: what your weapon's ramp does
  const def=raw.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
  return'<b class="kw" style="color:'+KW[word]+'"'+(def?' data-tip="'+def+'"':'')+'>'+m+'</b>'})
}
/* Trigger words (On hit:, On bounce:, Fight start:, Every 3 hits:...) and the word "tag" get a dotted underline and a hint from DATA.eventHints. */
const EVH=DATA.eventHints||{},evKeys=Object.keys(EVH).filter(k=>k[0]!=='_'&&k!=='Every'&&k!=='tag'&&k!=='event'),reEsc=x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const evRe=new RegExp([evKeys.length?'\\b(?:'+evKeys.map(reEsc).join('|')+')(?=:)':'',EVH.Every?'\\bEvery [^:.<]{1,24}(?=:)':'',EVH.tag?'\\btags?\\b':'',EVH.event?'\\bevents?\\b':''].filter(Boolean).join('|')||'(?!)','g');
const evTip=m=>/^Every /.test(m)?EVH.Every:/^tags?$/.test(m)?EVH.tag:/^events?$/.test(m)?EVH.event:EVH[m]||'';
function rich(s){
 s=String(terms(s));let out='',last=0,m;evRe.lastIndex=0;
 while((m=evRe.exec(s))){out+=kwRich(s.slice(last,m.index))+'<span class="hint" data-tip="'+esc(evTip(m[0]))+'">'+m[0]+'</span>';last=m.index+m[0].length}
 return out+kwRich(s.slice(last));
}

/* ---------- 3. flow between screens ---------- */
function startDemo(){
 const ws=Object.keys(WEAPONS),seed=(Math.random()*1e9)|0,run=newRun(ws[seed%ws.length],seed);
 const ids=Object.keys(AUG).filter(k=>AUG[k].rar<3);   // the demo ball gets Common, Uncommon and Rare only: no Epic or Legendary
 for(let i=0;i<3&&ids.length;i++)run.augs.push({id:ids[(rnd(run)*ids.length)|0],n:0,f:{}});
 run.tier=2;run.stage=1;run.enc=genEnc(run);run.tune.hp=3;
 G.demo=run;G.S=newFight(run,{juice:true});G.S.demo=true;clearFx();
}
function toTitle(){G.phase='title';G.run=null;G.peek=null;overlay.hidden=true;startDemo();render()}
/* The warm-up ball in the shop: the current fight, or the later fight being previewed (G.peek). */
function previewFight(){
 const run=G.run,pk=G.peek!=null&&G.peek!==run.stage?G.peek:null;
 G.S=newFight(pk==null?run:Object.assign({},run,{stage:pk,enc:encAt(run,pk)}),{preview:true,rsrc:previewSeed(run)});clearFx();
}
function begin(weapon){SEQ.reroll=0;G.pick=weapon;savePrefs();G.run=newRun(weapon,(Math.random()*2147483647)|0,PROF.mods);noteRunStart(G.run);audioOn();toPrep();saveRun(G.phase)}   // a new run replaces any saved one
/* Continue the saved run: back to its shop, or straight into the fight it was starting (same seed, so the same fight). */
function resumeRun(){
 const sv=savedRun();if(!sv){dropRun();render();return}
 const r=sv.run;G.run=r;SEQ.reroll=0;audioOn();
 try{if(r.plan&&r.planTier===r.tier&&r.plan[r.stage])r.enc=r.plan[r.stage];
  if(sv.phase==='fight'&&!r.market&&!r.toxinPick){overlay.hidden=true;startFight()}else{if(sv.phase==='victory')startEndless(r);toPrep()}}
 catch(e){G.run=null;dropRun();toTitle()}
}
function toPrep(){
 const run=G.run;overlay.hidden=true;
 G.phase=run.pending?'trophy':'prep';G.peek=null;G.view='shop';previewFight();render();
}
function startFight(){const run=G.run;if(run.market||run.toxinPick)return;SEQ.reroll=0;   // the reroll sounds start again from the first at the next shop
 G.peek=null;G.cutting=null;noteFightStart(run);saveRun('fight');G.S=newFight(run,{juice:true});noteItemsUsed(run);achFightStart(run,G.S);G.phase='fight';G.paused=false;lastN=0;clearFx();audioOn();render()}
function endFight(){
 const S=G.S,run=G.run,enc=run.enc;G.sheetId=(G.sheetId||0)+1;   // a new recap sheet: type it out once
 if(S.done==='win'){G.pay=payout(run,S);G.wasBoss=run.stage===2;G.lastBoss=run.enc.boss;G.finalWin=G.wasBoss&&run.tier===RULES.run.tiersToWin&&!run.endless;
  if(G.wasBoss&&run.tier>G.best&&!run.admin){G.best=run.tier;savePrefs()}
  noteFightEnd(run,S,enc,true,G.pay);if(G.wasBoss)noteBoss(run,run.tier,G.finalWin);achFightEnd(run,S,enc,true,G.finalWin);
  advance(run);G.phase=G.finalWin?'victory':'payout';play('coin');saveRun(G.finalWin?'victory':run.pending?'trophy':'prep')}   // the next shop is saved already
 else{G.phase='over';noteFightEnd(run,S,enc,false);achFightEnd(run,S,enc,false,false);PROF.run=null;saveProfile()}
 render();
}
function clearFx(){parts=[];floats=[];rings=[];zaps=[];cracks=[];trail=[];shake=0;G.hold=0;if(window.DmgFX)DmgFX.clear();if(typeof shapeMem!=='undefined')shapeMem.clear();if(typeof Impact!=='undefined')Impact.stop()}

/* ---------- 4. click and key handling ---------- */
/* Every button carries data-act. One listener handles them all. */
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-act]');if(!b||b.disabled)return;
 const act=b.dataset.act,i=+b.dataset.i,run=G.run,gold0=run?run.gold:0;let ok=true,refocus=null;   // refocus: a selector to focus after the redraw, so keyboard users keep their place
 switch(act){
  case'weapon':pickWeapon(b.dataset.w);return;   // picks the weapon for the preview on the left; Start run begins the run
  case'start':begin(pickW());return;
  case'rules':openRules();return;
  case'rules-close':closeRules();return;
  case'resume':resumeRun();return;
  case'settings':openSettings();return;
  case'ach':openAch(b.dataset.id);return;
  case'ach-close':closeAch();return;
  case'ach-tab':G.achTab=b.dataset.v;G.achHit=null;renderAch();return;
  case'set-close':closeSettings();return;
  case'set-copy':copyCode();return;
  case'set-check':checkCode();return;
  case'set-import':importCode();return;
  case'set-cancel':G.importing=null;renderSettings();return;
  case'fight':if(G.phase==='prep'){audioOn();play('click');startFight()}return;   // the button click sound (David 12-10): Fight, Shop/Warm-up tabs (not the game speed buttons, David 12-10 later)
  case'view':audioOn();play('click');G.view=b.dataset.v==='arena'?'arena':'shop';render();return;
  case'next-more':{G.nextOpen=!G.nextOpen;savePrefs();const f=$('#nextmore');if(f){f.classList.toggle('open',G.nextOpen);f.inert=!G.nextOpen}render();const nb=$('[data-act="next-more"]');if(nb)nb.focus({preventScroll:true});return}   // the next-fight card's Show more
  case'peek':if(G.phase!=='prep'||!run)return;{const k=+b.dataset.i;if(k<run.stage||k>2)return;G.peek=k===run.stage?null:k;previewFight();render();
   const el=$(G.peek==null?'.next [data-act="fight"]':'.next .step.sel');if(el)el.focus({preventScroll:true})}return;
  case'buy':ok=buyOffer(run,i);break;
  case'bag-aug':ok=bagAug(run,i);break;   // buy a shop augment into the bag
  case'tune':ok=buyTune(run,i);break;
  case'item':ok=buyItem(run,i);break;
  case'item-use':if(run.bag[i]&&run.bag[i].aug){ok=unbagAug(run,i);if(ok)refreshPreview();break}   // a bagged augment: into a free socket
   if(run.bag[i]&&run.bag[i].id==='ticket'){ok=useTicket(run,i);if(ok)achUsed(run,'ticket');break}   // Free Shop Ticket: this shop costs nothing
   if(run.bag[i]&&run.bag[i].id==='cutter'){if(G.cutting===i){G.cutting=null;break}ok=run.augs.some(cutOk);if(ok){G.cutting=i;G.view='shop'}break}   // Bolt Cutter: pick an augment (pick mode)
   if(run.bag[i]&&run.bag[i].id==='crystal'){ok=openMarket(run,i);if(ok){achUsed(run,'crystal');G.sheetId=null;play('coin')}break}ok=toggleItem(run,i);break;
  case'void-pick':ok=pickVoid(run,b.dataset.id);if(ok)refreshPreview();break;
  case'toxin-pick':ok=pickToxin(run,b.dataset.id);if(ok)refreshPreview();break;
  case'item-sell':ok=sellItem(run,i);break;
  case'reroll':ok=reroll(run);break;
  case'repair':ok=repairSocket(run,i);if(ok)refreshPreview();break;   // Fragile Sockets
  case'mods':openMods();return;
  case'mods-close':closeMods();return;
  case'mod-toggle':{const id=b.dataset.id;if(!MODS[id])return;const m=Object.assign({},PROF.mods);if(m[id])delete m[id];else m[id]=1;PROF.mods=cleanMods(m);saveProfile();audioOn();play('coin');renderMods();render();const nb=$(`#modpanel [data-id="${id}"]`)||$(`#left [data-act="mod-toggle"][data-id="${id}"]`);if(nb)nb.focus({preventScroll:true});return}
  case'lock':ok=toggleLock(run);break;
  case'sell':{if(performance.now()-G.sellAt<350)return;   // too soon after asking: a long press or a key repeat, not a decision
   const r=b.getBoundingClientRect(),kb=document.activeElement===b;ok=sellAug(run,i);disarmSell();if(ok){sellFx(r.left+r.width/2,r.top+r.height/2);if(kb&&run.augs.length)refocus='#aug'+Math.min(i,run.augs.length-1)}break}
  case'up':ok=moveAug(run,i,-1);if(ok)refocus=i-1>0?'#aug'+(i-1)+' [data-act="up"]':'#aug'+(i-1);break;
  case'down':ok=moveAug(run,i,1);if(ok)refocus=i+1<run.augs.length-1?'#aug'+(i+1)+' [data-act="down"]':'#aug'+(i+1);break;
  case'continue':toPrep();return;
  case'endless':startEndless(run);toPrep();return;   // +1 socket past the cap
  case'trophy':pickTrophy(run,b.dataset.id);play('coin');toPrep();return;
  case'title':dropRun();toTitle();return;   // New run after a win or a loss: the run is over
  case'speed':audioOn();G.speed=+b.dataset.v;savePrefs();renderCtl();{const n=$('#adm-note');if(n)n.textContent=impactNote()}return;
  case'pause':G.paused=!G.paused;renderCtl();return;
  case'light':lightMode=lightMode==='full'?'simple':'full';G.lightChosen=true;flashes=[];savePrefs();renderCtl();if(G.settingsOpen){renderSettings();const f=$('#settings [data-act="light"]');if(f)f.focus({preventScroll:true})}return;
  case'music':G.noMusic=!G.noMusic;audioOn();syncMusic();savePrefs();if(G.settingsOpen){renderSettings();const f=$('#settings [data-act="music"]');if(f)f.focus({preventScroll:true})}return;
  case'mute':G.muted=!G.muted;if(!G.muted)audioOn();else syncMusic();savePrefs();renderCtl();if(G.settingsOpen){renderSettings();const f=$('#settings [data-act="mute"]');if(f)f.focus({preventScroll:true})}return;
  case'stats':{G.statsOpen=!G.statsOpen;savePrefs();const f=$('#livestats');if(f)f.classList.toggle('open',G.statsOpen);b.setAttribute('aria-expanded',G.statsOpen);return}
  case'admin':if(DATA.admin&&DATA.admin.showToggle===false)return;G.admin=!G.admin;savePrefs();render();return;
  case'restart':if(!run)return;if(G.restartArmed){doRestart();return}
   G.restartArmed=true;renderCtl();clearTimeout(G.restartTimer);G.restartTimer=setTimeout(()=>{G.restartArmed=false;renderCtl()},2600);return;
  case'restart-now':doRestart();return;
  case'adm-motion':G.forceMotion=!G.forceMotion;savePrefs();setMotion();render();return;
  case'adm-reset':if(run){run.override=null;applyAdmin();render()}return;
  case'adm-add':adminAdd();return;
  case'adm-tier':adminTier();return;
  case'adm-boss':adminBoss();return;
  case'adm-gold':if(run){run.gold+=50;run.admin=true;render()}return;
  case'adm-win':if(G.phase==='fight'&&G.S&&!G.S.done){run.admin=true;for(const q of G.S.balls)if(q.team===1)q.alive=false;G.S.done='win'}return;
  case'adm-impact':{const l=(IMPCFG.levels||[])[i],p=G.S&&G.S.player;if(l){audioOn();Impact.trigger({level:l,x:p?p.x:AW/2,y:p?p.y:AH/2},true);const n=$('#adm-note');if(n)n.textContent=impactNote()}return}
 }
 noteShop(run,gold0,act,ok);
 audioOn();if(SHOP_SND[act]){if(ok)play(act==='lock'&&!(run&&run.shop&&run.shop.locked)?'unlock':SHOP_SND[act])}else if(!QUIET_ACTS[act])play(ok?'coin':'deny');   // buying, selling and rerolling have their own sounds
 if(ok&&G.phase==='prep'&&(act==='buy'||act==='tune'||act==='sell'||act==='bag-aug'))refreshPreview();
 render();
 if(ok&&SHAKE_ACTS[act])shopShake();
 if(ok&&run&&G.phase==='prep'&&run.gold<gold0)goldPop(gold0-run.gold);   // -$X pops beside the shop's money (David 12-10)
 if(refocus){const el=$(refocus);if(el)el.focus({preventScroll:true})}
});
document.addEventListener('keydown',e=>{
 if(G.settingsOpen){if(e.key==='Escape'){e.preventDefault();closeSettings()}return}
 if(G.modsOpen){if(e.key==='Escape'){e.preventDefault();closeMods()}return}
 if(G.rulesOpen){if(e.key==='Escape'){e.preventDefault();closeRules()}return}   // the Rules panel   // the Modifiers panel
 if(G.achOpen){if(e.key==='Escape'){e.preventDefault();closeAch()}return}   // so does the Achievements panel   // the Settings panel takes the keys while open
 if(e.target.closest('input,textarea'))return;
 if(e.key==='Escape'&&G.cutting!=null){e.preventDefault();cancelCut();return}   // Bolt Cutter pick mode
 // a focused owned card in the shop: Delete or Backspace asks to sell, and again (or Enter on the button) confirms; Escape cancels
 const card=G.phase==='prep'&&e.target.closest('li.aug[data-drag]');
 if(card){
  if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();if(e.repeat)return;if(e.target.id==='sellq')e.target.click();else armSell(+card.dataset.drag);return}
  if(e.key==='Escape'&&G.sellArm){disarmSell();card.focus({preventScroll:true});return}
  if((e.key===' '||e.key==='Enter')&&e.target===card){e.preventDefault();return}   // not a way to start the fight by accident
 }
 if(e.key===' '||e.key==='Enter'){if(e.target.closest('button'))return;const b=document.querySelector('[data-primary]');if(b){e.preventDefault();b.click()}}
 else if('1234'.includes(e.key)){audioOn();G.speed=[1,2,4,8][+e.key-1];savePrefs();renderCtl()}
 else if(e.key==='p'||e.key==='P'){G.paused=!G.paused;renderCtl()}
 else if((e.key==='r'||e.key==='R')&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&G.run&&!G.holdR)G.holdR=performance.now();
});

/* ---------- 5. side panel HTML ---------- */
function augRow(a,i,run,mode){
 const mf=mythFrom(run,'socks',i);if(mf)a=Object.assign({},a,{id:mf});   // Common Quest: still the Common until the reveal plays
 const d=AUG[a.id];if(!d)return'';
 const off=(G.S&&(G.S.off?G.S.off.has(a):G.S.disabled===a)&&G.phase!=='payout')||(echoKeep(run)&&i>=echoKeep(run)),warn=mode==='prep'&&i===0&&run.enc.boss&&BOSS[run.enc.boss]&&BOSS[run.enc.boss].code.disablesTopAugment;
 const shadow=a.id==='mirror'&&a.sh&&AUG[a.sh.id]?a.sh:null,idef=shadow?AUG[shadow.id]:d,info=idef.info?idef.info(shadow||a,idef.v,run):'';
 let copy='';if(a.id==='mirror'){const nb=run.augs[i+1];copy=nb&&nb.id!=='mirror'&&AUG[nb.id]?t('mirrorCopying',{name:AUG[nb.id].name}):TX.mirrorNothing}
 const prep=mode==='prep',price=prep?sellValue(run,a.id):0,asking=prep&&G.sellArm===a;
 const cut=prep&&G.cutting!=null?(cutOk(a)?' cuttable':' uncuttable'):'';
 const crk=isCracked(run,i),ct=a.curse?tpl(TX.curseTip||'Curse: {text}',{text:terms(curseText(a.curse))}):'';   // Fragile Sockets, Cursed Stock
 return augCard({id:a.id,kind:'owned',i,tag:'li',unc:!!a.unc,cls:(mf&&G.mythT?' myth-shake':'')+(off?' off':'')+(crk?' cracked':'')+(a.curse?' cursed':'')+(asking?' arming':'')+cut,
  attrs:` id="aug${i}"`+(prep?` data-drag="${i}" tabindex="0" aria-keyshortcuts="Delete"`:'')+(ct?` data-tip="${esc(ct)}"`:''),
  badge:`<span class="ord">${i+1}</span>`,
  lead:prep?`<span class="grip" data-tip="${esc(TX.dragHint||'Drag to reorder')}" aria-hidden="true"></span>`:'',
  notes:[crk?`<span class="crk">${TX.crackedTag||'Cracked'}</span>`:'',a.unc?`<span class="nocap">${TX.uncappedTag||'Uncapped'}</span>`:'',info,copy,off?(G.S&&G.S.bossDef===BOSS.reflect&&G.S.echo&&G.S.echo.aug===a?tpl(TX.reflectOff||'Taken by The Reflection',{}):G.S&&G.S.bossDef===BOSS.reflect?(TX.reflectBack||'Given back'):TX.nullOff):'',warn?TX.nullWarn:''].filter(Boolean).map(s=>`<em>${s}</em>`).join(''),
  tipExtra:esc([ct,prep?tpl(TX.sellTip||'Sells for ${gold}',{gold:price}):''].filter(Boolean).join(' ')),
  foot:prep?`<span class="aug-a">
   <button data-act="up" data-i="${i}" ${i===0?'disabled':''} aria-label="Move ${d.name} up">▲</button>
   <button data-act="down" data-i="${i}" ${i===run.augs.length-1?'disabled':''} aria-label="Move ${d.name} down">▼</button></span>`
   +(asking?`<button class="sellq" id="sellq" data-act="sell" data-i="${i}">${tpl(TX.sellConfirm||'Sell for ${gold}?',{gold:price})}</button>`:'')+(crk?repairBtn(run,i):''):''});
}
/* ---------- Common Quest reveal (12-12, David: "the augments shake for a few seconds then turn to mythics with a particle effect") ----------
   core.js cqComplete turns the Commons into Mythics as tier 8 starts and leaves run.mythFx (the sockets and bag slots that changed). Until the
   shop shows, they are drawn as the Commons they were (mythFrom). Then they shake for MYTH_SHAKE ms (harder near the end) while clicks and keys
   wait, then turn Mythic with a burst of pastel rainbow pixels (no pop-up: David 12-12). Reduced motion: no shake or burst, just the change. */
const MYTH_SHAKE=2600,MYTH_COLS=['#ffb8e6','#b8e8ff','#c8ffd8','#fff4b8','#d8c8ff','#ffffff'];
function mythFrom(run,kind,i){const f=run&&run.mythFx;if(!f)return null;const e=(f[kind]||[]).find(x=>x.i===i);return e?e.from:null}
const mythEls=f=>f.socks.map(x=>document.getElementById('aug'+x.i)).concat(f.bag.map(x=>document.querySelector('.bag button.bagged[data-i="'+x.i+'"]'))).filter(Boolean);
function mythBlock(e){if(G.mythT){e.stopPropagation();e.preventDefault()}}
for(const k of['pointerdown','click','keydown','contextmenu','dragstart'])document.addEventListener(k,mythBlock,true);
function mythReveal(run){const f=run.mythFx;if(!f||!f.socks||!f.bag){run.mythFx=null;return}
 G.mythT=performance.now();hideTip();const shake=!reduce;
 if(shake){for(const el of mythEls(f))el.classList.add('myth-shake');setTimeout(()=>{if(run.mythFx===f)for(const el of document.querySelectorAll('.myth-shake'))el.classList.add('myth-hard')},MYTH_SHAKE*.62)}
 setTimeout(()=>{if(G.run!==run){G.mythT=0;return}
  run.mythFx=null;G.mythT=0;render();saveRunSoon();play('tune');
  const els=f.socks.map(x=>document.getElementById('aug'+x.i)).concat(f.bag.map(x=>document.querySelector('.bag button.bagged[data-i="'+x.i+'"]'))).filter(Boolean);
  if(shake){for(const el of els){el.classList.add('myth-pop');el.addEventListener('animationend',()=>el.classList.remove('myth-pop'),{once:true})}mythBurst(els)}
 },shake?MYTH_SHAKE:300)}
/* The burst: 3-px pastel rainbow pixels thrown out of each card's art circle (and along the card), falling, in steps of 3 px. */
function mythBurst(els){const cv=document.createElement('canvas');cv.id='mythfx';const W=innerWidth,H=innerHeight;cv.width=W;cv.height=H;document.body.appendChild(cv);
 const g=cv.getContext('2d'),P=[];
 for(const el of els){const r=(el.querySelector('.ac-art')||el).getBoundingClientRect(),rc=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
  for(let k=0;k<46;k++){const a=Math.random()*Math.PI*2,v=120+Math.random()*320;P.push({x:cx,y:cy,vx:Math.cos(a)*v,vy:Math.sin(a)*v-120,c:MYTH_COLS[k%MYTH_COLS.length],t:.55+Math.random()*.6,s:Math.random()<.25?6:3})}
  for(let k=0;k<26;k++){const x=rc.left+Math.random()*rc.width,y=rc.top+(Math.random()<.5?0:rc.height);P.push({x,y,vx:(Math.random()-.5)*90,vy:(y>rc.top+1?60:-150)-Math.random()*90,c:MYTH_COLS[k%MYTH_COLS.length],t:.4+Math.random()*.5,s:3})}}
 let last=performance.now();const tick=now=>{const dt=Math.min(.05,(now-last)/1000);last=now;g.clearRect(0,0,W,H);let n=0;
  for(const p of P){p.t-=dt;if(p.t<=0)continue;n++;p.vy+=520*dt;p.vx*=1-1.6*dt;p.x+=p.vx*dt;p.y+=p.vy*dt;g.globalAlpha=Math.min(1,p.t*3);g.fillStyle=p.c;g.fillRect(Math.round(p.x/3)*3,Math.round(p.y/3)*3,p.s,p.s)}
  if(n)requestAnimationFrame(tick);else cv.remove()};requestAnimationFrame(tick)}
function augList(run,mode){
 if(G.cutting!=null&&!(run.bag&&run.bag[G.cutting]&&run.bag[G.cutting].id==='cutter'))G.cutting=null;   // the Bolt Cutter left the bag
 let h=`<section class="card sockets${mode==='prep'&&G.cutting!=null?' cutting':''}"><h3>${TX.augmentsTitle} <span>${t('augmentsHint',{used:run.augs.length,slots:run.slots,cap:run.endless?'∞':RULES.run.maxSlots})}</span></h3>`
  +(mode==='prep'&&G.cutting!=null?`<p class="cut-note">${esc((modOn(run,'cursed')&&TX.cutterPickCursed)||TX.cutterPick||'Bolt Cutter: click a glowing augment to remove its cap. Right-click to cancel.')}</p>`:'')+`<ol class="augs">`;
 run.augs.forEach((a,i)=>h+=augRow(a,i,run,mode));
 for(let i=run.augs.length;i<run.slots;i++)h+=isCracked(run,i)?`<li class="aug empty cracked"><span class="ord">${i+1}</span> ${TX.crackedEmpty||'Cracked'}${mode==='prep'?repairBtn(run,i):''}</li>`:`<li class="aug empty"><span class="ord">${i+1}</span> ${TX.emptySocket}</li>`;
 h+='</ol>';
 const tr=run.trophies.filter(id=>TROPHY[id]);
 const vo=(run.void||[]).filter(id=>AUG[id]);
 if(vo.length)h+=`<h3 class="void-h">${TX.voidTitle||'Void'} <span>${TX.voidHint||''}</span></h3><ol class="augs voids">${vo.map((id,k)=>augCard({id,kind:'owned',i:'v'+k,tag:'li',cls:' void',
  notes:(()=>{const d=AUG[id],st=srcState(run,'void:'+id);return d.info?`<em>${d.info(st,d.v)}</em>`:''})()})).join('')}</ol>`;
 const qd=Object.keys(run.questsDone||{}).filter(id=>AUG[id]&&!run.augs.some(x=>x.id===id));   // finished quests you sold: their reward stays
 if(tr.length||qd.length)h+=`<div class="trophies">${tr.map(id=>`<span data-tip="${esc(TROPHY[id].desc)}">${icon('trophies',id)}${TROPHY[id].name}</span>`).join('')}${qd.map(id=>`<span class="quest-kept" data-tip="${esc(terms(augDesc(AUG[id])))}">${tpl(TX.questKept||'{name}: done',{name:AUG[id].name})}</span>`).join('')}</div>`;
 return h+'</section>';
}
/* Power x Mult on one row and Last hit under it, below the ball stats on the left (filled by liveDom during a fight). */
function readoutHtml(){const S=G.S,L=G.phase==='fight'&&S&&!S.preview&&S.last;
 return `<div class="readout${G.phase==='fight'?'':' idle'}" id="readout" aria-live="off"><div class="ro pw"><small>${TX.readoutPower}</small><b id="roP">${L?num(L.p):'–'}</b></div><i>×</i><div class="ro ml"><small>${TX.readoutMult}</small><b id="roM">${L?'×'+num(L.m):'–'}</b></div><div class="ro dm"><small>${TX.readoutLast}</small><b id="roD">${L?fmt(L.d)+(L.c?'!':''):'–'}</b></div></div>`}
/* Your ball between fights (shop, trophy pick, payout): a small window onto the arena around the spot where your ball starts the next fight.
   It is drawn every frame by the arena's own code (pixel shading, floor shadow, the mouse light, weapons, HP number), so it is exactly how your
   ball will look when the fight starts, only standing still. Melee weapons turn at your Spin; Bows face right, toward the enemies; Fists carry
   no weapon. The badge in the corner is how many weapons you carry. Bottom of the left column. Set up by setupBallView() after each render. */
const BETWEEN=new Set(['prep','trophy','payout','victory']);
function ballBox(run){if(!run||!BETWEEN.has(G.phase))return'';const P=calcPlayer(run,null),W=P.W,n=W.fist||!W.type?0:P.blades;
 return `<section class="card ballbox"><div class="ballwin"><canvas id="ballcv" aria-hidden="true"></canvas>${n?`<i class="wcount" data-tip="${esc(tpl(TX.ballWeaponsTip||'{n} {weapons}',{n,weapons:n===1?(TX.weaponOne||'weapon'):(NX().blades||'Weapons').toLowerCase()}))}">×${n}</i>`:''}</div><div><small>${TX.yourBall}</small><b>${W.name}</b><span>${tpl(TX.ballBoxNote||'Tier {tier} · {stage}',{tier:run.tier,stage:stageName(run.stage)})}</span></div></section>`}
let BV=null;   // the your-ball window: canvas, ball, the part of the arena it shows, its own eased light
function setupBallView(){
 const c=$('#ballcv'),run=G.run||(G.phase==='title'&&c?pickRun():null);if(!c||!run){BV=null;return}   // title screen: the weapon you picked
 const P=calcPlayer(run,null),W=P.W,r=P.size,armed=!W.fist&&!!W.type,q=PXL||1;
 const out=!armed?0:W.type==='bow'?24:W.type==='shield'?14:P.reach+(W.type==='hammer'?8:2);   // how far the weapon reaches past the ball
 const half=Math.max(r+out+10,r*2.2),w=Math.ceil(half*2/q)*q,x=AW*.2,y=AH/2;   // the window: a square around your start spot, on the pixel grid
 const ox=Math.round((x-w/2)/q)*q,oy=Math.round((y-w/2)/q)*q;
 const b={id:'yourball',team:0,player:true,kind:'player',x,y,vx:0,vy:0,r,hp:P.hp,maxhp:P.hp,spd:P.spd,armor:P.armor,col:ballCol(run),alive:true,flash:0,ws:[]};
 if(armed)for(let i=0;i<P.blades;i++)b.ws.push(mkW(W.type,0,P.reach,P.spin,Object.assign({every:W.fireEvery},wOpt(W,i,P.blades,.5))));   // the same weapons the fight gives you
 const old=BV&&BV.c===c?BV:null;   // same canvas (a re-render that kept it): keep the weapons turning from where they were
 if(old&&old.b.ws.length===b.ws.length)b.ws.forEach((v,i)=>{v.ang=old.b.ws[i].ang});
 const css=c.clientWidth||96,px=Math.round(css*Math.min(2,window.devicePixelRatio||1));if(c.width!==px){c.width=px;c.height=px}
 BV={c,g:c.getContext('2d'),b,ox,oy,w,t:0,L:old?old.L:{x:lightAt.x,y:lightAt.y},V:old?old.V:{}};
 BV.V.ox=ox;BV.V.oy=oy;BV.V.w=w;BV.V.h=w;
}
function drawBallView(dt){
 if(!BV)return;const{c,g,b,ox,oy,w}=BV;if(!c.isConnected){BV=null;return}
 for(const v of b.ws)if(v.type!=='bow')v.ang+=v.spin*v.dir*dt;   // turning at your Spin, as in the fight
 {const p=MouseLight.get(),R=c.getBoundingClientRect();if(p&&R.width){BV.L.x=ox+(p.x-R.left)/R.width*w;BV.L.y=oy+(p.y-R.top)/R.height*w}}   // the shared mouse light, seen through the window at the window's scale
 const s=c.width/w,A=TH.arena,S={balls:[b],marks:[],t:BV.t+=dt},keep=[ctx,lightAt,frameL,dimNow,viewK];
 ctx=g;lightAt=BV.L;frameL=[];dimNow=0;viewK=s;b._lf=-1;   // the arena's drawing code, pointed at this window for a moment
 try{
  g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,c.width,c.height);g.setTransform(s,0,0,s,-ox*s,-oy*s);g.imageSmoothingEnabled=OPT.smoothImages!==false;
  g.fillStyle=A.floor;g.fillRect(ox,oy,w,w);
  if(IMG.floor)g.drawImage(IMG.floor,0,0,AW,AH);
  else if(A.dotsOpacity>0){g.fillStyle=rgba(A.dots,A.dotsOpacity);for(let X=Math.max(30,Math.ceil(ox/30)*30);X<Math.min(AW,ox+w+30);X+=30)for(let Y=Math.max(30,Math.ceil(oy/30)*30);Y<Math.min(AH,oy+w+30);Y+=30)g.fillRect(X-1,Y-1,2,2)}
  if(PXL)pixelPass(S,0,BV.V);else{drawShadows(S,g);if(!IMG['ball.player'])drawBody(b,0,g,null)}
  drawTop(b,S);for(const v of b.ws)drawWeapon(b,v);
  if(lightMode==='full'&&LT.ambient>.01){g.fillStyle=rgba('#05030a',Math.min(.85,LT.ambient));g.fillRect(ox,oy,w,w)}
 }finally{[ctx,lightAt,frameL,dimNow,viewK]=keep}
}
/* Stat boxes keep their text inside: a value too wide for its box (a long number, a cap, a change since the fight began) is zoomed down to fit. */
function fitStats(root){const els=[...(root||document).querySelectorAll('.stats dd,.stats dt')],z=els.map(el=>el.style.zoom);
 for(const el of els)el.style.zoom='';const m=els.map(el=>[el.clientWidth,el.scrollWidth]);   // all reset, then all measured: one page layout instead of one per box
 els.forEach((el,i)=>{const[w,need]=m[i];el.style.zoom=!w?z[i]:need>w+.5?Math.max(.45,(w-1)/need).toFixed(3):''})}   // measured at full size each time, then zoomed just enough
/* A stat's cap, shown after its value ("/760", or "no cap" after a cap Legendary). */
function capTxt(run,k){const u=uncapped(run,k),c=capOf(run,k);if(k==='armor')return `<i class="cap">${u?(TX.armorNoCap||'no max'):tpl(TX.armorCap||'max {cap}%',{cap:c})}</i>`;   // Armor is a flat number; its cap is a share of a hit, so it reads "max 70%", not "/70%"
 return `<i class="cap">${u?(TX.noCap||'no cap'):'/'+c}</i>`}   // no hint (owner's call)
const NX=()=>TX.statNamesExtra||{};
/* Tag counts (shown while you own Specialist or Tag Team): how many of your augments carry each tag; the most common is highlighted. */
function tagTracker(run){if(!run.augs.some(a=>a.id==='specialist'||a.id==='tagteam'))return'';const n={};for(const a of run.augs){const d=AUG[a.id];if(d)for(const g of d.tags)n[g]=(n[g]||0)+1}
 const ks=Object.keys(n).sort((a,b)=>n[b]-n[a]);if(!ks.length)return'';const top=n[ks[0]];
 return `<p class="tracker"><b class="hint" data-tip="${esc(TX.tagTip||'')}">${TX.tagsTitle||'Tags'}</b>${ks.map(k=>`<span class="${n[k]===top?'top':''}">${k} <em>${n[k]}</em></span>`).join('')}</p>`}
/* Event counts this fight (shown while you own an augment that counts them: Singularity, Eight-Ball Rack, Kinetic Battery). */
const TRACK={singularity:['hits','bounces','crits','collisions','kills'],rack:['collisions'],battery:['bounces']};
function trackKeys(run){const s=new Set();for(const a of run.augs)for(const k of TRACK[a.id]||[])s.add(k);return['hits','bounces','crits','collisions','kills'].filter(k=>s.has(k))}
/* Hover lists for the stats (Your ball card, shop and fight): every source of a stat and what it adds, with "(conditional: why)" on the ones that
   only apply sometimes. Sources: your weapon and the base rules, tune-ups, bosses beaten, what each augment, trophy or item adds at fight start
   (P.log), and in a fight the weapon's Ramp and what each source gained during it (S.dynStat). Power, Mult and Crit add the per-hit sources from
   statView() (core.js). V is statView(S, true). */
/* Stat hovers: a source name carries its colour between private-use marks (augments: rarity colour, trophies: gold, Legendary trophies:
   Legendary colour, items: theme.sourceColors.item, tune-ups: their colour). showTip turns the marks into coloured spans; only the name is coloured. */
const SRC_A='\uE000',SRC_B='\uE001',SRC_C='\uE002';
function srcColor(k){const d=AUG[k];if(d)return(DATA.rarities[d.rar]||{}).color||'';const tr=TROPHY[k];if(tr)return tr.legendary?((DATA.rarities.find(r=>r.name==='Legendary')||{}).color||TH.page.gold):TH.page.gold;if(ITEM[k])return(TH.sourceColors||{}).item||TH.page.gold;return''}
function paintSrc(s,c){return c&&TX.colorStatSources!==false?SRC_A+c+SRC_B+s+SRC_C:s}
function tipHtml(t){return esc(t).replace(/\uE000([^\uE001]*)\uE001([^\uE002]*)\uE002/g,(m,c,n)=>/^#[0-9a-fA-F]{3,8}$/.test(c)?'<b class="srcname" style="color:'+c+'">'+n+'</b>':n)}
function statTips(run,S,V,live){
 const P=S.P,W=P.W,t=run.tune,R=S.ramp||{},pr=RULES.player,N=TX.statNames,X=NX(),L={},CT=TX.condTag||'conditional';
 const add=(k,name,txt,cond)=>(L[k]||(L[k]=[])).push(name+': '+txt+(cond?' ('+CT+')':''));
 const nm=k=>{if(curseKey(k))return paintSrc(curseKey(k),srcColor(k.slice(6)));const d=AUG[k]||TROPHY[k]||ITEM[k];return d?paintSrc(d.name,srcColor(k)):k};   // 12-06 (David): source names in their colour
 const sg=(v,d)=>(v<0?'−':'+')+num(Math.abs(v))+(d||'');
 const pc=v=>sg(v*100,'%');
 const tune=(k,stat,txt)=>{const n=t[k]||0;if(n&&TUNE[k])add(stat,paintSrc(TUNE[k].name+(n>1?' ×'+n:''),TUNE[k].color||(DATA.tuneUps[k]||{}).color),txt(n*TUNE[k].amount))};
 add('hp',TX.baseLabel||'Base',num(pr.baseHp));tune('hp','hp',a=>sg(a));if(run.grown)add('hp',TX.bossesBeaten||'Bosses beaten',sg(bossHp(run)));
 add('pow',W.name,num(W.pow));tune('pow','pow',a=>sg(a));
 add('mult',TX.baseLabel||'Base','×1');
 add('crit',TX.baseLabel||'Base',num(pr.critChancePercent)+'%');tune('crit','crit',a=>sg(a,'%'));
 add('spd',W.name,num(W.spd));tune('spd','spd',a=>sg(a,'%'));
 if(!W.fist){add('spin',W.name,num(W.spin));tune('spin','spin',a=>sg(a,'%'));add('reach',W.name,num(W.reach));tune('reach','reach',a=>sg(a,'%'));add('blades',W.name,num(W.blades));tune('blade','blades',a=>sg(a))}
 tune('armor','armor',a=>sg(a));tune('regen','regen',a=>sg(a,'/s'));tune('cd','cool',a=>'−'+num(a)+'%');
 if(W.kb)add('kb',W.name,num(W.kb));tune('knock',W.fist?'impact':'kb',a=>sg(a,'%'));   // Bare Fists: Counterweight raises Impact
 if(W.impact||pr.impact)add('impact',W.name,num(W.impact+(pr.impact||0)));tune('impact','impact',a=>sg(a));
 if(W.type==='bow'||P.projExtra>0)add('volley',TX.baseLabel||'Base','1');
 const MAP={projExtra:'volley',cdr:'cool',cdX:'cool'},FR={crit:1};
 const LG=P.log||{};for(const id in LG)for(const k in LG[id]){const v=LG[id][k];
  if(k.startsWith('inc.')){const s=k.slice(4);add(MAP[s]||s,nm(id),pc(v))}
  else if(k.startsWith('more.')){const s=k.slice(5);add(MAP[s]||s,nm(id),'×'+num(v))}
  else add(MAP[k]||k,nm(id),FR[k]?pc(v):sg(v,k==='regen'?'/s':''))}
 if(live){const D=S.dynStat||{},tot={};for(const id in D)for(const k in D[id]){const q=D[id][k];tot[k]=(tot[k]||0)+q.tot;if(Math.abs(q.tot)<1e-6)continue;
   const g=k==='spd'||k==='crit'?pc(q.tot):sg(q.tot,k==='regen'?'/s':'');add(k,nm(id),g+' '+(TX.gainedFight||'this fight'))}
  const ramp=(k,v,f)=>{const r=v-(tot[k]||0);if(Math.abs(r)>1e-6)add(k,TX.rampLabel||'Ramp',f(r))};
  ramp('pow',R.pow||0,v=>sg(v));ramp('mult',R.mult||0,v=>sg(v));ramp('crit',R.crit||0,pc);ramp('spd',R.spd||0,pc);ramp('reach',R.reach||0,v=>sg(v));
  if(R.spin>1)add('spin',TX.rampLabel||'Ramp',pc(R.spin-1));if(R.armor>0){const rx=P.rampArmorX||1,raw=R.armor/rx,xtra=R.armor-raw;add('armor',TX.rampLabel||'Ramp',sg(raw));if(xtra>1e-6){const pn=nm('vplate'),L0=L.armor||(L.armor=[]),j=L0.findIndex(s=>s.startsWith(pn+': ')),base=(LG.vplate&&LG.vplate.armor)||0,line=pn+': '+sg(base+xtra);if(j>=0)L0[j]=line;else L0.push(line)}}/* 12-11 (David): Ramp shows only its own Armor; Abyssal Plate shows all the Armor it adds, its doubling of Ramp included */if(S.chill<1)add('spd',TX.chilledLabel||'Chilled','×'+num(S.chill))}
 if(V.fist>1)add('mult',W.name,'×'+num(V.fist)+' '+(TX.fistSpeedNote||'(Speed above base, body hits)'));
 for(const l of V.lines||[])add(l.stat,l.key&&l.id&&l.key!==l.id?nm(l.key)+' ('+nm(l.id)+')':nm(l.key),l.txt,l.cond);
 const capL=(k,c)=>{if(P.over&&P.over[c]>0)add(k,TX.capLabel||'Cap',tpl(TX.cappedAt||'capped at {cap} ({over} over)',{cap:capOf(run,c),over:num(P.over[c])}))};capL('spd','spd');capL('spin','spin');capL('blades','blades');
 if(run.override)for(const k in run.override)add(k,TX.adminLabel||'Admin','= '+num(run.override[k]));
 const note=(k,b)=>b>1e-6?'\n'+tpl(TX.condNote||'(+{v}): more when its conditional bonuses apply.',{v:num(b)}):'';
 if((run.void||[]).includes('vcontract')&&AUG.vcontract){const a=srcState(run,'void:vcontract'),cv=AUG.vcontract.v,cap=cv.tollMax>0?cv.tollMax:0,vn=nm('vcontract'),   // Vampiric Contract: store and next toll (Max HP lost for good is its statsFinal log line, "Vampiric Contract: −x")
   store=Math.floor(Math.min(cap||1e9,(a.store||0)+(live&&S.cStore||0)));
  L.hp.push(tpl(TX.contractStoredLine||'{name} stored: {store}{cap} extra health.',{name:vn,store,cap:cap?' / '+cap:''}))}   // next toll moved to the fight card (David 12-06)
 const out={};for(const k in L)out[k]=L[k].join('\n');
 out.pow=(out.pow||'')+note('pow',V.powB);out.mult=(TX.multOrder||'+Mult adds first, then ×Mult multiplies, top socket to bottom.')+'\n'+(out.mult||'')+note('mult',V.multB);
 out.hit=(TX.hitTip||'Power × Mult: one hit before Crits and enemy Armor.')+note('hit',V.hitB);
 out.armor=tpl(TX.armorCapTip||'',{cap:capOf(run,'armor')})+(out.armor?'\n'+out.armor:'');
 out.size=(TX.sizeTip||'How big your ball is, against a normal ball.')+(out.size?'\n'+out.size:'');
 out.cool=tpl(TX.coolTip||'Reduces the delay of recurring augments.',{cap:RULES.player.cooldownCapPercent==null?60:RULES.player.cooldownCapPercent})+(out.cool?'\n'+out.cool:'');
 return out;
}
const condEm=b=>b>1e-6?`<em class="cb">(+${num(b)})</em>`:'';
function statBlock(run){
 const S=shopState(run),P=S.P,W=P.W,N=TX.statNames,X=NX(),V=statView(S,true),T=statTips(run,S,V,false);
 const row=(k,v,cap,key,b)=>`<div${T[key]?` data-tip="${esc(T[key])}"`:''}><dt>${k}</dt><dd>${v}${condEm(b)}${cap?capTxt(run,cap):''}</dd></div>`;
 const volley=W.type==='bow'||P.projExtra>0||run.augs.some(a=>a.id==='sidearm'),blade=!W.fist&&!P.noWeapon;
 return `<section class="card" id="yourball"><h3>${TX.yourBall} <span>${W.name}${P.blades>1&&blade?' ×'+P.blades:''}</span></h3>
  <p class="ramp"><b class="hint" data-tip="${esc(tpl(TX.rampTip||'',{weapon:W.name,ramp:W.ramp}))}">${TX.rampLabel}</b> ${rich(W.ramp)}${P.rampX>1?' (×'+num(P.rampX)+')':''}. ${TX.rampResets}</p>
  <dl class="stats">${row(N.hp,P.hp,'','hp')}${row(N.power,num(V.pow),'','pow',V.powB)}${row(N.mult,'×'+num(V.mult),'','mult',V.multB)}${row(N.hit||'Hit',num(V.hit),'','hit',V.hitB)}${row(N.crit,Math.round(V.crit*100)+'%','','crit')}
  ${row(N.speed,Math.round(P.spd),'spd','spd')}${blade?row(N.spin,num(P.spin),'spin','spin')+row(N.reach,Math.round(P.reach),'','reach')+row(X.blades||'Blades',P.blades,'blades','blades'):''}${volley?row(X.volley||'Volley',1+P.projExtra,'volley','volley'):''}${row(N.armor,num(P.armor),'armor','armor')}${row(N.regen,num(P.regen)+'/s','','regen')}${P.cool!=null&&(Math.abs(P.cool-1)>1e-9||hasCooldownAug(run))?row(N.cool||'Cooldown',(P.cool<1?'−':'')+Math.round(Math.abs(1-P.cool)*100)+'%','','cool'):''}${W.fist&&!(P.kb>0)?'':row(N.knock||'Knockback',Math.round(P.kb),'','kb')}${row(N.impact||'Impact',Math.round(P.impact),'','impact')}${row(N.size||'Size',Math.round(P.size/RULES.player.radius*100)+'%','','size')}${run.augs.some(x=>AUG[x.id]&&AUG[x.id].tags.includes('swarm'))||(run.void||[]).some(id=>AUG[id]&&AUG[id].tags.includes('swarm'))?`<div data-tip="${esc(tpl(TX.minisCapTip||'Most Minis alive at once: {cap}.',{cap:RULES.minis.safetyLimit||60}))}"><dt>${N.minis||'Minis'}</dt><dd><i class="cap">${tpl(TX.minisCap||'max {cap}',{cap:RULES.minis.safetyLimit||60})}</i></dd></div>`:''}</dl>${tagTracker(run)}</section>`;
}
/* The next-fight card. Its tracker shows the tier's three fights (two circles and a diamond). In the shop, the current fight and the ones still ahead are
   buttons: pressing one previews that fight here and in the warm-up (G.peek), and the Fight button becomes "Jump to current". */
function nextCard(run,mode){
 const shop=mode==='prep',pk=shop&&G.peek!=null&&G.peek!==run.stage?G.peek:null,st=pk!=null?pk:run.stage;
 const enc=pk!=null?encAt(run,pk):run.enc,b=enc.boss&&BOSS[enc.boss];
 const steps=[0,1,2].map(i=>{
  const cls='step'+(i<run.stage?' done':i===run.stage?' now':' ahead')+(i===2?' boss':'')+(i===st?' sel':''),lbl=stageName(i);
  if(!shop||i<run.stage)return `<span class="${cls}"><i></i><span>${lbl}</span></span>`;
  const tip=i===run.stage?TX.previewCurrentTip||'Current fight':TX.previewTip||'Preview this fight';
  return `<button class="${cls}" data-act="peek" data-i="${i}" aria-pressed="${i===st}" data-tip="${esc(tip)}"><i></i><span>${lbl}</span></button>`}).join('<b class="step-line" aria-hidden="true"></b>');
 if(mode==='fight')return `<section class="card next compact${b?' is-boss':''}"><div class="head"><h2>${b?b.name:encSummary(enc)}</h2><div class="steps">${steps}</div></div>${b?`<p class="rule">${rich(b.rule)}</p>`:''}</section>`;   // fight: one thin row
 let h=`<section class="card next${b?' is-boss':''}${pk!=null?' peeking':''}"><div class="eyebrow"><span>${TX.chipTier} ${run.tier}${run.endless?' · '+TX.endless:''}</span>${pk!=null?`<span class="peek-tag">${TX.previewTag||'Preview'}</span>`:''}</div>
  <div class="steps">${steps}</div>`;
 /* Folded by default: the fight track, who you fight, Show more, your items and the Fight button. Show more opens the rules, notes and the bosses coming up
    (G.nextOpen, remembered). Your items always show. */
 const open=!!G.nextOpen;
 h+=`<div class="next-name"><h2>${b?b.name:encSummary(enc)}</h2><button class="fold-btn next-more" data-act="next-more" aria-expanded="${open}" aria-controls="nextmore"><span>${open?(TX.showLess||'Show less'):(TX.showMore||'Show more')}</span><i></i></button></div>
  <div class="fold${open?' open':''}" id="nextmore"${open?'':' inert'}><div class="next-more-body">`;
 if(b)h+=`<p class="rule">${rich(b.rule)}</p>${bossNotes(b)}${enc.list.length?`<p class="with">${TX.bossBrings} ${encSummary(enc)}.</p>`:''}`;
 else h+=encNotes(enc);
 // Coming up (next bosses) removed (David, 12-06)
 h+='</div></div>';   // end of the Show more part: items stay in view
 if(shop&&(run.bag||[]).length)h+=`<div class="bag"><b>${tpl(TX.bagTitle||'Items {n}/{max}',{n:run.bag.length,max:bagSize(run)})}</b> <span class="with">${TX.bagHint||'Switch on to use in the next fight.'}</span><div class="row">${run.bag.map((x,i)=>{
  if(x.aug){const mf=mythFrom(run,'bag',i),xid=mf||x.aug,a=AUG[xid];if(!a)return'';const room=run.augs.length<run.slots,cu=x.curse||(x.keep&&x.keep.curse);return `<button class="bagged ${RC(a.rar)}${cu?' cursed':''}${mf&&G.mythT?' myth-shake':''}" data-act="item-use" data-i="${i}" ${room?'':'aria-disabled="true"'} data-tip="${esc(a.name+': '+a.desc+' '+(cu?tpl(TX.curseTip||'Curse: {text}',{text:terms(curseText(cu))})+' ':'')+tpl(TX.bagAugInBag||'Bagged: click to socket. Right-click: sell for ${gold}.',{gold:sellValue(run,x.aug)})+(room?'':' '+(TX.bagAugNoRoom||'No free socket')))}">${icon('augments',xid)}${a.name}</button>`}
  if(x.id==='ticket'){const d=ITEM.ticket;return d?`<button class="ticket" data-act="item-use" data-i="${i}" ${run.shop&&run.shop.free?'disabled':''} data-tip="${esc(TX.ticketTip||d.desc)}">${icon('items','ticket')}${d.name}</button>`:''}
  const d=ITEM[x.id];return d?`<button data-act="item-use" data-i="${i}" aria-pressed="${x.id==='cutter'?G.cutting===i:!!x.use}" data-tip="${esc((TX.consumableTag||'Consumable')+': '+itemDesc(run,x.id)+(itemTip(run,x.id)?' '+itemTip(run,x.id):'')+' '+tpl(TX.itemSellTip||'Right-click: sell for ${gold}',{gold:Math.floor(d.cost/2)}))}">${icon('items',x.id)}${d.name}</button>`:''}).join('')}</div></div>`;
if(shop&&pk==null&&(run.void||[]).includes('vcontract')&&AUG.vcontract)h+=`<p class="toll">${esc(TX.contractNextToll||'Next Toll:')} <b>${esc(tpl(TX.contractNextTollValue||'{toll} Max HP',{toll:contractToll(AUG.vcontract.v,srcState(run,'void:vcontract'))}))}</b></p>`;   // Vampiric Contract next toll (David 12-06)
if(shop)h+=pk!=null?`<button class="go back" data-act="peek" data-i="${run.stage}" data-primary>${TX.jumpToCurrent||'Jump to current'}</button>`:`<button class="go" data-act="fight" data-primary>${TX.fightButton}</button>`;
 return h+'</section>';
}
/* Shop odds beside the Augments title (David 12-07, after TFT's shop odds): a pixel gem in each rarity's metal and the chance that one offer is
   that rarity at this tier (core's shopOdds, Rare Taste included). A chance under 1% shows as <1%. */
function oddsGem(i){const m=(DATA.rarities[i]||{}).metal||['#fff','#aaa','#555'];let r='';
 for(let y=0;y<5;y++)for(let x=0;x<5;x++){if(Math.abs(x-2)+Math.abs(y-2)>2)continue;const c=x===1&&y===1?'#fff':x+y<=3?m[0]:x+y>=5?m[2]:m[1];r+=`<rect x="${x}" y="${y}" width="1" height="1" fill="${c}"/>`}
 return `<svg class="gem" viewBox="0 0 5 5" shape-rendering="crispEdges" aria-hidden="true">${r}</svg>`}
function shopOddsRow(run){const L=shopOdds(run);if(!L.length)return'';
 const tip=tpl(TX.shopOddsTip||'Shop odds at tier {tier}',{tier:run.tier});
 return `<span class="odds" data-tip="${esc(tip)}" aria-label="${esc(tip)}">${L.map(o=>{const R=DATA.rarities[o.i],v=Math.round(o.p*100);
  return `<span class="odd ${RC(o.i)}" title="${esc(R.name)}">${oddsGem(o.i)}<b style="color:${R.color}">${v<1?'&lt;1':v}%</b></span>`}).join('')}</span>`}
/* The shop's Lock button: locked shops come back after the next fight; a kept shop can't be locked again. */
function lockBtn(sh){const k=!!sh.kept,l=!!sh.locked;return `<button class="lock${l?' on':''}" data-act="lock" aria-pressed="${l}" ${k?'disabled':''} data-tip="${esc(k?(TX.lockKeptTip||''):(TX.lockTip||''))}">${k?(TX.lockKept||'Kept'):l?(TX.lockOn||'Locked'):(TX.lockOff||'Lock')}</button>`}
function shopCard(run){
 const sh=run.shop,full=run.augs.length>=run.slots,E=RULES.economy,bagOk=(run.bag||[]).length<bagSize(run)&&!(run.bag||[]).some(x=>x.aug);
 let h=`<section class="card shop"><div class="shop-h"><h3>${TX.shopTitle} <b class="money">$${run.gold}</b>${sh.free?`<em class="free">${TX.shopFree||'Free!'}</em>`:''}</h3>${run.augs.length?sellBin():''}${bagBin()}<span class="shop-btns">${lockBtn(sh)}<button class="reroll" data-act="reroll" ${run.gold<sh.reroll?'disabled':''}>${TX.reroll} <b>$${sh.reroll}</b></button></span></div>`;
 {const int=Math.min(run.intCap,Math.floor(run.gold/E.interestPerGold));   // interest, under the header: its max and what the next payout adds
  h+=`<p class="interest"><b class="hint" data-tip="${esc(t('shopInterestTip',{per:E.interestPerGold}))}">${TX.shopInterest}</b><span>${t('shopInterestMax',{cap:run.intCap})}</span><span class="next">${t('shopInterestNext',{now:int})}</span></p>`}
 h+=`<div class="shop-subrow"><h4 class="shop-sub">${TX.shopAugments||'Augments'}</h4>${shopOddsRow(run)}</div><div class="offers">`;   // reroll in the top right corner
 sh.offers.forEach((o,i)=>{const d=AUG[o.id];if(!d)return;const c=augCost(run,o.id);
  const btn=`<button class="buy" data-act="buy" data-i="${i}" ${o.sold||full||run.gold<c?'disabled':''}>${o.sold?`<small>${TX.sold}</small>`:full?`<small>${TX.noSocket}</small>`:`<small>${TX.buy}</small><b>$${c}</b>`}</button>`;
  if(o.sealed&&!o.sold){h+=sealedCard(d.rar,i,btn);return}   // Sealed Shop: face down until bought
  const ct=o.curse?esc(tpl(TX.curseTip||'Curse: {text}',{text:terms(curseText(o.curse))})):'';
  h+=augCard({id:o.id,kind:'offer',i,tag:'div',cls:(o.sold?' sold':'')+(o.curse?' cursed':''),attrs:(o.sold?'':` data-offer="${i}"`)+(ct?` data-tip="${ct}"`:''),tipExtra:ct,
   foot:`<button class="buy" data-act="buy" data-i="${i}" ${o.sold||full||run.gold<c?'disabled':''}>${o.sold?`<small>${TX.sold}</small>`:full?`<small>${TX.noSocket}</small>`:`<small>${TX.buy}</small><b>$${c}</b>`}</button>`})});   // drag the card onto the bag in the header to buy it into the item bag
 h+=`</div><h4 class="shop-sub">${TX.shopAccessories||'Accessories'}</h4><div class="tunes">`;
 sh.tunes.forEach((tu,i)=>{const d=TUNE[tu.k],c=tuneCost(run,tu.k);
  h+=`<div class="tune${tu.sold?' sold':''}${d.cap?' cap':''}" data-tilt="flat"${tuneStyle(tu.k)}><i class="tu-fx" aria-hidden="true"></i>${icon('tuneUps',tu.k)}<div><b>${d.name}</b><span>${tuneText(tu.k)}${tu.k==='slot'?'':TX.tuneUpSuffix}</span></div><button class="buy" data-act="tune" data-i="${i}" ${tu.sold||run.gold<c?'disabled':''}>${tu.sold?TX.sold:'$'+c}</button></div>`});
 h+='</div>';
 if(sh.items&&sh.items.length){const full=(run.bag||[]).length>=bagSize(run);h+=`<div class="tunes items">`;
  sh.items.forEach((o,i)=>{const d=ITEM[o.id];if(!d)return;h+=`<div class="tune${o.sold?' sold':''}" data-tilt="flat"><i class="tu-fx" aria-hidden="true"></i>${icon('items',o.id)}<div><b>${d.name}<em class="ctag" data-tip="${esc(TX.consumableTip||'')}">${TX.consumableTag||'Consumable'}</em></b><span${itemTip(run,o.id)?` data-tip="${esc(itemTip(run,o.id))}"`:''}>${rich(itemDesc(run,o.id))}</span></div><button class="buy" data-act="item" data-i="${i}" ${o.sold||full||run.gold<itemCost(run,o.id)?'disabled':''}>${o.sold?TX.sold:full?(TX.bagFull||'Bag full'):'$'+itemCost(run,o.id)}</button></div>`});h+='</div>'}
 return h+'</section>';
}
/* Item hints for your current weapon (shop and bag): Ramp Oil shows your Ramp with it, Twin Kit how many weapons you would carry. */
function itemTip(run,id){const d=ITEM[id];if(!d||!run)return'';const W=WEAPONS[run.weapon];
 if(id==='cutter'){const n=run.augs.filter(cutOk).length;return n?tpl(TX.cutterCount||'{n} of your augments can be cut.',{n}):((modOn(run,'cursed')&&TX.cutterNoneCursed)||TX.cutterNone||'None of your augments has a cap to cut.')}
 if(id==='rampoil')return tpl(TX.itemRampTip||'Your {weapon}: {ramp}.',{weapon:W.name,ramp:rampWith(W,d.v)});
 if(id==='twinkit'){const P=calcPlayer(run,null);return tpl(TX.itemWeaponsTip||'Weapons: {now} → {then}.',{now:P.blades,then:Math.min((RULES.uncapped||{}).blades||16,P.blades*(d.v.mult||2))})}
 return''}
/* Tune-up text: the stat word gets its colour and a hover hint. Glossary keywords (Power, Crit...) already get both from rich(); the rest (Max HP,
   Speed, Spin, HP/s, the cap tune-ups' "max ..." words) use the tune-up's own "stat", "color" and "tip" in the data. */
/* An item's card text; cursedText replaces it while Cursed Stock is on (Bolt Cutter, 12-11). */
function itemDesc(run,id){const d=ITEM[id],c=(DATA.consumables[id]||{}).cursedText;return c&&modOn(run,'cursed')?tpl(c,d.v||{}):d.desc}
function tuneText(k){
 const d=DATA.tuneUps[k]||{},s=terms(TUNE[k].desc),st=terms(d.stat);
 if(!st||KW[st])return rich(s);
 const m=new RegExp('((?:[+×-]\\s?)?\\d[\\d.]*%?\\s)?'+st.replace(/[.*+?^${}()|[\]\\/]/g,'\\$&')).exec(s);
 if(!m)return rich(s);
 const tp=TUNE[k].tip;return rich(s.slice(0,m.index))+`<b class="kw" style="color:${d.color||'inherit'}"${tp?` data-tip="${esc(tp)}"`:''}>${m[0]}</b>`+rich(s.slice(m.index+m[0].length));
}
/* Each tune-up box takes a faint hue of its stat's colour (data "color"): the pixel frame drawn for it by pixelFrames(), or a tinted background without pixel panels. */
function tuneStyle(k){const c=(DATA.tuneUps[k]||{}).color;return c?` style="--tu:${c}${PXF['tu-'+k]?';border-image-source:var(--pf-tu-'+k+')':''}"`:''}
/* Title screen. Left: the weapon you picked (its one-sentence description, a window onto your ball holding it, its base stats and its Ramp), the
   difficulty modifiers switched on and off right there, and Start run. Right: the weapons with Best beside the heading (a click picks one, it does not start the run).
   The rules and the glossary moved to the Rules panel (rulesHtml()), opened by the Rules button in the header between Pause and the achievements. */
const pickW=()=>WEAPONS[G.pick]?G.pick:Object.keys(WEAPONS)[0];
let PICKRUN=null;   // a throwaway new run of the picked weapon with the current modifiers, only for the preview window (setupBallView)
function pickRun(){const w=pickW(),key=w+'|'+JSON.stringify(PROF.mods);if(!PICKRUN||PICKRUN.key!==key)PICKRUN={key,run:newRun(w,1,PROF.mods)};return PICKRUN.run}
function pickStats(k){const w=WEAPONS[k],N=SN0,T=s=>terms(s,k),c=n=>KW[T(n)]?` style="color:${KW[T(n)]}"`:'',row=(n,v)=>`<div><dt${c(n)}>${esc(T(n))}</dt><dd>${v}</dd></div>`;
 return row(N.power,w.pow)+(w.fist?'':row(N.spin,w.spin)+row(N.reach,w.reach))+row(N.speed,w.spd)+(w.kb?row(N.knock||'Knockback',w.kb):'')+(w.impact?row(N.impact||'Impact',w.impact):'')+(w.blades>1?row(NX().blades||'Weapons',w.blades):'')}
/* A weapon card on the title screen: picture and name only, on the purple button (David, 12-04). Hovering plays the weapon's own move (style.css
   "weapon cards: hover moves") and the card glows in the weapon's colour. The markup gives the CSS something to move:
     .wi     the pose (turns the weapon)          .wj   the one-off action after the turn (spear poke, hammer slam)
     .wd1/2  Twin Daggers, the picture split into its two daggers, so they can cross into an X
     .wi-alt Bow, the loaded bow picture (assets.images.weaponHover, rules.feel.weaponHover.bowArrow picks undrawn or drawn)
     .wi-shine a sweep of light for the weapons in rules.feel.weaponHover.shine, masked by assets.images.weaponHover.shine (only the metal: tools/shine-masks.py) */
const WHOV=Object.assign({bowArrow:'undrawn',shine:['sword','fists']},RULES.feel.weaponHover||{});
function weaponCard(k){const w=WEAPONS[k],src=((AS.images.icons||{}).weapons||{})[k],sel=k===pickW(),img=icon('weapons',k),H=AS.images.weaponHover||{};
 const shine=src&&WHOV.shine.includes(k)?'<i class="wi-shine" aria-hidden="true"></i>':'';
 const inner=k==='daggers'&&img?`<span class="wd wd1">${img}${shine}</span><span class="wd wd2">${img}${shine}</span>`:img+shine;   // each dagger carries its own shine, so it crosses with it
 const alt=k==='bow'&&(H.bowLoaded||H.bowDrawn)?`<img class="icon wi-alt" src="${esc(WHOV.bowArrow==='drawn'?H.bowDrawn||H.bowLoaded:H.bowLoaded||H.bowDrawn)}" alt="">`:'';
 return `<button class="weapon wcard${sel?' sel':''}" data-act="weapon" data-w="${k}" aria-pressed="${sel}"><span class="wi-box" aria-hidden="true"><span class="wi"${src?` style="--src:url('${esc(src)}');--shm:url('${esc((H.shine||{})[k]||src)}')"`:''}><span class="wj">${inner}${alt}</span></span></span><b class="wc-name">${w.name}</b></button>`}
function titleLeft(){
 const k=pickW(),w=WEAPONS[k],m=PROF.mods,T=diffOf(m),sv=savedRun(),saved=!!sv,go=cls=>`<button class="go start ${cls}" data-act="start"${saved||cls!=='start-bot'?'':' data-primary'}>${esc(TX.startRun||'Start run')}</button>`;
 return `<section class="card pick" id="pickcard"><div class="pick-h"><h2>${w.name}</h2>${go('start-top')}</div><p class="pick-desc">${rich(terms(w.blurb,k))}</p>
  <div class="pick-top"><div class="ballwin"><canvas id="ballcv" aria-hidden="true"></canvas>${w.blades>1?`<i class="wcount">×${w.blades}</i>`:''}</div><dl class="pickstats">${pickStats(k)}</dl></div>
  <p class="ramp"><b class="hint" data-tip="${esc(tpl(TX.rampTip||'',{weapon:w.name,ramp:w.ramp}))}">${TX.rampLabel}</b> ${rich(terms(w.ramp,k))}. ${TX.rampResets}</p></section>
 <section class="card diffcard pickdiff" style="--dc:${T.ball}"><h3>${TX.modsCardTitle||'Difficulty'} <span class="diffname">${ballDot(T.ball)}${esc(T.name)}</span><em>${esc(tpl(TX.modsTotal||'{n} points',{n:modPoints(m)}))}</em></h3>
  <ul class="modlist">${MOD_IDS.map(id=>{const on=!!m[id];return `<li><button class="modrow${on?' on':''}" data-act="mod-toggle" data-id="${id}" role="switch" aria-checked="${on}"><span class="mtog" aria-hidden="true"><i></i></span><b>${esc(MODS[id].name)}</b><em>${esc(tpl(TX.modsPoints||'{n} pts',{n:MODS[id].points||0}))}</em><span class="mtxt">${esc(modText(id))}</span></button></li>`}).join('')}</ul></section>
 ${saved?runBox(sv,go('start-bot')):go('start-bot')}`}
/* With a saved run, the bottom of the left column holds Start run (full width) and under it a smaller Continue with the run's weapon and
   tier/fight beside it (David's wireframe, 12-16). It stays stuck to the bottom of the column, so the Start run in the weapon card is not needed. */
function runBox(sv,start){const r=sv.run,W=WEAPONS[r.weapon];
 return `<section class="runbox">${start}<div class="resume"><button class="go" data-act="resume" data-primary>${TX.continueRun}</button><div><b>${W.name}${modPoints(r.mods)?' '+diffTag(r.mods):''}</b><span>${sv.phase==='victory'?TX.continueEndless:tpl(TX.ballBoxNote,{tier:r.tier,stage:stageName(r.stage)})}</span></div></div></section>`}
/* Best: the furthest fight reached ("Best: Tier 9 Fight 1"); older saves only know the highest boss beaten, so they show that boss. */
function bestLine(){const n=LS().bestFight||(G.best?G.best*3+2:0);return n?t('bestRun',{tier:Math.floor(n/3),stage:stageName(n%3)}):''}
/* Start run sits at the bottom of the left column; when the column is too short to show it without scrolling, it moves to the top right of the
   weapon card instead (class "tight"). Checked after every title render and on resize. */
function pickWeapon(k){if(!WEAPONS[k]||G.phase!=='title')return;G.pick=k;savePrefs();
 const keep=left.scrollTop;left.innerHTML=titleLeft();left.scrollTop=keep;
 for(const b of document.querySelectorAll('#side .weapon')){const on=b.dataset.w===k;b.classList.toggle('sel',on);b.setAttribute('aria-pressed',on)}
 setupBallView();fitPick();fixTips();
 if(!window.matchMedia('(min-width: 900px)').matches){const c=$('#pickcard');if(c)c.scrollIntoView({block:'start',behavior:reduce?'auto':'smooth'})}}   // phones: the preview sits under the weapons
function fitPick(){if(G.phase!=='title')return;left.classList.remove('tight');if($('#left .runbox'))return;if(left.scrollHeight>left.clientHeight+1)left.classList.add('tight')}
/* The Rules panel: the rules line and the glossary that used to fill the title screen's left column. */
function rulesHtml(){return `<p>${rich(TX.howBody)}</p><dl class="gloss">${Object.keys(KDEF).filter(k=>k[0]!=='_').map(k=>`<div><dt${KW[k]?' style="color:'+KW[k]+'"':''}>${k}</dt><dd>${tpl(KDEF[k])}</dd></div>`).join('')}</dl>`}
function openRules(){let m=$('#rulespanel');if(!m){m=document.createElement('div');m.id='rulespanel';m.className='modal';m.hidden=true;document.body.appendChild(m);m.addEventListener('click',e=>{if(e.target===m)closeRules()})}
 if(G.settingsOpen)closeSettings();if(G.modsOpen)closeMods();G.rulesOpen=true;G.rulesPaused=G.phase==='fight'&&!G.paused;if(G.rulesPaused){G.paused=true;renderCtl()}
 m.innerHTML=`<div class="sheet rulessheet" role="dialog" aria-modal="true" aria-labelledby="rules-title"><h2 id="rules-title">${esc(TX.howTitle||'Rules')}</h2><div class="rules-body">${rulesHtml()}</div><div class="row end"><button class="go" data-act="rules-close">${esc(TX.modsDone||'Done')}</button></div></div>`;
 m.hidden=false;fixTips();const c=m.querySelector('[data-act="rules-close"]');if(c)c.focus({preventScroll:true})}
function closeRules(){G.rulesOpen=false;const m=$('#rulespanel');if(m)m.hidden=true;if(G.rulesPaused){G.rulesPaused=false;G.paused=false;renderCtl()}const b=$('[data-act="rules"]');if(b)b.focus({preventScroll:true})}
function titlePanel(){
 let h='';   // New run block and Continue removed from here (12-16): Continue sits under Start run on the left, Best beside the heading
 if(G.assetErrors.length)h+=`<section class="card warn"><h3>Some files did not load</h3><p>The game is using its built-in look for these. Check the paths in game-data.json:</p><ul>${G.assetErrors.map(s=>`<li>${s}</li>`).join('')}</ul></section>`;
 h+=`<section class="card weaponsbox"><h3>${TX.pickWeapon} <span>${TX.pickWeaponHint}</span>${bestLine()?`<span class="best">${bestLine()}</span>`:''}</h3><div class="weapons">`;
 for(const k of Object.keys(WEAPONS)){const w=WEAPONS[k];
  h+=weaponCard(k)}
 h+=`</div></section>`;
 return h;
}
/* In a fight: your ball (HP, ramp, live stats, trackers) on the left; the fight card and augments on the right. */
function fightBall(run){
 const S=G.S,N=TX.statNames,tk=trackKeys(run),caps={speed:'spd',spin:'spin'};
 return `<section class="card ballcard"><h3>${TX.yourBall} <span>${S.P.W.name}</span>
   <button class="fold-btn" data-act="stats" aria-expanded="${G.statsOpen}" aria-controls="livestats">${TX.statsToggle||'Stats'}<i></i></button></h3>
  <div class="hpbar"><i id="hpfill"></i><i id="hpblood"></i><b id="hptxt"></b></div><p class="ramp" id="rampline"></p>
  <div class="fold${G.statsOpen?' open':''}" id="livestats"><div><dl class="stats livegrid">${LIVE.filter(l=>!(S.P.W.fist&&(l[0]==='spin'||l[0]==='reach'))&&!(l[0]==='cool'&&!(Math.abs((S.P.cool==null?1:S.P.cool)-1)>1e-9||hasCooldownAug(G.run)))).map(l=>`<div id="ls-${l[0]}"${l[0]==='minis'?' hidden':''}><dt>${N[l[0]]||l[0]}</dt><dd><b>–</b>${caps[l[0]]?capTxt(run,caps[l[0]]):''}<span class="sd">${l[5]?'<em class="cb"></em>':''}<small></small></span></dd></div>`).join('')}</dl></div></div>
  ${tk.length?`<p class="tracker" id="evtrack"><b>${TX.eventsTitle||'This fight'}</b>${tk.map(k=>`<span data-ev="${k}">${(TX.eventNames||{})[k]||k} <em>0</em></span>`).join('')}</p>`:''}${tagTracker(run)}</section>`;
}
function fightPanel(run){return nextCard(run,'fight')+adminCard(run)+augList(run,'fight')}
function renderCtl(){
 $('#speed').innerHTML=[1,2,4,8].map(v=>`<button data-act="speed" data-v="${v}" aria-pressed="${G.speed===v}">${v}×</button>`).join('');
 $('#pause').textContent=G.paused?TX.resume:TX.pause;$('#pause').setAttribute('aria-pressed',G.paused);
 {const rb2=$('#rules-btn');if(rb2)rb2.textContent=TX.rulesButton||'Rules'} {const mb=$('#mute');if(mb){mb.textContent=G.muted?TX.soundOff:TX.soundOn;mb.setAttribute('aria-pressed',!G.muted)}}
 {const lb=$('#light');if(lb){lb.textContent=lightMode==='full'?(TX.lightFull||'Lighting: Full'):(TX.lightSimple||'Lighting: Simple');lb.setAttribute('aria-pressed',lightMode==='full')}}
 const rb=$('#restart');if(rb){rb.hidden=!G.run;rb.classList.toggle('armed',!!G.restartArmed);rb.setAttribute('data-tip',TX.restartHint||'Hold R to restart');$('#restart-label').textContent=G.restartArmed?(TX.restartConfirm||'Restart run?'):(TX.restart||'Restart')}
 const ab=$('#admin');if(ab){ab.hidden=!!(DATA.admin&&DATA.admin.showToggle===false);ab.textContent=TX.adminButton||'Admin';ab.setAttribute('aria-pressed',G.admin)}
}
function renderChips(){
 const run=G.run;
 chips.innerHTML=run?`${modPoints(run.mods)?diffTag(run.mods,true):''}<span>${TX.chipTier} <b>${run.tier}</b></span><span>${stageName(run.stage)}</span><span class="gold">$<b id="goldchip">${run.gold}</b></span>`:`<span>${TX.chipDemo}</span>`;
}
function renderOverlay(){
 const run=G.run;let h='';
 if(G.phase==='payout'||G.phase==='victory'){
  const p=G.pay,bn=G.lastBoss&&BOSS[G.lastBoss]?BOSS[G.lastBoss].name:'';
  h=`<div class="sheet"><div class="eyebrow">${G.phase==='victory'?TX.victoryEyebrow:G.wasBoss?TX.payBossBeaten:TX.payFightWon}</div>
   <h2>${G.phase==='victory'?t('victoryTitle',{boss:bn}):TX.payoutTitle}</h2>
   <ul class="pay">${p.lines.map(l=>`<li><span>${l[0]}</span><b>+$${l[1]}</b></li>`).join('')}<li class="tot"><span>${TX.payoutTotal}</span><b>+$${p.total}</b></li></ul>`+(p.contract&&p.contract.execs>0?`<p class="crackline contractline">${esc(tpl(p.contract.gained>=1?(TX.payContractStore||'Executions: {n}, stored {gained} Max HP.'):(TX.payContractFull||'Executions: {n}, store full.'),{n:p.contract.execs,gained:Math.round(p.contract.gained)}))}</p>`:'')+(p.contract&&p.contract.toll!=null?`<p class="crackline contractline">${esc(tpl(TX.payContract||'Vampiric Contract took {toll} Max HP.',{toll:Math.round(p.contract.empty?p.contract.lost:p.contract.toll)}))}</p>`:'')+(p.crack!=null?`<p class="crackline">${esc(tpl(TX.payCracked||'Socket {n} cracked',{n:p.crack+1,percent:MODS.fragile.v.belowPercent}))}</p>`:'');
  h+=breakdown(G.S,run);
  if(G.phase==='victory')h+=runStats(run)+`<div class="row"><button class="go" data-act="endless" data-primary>${TX.keepGoing}</button><button data-act="title">${TX.newRun}</button></div>`;
  else h+=`<button class="go" data-act="continue" data-primary>${run.pending?TX.pickTrophyButton:TX.toShop}</button>`;
  h+='</div>';
 }else if(G.phase==='prep'&&run&&run.market){
  h=`<div class="sheet market"><div class="eyebrow">${TX.marketEyebrow||'Choose one. No rerolls.'}</div><h2>${TX.nightMarket||'Night Market'}</h2><div class="offers">${run.market.map(id=>augCard({id,kind:'offer',tag:'div',
   foot:`<button class="buy" data-act="void-pick" data-id="${id}"><small>${TX.take||'Take'}</small></button>`})).join('')}</div></div>`;
 }else if(G.phase==='prep'&&run&&run.toxinPick&&!G.mythT){   // Venom Gland's toxin (Common Quest, David 12-12): like the Night Market
  const fr=AUG[run.toxinPick.from];
  h=`<div class="sheet market toxin"><div class="eyebrow">${esc(tpl(TX.toxinEyebrow||'{name} turns Mythic. Choose one.',{name:fr?fr.name:''}))}</div><h2>${TX.toxinTitle||'Choose a toxin'}</h2><div class="offers">${run.toxinPick.offers.map(id=>augCard({id,kind:'offer',tag:'div',
   foot:`<button class="buy" data-act="toxin-pick" data-id="${id}"><small>${TX.take||'Take'}</small></button>`})).join('')}</div></div>`;
 }else if(G.phase==='trophy'){
  const LG=!!run.pendingL;   // after an endless boss: legendary trophies
  h=`<div class="sheet${LG?' legendary':''}"><div class="eyebrow"><span>${String(t('trophyEyebrow',{hp:run.lastBossHp||RULES.player.hpPerBossBeaten})).replace(/\+\s?\d+\s?Max HP/,m=>`<b class="hp-gain">${m}</b>`)}</span></div><h2>${LG?(TX.legendaryTitle||'Choose a legendary trophy'):TX.trophyTitle}</h2><div class="trophy-pick">${run.pending.map(id=>`<button data-act="trophy" data-id="${id}"${TROPHY[id].legendary?' class="legendary"':''}>${icon('trophies',id)}<b>${TROPHY[id].name}</b><span>${rich(TROPHY[id].desc)}</span></button>`).join('')}</div></div>`;
 }else if(G.phase==='over'){
  const b=run.enc.boss&&BOSS[run.enc.boss];
  h=`<div class="sheet"><div class="eyebrow">${TX.overEyebrow}</div><h2>${b?t('overTitleBoss',{tier:run.tier,boss:b.name}):t('overTitle',{tier:run.tier})}</h2>${runStats(run,G.S)}${breakdown(G.S,run)}<div class="row"><button class="go" data-act="title" data-primary>${TX.newRun}</button></div></div>`;
 }
 if(typer)typer.cancel();
 overlay.innerHTML=h;overlay.hidden=!h;
 if(h&&G.sheetId&&G.sheetId!==G.typedId){G.typedId=G.sheetId;typeSheet()}
}
/* Damage breakdown after a fight (payout, victory and game over). core.js records, for every point of damage, who dealt it (S.dmgBy 'src:' and 'aug:')
   and how much each boost added to the hits it touched ('boost:'), plus how often each augment triggered (S.trig). Boosts overlap, so the
   "Added by" column can add up to more than the total. Owned augments that neither dealt nor added damage are listed at the end. */
function breakdown(S,run){
 if(!S||!S.dmgBy||!(S.dmg>0))return'';
 const N=TX.sourceNames||{},W=WEAPONS[run.weapon],B=S.dmgBy,T=S.trig||{},total=S.dmg;
 const name=k=>{const [g,id]=k.split(':');if(g==='aug'||g==='boost'){const d=AUG[id]||TROPHY[id]||ITEM[id];if(d)return d.name}
  if(id==='weapon'||(id==='body'&&W.fist)||(id==='proj'&&W.type==='bow'))return W.name;return N[id]||id};
 const idOf=k=>k.split(':')[1],trig=k=>{const n=T[idOf(k)];return n?' · '+tpl(TX.breakdownTriggered||'{n}×',{n}):''};
 const rows=(keys,plus)=>keys.map(k=>{const v=B[k],w=Math.min(100,v/total*100);
  return`<li style="--w:${w.toFixed(1)}%"><span>${name(k)}<small>${trig(k)}</small></span><b>${plus?'+':''}${fmt(v)}${plus?'':`<small> ${Math.round(w)}%</small>`}</b></li>`}).join('');
 const keys=Object.keys(B).filter(k=>B[k]>=.5),dealt=keys.filter(k=>!k.startsWith('boost:')).sort((a,b)=>B[b]-B[a]),added=keys.filter(k=>k.startsWith('boost:')).sort((a,b)=>B[b]-B[a]);
 const LG=(S.P&&S.P.log)||{},X=NX(),SN=TX.statNames;
 const statName={hp:SN.hp,pow:SN.power,mult:SN.mult,crit:SN.crit,critMult:X.critMult||'Crit multiplier',spd:SN.speed,spin:SN.spin,reach:SN.reach,armor:SN.armor,regen:SN.regen,kb:SN.knock||'Knockback',impact:SN.impact||'Impact',blades:X.blades||'Blades',size:X.size||'Size',projExtra:X.volley||'Volley',projBounce:X.projBounce||'Projectile bounces',bounceX:X.bounceX||'Bounce count',rampX:SN.ramp||TX.rampLabel||'Ramp',poisonX:X.poisonX||'Poison damage',burnX:X.burnX||'Burn damage',frozenX:X.frozenX||'Damage to Frozen'};
 const sv=(k,v)=>k==='crit'?(v>0?'+':'')+Math.round(v*100)+'%':k==='regen'?(v>0?'+':'')+num(v)+'/s':(v>0?'+':'')+num(v);
 const HS=S.hitStat||{},DS=S.dynStat||{},NH=S.hookHits||0,dsName={pow:SN.power,mult:SN.mult,crit:SN.crit,spd:SN.speed,spin:SN.spin,reach:SN.reach,armor:SN.armor,regen:SN.regen};
 const srcText=id=>{const d=DATA.augments[id]||DATA.trophies[id]||(DATA.consumables||{})[id];return d&&d.text||''};
 const isX=id=>/×(\{|\d|Mult)/.test(srcText(id));   // a ×Mult source shows its factor; a +Mult source shows what it added
 const dv=(k,v)=>k==='crit'||k==='spd'?(v>0?'+':'')+Math.round(v*100)+'%':k==='regen'?(v>0?'+':'')+num(v)+'/s':(v>0?'+':'')+num(v);
 /* One line per source: what it added at fight start (P.log), what it added to the hits it touched (per hit, on n of all hits), and what it gained
    during the fight (dynStat: "gained", or "up to" when it went back down, like Adrenaline). */
 const order=[...new Set(run.augs.map(a=>a.id).concat(Object.keys(LG),Object.keys(HS),Object.keys(DS)))];
 const statLines=order.map(id=>{const L=LG[id]||{},parts=[];for(const k in L){const v=L[k];if(k.startsWith('inc.')){const s=k.slice(4);parts.push((v>0?'+':'')+Math.round(v*100)+'% '+(statName[s]||s))}else if(k.startsWith('more.')){const s=k.slice(5);parts.push('×'+num(v)+' '+(statName[s]||s))}else parts.push(sv(k,v)+' '+(statName[k]||k))}
  const h=HS[id];if(h&&h.n){const on=tpl(TX.statsOnHits||'on {n}/{all} hits',{n:h.n,all:Math.max(NH,h.n)});
   /* One line per stat: "+3 Power per hit" when it was the same on every hit, "×1.7 Mult per hit on average, up to ×2.4" when it varied (statsPerHitRange). */
   const ph=(v,max,stat)=>max!=null?tpl(TX.statsPerHitRange||'{v} {stat} per hit on average, up to {max}',{v,max,stat}):tpl(TX.statsPerHit||'{v} {stat} per hit',{v,stat});
   if(Math.abs(h.dp)>1e-9)parts.push(ph(dv('pow',h.dp/h.n),h.dpMax>h.dp/h.n*1.05?dv('pow',h.dpMax):null,SN.power)+' '+on);
   if(Math.abs(h.dm)>1e-9)parts.push((isX(id)?ph('×'+num(Math.exp(h.lr/h.n)),h.rMax>Math.exp(h.lr/h.n)*1.05?'×'+num(h.rMax):null,SN.mult)
    :ph(dv('mult',h.dm/h.n),h.dmMax>h.dm/h.n*1.05?dv('mult',h.dmMax):null,SN.mult))+' '+on)}
  const D=DS[id];if(D)for(const k in D){const q=D[k];if(q.peak<1e-6)continue;parts.push(q.tot<q.peak-1e-6?tpl(TX.statsUpTo||'up to {v} {stat}',{v:dv(k,q.peak),stat:dsName[k]||k}):tpl(TX.statsGained||'gained {v} {stat}',{v:dv(k,q.tot),stat:dsName[k]||k}))}
  const d=AUG[id]||TROPHY[id]||ITEM[id];return parts.length?`<li><span>${curseKey(id)||(d?d.name:id)}</span><b class="st">${parts.join('<br>')}</b></li>`:''}).join('');   // what each source added to your stats this fight
 const seen=new Set(keys.map(idOf).concat(Object.keys(LG),Object.keys(HS),Object.keys(DS))),rest=[...new Set(run.augs.map(a=>a.id))].filter(id=>AUG[id]&&!seen.has(id)).map(id=>AUG[id].name+(T[id]?' ('+tpl(TX.breakdownTriggered||'{n}×',{n:T[id]})+')':''));
 return`<details class="bd" id="bd"${G.bdOpen!==false?' open':''}><summary>${TX.breakdownTitle||'Damage breakdown'} <b>${fmt(total)}</b></summary>
  <h4>${TX.breakdownDealt||'Dealt by'}</h4><ul class="pay">${rows(dealt,false)}</ul>
  ${added.length?`<h4 data-tip="${esc(TX.breakdownAddedTip||'')}">${TX.breakdownAdded||'Added by'}</h4><ul class="pay">${rows(added,true)}</ul>`:''}
  ${statLines?`<h4>${TX.statsAdded||'Stats added'}</h4><ul class="pay statlist">${statLines}</ul>`:''}
  ${rest.length?`<p class="bd-rest">${TX.breakdownOther||'No damage counted'}: ${rest.join(', ')}</p>`:''}</details>`;
}
document.addEventListener('toggle',e=>{if(e.target&&e.target.id==='bd'){G.bdOpen=e.target.open;savePrefs()}},true);
/* The recap sheet types itself out (payout, victory, game over): lines appear one by one, letters tick in with a soft click, gold amounts chime
   when they finish, and the breakdown bars grow as their row appears. Any mouse click (except on a button) shows everything at once. Typing speeds up with the game speed (1x to 8x). Settings:
   rules.feel.typewriter (enabled, charsPerSecond, soundEvery). Off for reduced motion. The title, buttons and a closed breakdown are not typed. */
const TW=Object.assign({enabled:true,charsPerSecond:140,soundEvery:3},RULES.feel.typewriter||{});
let typer=null;
function typeSheet(){
 const sh=overlay.querySelector('.sheet');if(!sh||reduce||TW.enabled===false)return;
 const nodes=[],walk=document.createTreeWalker(sh,NodeFilter.SHOW_TEXT,{acceptNode:n=>{const el=n.parentElement;if(!n.nodeValue.trim()||el.closest('button,h2,.eyebrow'))return NodeFilter.FILTER_REJECT;
  const d=el.closest('details');return d&&!d.open&&!el.closest('summary')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT}});
 for(let n;n=walk.nextNode();)nodes.push({n,t:n.nodeValue,row:n.parentElement.closest('li,dl>div,summary,p,h4')});
 if(!nodes.length)return;
 const rows=new Set(nodes.map(x=>x.row).filter(Boolean));rows.forEach(r=>r.classList.add('tw-hide'));nodes.forEach(x=>x.n.nodeValue='');
 let i=0,c=0,acc=0,count=0,last=performance.now(),raf=0;
 const stop=()=>{cancelAnimationFrame(raf);document.removeEventListener('pointerdown',skip,true);typer=null};
 const finish=()=>{stop();nodes.forEach(x=>x.n.nodeValue=x.t);rows.forEach(r=>r.classList.remove('tw-hide'))};
 const skip=e=>{if(e.target.closest&&e.target.closest('button,summary'))return;finish();   // any click except a button shows it all,
  const end=[...rows].pop()||nodes[nodes.length-1].n.parentElement;   // and scrolls down to where it ends (David, 12-05)
  const btn=[...sh.querySelectorAll('button')].pop()||end;   // the Continue button at the bottom (David 12-10: it stopped at the last line)
  if(btn&&btn.scrollIntoView)requestAnimationFrame(()=>requestAnimationFrame(()=>btn.scrollIntoView({block:'end',behavior:'smooth'})))};
 const tick=now=>{acc+=Math.min(.1,(now-last)/1000)*TW.charsPerSecond*(TW.scaleWithSpeed===false?1:G.speed);last=now;   // faster at 2x, 4x, 8x game speed
  while(acc>=1&&i<nodes.length){const x=nodes[i];if(x.row)x.row.classList.remove('tw-hide');c++;x.n.nodeValue=x.t.slice(0,c);acc--;
   if(++count%TW.soundEvery===0&&x.t[c-1]!==' ')play('type');
   if(c>=x.t.length){if(/^\+\$/.test(x.t.trim()))play('coin');i++;c=0}}
  if(i>=nodes.length){finish();return}raf=requestAnimationFrame(tick)};
 document.addEventListener('pointerdown',skip,true);raf=requestAnimationFrame(tick);typer={finish,cancel:stop};
}
function runStats(run,S){
 const s=run.stats,best=Math.max(s.bestHit,S?S.bestHit:0),kills=s.kills+(S?S.kills:0);
 return `<dl class="stats wide"><div><dt>${TX.statFights}</dt><dd>${s.fights}</dd></div><div><dt>${TX.statKills}</dt><dd>${kills}</dd></div><div><dt>${TX.statBestHit}</dt><dd>${fmt(best)}</dd></div><div><dt>${TX.statWeapon}</dt><dd>${WEAPONS[run.weapon].name}</dd></div></dl>`;
}
/* Rebuilds the side panel, header chips and overlay for the current phase. Call after any state change. */
function render(){
 const run=G.run,keep=side.scrollTop,keepL=left.scrollTop,keepV=shopview.scrollTop,ph=G.phase;
 document.body.dataset.phase=ph;applyTerms();if(run&&(ph==='prep'||ph==='trophy'))saveRunSoon();   // autosave the shop after every change
 let L='',R='';
 if(ph==='title'){L=titleLeft();R=titlePanel()}
 else if(ph==='prep'){achShopSeen(run);L=statBlock(run)+readoutHtml()+ballBox(run);R=nextCard(run,'prep')+adminCard(run)+augList(run,'prep')}
 else if(ph==='trophy'){L=statBlock(run)+readoutHtml()+ballBox(run);R=nextCard(run,'x')+augList(run,'x')}
 else{L=fightBall(run)+readoutHtml()+ballBox(run);R=fightPanel(run)}
 left.innerHTML=L;side.innerHTML=R;
 /* Shop phase: the shop and the warm-up share the arena box, switched with the tabs above it (G.view); the shop comes first. */
 const prep=ph==='prep';viewtabs.hidden=!prep;shopview.innerHTML=prep?shopCard(run):'';shopview.hidden=!prep||G.view==='arena';
 if(prep)viewtabs.innerHTML=[['shop',TX.viewShop||'Shop'],['arena',TX.viewArena||'Warm-up']].map(([v,l])=>`<button data-act="view" data-v="${v}" aria-pressed="${(G.view==='arena'?'arena':'shop')===v}">${l}</button>`).join('');
 side.scrollTop=keep;left.scrollTop=keepL;shopview.scrollTop=keepV;fit();setupBallView();fitStats(left);if(ph==='title')fitPick();else left.classList.remove('tight');
 if(prep&&run&&!run.mythFx&&!G.mythT&&!run.toxinPick&&openToxin(run))saveRunSoon();   // Venom Gland's toxin screen, once the other Commons have turned
 renderChips();renderCtl();renderOverlay();syncMusic();fixTips();
 if(prep&&run&&run.mythFx&&!G.mythT)mythReveal(run);
}

/* ---------- difficulty modifiers (core.js section 7, data: modifiers) ----------
   The title screen's left column switches modifiers on and off in place (titleLeft); their points and the tier they reach (with its ball colour)
   update as you go. The choice is saved in the profile (PROF.mods) and used by every new run until changed. The Modifiers panel (#modpanel,
   modsCard) is no longer shown on the title screen since 4 Dec 2026; its code is kept. */
const modText=id=>tpl(MODS[id].text,MODS[id].v);
const curseKey=k=>{if(typeof k!=='string'||!k.startsWith('curse:'))return'';const d=AUG[k.slice(6)];return(d?d.name:k.slice(6))+' ('+(TX.curseLabel||'curse')+')'};
/* The difficulty ball, as pixel art (SVG squares, like UNK_ART): n x n pixels, outline, shadow, base, light and a highlight toward the top left.
   A dark ball (Insane) gets a light outline so it reads on the dark panels. */
const PXBALL={};
function pxBall(col,n){const key=col+'/'+n;if(PXBALL[key])return PXBALL[key];
 const h=v=>{v=String(v).replace('#','');return[0,2,4].map(i=>parseInt(v.substr(i,2),16)||0)},mx=(a,b,t)=>{const A=h(a),B=h(b);return'#'+A.map((v,i)=>Math.round(v+(B[i]-v)*t).toString(16).padStart(2,'0')).join('')};
 const [r,g,b]=h(col),dk=(.299*r+.587*g+.114*b)/255<.25;
 const P={o:dk?'#9a90a8':'#15101c',d:mx(col,dk?'#000000':'#140a1e',dk?.35:.38),b:col,l:mx(col,'#ffffff',dk?.22:.32),h:mx(col,'#ffffff',dk?.45:.72)};
 const c=(n-1)/2,R=n/2;let q='';
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){const dx=x-c,dy=y-c,d=Math.hypot(dx,dy);if(d>R-.25)continue;let k;
  if(d>R-1.25)k='o';else{const ld=Math.hypot(dx+R*.38,dy+R*.38)/R,sh=(dx+dy)/R;k=ld<.2?'h':ld<.5?'l':sh>.7||d>R-2.1&&sh>.1?'d':'b'}
  q+=`<rect x="${x}" y="${y}" width="1" height="1" fill="${P[k]}"/>`}
 return PXBALL[key]=q}
const ballDot=(col,big)=>{const n=big?16:10;return`<svg class="balldot${big?' big':''}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" aria-hidden="true">${pxBall(col,n)}</svg>`};
function diffTag(mods,chip){const T=diffOf(mods),on=MOD_IDS.filter(id=>mods&&mods[id]);
 const tip=tpl(TX.diffChipTip||'{tier}',{tier:T.name,points:modPoints(mods),mods:on.map(id=>MODS[id].name).join(', ')});
 return `<span class="difftag${chip?' chip':''}" style="--dc:${T.ball}" data-tip="${esc(tip)}">${ballDot(T.ball)}${esc(T.name)}</span>`}
function tierRange(i){const lo=DIFF[i].min,max=MOD_IDS.reduce((s,id)=>s+(MODS[id].points||0),0),hi=i<DIFF.length-1?DIFF[i+1].min-1:max;return lo===hi?String(lo):lo+'–'+hi}
function modsCard(){const m=PROF.mods,T=diffOf(m),on=MOD_IDS.filter(id=>m[id]);
 return `<section class="card diffcard" style="--dc:${T.ball}"><h3>${TX.modsCardTitle||'Difficulty'} <span class="diffname">${ballDot(T.ball)}${esc(T.name)}</span></h3>
  <div class="diffrow"><p class="diffmods">${on.length?on.map(id=>`<span class="modchip" data-tip="${esc(modText(id))}">${esc(MODS[id].name)}</span>`).join(''):`<span class="none">${esc(TX.modsNone||'No modifiers')}</span>`}<em>${esc(tpl(TX.modsTotal||'{n} points',{n:modPoints(m)}))}</em></p>
  <button class="modsbtn" data-act="mods" aria-haspopup="dialog">${esc(TX.modsButton||'Manage modifiers')}</button></div></section>`}
function modsSetup(){if(!$('#modpanel')){const m=document.createElement('div');m.id='modpanel';m.className='modal';m.hidden=true;document.body.appendChild(m);
 m.addEventListener('click',e=>{if(e.target===m)closeMods()})}}
function openMods(){modsSetup();if(G.settingsOpen)closeSettings();G.modsOpen=true;renderMods();$('#modpanel').hidden=false;const c=$('#modpanel [data-act="mod-toggle"]');if(c)c.focus({preventScroll:true})}
function closeMods(){G.modsOpen=false;const m=$('#modpanel');if(m)m.hidden=true;const b=$('[data-act="mods"]');if(b)b.focus({preventScroll:true})}
function renderMods(){
 const m=$('#modpanel');if(!m)return;const P=PROF.mods,k=diffIndex(P),T=DIFF[k],pts=modPoints(P);
 m.innerHTML=`<div class="sheet modsheet" role="dialog" aria-modal="true" aria-labelledby="mods-title" style="--dc:${T.ball}"><div class="eyebrow">${esc(TX.modsEyebrow||'Difficulty')}</div><h2 id="mods-title">${esc(TX.modsTitle||'Modifiers')}</h2>
  <div class="diffnow" aria-live="polite">${ballDot(T.ball,true)}<div><b>${esc(T.name)}</b><span>${esc(tpl(TX.modsTotal||'{n} points',{n:pts}))}</span></div></div>
  <ol class="difftrack">${DIFF.map((d,i)=>`<li class="${i===k?'now':i<k?'past':''}" style="--tc:${d.ball}">${ballDot(d.ball)}<b>${esc(d.name)}</b><small>${esc(tpl(TX.modsPoints||'{n} pts',{n:tierRange(i)}))}</small></li>`).join('')}</ol>
  <ul class="modlist">${MOD_IDS.map(id=>{const on=!!P[id];return `<li><button class="modrow${on?' on':''}" data-act="mod-toggle" data-id="${id}" role="switch" aria-checked="${on}"><span class="mtog" aria-hidden="true"><i></i></span><b>${esc(MODS[id].name)}</b><em>${esc(tpl(TX.modsPoints||'{n} pts',{n:MODS[id].points||0}))}</em><span class="mtxt">${esc(modText(id))}</span></button></li>`}).join('')}</ul>
  <p class="set-note">${esc(TX.modsRunNote||'')}</p>
  <div class="row end"><button class="go" data-act="mods-close">${esc(TX.modsDone||'Done')}</button></div></div>`;
}
function repairBtn(run,i){const c=repairCost(run);return `<button class="repair" data-act="repair" data-i="${i}" ${run.gold<c?'disabled':''} data-tip="${esc(tpl(TX.repairTip||'Repair for ${gold}',{gold:c}))}"><small>${esc(TX.repairButton||'Repair')}</small><b>$${c}</b></button>`}
/* A sealed shop offer: the rarity's frame, a pixel question mark, the price. Dragging it onto the bag buys it too (data-offer). */
function sealedCard(rar,i,btn){
 const rn=RAR[rar],frame=(AS.images.cardFrames||{})[rn];
 return `<div class="acard offer ${RC(rar)}${frame?' framed':''} sealed" data-tilt data-offer="${i}" data-tip="${esc(TX.sealedTip||'')}"${frame?` style="--card-frame:url('${esc(frame)}');${FRAME_VARS}"`:''}>
  ${frame?'<span class="ac-frame" aria-hidden="true"></span>':''}<span class="ac-fx" aria-hidden="true"></span>
  <div class="ac-art">${UNK_ART}</div>
  <div class="ac-plate"><div class="ac-body"><div class="aug-h"><b class="ac-name">${esc(TX.sealedName||'Sealed')}</b></div><p class="ac-text">${esc(TX.sealedText||'???')}</p><div class="tags"><span class="tg">${rn} · ???</span></div></div>${btn}</div></div>`;
}

/* ---------- augment cards, hint bubbles and card tilt ---------- */
/* THE ONE PLACE that builds an augment card. Shop offers and owned sockets both come from augCard(); the look is in cards.css.
   To restyle, edit cards.css. To change the layout, edit the markup here. These hooks must survive any redesign, because features attach to them:
     .acard and data-tilt        hover lift, 3D tilt and the pointer shine (below)
     .c0 to .c4                  rarity; cards.css reads its tint as --rc and its metal as --ma --mb --mc
     id="aug<i>"                 an owned socket; gets class "on" for a moment when the augment triggers in a fight
     id="lv<i>"                  the live counter shown during fights
     data-drag="<i>" and .grip   drag to reorder or to sell in the shop; tabindex makes the card focusable for the Delete key
     buttons with data-act       buy, up, down, and sell (the "Sell for $X?" confirm)
     .ac-clip                    text that may be cut short; fixTips() gives it the full wording as a hint
   o = {id, kind:'owned'|'offer', i, tag, cls, attrs, badge, lead, notes, foot, tipExtra}:
   badge sits on the art circle, lead goes at the left of the plate, notes (each an <em>) follow the tags and are never the part that gets cut short, foot is the button area, tipExtra is added to the card's hint. */
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
/* Measurements of the frame pictures (assets.cardFrameLayout, in picture pixels), handed to cards.css in screen pixels.
   96 is the card height in cards.css. --fsln and --fsrn stay in picture pixels because border-image-slice needs them that way. */
const FRAME_VARS=(()=>{
 const L=AS.cardFrameLayout||{},k=96/(L.pictureHeight||192),px=n=>+(L[n]*k).toFixed(2)+'px',v=[];
 const map={sliceLeft:'fsl',sliceRight:'fsr',artX:'fax',artY:'fay',artSize:'fas',plateLeft:'fpl',plateTop:'fpt',endCenter:'fec'};
 for(const n in map)if(typeof L[n]==='number'){v.push('--'+map[n]+':'+px(n));if(n==='sliceLeft'||n==='sliceRight')v.push('--'+map[n]+'n:'+L[n])}
 return v.join(';');
})();
/* Cooldown (12-11, David): an Every Xs augment's card shows its timer after your Cooldown, in the Cooldown colour, with the base value on hover. */
let coolMemo={run:null,t:0,c:1};
function coolNow(){const run=G.run;if(!run)return 1;if(G.phase==='fight'&&G.S&&G.S.P&&G.S.run===run)return G.S.P.cool==null?1:G.S.P.cool;
 const now=performance.now();if(coolMemo.run!==run||now-coolMemo.t>40){let c=1;try{c=calcPlayer(run,null).cool}catch(e){}coolMemo={run,t:now,c:c==null?1:c}}return coolMemo.c}
const cdFmt=n=>String(Math.round(n*100)/100);
function cdMark(d,s){if(!d||!d.cdKey||!G.run)return s;const c=coolNow(),b=d.v[d.cdKey];if(typeof b!=='number'||Math.abs(c-1)<1e-9)return s;
 const nv=cdScale(d,d.v,c)[d.cdKey],re=new RegExp('(^|[^\\d.])'+cdFmt(b).replace('.','\\.')+'s\\b');
 return String(s).replace(re,(m,pre)=>pre+'\uE010'+cdFmt(nv)+'\uE011s')}
function cdPaint(d,h){if(!d||!d.cdKey)return h;const c=coolNow(),tip=tpl(TX.cooldownCardTip||'Reduces the delay of recurring augments. Base {base}s, now {pct}%.',{base:cdFmt(d.v[d.cdKey]),pct:'−'+Math.round((1-c)*100)});
 return h.replace(/\uE010([^\uE011]*)\uE011/g,(m,n)=>'<b class="kw cdv" style="color:'+(KW.Cooldown||'#c8f25a')+'" data-tip="'+esc(tip)+'">'+n+'</b>')}
/* mentions (data): augment names in a card's text get a hover hint with that augment's card text, coloured by its rarity (Dual Holster, 12-11). */
function mentMark(d,s){const m=(DATA.augments[d.id]||{}).mentions;if(!Array.isArray(m))return s;s=String(s);for(const id of m){const o=AUG[id];if(!o)continue;s=s.replace(new RegExp('\\b'+o.name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\b'),'\uE020'+id+'\uE022'+o.name+'\uE021')}return s}
function mentPaint(h){return h.replace(/\uE020([^\uE022]*)\uE022([^\uE021]*)\uE021/g,(x,id,n)=>{const o=AUG[id];if(!o)return n;return'<span class="hint augref" style="color:'+(srcColor(id)||'inherit')+'" data-tip="'+esc(o.name+' ('+RAR[o.rar]+'): '+terms(augDesc(o)))+'">'+n+'</span>'})}
function augCard(o){
 const d=AUG[o.id];if(!d)return'';
 const rn=RAR[d.rar],frame=(AS.images.cardFrames||{})[rn],owned=o.kind==='owned',x=o.tipExtra||'';
 return `<${o.tag} class="acard ${owned?'aug':'offer'} ${RC(d.rar)}${frame?' framed':''}${o.cls||''}" data-tilt${o.attrs||''}${frame?` style="--card-frame:url('${esc(frame)}');${FRAME_VARS}"`:''}>
  ${frame?'<span class="ac-frame" aria-hidden="true"></span>':''}<span class="ac-fx" aria-hidden="true"></span>${chainBadge(d,o.unc)}
  <div class="ac-art"${x?` data-tip="${x}"`:''}>${icon('augments',o.id)||`<i class="ac-glyph" aria-hidden="true">${esc(d.name.charAt(0))}</i>`}${o.badge||''}</div>
  <div class="ac-plate">${o.lead||''}<div class="ac-body">
   <div class="aug-h"><b class="ac-name">${d.name}</b>${owned?`<span class="live" id="lv${o.i}"></span>`:''}</div>
   <p class="ac-text ac-clip"${x?` data-tip-extra="${x}"`:''}>${mentPaint(cdPaint(d,rich(mentMark(d,cdMark(d,o.unc?uncDesc(d):augDesc(d)))))).replace(/\n+/g,'<br>')}</p>
   <div class="tags ac-clip"><span class="tg" data-tip="${esc(TX.tagTip||'')}">${rn} · ${(contractOn()&&!CONTRACT_SKIP[d.id]?[...new Set(d.tags.map(g=>g==='poison'||g==='burn'?'bleed':g))]:d.id==='vcontract'&&contractOn()?[...new Set(d.tags.map(g=>g==='poison'||g==='burn'?'bleed':g))]:d.tags).join(' · ')}</span>${o.notes||''}</div>
  </div>${o.foot||''}</div></${o.tag}>`;
}
/* Chain badge in the top right corner of the card frame for an augment Bolt Cutter can cut (its data has "cap"); gone once it is cut (o.unc).
   Pixel art drawn here as SVG squares, like UNK_ART (tools/chain-art.py): gold circle links with the line links always on top (David, 12-02).
   d outline, m mid gold, l light gold, h highlight. 0.85 CSS px per pixel (David, 12-03: smaller, so it clears the shop's Buy button). */
const CHAIN_ROWS=['.....ddddddd........ddddddd.....','...ddhllllllmd....ddhllllllmd...','..dhldddddddmmd..dhldddddddmmd..','..dld.......dmd..dld.......dmd..','..dld.......dmd..dld.......dmd..','ddddddd...dddddddddddd...ddddddd','lhlllld...dhlllllhllld...dhlllll','ddddddd...dddddddddddd...ddddddd','..dld.......dmd..dld.......dmd..','..dld.......dmd..dld.......dmd..','..dlmdddddddmmd..dlmdddddddmmd..','...dmmmmmmmmmd....dmmmmmmmmmd...','.....ddddddd........ddddddd.....'];
const chainBadge=(d,unc)=>{if(!d||!d.capKeys||unc)return'';const tip=TX.chainTip||'Bolt Cutter can remove its cap.';let r='';
 CHAIN_ROWS.forEach((row,y)=>[...row].forEach((c,x)=>{if(c!=='.')r+=`<rect x="${x}" y="${y}" width="1" height="1" class="c${c}"/>`}));
 return`<svg class="chain" viewBox="0 0 ${CHAIN_ROWS[0].length} ${CHAIN_ROWS.length}" width="${CHAIN_ROWS[0].length*.85}" height="${CHAIN_ROWS.length*.85}" shape-rendering="crispEdges" role="img" aria-label="${esc(tip)}"><title>${esc(tip)}</title>${r}</svg>`};
/* The Unlocks tab's stand-in for an augment not found yet: the Common card, grayed, with a pixel question mark and ??? (no tilt, no hints). */
const UNK_ART=(()=>{const g=['...oooooo...','..oqqqqqqo..','.oqqooooqqo.','.oqo....oqo.','..o....oqqo.','......oqqo..','.....oqqo...','.....oqo....','......o.....','.....ooo....','.....oqo....','.....ooo....'];
 let r='';g.forEach((row,y)=>[...row].forEach((c,x)=>{if(c!=='.')r+=`<rect x="${x}" y="${y}" width="1" height="1" class="${c==='q'?'uq':'uo'}"/>`}));
 return`<svg class="unk-q" viewBox="0 0 12 12" aria-hidden="true" shape-rendering="crispEdges">${r}</svg>`})();
function unknownCard(extra){
 const frame=(AS.images.cardFrames||{})[RAR[0]];
 return `<div class="acard offer c0${frame?' framed':''} un-unk" aria-label="???"${frame?` style="--card-frame:url('${esc(frame)}');${FRAME_VARS}"`:''}>
  ${frame?'<span class="ac-frame" aria-hidden="true"></span>':''}
  <div class="ac-art">${UNK_ART}</div>
  <div class="ac-plate"><div class="ac-body"><div class="aug-h"><b class="ac-name">???</b></div><p class="ac-text">???</p></div>${extra||''}</div></div>`;
}
/* Text that did not fit on a card (class ac-clip) gets its full wording as a hint, followed by data-tip-extra. Runs after the side panel is rebuilt or resized. */
function fixTips(){
 for(const el of document.querySelectorAll('#side .ac-clip,#shopview .ac-clip,#left .ac-clip,#overlay .ac-clip,#achpanel .ac-clip')){
  const cut=el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1,extra=el.getAttribute('data-tip-extra')||'';
  const tip=(cut?el.textContent.trim().replace(/\s+/g,' ')+(extra?' ':''):'')+extra;
  if(tip)el.setAttribute('data-tip',tip);else el.removeAttribute('data-tip')}
}
window.addEventListener('resize',fixTips);
/* The needle that owned augments are dragged onto to sell them. Art slots: assets.images.sellBin.idle and .armed; the drawn needle is the fallback. */
const NEEDLE='<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M35.2 10.2 37.8 12.8 8 41.6 6 42 6.4 40z" fill="currentColor"/><ellipse cx="39.2" cy="8.8" rx="5" ry="3" transform="rotate(-45 39.2 8.8)" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M43.5 5.5c2.5 6-1 11.500-6.500 13.500" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" opacity=".55"/></svg>';
/* the bag's pixel art: a tied burlap sack, 15x16 art pixels shown 3x (o outline, h light, b burlap, s shade, r/R rope) */
const SACK=['.....o.o.o.....','....ohohoso....','....ohhbbso....','.....orRro.....','....orRrrro....','....ohbbbso....','...ohbbbbbso...','..ohbbbbbbbso..','.ohhbbbbbbbbso.','ohhbbbbsbbbbbso','ohbbbbbbbbbbbso','ohbbbbbbbsbbsso','obbbbbbbbbbbsso','.osbbbbbbbbsso.','..ossssssssso..','...ooooooooo...'];
let sackURL=null;
function sackArt(){if(sackURL)return sackURL;const S=3,cv=document.createElement('canvas');cv.width=15*S;cv.height=16*S;const g=cv.getContext('2d'),pal={o:'#2a1812',h:'#deb880',b:'#be9156',s:'#8c6234',r:'#603e1e',R:'#966c3c'};
 SACK.forEach((r,y)=>[...r].forEach((c,x)=>{if(pal[c]){g.fillStyle=pal[c];g.fillRect(x*S,y*S,S,S)}}));return sackURL=cv.toDataURL()}
/* The bag next to the needle: drag a shop augment onto it to buy it into the item bag, or an owned one to put it away (one bagged augment at a time). */
function bagBin(){return `<div class="bagbin" id="bagbin" data-tip="${esc(TX.bagBinTip||'Bag an augment for later')}"><img class="bagpix" src="${sackArt()}" alt=""></div>`}
function sellBin(){
 const B=AS.images.sellBin||{},img=(src,cls)=>src?`<img class="icon ${cls}" src="${esc(src)}" alt="">`:'';
 return `<div class="sellbin" id="sellbin" data-tip="${esc(TX.sellBinTip||'Drag an augment here to sell')}">${img(B.armed,'bin-armed')}${img(B.idle,'bin-idle')}${NEEDLE}</div>`;
}

/* Hint bubble: any element with data-tip shows that text on hover or tap. Used for keyword definitions and trophies. */
const tipEl=$('#tip');let tipOn=null;
function hideTip(){if(tipOn){tipOn=null;if(tipEl)tipEl.hidden=true}}
function showTip(el){
 const txt=el.getAttribute('data-tip');if(!txt||!tipEl){hideTip();return}
 if(txt.indexOf(SRC_A)>=0)tipEl.innerHTML=tipHtml(txt);else tipEl.textContent=txt;tipEl.hidden=false;tipOn=el;
 const r=el.getBoundingClientRect(),w=tipEl.offsetWidth,h=tipEl.offsetHeight;
 /* Boxes in the left column: the hint goes beside the column, so it never covers another box. With no room beside it (phones), it goes above or
    below the whole stat grid instead. Everything else: above the element, or below when there is no room. */
 const box=el.closest('#left .stats>div,#left .ro,#left .hpbar,#left .ballbox'),col=box&&left.getBoundingClientRect(),vw=window.innerWidth,vh=window.innerHeight;
 if(box&&col.right+8+w<=vw-6&&col.width<vw*.6){tipEl.style.left=(col.right+8)+'px';tipEl.style.top=clamp(r.top+r.height/2-h/2,6,Math.max(6,vh-h-6))+'px';return}
 const a=box?(el.closest('.stats,.readout')||box).getBoundingClientRect():r;
 let y=a.top-h-8;if(y<6)y=a.bottom+8;
 tipEl.style.left=clamp(r.left+r.width/2-w/2,6,Math.max(6,vw-w-6))+'px';tipEl.style.top=y+'px';
}
document.addEventListener('pointerover',e=>{if((drag&&drag.on)||G.sellArm){hideTip();return}const el=e.target.closest?e.target.closest('[data-tip]'):null;if(el){if(el!==tipOn)showTip(el)}else hideTip()});
document.addEventListener('pointerdown',e=>{if(!(e.target.closest&&e.target.closest('[data-tip]')))hideTip()});
document.addEventListener('scroll',hideTip,true);
setInterval(()=>{if(tipOn&&!tipOn.isConnected)hideTip()},300);   // the hinted element was redrawn away

/* Card hover. Any element with data-tilt gets class "tilting" and the pointer position as --mx/--my (in px, on a 3 px grid) (cards.css uses them for the shine) while the pointer is on it.
   It also lifts a little and leans away under the pointer, as if pressed there, unless tilt is off or the device asks for reduced motion. Numbers: rules.feel.cardTilt. */
const TILT=Object.assign({enabled:true,maxDegrees:6,lift:4,scale:1.02},RULES.feel.cardTilt||{});
let tiltEl=null;
const WTILT=Object.assign({enabled:true,maxDegrees:14,lift:5,scale:1.08},RULES.feel.weaponTilt||{});
const tiltTarget=el=>el.dataset.tilt==='icon'?el.querySelector('.icon'):el;   // weapon cards: the card stays put and only its picture moves
function tiltOff(keepTransform){if(tiltEl){tiltEl.classList.remove('tilting');const t=tiltTarget(tiltEl);if(!keepTransform&&t)t.style.transform='';tiltEl=null}}
document.addEventListener('pointermove',e=>{
 if(tiltEl&&!tiltEl.isConnected)tiltEl=null;   // the screen was redrawn under the pointer
 if(drag&&drag.on){tiltOff(tiltEl===drag.row);return}   // a card being dragged keeps the transform the drag code gave it
 if(e.pointerType==='touch'){tiltOff();return}
 // stay on the current card while the pointer is inside its resting box, so the lift cannot push the card out from under the pointer
 const b=tiltEl&&tiltEl._box,inside=b&&e.clientX>=b.left&&e.clientX<=b.right&&e.clientY>=b.top&&e.clientY<=b.bottom;
 const el=inside?tiltEl:(e.target.closest?e.target.closest('[data-tilt]'):null);
 if(el!==tiltEl){tiltOff();tiltEl=el;if(el){const t=tiltTarget(el);if(t)t.style.transform='';el._box=el.getBoundingClientRect();el.classList.add('tilting')}}
 if(!el)return;
 const r=el._box,fx=clamp((e.clientX-r.left)/r.width,0,1),fy=clamp((e.clientY-r.top)/r.height,0,1),px=fx-.5,py=fy-.5,m=TILT.maxDegrees*2;
 el.style.setProperty('--mx',Math.round(fx*r.width/3)*3+'px');el.style.setProperty('--my',Math.round(fy*r.height/3)*3+'px');   // snapped to the 3 px grid of the pixel-art frames
 if(el.dataset.tilt==='icon'){const ic=el.querySelector('.icon');if(ic)ic.style.transform=WTILT.enabled&&!reduce?'perspective(300px) translateY(-'+WTILT.lift+'px) rotateX('+(-py*WTILT.maxDegrees*2).toFixed(2)+'deg) rotateY('+(px*WTILT.maxDegrees*2).toFixed(2)+'deg) scale('+WTILT.scale+')':'';return}   // leans by where the pointer is on the whole card
 if(el.dataset.tilt==='flat'){el.style.transform=reduce?'':'translateY(-'+(TILT.flatLift||3)+'px)';return}   // shop tune-up and item boxes: lift by whole pixels only, no lean or scale, so pixel text stays sharp
 if(TILT.enabled&&!reduce)el.style.transform='perspective(800px) translateY(-'+TILT.lift+'px) rotateX('+(-py*m).toFixed(2)+'deg) rotateY('+(px*m*Math.min(1,r.height/r.width*2.5)).toFixed(2)+'deg) scale('+TILT.scale+')';
});
document.documentElement.addEventListener('pointerleave',()=>tiltOff());
window.addEventListener('blur',()=>tiltOff());
document.addEventListener('scroll',()=>tiltOff(),true);

/* ---------- Settings: lifetime stats and save codes ----------
   A Settings button in the header opens this panel (outside the arena, over the whole page). Opening it pauses a fight; closing it resumes.
   Copy save code: the whole profile save as text. Load a save code: checked first, then a summary and one more click before it replaces anything. */
function settingsSetup(){
 const ctl=$('.ctl');if(ctl&&!$('#settings-btn')){const b=document.createElement('button');b.id='settings-btn';b.dataset.act='settings';b.setAttribute('aria-haspopup','dialog');b.textContent=TX.settingsButton;ctl.insertBefore(b,$('#admin'))}
 if(!$('#settings')){const m=document.createElement('div');m.id='settings';m.className='modal';m.hidden=true;document.body.appendChild(m);
  m.addEventListener('click',e=>{if(e.target===m)closeSettings()})}   // a click outside the panel closes it
}
function openSettings(){
 G.settingsOpen=true;G.importing=null;G.setMsg='';G.setErr='';G.setCode='';
 G.setPaused=G.phase==='fight'&&!G.paused;if(G.setPaused){G.paused=true;renderCtl()}
 flushSave();renderSettings();$('#settings').hidden=false;const c=$('#settings [data-act="set-close"]');if(c)c.focus({preventScroll:true});
}
function closeSettings(){
 G.settingsOpen=false;G.importing=null;$('#settings').hidden=true;
 if(G.setPaused&&G.phase==='fight'){G.paused=false;renderCtl()}G.setPaused=false;
 const b=$('#settings-btn');if(b)b.focus({preventScroll:true});
}
function renderSettings(){
 const m=$('#settings');if(!m)return;const keepIn=$('#set-in')?$('#set-in').value:'',s=PROF.stats,sv=savedRun();
 const cell=(k,v)=>`<div><dt>${k}</dt><dd>${v}</dd></div>`,when=PROF.saved?new Date(PROF.saved).toLocaleString():'';
 let h=`<div class="sheet settings" role="dialog" aria-modal="true" aria-labelledby="set-title"><div class="eyebrow">${TX.settingsEyebrow}</div><h2 id="set-title">${TX.settingsTitle}</h2>
  <h4 class="set-sub">${TX.settingsOptionsTitle||'Sound and lighting'}</h4><div class="row set-opts"><button data-act="mute" aria-pressed="${!G.muted}">${G.muted?TX.soundOff:TX.soundOn}</button>${hasMusic()?`<button data-act="music" aria-pressed="${!G.noMusic}">${G.noMusic?(TX.musicOff||'Music off'):(TX.musicOn||'Music on')}</button>`:''}<button data-act="light" aria-pressed="${lightMode==='full'}">${lightMode==='full'?(TX.lightFull||'Lighting: Full'):(TX.lightSimple||'Lighting: Simple')}</button></div>
  <h4 class="set-sub">${TX.lifetimeTitle}</h4><dl class="stats">${cell(TX.lifeRuns,fmt(s.runsStarted))+cell(TX.lifeWins,fmt(s.runsWon))+cell(TX.lifeBest,s.bestTier?t('lifeBestTier',{tier:s.bestTier}):'–')+cell(TX.lifeBosses,fmt(s.bossesBeaten))+cell(TX.statKills,fmt(s.kills))+cell(TX.statBestHit,fmt(s.bestHit))}</dl>
  ${when?`<p class="set-note">${t('saveLast',{when})}</p>`:''}
  <h4 class="set-sub">${TX.saveCodeTitle}</h4><p>${TX.saveCodeBody}</p>
  <div class="row"><button data-act="set-copy">${TX.saveCopy}</button><span class="set-msg" role="status">${G.setMsg||''}</span></div>
  ${G.setCode?`<textarea id="set-out" class="code" rows="3" readonly aria-label="${esc(TX.saveCodeTitle)}">${G.setCode}</textarea>`:''}
  <h4 class="set-sub">${TX.loadCodeTitle}</h4>`;
 if(G.importing){const p=G.importing,r=p.run&&runUsable(p.run.run)?p.run.run:null;
  h+=`<div class="set-confirm"><p>${t('loadSummary',{runs:fmt(p.stats.runsStarted),wins:fmt(p.stats.runsWon),best:p.stats.bestTier?t('lifeBestTier',{tier:p.stats.bestTier}):'–'})}${r?' '+t('loadSummaryRun',{weapon:WEAPONS[r.weapon].name,tier:r.tier}):''}</p>
   <p class="warn-line">${G.run||sv?TX.loadWarnRun:TX.loadWarn}</p>
   <div class="row"><button class="go" data-act="set-import">${TX.loadReplace}</button><button data-act="set-cancel">${TX.loadCancel}</button></div></div>`}
 else h+=`<textarea id="set-in" class="code" rows="3" placeholder="${esc(TX.loadPlaceholder)}" aria-label="${esc(TX.loadCodeTitle)}" spellcheck="false" autocomplete="off"></textarea>
  <div class="row"><button data-act="set-check">${TX.loadCheck}</button><span class="set-err" role="alert">${G.setErr||''}</span></div>`;
 h+=`<div class="row end"><button class="go back" data-act="set-close">${TX.settingsClose}</button></div></div>`;
 m.innerHTML=h;const ti=$('#set-in');if(ti)ti.value=keepIn;
}
async function copyCode(){
 G.setMsg='';let code;try{code=await makeCode()}catch(e){G.setMsg=TX.saveCopyFail;renderSettings();return}
 G.setCode=code;let ok=false;
 try{if(navigator.clipboard&&navigator.clipboard.writeText){await navigator.clipboard.writeText(code);ok=true}}catch(e){}
 renderSettings();const out=$('#set-out');if(out){out.focus({preventScroll:true});out.select()}
 if(!ok){try{ok=document.execCommand('copy')}catch(e){}}   // older browsers, or a frame that blocks the clipboard
 G.setMsg=ok?TX.saveCopied:TX.saveCopyManual;const msg=$('#settings .set-msg');if(msg)msg.textContent=G.setMsg;
}
async function checkCode(){
 const v=($('#set-in')||{}).value||'';G.setErr='';
 if(!v.trim()){G.setErr=TX.saveEmpty;renderSettings();return}
 try{G.importing=await readCode(v)}catch(e){G.setErr=e.message||TX.saveBadCode}
 renderSettings();const f=$('#settings [data-act="set-import"]')||$('#set-in');if(f)f.focus({preventScroll:true});
}
function importCode(){
 const p=G.importing;if(!p)return;G.importing=null;
 clearTimeout(runSaveT);runSaveT=0;PROF=p;saveProfile();ACH.achReset();
 G.best=PROF.stats.bestTier;savePrefs();G.setCode='';G.setErr='';G.setPaused=false;
 G.setMsg=TX.saveImported;toTitle();renderSettings();
 const c=$('#settings [data-act="set-close"]');if(c)c.focus({preventScroll:true});
}

/* ---------- restart and drag to reorder ---------- */
/* Restart: ends the run and goes back to the character select screen. The header button asks once more before it acts; holding R does it without asking. */
const HOLD_R=(RULES.feel.restartHoldSeconds||.7)*1000;
function doRestart(){
 if(!G.run)return;
 dropRun();G.restartArmed=false;G.holdR=0;clearTimeout(G.restartTimer);
 toTitle();   // back to the character select screen
}
/* Called every frame: fills the Restart button while R is held and restarts when the hold completes. */
function holdTick(now){
 const fill=$('#restart-fill');if(!fill)return;
 let p=0;
 if(G.holdR){if(!G.run){G.holdR=0}else{p=clamp((now-G.holdR)/HOLD_R,0,1);if(p>=1){doRestart();p=0}}}
 const w=(p*100).toFixed(0)+'%';if(fill.style.width!==w)fill.style.width=w;
}
document.addEventListener('keyup',e=>{if(e.key==='r'||e.key==='R')G.holdR=0});
window.addEventListener('blur',()=>{G.holdR=0});

/* Dragging owned augments in the shop: to another socket to reorder, or onto the needle (in the Shop header) to sell. With a mouse, drag a card anywhere.
   On touch, drag the grip. The arrow buttons stay for keyboards. What moves is a copy of the card on top of the page (dragGhost), so it is never hidden
   under the shop window; the card itself stays dimmed in its socket. If the Warm-up tab is showing, the shop opens for the drag so the needle is there. */
let drag=null,press=null;
const HOLD_SELL=(RULES.feel.sellHoldSeconds||.5)*1000,SELL_MS=(RULES.feel.sellConfirmSeconds||2.6)*1000;
const dragRows=()=>[...document.querySelectorAll('li.aug[data-drag]')];
function dragGhost(row,px,py){
 const r=row.getBoundingClientRect(),wrap=document.createElement('ol'),c=row.cloneNode(true);
 c.removeAttribute('data-drag');c.querySelectorAll('[id]').forEach(n=>n.removeAttribute('id'));c.classList.remove('tilting');c.style.transform='';c.style.transformOrigin=(px-r.left)+'px '+(py-r.top)+'px';   // shrinks around the pointer over the needle
 wrap.className='augs drag-ghost';wrap.setAttribute('aria-hidden','true');wrap.style.left=r.left+'px';wrap.style.top=r.top+'px';wrap.style.width=r.width+'px';
 /* with the capsule domes on (dome.js, David 12-11), what moves is just the capsule (dome, art or letter, socket), centred on the pointer */
 const DC=window.DomeCfg,art=row.querySelector('.ac-art');
 if(DC&&DC.on&&DC.dragCapsule&&art&&row.classList.contains('framed')){const a=art.getBoundingClientRect(),ax=a.left+a.width/2,ay=a.top+a.height/2;
  wrap.classList.add('capsule');wrap.style.left=(r.left+px-ax)+'px';wrap.style.top=(r.top+py-ay)+'px';c.style.transformOrigin=(ax-r.left)+'px '+(ay-r.top)+'px'}
 wrap.appendChild(c);document.body.appendChild(wrap);return wrap}
const refreshPreview=()=>previewFight();   // a changed loadout changes the warm-up ball too
function endPress(){if(press){clearTimeout(press.t);press=null}}
/* Bolt Cutter pick mode (G.cutting = its bag index): a click on a glowing augment lifts its cap; right-click or Escape cancels. */
function cancelCut(){if(G.cutting==null)return false;G.cutting=null;render();return true}
document.addEventListener('pointerdown',e=>{
 if(G.cutting!=null&&G.phase==='prep'&&G.run&&e.button===0){const row=e.target.closest&&e.target.closest('li.aug[data-drag]');
  if(row&&!e.target.closest('button')){e.preventDefault();const k=+row.dataset.drag,id=G.run.augs[k]&&G.run.augs[k].id;
   if(useCutter(G.run,G.cutting,k)){G.cutting=null;achUsed(G.run,'cutter');play('coin');saveRunSoon();render();const el=$('#aug'+k);if(el){el.classList.add('cut-done')}}else play('deny');return}}
 if(G.sellArm&&!(e.target.closest&&e.target.closest('#sellq')))disarmSell();
 if(G.phase!=='prep'||e.button>0)return;
 const offer=e.target.closest('#shopview .acard[data-offer]');
 if(offer&&!e.target.closest('button')&&(e.pointerType==='mouse'||e.target.closest('.ac-art'))){drag={offer:+offer.dataset.offer,row:offer,x0:e.clientX,y0:e.clientY,on:false,id:e.pointerId,to:null,sell:false,bag:false};return}
 const row=e.target.closest('li.aug[data-drag]');if(!row||e.target.closest('button'))return;
 if(e.pointerType!=='mouse'&&!e.target.closest('.grip')){   // touch away from the grip: a long press asks to sell
  endPress();const i=+row.dataset.drag;press={id:e.pointerId,x:e.clientX,y:e.clientY,t:setTimeout(()=>{press=null;armSell(i)},HOLD_SELL)};return}
 drag={i:+row.dataset.drag,row,x0:e.clientX,y0:e.clientY,on:false,id:e.pointerId,to:null,sell:false,bag:false};
});
document.addEventListener('pointermove',e=>{
 if(press&&e.pointerId===press.id&&Math.hypot(e.clientX-press.x,e.clientY-press.y)>10)endPress();
 if(!drag||e.pointerId!==drag.id)return;
 const dx=e.clientX-drag.x0,dy=e.clientY-drag.y0;
 if(!drag.on){if(Math.hypot(dx,dy)<6)return;drag.on=true;drag.ghost=dragGhost(drag.row,drag.x0,drag.y0);drag.card=drag.ghost.firstChild;drag.card.classList.add('dragging');drag.row.classList.add('drag-src');
  document.body.classList.add('drag-active');try{getSelection().removeAllRanges()}catch(_){}if(drag.offer!=null)document.body.classList.add('drag-offer');audioOn();play('pick');   // picking up an augment, yours or a shop card: the soft snap (David 12-12)
  hideTip();if(shopview.hidden&&G.phase==='prep'){shopview.hidden=false;drag.opened=true}
  const bb=$('#bagbin');if(drag.offer!=null){const o=G.run.shop.offers[drag.offer];drag.buyOk=!!o&&!o.sold&&G.run.augs.length<G.run.slots&&G.run.gold>=augCost(G.run,o.id);const so=$('.card.sockets');if(so)so.classList.toggle('buy-ok',drag.buyOk)}
  drag.bagOk=canBag(G.run)&&(drag.offer==null||G.run.gold>=augCost(G.run,G.run.shop.offers[drag.offer].id));if(bb)bb.classList.toggle('ok',drag.bagOk)}
 e.preventDefault();
 const near=(el,m)=>{if(!el)return false;const b=el.getBoundingClientRect();return e.clientX>=b.left-m&&e.clientX<=b.right+m&&e.clientY>=b.top-m&&e.clientY<=b.bottom+m};
 // over the bag (yellow): bag it, if there is room
 const bagEl=$('#bagbin'),onBag=!!drag.bagOk&&near(bagEl,14);
 if(onBag!==drag.bag){drag.bag=onBag;bagEl.classList.toggle('armed',onBag);drag.card.classList.toggle('bagging',onBag);
  if(onBag){if(!drag.btag){drag.btag=document.createElement('b');drag.btag.className='sell-tag bag-tag';document.body.appendChild(drag.btag)}
   const r=bagEl.getBoundingClientRect();drag.btag.textContent=drag.offer!=null?'-$'+augCost(G.run,G.run.shop.offers[drag.offer].id):(TX.bagAug||'Bag');drag.btag.style.left=(r.left+r.width/2)+'px';drag.btag.style.top=(r.bottom+8)+'px';drag.btag.hidden=false}
  else if(drag.btag)drag.btag.hidden=true}
 if(drag.offer!=null){   // a shop card goes into the bag, or onto your augments to buy it (David 12-10), at the socket under the pointer
  const sockEl=$('.card.sockets'),onSock=!onBag&&!!drag.buyOk&&near(sockEl,10);
  if(onSock!==drag.buy){drag.buy=onSock;sockEl.classList.toggle('buy-armed',onSock);
   if(onSock){if(!drag.ptag){drag.ptag=document.createElement('b');drag.ptag.className='sell-tag bag-tag';document.body.appendChild(drag.ptag)}drag.ptag.textContent='-$'+augCost(G.run,G.run.shop.offers[drag.offer].id);drag.ptag.hidden=false}
   else if(drag.ptag)drag.ptag.hidden=true}
  const rows=dragRows();let to=rows.length;
  if(onSock){to=0;for(const r of rows){const b=r.getBoundingClientRect();if(e.clientY>b.top+b.height/2)to++}drag.ptag.style.left=e.clientX+'px';drag.ptag.style.top=(e.clientY+26)+'px'}
  drag.to=onSock?to:null;
  for(const r of rows)r.classList.remove('drop-above','drop-below');
  if(onSock&&rows.length){if(to<rows.length)rows[to].classList.add('drop-above');else rows[rows.length-1].classList.add('drop-below')}
  drag.card.style.transform='translate('+dx+'px,'+dy+'px)'+(onBag?' rotate(6deg) scale(.5)':onSock?' scale(.92)':'');return}
 // over the needle (with a little slack): armed to sell
 const bin=$('#sellbin');let over=!onBag&&near(bin,16);
 if(over!==drag.sell){drag.sell=over;bin.classList.toggle('armed',over);drag.card.classList.toggle('selling',over);
  const a=G.run.augs[drag.i];   // the sale price, under the needle and above the dragged card (a page-level label, like the card copy)
  if(over&&a){if(!drag.tag){drag.tag=document.createElement('b');drag.tag.className='sell-tag';document.body.appendChild(drag.tag)}
   const r=bin.getBoundingClientRect();drag.tag.textContent='+$'+sellValue(G.run,a.id);drag.tag.style.left=(r.left+r.width/2)+'px';drag.tag.style.top=(r.bottom+8)+'px';drag.tag.hidden=false}
  else if(drag.tag)drag.tag.hidden=true}
 drag.card.style.transform='translate('+dx+'px,'+dy+'px)'+(over?' rotate(-6deg) scale(.5)':onBag?' rotate(6deg) scale(.5)':'');
 // otherwise the new socket is the number of other rows whose middle is above the pointer
 const others=dragRows().filter(r=>r!==drag.row);let to=0;
 for(const r of others){const b=r.getBoundingClientRect();if(e.clientY>b.top+b.height/2)to++}
 drag.to=over||onBag?null:to;
 for(const r of others)r.classList.remove('drop-above','drop-below');
 if(!over&&!onBag&&to!==drag.i&&others.length){if(to<others.length)others[to].classList.add('drop-above');else others[others.length-1].classList.add('drop-below')}
},{passive:false});
function endDrag(e,cancel){
 endPress();
 if(!drag||(e&&e.pointerId!==drag.id))return;
 const d=drag,bin=$('#sellbin'),bagEl=$('#bagbin');drag=null;document.body.classList.remove('drag-active','drag-offer');if(d.ghost)d.ghost.parentNode.removeChild(d.ghost);if(d.tag)d.tag.parentNode.removeChild(d.tag);if(d.btag)d.btag.parentNode.removeChild(d.btag);if(d.ptag)d.ptag.parentNode.removeChild(d.ptag);
 if(bagEl)bagEl.classList.remove('ok','armed');{const so=$('.card.sockets');if(so)so.classList.remove('buy-ok','buy-armed')}
 if(d.on&&!cancel&&d.bag){const g0=G.run.gold;if(d.offer!=null?bagAug(G.run,d.offer):bagOwned(G.run,d.i)){noteShop(G.run,g0,'bag-aug',true);audioOn();play(d.offer!=null?'buy':'bag');refreshPreview();render();shopShake();if(G.run.gold<g0)goldPop(g0-G.run.gold);return}}   // into the bag (bought from the shop: the purchase sound)
 if(d.on&&!cancel&&d.buy&&d.offer!=null){const g0=G.run.gold;if(buyOffer(G.run,d.offer)){const n=G.run.augs.length-1;if(d.to!=null&&d.to<n)moveAugTo(G.run,n,d.to);noteShop(G.run,g0,'buy',true);audioOn();play('buy');refreshPreview();render();goldPop(g0-G.run.gold);return}}   // dropped on your augments: bought, into that socket
 if(d.offer!=null){for(const r of dragRows())r.classList.remove('drop-above','drop-below');if(d.opened)shopview.hidden=G.view==='arena';d.row.classList.remove('drag-src');if(d.on)play('drop');return}   // a shop card let go without buying: the snap (David 12-12)
 if(d.on&&!cancel&&d.sell){const r=(bin||d.row).getBoundingClientRect();
  if(sellAug(G.run,d.i)){noteShop(G.run,G.run.gold,'sell',true);audioOn();play('sell');sellFx(r.left+r.width/2,r.top+r.height/2);refreshPreview();render();shopShake();return}}
 if(d.on&&!cancel&&d.to!=null&&moveAugTo(G.run,d.i,d.to)){audioOn();play('drop');render();return}   // set down in another socket (was the coin beep)
 if(d.on)play('drop');   // set down where it was
 d.row.classList.remove('drag-src');if(bin)bin.classList.remove('armed');if(d.opened)shopview.hidden=G.view==='arena';for(const r of dragRows())r.classList.remove('drop-above','drop-below');
}
document.addEventListener('pointerup',e=>endDrag(e,false));
document.addEventListener('pointercancel',e=>endDrag(e,true));

/* Selling without dragging: right-click, long press (touch) or Delete on an owned card asks "Sell for $X?" on the card. Pressing that button within a few
   seconds sells; anything else cancels. Same two-step idea as the Restart button. G.sellArm is the augment being asked about. */
function armSell(i){
 const run=G.run;if(G.phase!=='prep'||!run||!run.augs[i]||(drag&&drag.on))return;
 G.sellArm=run.augs[i];G.sellAt=performance.now();clearTimeout(G.sellTimer);
 G.sellTimer=setTimeout(()=>{const q=$('#sellq'),c=q&&q.closest('.acard'),had=q&&document.activeElement===q;disarmSell();if(had&&c)c.focus({preventScroll:true})},SELL_MS);
 hideTip();render();const q=$('#sellq');if(q)q.focus({preventScroll:true});
}
function disarmSell(){
 G.sellArm=null;clearTimeout(G.sellTimer);
 const q=$('#sellq');if(q){const c=q.closest('.acard');q.remove();if(c)c.classList.remove('arming')}   // no redraw here: a click may be in progress
}
document.addEventListener('contextmenu',e=>{if(G.cutting!=null){e.preventDefault();e.stopImmediatePropagation();cancelCut()}});   // right-click: cancel the Bolt Cutter
document.addEventListener('contextmenu',e=>{   // right-click an item in the bag: sell it for half
 const it=e.target.closest&&e.target.closest('[data-act="item-use"]');if(it&&G.phase==='prep'&&G.run){e.preventDefault();if(sellItem(G.run,+it.dataset.i)){audioOn();play('sell');const r=it.getBoundingClientRect();sellFx(r.left+r.width/2,r.top+r.height/2);render();shopShake()}return}
});
document.addEventListener('contextmenu',e=>{
 const row=e.target.closest&&e.target.closest('li.aug[data-drag]');if(!row||G.phase!=='prep')return;
 e.preventDefault();endPress();armSell(+row.dataset.drag);
});
/* The pop when an augment is sold: sound (assets.sounds.sell, else the pop) and a small burst at x,y on the page. */
const QUIET_ACTS={'void-pick':1,'toxin-pick':1};
const SHAKE_ACTS={reroll:1,sell:1,'item-sell':1,'bag-aug':1};   // shop actions that give the shop window a small shake (David 12-10)
/* Spending in the shop: a "-$X" pops beside the shop's money and floats up as it fades, like a damage number (David 12-10). A page-level element, so the
   shop redraw does not cut it short. With reduced motion it only fades. */
function goldPop(n){
 if(!(n>0)||!document.body.animate||shopview.hidden)return;const m=shopview.querySelector('.shop h3 .money');if(!m)return;
 const r=m.getBoundingClientRect(),el=document.createElement('b');el.className='goldpop';el.textContent='-$'+n;el.setAttribute('aria-hidden','true');
 el.style.left=(r.right+8+Math.round((Math.random()-.5)*10))+'px';el.style.top=(r.top+r.height/2)+'px';document.body.appendChild(el);
 const T=(y,s)=>'translate(0,calc(-50% - '+y+'px)) scale('+s+')';
 el.animate(reduce?[{opacity:1},{opacity:1,offset:.4},{opacity:0}]:[{transform:T(0,.5),opacity:0},{transform:T(3,1.25),opacity:1,offset:.1},{transform:T(8,1),opacity:1,offset:.22},{transform:T(26,1),opacity:.9,offset:.55},{transform:T(40,1),opacity:0}],{duration:560,easing:'linear'}).onfinish=()=>el.remove()}
/* A small shake of just the shop window (not the page). The shop is redrawn by render(), so call this after render(). Off with reduced motion (style.css). */
function shopShake(){const el=shopview&&shopview.querySelector('.shop');if(!el||shopview.hidden)return;el.classList.remove('shk');void el.offsetWidth;el.classList.add('shk');el.addEventListener('animationend',()=>el.classList.remove('shk'),{once:true})}   // shop actions that play no sound
const SHOP_SND={buy:'buy','bag-aug':'buy',tune:'tune',item:'item',lock:'lock',sell:'sell','item-sell':'sell',reroll:'reroll'};   // assets.sounds keys; a failed buy stays silent, a failed reroll plays deny

function sellFx(x,y){
 // the sound is played by the caller (assets.sounds.sell)
 if(reduce||!document.body.animate)return;
 for(let i=0;i<12;i++){const s=document.createElement('i'),a=Math.random()*TAU,d=24+Math.random()*36;
  s.className='popbit';s.style.left=x+'px';s.style.top=y+'px';s.style.background=i%3?TH.page.gold:TH.page.chalk;document.body.appendChild(s);
  s.animate([{transform:'translate(-50%,-50%) scale(1)',opacity:1},{transform:'translate(calc(-50% + '+(Math.cos(a)*d).toFixed(1)+'px),calc(-50% + '+(Math.sin(a)*d).toFixed(1)+'px)) scale(.2)',opacity:0}],{duration:430,easing:'cubic-bezier(.1,.7,.3,1)'}).onfinish=()=>s.remove()}
}

/* ---------- impact frames ---------- */
/* A big hit freezes the fight for a moment and plays a short visual "style" on the arena.
   core.js only reports the hit as an event {k:'impact', pct, x, y, dmg, crit}. Everything about how it looks is here and in DATA.impact.
   Real hits are skipped on devices that ask for reduced motion (unless impact.respectReducedMotion is false), above impact.maxSpeed, and when too close together.
   Levels and styles are data. A style names a renderer; 'frames' is the built-in one and covers CSS filters, an overlay colour, zoom and shake.
   For a more stylised look later (speed lines, an image, a custom drawing), add a renderer to Impact.renderers with
     update(a, ms) -> true while still running,  end(a),  and optionally draw(ctx, a) to paint on the canvas each frame,
   then set "renderer" on a style in the data. a = {ev, lvl, style, t0}. Nothing else needs to change. */
const IMPCFG=DATA.impact||{enabled:false},fxLayer=$('#impactfx');
const Impact={
 active:null,lastAt:-1e9,last:null,
 renderers:{
  frames:{
   update(a,ms){let t=ms;for(const f of a.style.frames||[]){if(t<f.ms){
     cv.style.filter=f.filter||'';
     cv.style.transformOrigin=(a.ev.x/AW*100)+'% '+(a.ev.y/AH*100)+'%';cv.style.transform=f.zoom&&f.zoom!==1?'scale('+f.zoom+')':'';
     if(fxLayer){fxLayer.style.background=f.overlay||'transparent';fxLayer.style.opacity=f.overlay?(f.overlayOpacity==null?1:f.overlayOpacity):0}
     if(f.shake)shake=Math.max(shake,f.shake);return true}t-=f.ms}return false},
   end(){cv.style.filter='';cv.style.transform='';if(fxLayer)fxLayer.style.opacity=0}
  }
 },
 /* The highest level whose threshold the hit reaches, or null. */
 levelFor(pct){let best=null;for(const l of IMPCFG.levels||[])if(pct>=l.minPercentOfMaxHp&&(!best||l.minPercentOfMaxHp>best.minPercentOfMaxHp))best=l;return best},
 /* Starts an impact frame. Returns false when it is skipped, and records why in Impact.last. force (Admin test buttons) skips the reduced-motion, speed and spacing checks. */
 trigger(ev,force){
  const pc=ev.pct!=null?' ('+Math.round(ev.pct)+'% of the strongest enemy)':'';
  const skip=why=>{this.last={ok:false,why:why+pc};return false};   // Impact.last feeds the status line in the Admin panel
  if(IMPCFG.enabled===false)return skip('impact frames are switched off in game-data.json');
  const lvl=ev.level||this.levelFor(ev.pct);if(!lvl)return skip('the hit was below every level');
  const now=performance.now();
  if(!force){
   if(reduce&&IMPCFG.respectReducedMotion!==false)return skip('this device asks for reduced motion');
   if(G.speed>(IMPCFG.maxSpeed||4))return skip('speed is above '+(IMPCFG.maxSpeed||4)+'×');
   if(now-this.lastAt<(IMPCFG.minSecondsBetween||0)*1000)return skip('too soon after the last one')}
  const style=(IMPCFG.styles||{})[lvl.style];if(!style)return skip('style "'+lvl.style+'" is missing');
  this.stop();
  this.lastAt=now;this.active={ev,lvl,style,t0:now,r:this.renderers[style.renderer||'frames']||this.renderers.frames};
  G.hold=Math.max(G.hold,lvl.freeze||0);if(lvl.shake)shake=Math.max(shake,lvl.shake);if(lvl.sound)play(lvl.sound);
  this.last={ok:true,why:(lvl.name||lvl.style)+(force?' (test)':pc)};
  this.tick(now);return true},
 tick(now){const a=this.active;if(a&&!a.r.update(a,now-a.t0))this.stop()},
 stop(){const a=this.active;if(a){a.r.end(a);this.active=null}},
 draw(){const a=this.active;if(a&&a.r.draw)a.r.draw(ctx,a)}
};

/* ---------- live stats and admin tools ---------- */
/* Rows of the expandable stats panel in the fight card: [key in text.statNames, read the current value from the fight, format it, format a change]. */
const r2=v=>Math.abs(v)<1e4?''+Math.round(v*100)/100:short(v);
/* The fight's stat view, worked out once per update (liveStats): Power, Mult, Hit and Crit are what your next hit gets right now (statView in core.js). */
let VW=null;
const LIVE=[
 ['hp',S=>S.player.maxhp-(S.player.blood||0),v=>''+Math.round(v),v=>''+Math.round(v)],
 ['power',S=>VW.pow,num,num,'pow','powB'],
 ['mult',S=>VW.mult,v=>'×'+r2(v),r2,'mult','multB'],
 ['hit',S=>VW.hit,num,num,'hit','hitB'],
 ['crit',S=>VW.crit*100,v=>Math.round(v)+'%',v=>Math.round(v)+'%','crit'],
 ['speed',S=>S.player.spd,v=>''+Math.round(v),v=>''+Math.round(v),'spd'],
 ['spin',S=>S.player.ws[0]?S.player.ws[0].spin:0,num,num],
 ['reach',S=>S.player.ws[0]?S.player.ws[0].len:0,v=>''+Math.round(v),v=>''+Math.round(v)],
 ['armor',S=>S.player.armor,num,num],
 ['size',S=>S.player.r/RULES.player.radius*100,v=>Math.round(v)+'%',v=>Math.round(v)+'%'],   // Size as % of a normal ball (David 12-12)
 ['regen',S=>S.P.regen,v=>num(v)+'/s',num],
 ['cool',S=>(1-(S.P.cool==null?1:S.P.cool))*100,v=>(v>0.5?'−':'')+Math.round(Math.abs(v))+'%',v=>Math.round(v)+'%'],   // Cooldown: shown when it is not 0 or you own an Every Xs augment
 ['minis',S=>{let n=0;for(const b of S.balls)if(b.alive&&b.mini)n++;return n},v=>Math.round(v)+'/'+(RULES.minis.safetyLimit||60),v=>''+Math.round(v)],   // Minis alive, out of the Mini limit (David, 2026-12-03)
];
/* Updates the live stats. Each value shows its change since the fight began and ticks when it moves. */
function liveStats(S){
 const tipsNow=!G.liveBase||G.liveBase.S!==S||(++G.liveBase.n%8===0);VW=statView(S,tipsNow);
 if(!G.liveBase||G.liveBase.S!==S)G.liveBase={S,v:LIVE.map(l=>l[1](S)),last:[],n:0};
 const B=G.liveBase;
 if(tipsNow){const T=statTips(G.run,S,VW,true);LIVE.forEach(l=>{const el=document.getElementById('ls-'+l[0]),tip=T[l[4]||l[0]];if(!el)return;if(tip){if(el.getAttribute('data-tip')!==tip){el.setAttribute('data-tip',tip);if(tipOn===el)showTip(el)}}else el.removeAttribute('data-tip')})}
 LIVE.forEach((l,i)=>{const el=document.getElementById('ls-'+l[0]);if(!el)return;
  const v=l[1](S),txt=l[2](v),b=el.querySelector('b'),sm=el.querySelector('small');
  if(l[0]==='minis'){if(v>0)el.dataset.seen='1';const h=!el.dataset.seen;if(el.hidden!==h)el.hidden=h}   // Minis: shown once you have some this fight
  if(b.textContent!==txt){b.textContent=txt;const d=v-B.v[i],dt=l[3](Math.abs(d));
   sm.textContent=Math.abs(d)>1e-6&&dt!=='0'&&dt!=='0%'?(d>0?'+':'−')+dt:'';sm.className=d>0?'up':d<0?'down':'';
   const prev=B.last[i];if(prev!=null&&Math.abs(v-prev)>1e-6&&!reduce){el.classList.remove('tick-up','tick-down');void el.offsetWidth;el.classList.add(v>prev?'tick-up':'tick-down')}}
  if(l[5]){const em=el.querySelector('.cb'),c=VW[l[5]]>1e-6?'(+'+num(VW[l[5]])+')':'';if(em&&em.textContent!==c)em.textContent=c}
  B.last[i]=v});
 if(B.n%6===0)fitStats(left);   // numbers grow during a fight: keep them inside their boxes
}
/* Admin panel: test tools for the owner, shown when the Admin button is on. Players never see it, so its labels are plain English in code.
   Each row: [stat key on P, label, multiplier between what is typed and what is stored]. An override replaces the computed stat (see calcPlayer in core.js). */
const ADM=[['hp','Max HP',1],['pow','Power',1],['mult','Mult',1],['crit','Crit %',100],['critMult','Crit mult',1],['spd','Speed',1],['spin','Spin',1],['reach','Reach',1],['armor','Armor',1],['regen','Regen /s',1],['kb','Knockback',1],['impact','Impact',1]];
function adminCard(run){
 if(!G.admin||!run)return'';
 const base=calcPlayer(Object.assign({},run,{override:null}),null),o=run.override||{};
 let h=`<section class="card admin"><h3>Admin <span>a value here replaces that stat · best run is not recorded</span></h3><div class="adm-grid">`;
 for(const[k,label,m]of ADM)h+=`<label for="adm-${k}">${label}<input id="adm-${k}" data-adm="${k}" type="number" step="any" inputmode="decimal" placeholder="${r2(base[k]*m)}" value="${o[k]!=null?r2(o[k]*m):''}"></label>`;
 h+=`</div><div class="adm-row"><label for="adm-aug">Add augment</label><input id="adm-aug" list="adm-auglist" placeholder="Type a name" autocomplete="off"><datalist id="adm-auglist">${Object.keys(AUG).sort((a,b)=>AUG[a].rar-AUG[b].rar||AUG[a].name.localeCompare(AUG[b].name)).map(id=>`<option value="${esc(AUG[id].name)}">${RAR[AUG[id].rar]}</option>`).join('')}</datalist><button data-act="adm-add">Add</button><span id="adm-addnote"></span></div>`;
 h+=`<div class="adm-row"><label for="adm-tier">Tier</label><input id="adm-tier" type="number" min="1" max="99" step="1" value="${run.tier}" style="flex:0 0 64px"><select id="adm-stage" aria-label="Fight">${TX.stageNames.map((n,i)=>`<option value="${i}"${i===run.stage?' selected':''}>${n}</option>`).join('')}</select><button data-act="adm-tier">Go</button></div>`;
 {const cur=bossFor(run)||'';h+=`<div class="adm-row"><label for="adm-boss">Boss</label><select id="adm-boss" aria-label="Boss to fight">${Object.keys(BOSS).sort((a,b)=>BOSS[a].name.localeCompare(BOSS[b].name)).map(id=>`<option value="${id}"${id===(G.admBoss||cur)?' selected':''}>${esc(BOSS[id].name)}${FINAL_BOSS.includes(id)?' (final)':BOSS[id].endless?' (endless)':''}</option>`).join('')}</select><button data-act="adm-boss">Fight</button></div>`}   // pick any boss for the tier in the Tier box
 h+=`<div class="adm-row"><button data-act="adm-reset">Clear</button><button data-act="adm-gold">+$50</button>${G.phase==='fight'?'<button data-act="adm-win">Win fight</button>':''}</div>`;
 const lv=IMPCFG.levels||[];
 if(lv.length)h+=`<div class="adm-row"><span>Impact frame</span>${lv.map((l,i)=>`<button data-act="adm-impact" data-i="${i}">${l.name||'Level '+(i+1)}</button>`).join('')}</div>`;
 if(sysReduce)h+=`<div class="adm-row"><span>Reduced motion is on for this device</span><button data-act="adm-motion" aria-pressed="${!!G.forceMotion}">${G.forceMotion?'Playing effects anyway':'Play effects anyway'}</button></div>`;
 h+=`<p class="adm-note" id="adm-note">${impactNote()}</p>`;
 return h+'</section>';
}
/* One line for the Admin panel saying whether impact frames can play right now, and what happened to the last one. */
function impactNote(){
 const bits=[],max=IMPCFG.maxSpeed||4;
 if(IMPCFG.enabled===false)bits.push('Impact frames are switched off in game-data.json.');
 else{
  if(sysReduce)bits.push(G.forceMotion?'This device asks for reduced motion, but you chose to play effects anyway.':IMPCFG.respectReducedMotion===false?'This device asks for reduced motion; impact frames are set to play anyway, other motion effects are off.':'This device asks for reduced motion, so impact frames, squash and stretch, card tilt and other animations are off here. The test buttons still play. Press "Play effects anyway" to switch them all on for this device.');
  if(G.speed>max)bits.push('Real hits do not flash at '+G.speed+'× speed (limit '+max+'×).');
 }
 const L=Impact.last;if(L)bits.push(L.ok?'Last: played '+L.why+'.':'Last: skipped, '+L.why+'.');
 return bits.join(' ')||'Ready. Real hits flash at 50% or more of the strongest enemy.'.replace('50',''+Math.min.apply(null,(IMPCFG.levels||[{minPercentOfMaxHp:50}]).map(l=>l.minPercentOfMaxHp)));
}
/* Admin: adds the augment typed in the Add augment box to your sockets (a socket is added if they are full). Works in the shop and mid-fight. */
function adminAdd(){
 const run=G.run,inp=$('#adm-aug');if(!run||!inp)return;const q=inp.value.trim().toLowerCase();if(!q)return;
 const id=Object.keys(AUG).find(k=>AUG[k].name.toLowerCase()===q||k===q)||Object.keys(AUG).find(k=>AUG[k].name.toLowerCase().startsWith(q));
 const note=$('#adm-addnote');if(!id){if(note)note.textContent='No augment called "'+inp.value+'"';play('deny');return}
 if(isVoid(id)){if(!(run.void||[]).includes(id))(run.void||(run.void=[])).push(id)}
 else{if(run.augs.length>=run.slots)run.slots=run.augs.length+1;run.augs.push({id,n:0,f:{}})}run.admin=true;audioOn();play('coin');
 if(G.phase==='fight'&&G.S&&!G.S.done)applyAdmin();else if(G.phase==='prep')previewFight();
 render();const i2=$('#adm-aug');if(i2)i2.focus({preventScroll:true});const n2=$('#adm-addnote');if(n2)n2.textContent='Added '+AUG[id].name;
}
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target&&e.target.id==='adm-aug'){e.preventDefault();adminAdd()}});
/* Admin: jumps the current run to a tier and fight (your build, gold and trophies stay). Tiers past the last one are endless. Any fight in progress ends. */
function adminTier(){
 const run=G.run,ti=$('#adm-tier'),sg=$('#adm-stage');if(!run||!ti)return;
 const T=Math.max(1,Math.min(99,Math.round(+ti.value||1))),st=Math.max(0,Math.min(2,+(sg&&sg.value)||0));
 run.tier=T;run.stage=st;run.endless=T>RULES.run.tiersToWin;run.pending=null;run.market=null;run.admin=true;
 planTier(run);rollShop(run);audioOn();play('coin');toPrep();
}
/* Admin: the boss picked in the Boss box becomes this tier's boss (tier from the Tier box) and the run jumps to that boss fight,
   ready to start from the shop (your build, gold and trophies stay). Any fight in progress ends. */
function adminBoss(){
 const run=G.run,sel=$('#adm-boss'),ti=$('#adm-tier');if(!run||!sel||!BOSS[sel.value])return;
 const T=Math.max(1,Math.min(99,Math.round(+(ti&&ti.value)||run.tier)));G.admBoss=sel.value;
 run.tier=T;run.stage=2;run.endless=T>RULES.run.tiersToWin;run.pending=null;run.market=null;run.admin=true;run.bosses[T-1]=sel.value;
 planTier(run);rollShop(run);audioOn();play('coin');toPrep();
}
/* Applies changed overrides to whatever is on screen: the running fight, or the warm-up preview. */
function applyAdmin(){
 const run=G.run,S=G.S;if(!run||!S)return;run.admin=true;
 if(G.phase==='fight'&&!S.done){const P=calcPlayer(run,S),pl=S.player,grew=P.hp!==pl.maxhp;S.P=P;pl.maxhp=P.hp;pl.hp=grew?P.hp:Math.min(pl.hp,P.hp);pl.armor=P.armor;pl.r=P.size;pl.m=pl.r*pl.r/324}
 else if(G.phase==='prep')previewFight();
}
document.addEventListener('change',e=>{
 const el=e.target;if(!el||!el.dataset||!el.dataset.adm||!G.run)return;
 const k=el.dataset.adm,m=(ADM.find(a=>a[0]===k)||[])[2]||1,run=G.run;
 run.override=run.override||{};
 if(el.value===''||isNaN(+el.value))delete run.override[k];else run.override[k]=+el.value/m;
 applyAdmin();render();
});

/* ---------- 6. canvas drawing ---------- */
/* The canvas is drawn in arena units (0..AW); one transform scales it to the screen. */
const DT=TH.damageText,TXT={weapon:DT.hit,proj:DT.hit,body:DT.hit,mini:DT.mini,aoe:DT.area,crit:DT.crit,poison:DT.poison,burn:DT.burn,shock:DT.shock,hurt:DT.hurt,heal:DT.heal,siphon:DT.siphon||DT.heal,bleed:DT.bleed||DT.hurt};
const INK=TH.arena.outline;
/* Damage-number and crit effects (dmgfx.js, preview 4 Dec 2026): it gets the drawing helpers it needs from here. */
if(window.DmgFX)DmgFX.init({AW,AH,get PXL(){return PXL},INK,DT,TXT,DFS,FONT_D,FONT_B,chalk:TH.page.chalk,fmt,S:()=>G.S,speed:()=>G.speed,reduce:()=>reduce,shake:v=>{shake=Math.max(shake,Math.min(v,16))}});
/* Turns the events the simulation queued this frame into particles, floating numbers and sounds. */
function drain(S){
 for(const e of S.fx){
  if(e.k==='burst'){for(let i=0;i<e.n;i++){const a=Math.random()*TAU,v=40+Math.random()*160;parts.push({x:e.x,y:e.y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,l:.5,m:.5,c:e.col,r:1.5+Math.random()*2.5})}}
  else if(e.k==='ring'){rings.push({x:e.x,y:e.y,r:e.r,c:e.col,l:.35,m:.35});if(e.r>=70)addFlash('blast',e.x,e.y,Math.min(2,e.r/120),e.col);else addFlash('glint',e.x,e.y,1,e.col)}
  else if(e.k==='zap'){zaps.push({x1:e.x1,y1:e.y1,x2:e.x2,y2:e.y2,l:.16});addFlash(e.y1===0?'lightning':'spark',e.x2,e.y2)}   // a strike from the sky dims the room
  else if(e.k==='impact'){if(!S.demo&&!S.preview){Impact.trigger(e)}}   // impact frames stay as they were: no light flash
  else if(e.k==='quake'){addFlash('quake',e.x,e.y);   // Earthquake: two ripples and a few cracks running in from the wall that was hit, plus a shake in real and warm-up fights
   const col=TH.effects.quake||TH.effects.spark,base=Math.atan2(AH/2-e.y,AW/2-e.x);
   rings.push({x:e.x,y:e.y,r:AW*.95,c:col,l:.55,m:.55},{x:e.x,y:e.y,r:AW*.5,c:col,l:.38,m:.38});
   for(let i=0;i<5;i++){let a=base+(i-2)*.45+(Math.random()-.5)*.25,x=e.x,y=e.y;const pts=[[x,y]],n=4+(Math.random()*3|0);
    for(let k=0;k<n;k++){a+=(Math.random()-.5)*.9;const d=14+Math.random()*24;x+=Math.cos(a)*d;y+=Math.sin(a)*d;pts.push([x,y])}cracks.push({pts,c:col,l:.65,m:.65})}
   if(!reduce)shake=Math.max(shake,e.shake||RULES.feel.maxShake)}
  else if(e.k==='streak')floats.push({x:e.x,y:e.y-26,s:tpl(TX.chainStreak||'Chain ×{n}',{n:e.n}),c:TH.page.gold,l:.9,m:.9,z:Math.min(22,11+e.n)});   // Newton's Cradle chains
  else if(e.k==='eat')floats.push({x:AW/2,y:AH*.2,s:tpl(TX.ateText||'{by} ate {name}',{by:e.by,name:e.name})+'  +×'+num(e.gain),c:TH.page.gold,l:2.2,m:2.2,z:13.333,body:true,still:true});   // Maw
  else if(e.k==='strike'){floats.push({x:e.x,y:e.y-34,s:TX.bowlStrikeBig||'STRIKE!',c:TH.page.chalk,l:1.1,m:1.1,z:20});addFlash('blast',e.x,e.y,1.6,'#ffffff');if(!reduce)shake=Math.max(shake,(RULES.feel.maxShake||8)*1.5)}   // The Bowling Ball's strike
  else if(e.k==='exec')floats.push({x:e.x,y:e.y-22,s:(TX.executedText||'Executed')+(e.g>=1?'  +'+fmt(e.g):''),c:TH.damageText.bleed||'#d0283e',l:1,m:1,z:13});   // Vampiric Contract
  else if(e.k==='gavelLand'){const col=TH.effects.quake||'#ead9b5';addFlash('blast',e.x,e.y,1.4,col);   // The Gavel lands: dust, shock rings, cracks, a big shake
   rings.push({x:e.x,y:e.y,r:e.r,c:e.col,l:.4,m:.4},{x:e.x,y:e.y,r:e.r*1.6,c:col,l:.6,m:.6});
   for(let i=0;i<JUMP.dust;i++){const a=Math.random()*TAU,v=110+Math.random()*260;parts.push({x:e.x+Math.cos(a)*18,y:e.y+Math.sin(a)*18,vx:Math.cos(a)*v,vy:Math.sin(a)*v,l:.55+Math.random()*.35,m:.9,c:i%3?col:e.col,r:1.5+Math.random()*2.5})}
   for(let i=0;i<6;i++){let a=i/6*TAU+(Math.random()-.5)*.5,x=e.x,y=e.y;const pts=[[x,y]];for(let k=0;k<4;k++){a+=(Math.random()-.5)*.8;const d=10+Math.random()*16;x+=Math.cos(a)*d;y+=Math.sin(a)*d;pts.push([x,y])}cracks.push({pts,c:col,l:.8,m:.8})}
   if(!reduce)shake=Math.max(shake,JUMP.shake)}
  else if(e.k==='miss')floats.push({x:e.x+(Math.random()-.5)*14,y:e.y-2,s:TX.missText||'Miss',c:'#a99bc4',l:.6,m:.6,z:10});   // Snake Eyes
  else if(e.k==='spark'){for(let i=0;i<5;i++){const a=Math.random()*TAU,v=60+Math.random()*120;parts.push({x:e.x,y:e.y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,l:.22,m:.22,c:TH.effects.spark,r:1.2})}}
 }
 S.fx.length=0;
 for(const f of S.texts){
  if(f.v<.5)continue;
  const big=f.kind==='crit';
  if(!(window.DmgFX&&DmgFX.take(S,f)))floats.push({x:f.x+(Math.random()-.5)*14,y:f.y-2,s:(f.kind==='heal'?'+':'')+fmt(f.v)+(big?'!':''),c:TXT[f.kind]||DT.hit,l:.7,m:.7,z:big?15:f.kind==='poison'||f.kind==='burn'||f.kind==='siphon'?8.5:11});
  if(f.kind==='hurt'&&!reduce)shake=Math.min(RULES.feel.maxShake,shake+RULES.feel.shakePerHitTaken);
 }
 S.texts.length=0;if(floats.length>70)floats.splice(0,floats.length-70);
 if(S.snd.length){if(!S.demo&&!S.preview){const seen={};let n=0;for(const k of S.snd){if(seen[k])continue;seen[k]=1;play(k);if(++n>=5)break}}S.snd.length=0}
}
/* Draws one weapon. Sprite art (if set) points right with the grip at the left edge. */
/* Boss and enemy rules drawn on the floor: The Eight Ball's pockets, The Furnace's glowing walls, The Glacier's ice. */
/* Ram paths (pool balls, endless Grunts): a dashed line in the ball's colour with a dark outline, from where it stands through its bounces. It pulses
   while the ball winds up and stays faint during the charge. */
function drawRamPaths(S){for(const b of S.balls){if(!b.alive||!b.ramPts||b.ramPts.length<2)continue;const Q=b.wind||!b.ram?b.ramPts:[[b.x,b.y]].concat(b.ramPts.slice(b.ram.n+1));if(Q.length<2)continue;ctx.globalAlpha=b.wind?.6+.4*Math.sin(S.t*18):.3;   // charging: only the part still ahead
 if(PXL){const k=new Set();let dist=0;for(let i=1;i<Q.length;i++){const x1=Q[i-1][0],y1=Q[i-1][1],x2=Q[i][0],y2=Q[i][1],L=Math.hypot(x2-x1,y2-y1),n=Math.max(1,Math.ceil(L/(PXL*.7)));
   for(let j=0;j<=n;j++){const q=j/n;if(Math.floor((dist+L*q)/7)%2===0)pxDotKey(k,x1+(x2-x1)*q,y1+(y2-y1)*q)}dist+=L}
  const o=new Set();for(const q of k){const[a,c]=q.split(',').map(Number);for(const[u,v]of[[1,0],[-1,0],[0,1],[0,-1]])o.add((a+u)+','+(c+v))}pxFill(o,1,INK);pxFill(k,1,b.col)}
 else{ctx.beginPath();ctx.moveTo(Q[0][0],Q[0][1]);for(let i=1;i<Q.length;i++)ctx.lineTo(Q[i][0],Q[i][1]);ctx.setLineDash([7,7]);ctx.lineWidth=4;ctx.strokeStyle=INK;ctx.stroke();ctx.lineWidth=2;ctx.strokeStyle=b.col;ctx.stroke();ctx.setLineDash([])}
 ctx.globalAlpha=1}}
function drawArenaRules(S){drawRamPaths(S);drawBowl(S);
 if(S.pinStun>S.t&&S.player&&S.player.alive){const p=S.player,rr=p.r+8+2*Math.sin(S.t*20);if(PXL)pxRingFx(p.x,p.y,rr,2,'#ffd34d');else{ctx.beginPath();ctx.arc(p.x,p.y,rr,0,TAU);ctx.lineWidth=2;ctx.strokeStyle='#ffd34d';ctx.stroke()}}   // stunned: deals no damage
 if(S.pockets){const r=S.pockets.r;for(const[cx,cy]of[[0,0],[AW,0],[0,AH],[AW,AH]]){if(PXL){pxDiscFx(cx,cy,r,INK);pxRingFx(cx,cy,r,2,rgba(TH.page.chalk,.35))}else{ctx.beginPath();ctx.arc(cx,cy,r,0,TAU);ctx.fillStyle=INK;ctx.fill();ctx.lineWidth=2;ctx.strokeStyle=rgba(TH.page.chalk,.35);ctx.stroke()}}}
 if(S.hotWalls){const a=.35+.2*Math.sin(S.t*8);ctx.fillStyle=rgba(TH.damageText.burn,a);for(const w of S.hotWalls){if(w===0)ctx.fillRect(0,0,6,AH);else if(w===1)ctx.fillRect(AW-6,0,6,AH);else if(w===2)ctx.fillRect(0,0,AW,6);else ctx.fillRect(0,AH-6,AW,6)}}
 for(const z of S.ice){const q=Math.min(1,z.t/Math.min(1,z.t0));const ic=TH.effects.freeze||'#d9f4ff';
  if(PXL){pxDiscFx(z.x,z.y,z.r,rgba(ic,.22*q));pxDiscFx(z.x,z.y,z.r*.62,rgba(ic,.1*q));pxRingFx(z.x,z.y,z.r-PXL*.5,PXL,rgba(ic,.75*q));pxRingFx(z.x,z.y,z.r*.62,PXL,rgba(ic,.35*q),null,null,4);continue}   // The Glacier's ice: pixel disc, rim and a dotted inner ring
  ctx.beginPath();ctx.arc(z.x,z.y,z.r,0,TAU);ctx.fillStyle=rgba(TH.effects.freeze||'#d9f4ff',.22*q);ctx.fill();ctx.lineWidth=1.5;ctx.strokeStyle=rgba(TH.effects.freeze||'#d9f4ff',.6*q);ctx.stroke()}
}
/* Rings over a ball that warn of an enemy's move or show its state: wind-up flash, fuse, a Stabber ready to dodge, an elite, The Bulwark's shield. */
/* Mini Hut: a stepped pixel roof sitting on top of its ball (drawn by code until assets.images.balls.hut is set). */
function drawHutRoof(b){const u=PXL||1.5,w=Math.round(b.r*1.25/u),top=b.y-b.r-u*Math.ceil(w/2)+u*2;
 ctx.fillStyle=INK;for(let i=0;i<=Math.ceil(w/2);i++){const half=i+1;ctx.fillRect(b.x-half*u-u,top+i*u-u,(half*2+2)*u,u*2)}
 ctx.fillStyle=dark(b.col)?'#e3a36b':'#8a5a35';for(let i=0;i<Math.ceil(w/2);i++){const half=i+1;ctx.fillRect(b.x-half*u,top+i*u,half*2*u,u)}}
function drawBallMarks(b,S){
 if(PXL){drawBallMarksPx(b,S);return}
 if(b.tele>0){ctx.lineWidth=2.5;ctx.strokeStyle=rgba('#ffffff',.5+.5*Math.sin(S.t*40));ctx.beginPath();ctx.arc(b.x,b.y,b.r+5,0,TAU);ctx.stroke()}
 if(b.fuse!=null){ctx.lineWidth=2.5;ctx.strokeStyle=rgba(TH.damageText.burn,.6+.4*Math.sin(S.t*30));ctx.beginPath();ctx.arc(b.x,b.y,b.r+4+(1-b.fuse)*6,0,TAU);ctx.stroke()}
 if(b.kind==='stabber'&&b.ready){ctx.lineWidth=1.2;ctx.strokeStyle=rgba(TH.page.chalk,.7);ctx.setLineDash([3,3]);ctx.beginPath();ctx.arc(b.x,b.y,b.r+3,0,TAU);ctx.stroke();ctx.setLineDash([])}
 if(b.hut&&!IMG['ball.hut'])drawHutRoof(b);
 if(b.angry){ctx.lineWidth=2;ctx.strokeStyle=rgba(TH.page.mult,.65+.35*Math.sin(S.t*10));ctx.beginPath();ctx.arc(b.x,b.y,b.r+4,0,TAU);ctx.stroke()}   // an angry pool ball
 if(b.elite){ctx.lineWidth=1.2;ctx.strokeStyle=TH.page.gold;ctx.beginPath();ctx.arc(b.x,b.y,b.r+3.5,0,TAU);ctx.stroke()}
 if(b.shieldOn){const a=Math.atan2(b.vy,b.vx),w=(S.bossDef&&S.bossDef.v.shieldArc)||1.1;ctx.lineCap='round';ctx.lineWidth=8;ctx.strokeStyle=INK;ctx.beginPath();ctx.arc(b.x,b.y,b.r+7,a-w,a+w);ctx.stroke();ctx.lineWidth=5;ctx.strokeStyle=TH.weapons.shield;ctx.beginPath();ctx.arc(b.x,b.y,b.r+7,a-w,a+w);ctx.stroke();ctx.lineCap='butt'}
}
function drawBallMarksPx(b,S){
 if(b.tele>0)pxRingFx(b.x,b.y,b.r+5,2.5,rgba('#ffffff',.5+.5*Math.sin(S.t*40)));
 if(b.fuse!=null)pxRingFx(b.x,b.y,b.r+4+(1-b.fuse)*6,2.5,rgba(TH.damageText.burn,.6+.4*Math.sin(S.t*30)));
 if(b.kind==='stabber'&&b.ready)pxRingFx(b.x,b.y,b.r+3,1.2,rgba(TH.page.chalk,.7),null,null,3);
 if(b.hut&&!IMG['ball.hut'])drawHutRoof(b);
 if(b.angry)pxRingFx(b.x,b.y,b.r+4,2,rgba(TH.page.mult,.65+.35*Math.sin(S.t*10)));   // an angry pool ball
 if(b.elite)pxRingFx(b.x,b.y,b.r+3.5,1.2,TH.page.gold);
 if(b.shieldOn){const a=Math.atan2(b.vy,b.vx),w=(S.bossDef&&S.bossDef.v.shieldArc)||1.1;pxRingFx(b.x,b.y,b.r+7,5,TH.weapons.shield,a-w,a+w,0,INK)}   // The Bulwark's shield
 if(b.boss&&b.cs==='spin'&&S.bossDef&&S.bossDef.v.gravity>0){const R=S.bossDef.v.gravityCloseRange||150;for(let i=0;i<3;i++){const q=1-((S.t*.7+i/3)%1);pxRingFx(b.x,b.y,b.r+8+(R-b.r)*q,1.5,rgba(b.col,.4*(1-q)+.08),null,null,5)}}   // The Clockwork's gravity: dotted rings drawn in toward it while it spins
}
/* Sidearm (12-11, David): a small pistol on your ball, aiming at the nearest enemy, kicking back when it fires. Drawing only: no hitbox.
   Size: rules.feel.sidearm.lengthPercent of your weapon's length (Bare Fists: of the ball's radius × 2), between minLength and maxLength. */
const GUN=Object.assign({lengthPercent:42,minLength:15,maxLength:24,turn:14,kick:4,kickSeconds:.12,gap:1},(RULES.feel||{}).sidearm||{});
/* Phantom Barrel trails as true pixel art (12-11, David). The trail art (assets.images.effects.phantomTrail) is a tile, tile px along the trail ×
   its height across, with rules.feel.phantomTrail.frames frames stacked downward from fresh to fading. Every cell of the arena pixel grid near a
   trail takes the tile pixel at its distance along the projectile's path (repeating) and across it, from the frame for the trail's age: one
   solid colour per cell, no blending. Cells are written into a small canvas (one pixel per grid cell) that is scaled up without smoothing. */
const TRAIL_ART=Object.assign({frames:3},(RULES.feel||{}).phantomTrail||{});
let trailTexC=null,trailBuf=null;
function trailTex(){if(trailTexC)return trailTexC;const im=IMG['fx.phantomTrail'];if(!im||!im.naturalWidth)return null;
 try{const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;const g=c.getContext('2d');g.drawImage(im,0,0);const n=Math.max(1,TRAIL_ART.frames|0);
  trailTexC={w:c.width,h:Math.max(1,Math.floor(c.height/n)),n,d:new Uint32Array(g.getImageData(0,0,c.width,c.height).data.buffer.slice(0))};trailTexC.ramp=trailRamp(trailTexC.d)}catch(e){return null}return trailTexC}
/* The trail art's own colours, brightest first: the particles step down this ramp as they fade, so they follow the art if it is repainted. */
function trailRamp(d){const seen=new Map();for(const px of d){if((px>>>24)<128)continue;const c=px|0xff000000,r=c&255,g=c>>8&255,b=c>>16&255;seen.set(c,r*.3+g*.59+b*.11)}return[...seen.entries()].sort((a,b)=>b[1]-a[1]).map(e=>e[0])}
function drawTrailsPx(S){const T=trailTex();if(!T||!PXL)return false;const v=S.trailV||(AUG.vgun&&AUG.vgun.v)||{},life=v.trailSeconds||1.5,GW=Math.ceil(AW/PXL),GH=Math.ceil(AH/PXL),TS=S.trails||[];
 if(!trailBuf||trailBuf.c.width!==GW||trailBuf.c.height!==GH){const c=document.createElement('canvas');c.width=GW;c.height=GH;const g=c.getContext('2d'),id=g.createImageData(GW,GH);trailBuf={c,g,id,d:new Uint32Array(id.data.buffer)}}
 const B=trailBuf.d,hw=T.h*PXL/2+PXL;B.fill(0);
 for(const s of TS){const age=(S.t-s.t)/life;if(age>=1||age<0)continue;if(!reduce)trailMotes(S,s,age,T);const f=Math.min(T.n-1,Math.floor(age*T.n)),dx=s.x2-s.x1,dy=s.y2-s.y1,L=Math.hypot(dx,dy)||1,ux=dx/L,uy=dy/L;
  const gx0=Math.max(0,Math.floor((Math.min(s.x1,s.x2)-hw)/PXL)),gx1=Math.min(GW-1,Math.floor((Math.max(s.x1,s.x2)+hw)/PXL)),gy0=Math.max(0,Math.floor((Math.min(s.y1,s.y2)-hw)/PXL)),gy1=Math.min(GH-1,Math.floor((Math.max(s.y1,s.y2)+hw)/PXL));
  for(let gy=gy0;gy<=gy1;gy++)for(let gx=gx0;gx<=gx1;gx++){const cx=(gx+.5)*PXL-s.x1,cy=(gy+.5)*PXL-s.y1,a=cx*ux+cy*uy;if(a<-PXL*.5||a>L+PXL*.5)continue;   // a little past each end, so joints have no gaps
   const row=Math.floor((cy*ux-cx*uy)/PXL+T.h/2);if(row<0||row>=T.h)continue;const col=((Math.floor(((s.u||0)+a)/PXL)%T.w)+T.w)%T.w,px=T.d[(f*T.h+row)*T.w+col];
   if((px>>>24)<128)continue;B[gy*GW+gx]=px|0xff000000}}   // later (younger) segments draw over older ones
 if(S._tp&&S._tp.length)drawMotes(S,T,B,GW,GH);
 trailBuf.g.putImageData(trailBuf.id,0,0);ctx.save();ctx.imageSmoothingEnabled=false;ctx.drawImage(trailBuf.c,0,0,GW*PXL,GH*PXL);ctx.restore();return true}
/* Trail particles (12-11, David), drawing only: single pixels on the same grid. A new trail piece throws a spark or two out sideways (bright, quick);
   a piece that starts to fade lets a mote drift upward (dimmer, slower). Each steps down the trail art's colours to its darkest, then is gone.
   Times are fight time (S.t), so they pause with the game. rules.feel.phantomTrail: spawnChance, spawnSpeed, spawnLife, fadeChance, fadeRise, fadeLife. */
const TPF=Object.assign({spawnChance:.9,spawnSpeed:34,spawnLife:.4,fadeChance:.6,fadeRise:22,fadeLife:.7},TRAIL_ART);
function trailMotes(S,s,age,T){const P=S._tp||(S._tp=[]);if(P.length>500)return;const f0=(T.n-1)/T.n;
 const at=()=>{const q=Math.random();return[s.x1+(s.x2-s.x1)*q,s.y1+(s.y2-s.y1)*q]},L=Math.hypot(s.x2-s.x1,s.y2-s.y1)||1,nx=-(s.y2-s.y1)/L,ny=(s.x2-s.x1)/L;
 if(!s._sp){s._sp=1;const n=(Math.random()<TPF.spawnChance?1:0)+(Math.random()<TPF.spawnChance*.4?1:0);for(let i=0;i<n;i++){const[x,y]=at(),side=Math.random()<.5?-1:1,sp=TPF.spawnSpeed*(.6+Math.random()*.8);
  P.push({x,y,vx:nx*side*sp+(Math.random()-.5)*12,vy:ny*side*sp+(Math.random()-.5)*12,t0:S.t,life:TPF.spawnLife*(.7+Math.random()*.6),r0:0,big:Math.random()<.5})}}
 if(!s._fd&&age>=f0){s._fd=1;if(Math.random()<TPF.fadeChance){const[x,y]=at();P.push({x,y,vx:(Math.random()-.5)*10,vy:-TPF.fadeRise*(.6+Math.random()*.8),t0:S.t,life:TPF.fadeLife*(.7+Math.random()*.6),r0:Math.min(2,(T.ramp||[]).length-1),big:false})}}}
function drawMotes(S,T,B,GW,GH){const P=S._tp,R=T.ramp&&T.ramp.length?T.ramp:[0xffffe4ef,0xffff8cb4,0xffc84c7a,0xff802a4a];let k=0;
 for(const p of P){const u=(S.t-p.t0)/p.life;if(u>=1||u<0)continue;P[k++]=p;const e=1-Math.pow(1-u,2),x=p.x+p.vx*p.life*e,y=p.y+p.vy*p.life*e;   // eases out: quick at first, settling
  const ci=Math.min(R.length-1,p.r0+Math.floor(u*(R.length-p.r0))),gx=Math.floor(x/PXL),gy=Math.floor(y/PXL),c=R[ci];
  const put=(X,Y)=>{if(X>=0&&Y>=0&&X<GW&&Y<GH)B[Y*GW+X]=c};put(gx,gy);if(p.big&&u<.35){put(gx+1,gy);put(gx-1,gy);put(gx,gy+1);put(gx,gy-1)}}   // fresh sparks start as a small plus
 P.length=k}
/* Smooth fallback (pixel art off, or no trail art): a fading ribbon in the Void colour. */
function drawTrails(S){if(drawTrailsPx(S))return;const v=(S.trailV||(AUG.vgun&&AUG.vgun.v)||{}),life=v.trailSeconds||1.5,col=KW.Void||'#c39bff';ctx.save();ctx.lineCap='round';
 for(const g of S.trails){const a=clamp(1-(S.t-g.t)/life,0,1);if(a<=0)continue;ctx.globalAlpha=a*.35;ctx.strokeStyle=col;ctx.lineWidth=v.trailWidth||10;ctx.beginPath();ctx.moveTo(g.x1,g.y1);ctx.lineTo(g.x2,g.y2);ctx.stroke();
  ctx.globalAlpha=a*.8;ctx.lineWidth=2;ctx.strokeStyle='#efe4ff';ctx.stroke()}ctx.restore()}
function drawSidearm(b,S,dt){const g=b.gun,im=IMG['weapon.sidearm'];if(!g||!im||S.t-g.on>.5)return;
 let tg=null,bd=1e18;for(const e of S.balls)if(e.alive&&e.team!==b.team&&!e.pin){const d=(e.x-b.x)*(e.x-b.x)+(e.y-b.y)*(e.y-b.y);if(d<bd){bd=d;tg=e}}
 const want=tg?Math.atan2(tg.y-b.y,tg.x-b.x):(g.va==null?g.ang:g.va);if(g.va==null)g.va=want;
 let d=want-g.va;d=Math.atan2(Math.sin(d),Math.cos(d));g.va+=d*Math.min(1,(dt||0)*GUN.turn);
 const w0=b.ws&&b.ws[0],L=clamp((w0?w0.len:b.r*2)*GUN.lengthPercent/100,GUN.minLength,GUN.maxLength),h=L*im.height/im.width,k=S.t-g.t<GUN.kickSeconds?GUN.kick*(1-(S.t-g.t)/GUN.kickSeconds):0;
 ctx.save();
 if(BL.weaponShadow&&BL.shadow){const Ld=sampleLight(b).dir,kk=viewK||cv.width/AW,o=(BL.weaponShadowOffset||5)*kk;ctx.shadowColor=rgba('#000000',BL.shadowOpacity);ctx.shadowBlur=0;ctx.shadowOffsetX=-Ld.x*o;ctx.shadowOffsetY=-Ld.y*o}
 ctx.translate(b.x,b.y);ctx.rotate(g.va);if(Math.cos(g.va)<0)ctx.scale(1,-1);   // grip hangs down whichever way it aims
 const n=g.n||(G.S&&G.S.P&&G.S.P.sideGuns)||1,sp=(G.S&&G.S.P&&G.S.P.sideSpread)||7;for(let q=0;q<n;q++){const off=n>1?(q-(n-1)/2)*2*sp:0;ctx.drawImage(im,b.r+GUN.gap-k,-h*.37+(Math.cos(g.va)<0?-off:off),L,h)}ctx.restore()}   // Dual Holster: pistols side by side
function drawWeapon(b,w){
 ctx.save();
 if(w.mult>1){ctx.shadowColor=TH.page.gold;ctx.shadowBlur=10}   // a braced Lancer's spear glows
 else if(BL.weaponShadow&&BL.shadow){const L=sampleLight(b).dir,k=viewK||cv.width/AW,o=(BL.weaponShadowOffset||5)*k;ctx.shadowColor=rgba('#000000',BL.shadowOpacity);ctx.shadowBlur=0;ctx.shadowOffsetX=-L.x*o;ctx.shadowOffsetY=-L.y*o}   // the weapon's shadow on the floor, away from the light
 if(BL.weaponLight&&CAN_FILTER){const L=sampleLight(b).dir,f=1+(BL.weaponLight||0)*(Math.cos(w.ang)*L.x+Math.sin(w.ang)*L.y);if(Math.abs(f-1)>.01)ctx.filter='brightness('+f.toFixed(3)+')'}   // brighter when it points toward the light
 ctx.translate(b.x,b.y);ctx.rotate(w.ang);if(w.side)ctx.translate(0,w.side);   // side-by-side bows
 const r=b.r,e=r+w.len,im=IMG['weapon.'+w.type],C=TH.weapons;
 if(im){
  if(w.type==='bow'){const h=34,wd=h*im.width/im.height;ctx.drawImage(im,r+6-wd/2,-h/2,wd,h)}
  else if(w.type==='shield'){const h=w.len,wd=h*im.width/im.height;ctx.drawImage(im,r+7-wd/2,-h/2,wd,h)}
  else{const L=e-(r-2),h=L*im.height/im.width;ctx.drawImage(im,r-2,-h/2,L,h)}
  ctx.restore();return;
 }
 ctx.lineJoin='round';ctx.strokeStyle=INK;ctx.lineWidth=1.6;
 if(w.type==='sword'){ctx.fillStyle=C.blade;ctx.beginPath();ctx.moveTo(r-1,-3.6);ctx.lineTo(e-6,-3.6);ctx.lineTo(e,0);ctx.lineTo(e-6,3.6);ctx.lineTo(r-1,3.6);ctx.closePath();ctx.fill();ctx.stroke();
  ctx.fillStyle=C.guard;ctx.fillRect(r,-8,4,16);ctx.strokeRect(r,-8,4,16)}
 else if(w.type==='dagger'){ctx.fillStyle=C.blade;ctx.beginPath();ctx.moveTo(r-1,-3.4);ctx.lineTo(e,0);ctx.lineTo(r-1,3.4);ctx.closePath();ctx.fill();ctx.stroke()}
 else if(w.type==='spear'){ctx.fillStyle=C.shaft;ctx.fillRect(r-2,-1.8,w.len-9,3.6);ctx.strokeRect(r-2,-1.8,w.len-9,3.6);
  ctx.fillStyle=C.blade;ctx.beginPath();ctx.moveTo(e-13,-5);ctx.lineTo(e,0);ctx.lineTo(e-13,5);ctx.closePath();ctx.fill();ctx.stroke()}
 else if(w.type==='hammer'){const k=Math.max(1,(w.th||9)/9);   // thicker hammers (The Bulwark, The Gavel) get a bigger head
  ctx.fillStyle=C.shaft;ctx.fillRect(r-2,-2.4*k,w.len-16*k+4,4.8*k);ctx.strokeRect(r-2,-2.4*k,w.len-16*k+4,4.8*k);
  ctx.fillStyle=C.hammerHead;ctx.fillRect(e-16*k,-12*k,16*k,24*k);ctx.strokeRect(e-16*k,-12*k,16*k,24*k)}
 else if(w.type==='katana'){   // The Samurai's katana: red-wrapped grip, dark round guard, a long thin blade with a slight curve
  ctx.fillStyle=C.katanaGrip||'#c1121f';ctx.fillRect(r-2,-2.4,12,4.8);ctx.strokeRect(r-2,-2.4,12,4.8);
  ctx.fillStyle=C.katanaGuard||'#1b1b1f';ctx.beginPath();ctx.ellipse(r+11,0,2.6,6.5,0,0,TAU);ctx.fill();ctx.stroke();
  ctx.fillStyle=C.katana||C.blade;ctx.beginPath();ctx.moveTo(r+13,-2.6);ctx.quadraticCurveTo((r+13+e)/2,-4.6,e,-3.2);ctx.lineTo(e-5,1.2);ctx.quadraticCurveTo((r+13+e)/2,-.6,r+13,2.2);ctx.closePath();ctx.fill();ctx.stroke()}
 else if(w.type==='clockarm'){   // The Clockwork's hands. hour and minute: ornate brass pixel sprites (assets.images.weapons.clockHour / clockMinute, from tools/clock-hands.py);
  const hd=w.hand||'hour',g=C.clockarm||'#c9a227';ctx.lineWidth=2;ctx.strokeStyle=INK;   // second: a thin red line with a small round base, running off the arena
  const hi=IMG['weapon.'+(hd==='minute'?'clockMinute':'clockHour')];
  if(hd==='second'){const red=C.clockSecond||'#e63946',b0=r+4;ctx.fillStyle=INK;ctx.fillRect(b0,-2.5,w.len,5);ctx.fillStyle=red;ctx.fillRect(b0,-1.5,w.len,3);
   ctx.beginPath();ctx.arc(b0,0,5.5,0,TAU);ctx.fillStyle=red;ctx.fill();ctx.stroke();ctx.fillStyle=INK;ctx.fillRect(b0-1.5,-1.5,3,3)}
  else if(hi){const L=e-(r-2),h=L*hi.height/hi.width;ctx.drawImage(hi,r-2,-h/2,L,h)}
  else if(hd==='minute'){ctx.fillStyle=g;ctx.fillRect(r-2,-2.4,w.len-12,4.8);ctx.strokeRect(r-2,-2.4,w.len-12,4.8);
   ctx.beginPath();ctx.moveTo(e-16,-7);ctx.lineTo(e,0);ctx.lineTo(e-16,7);ctx.lineTo(e-12,0);ctx.closePath();ctx.fill();ctx.stroke()}
  else{ctx.fillStyle=g;ctx.fillRect(r-2,-4,w.len-8,8);ctx.strokeRect(r-2,-4,w.len-8,8)}}
 else if(w.type==='bow'){ctx.lineWidth=5;ctx.strokeStyle=INK;ctx.beginPath();ctx.arc(r-6,0,16,-1.15,1.15);ctx.stroke();ctx.lineWidth=2.6;ctx.strokeStyle=C.bow;ctx.beginPath();ctx.arc(r-6,0,16,-1.15,1.15);ctx.stroke();
  ctx.lineWidth=1;ctx.strokeStyle=TH.page.chalk;ctx.beginPath();ctx.moveTo(r-6+16*Math.cos(1.15),-16*Math.sin(1.15));ctx.lineTo(r-6+16*Math.cos(1.15),16*Math.sin(1.15));ctx.stroke()}
 else if(w.type==='shield'){const h=(w.len/2)/(r+7);ctx.lineCap='round';ctx.lineWidth=9;ctx.strokeStyle=INK;ctx.beginPath();ctx.arc(0,0,r+7,-h,h);ctx.stroke();ctx.lineWidth=6;ctx.strokeStyle=C.shield;ctx.beginPath();ctx.arc(0,0,r+7,-h,h);ctx.stroke()}
 ctx.restore();
}
/* Squash and stretch (drawing only; the physics never sees it). Settings: rules.feel.stretch.
   A fast ball stretches along its path. A sharp change of direction at speed (a bounce or a knock) squashes it for a moment along the direction of the change.
   Returns null for a round ball, or {a, sx, sy}: scale by sx along angle a and by sy across it. Area is kept, so the ball does not look bigger. */
const SQ=Object.assign({enabled:true,startSpeed:150,fullSpeed:650,maxStretch:.22,bounceSquash:.2,bounceSeconds:.12},RULES.feel.stretch||{});
const shapeMem=new Map();   // ball id -> last velocity and any squash still playing
/* The Pinball's bumpers (12-06, David) are drawn like balls: lit by the mouse light, shaded, casting floor shadows, in the pixel pass. Each keeps a
   pseudo-ball (B.vb) that the ball drawing code reads. A hit squashes it along the hit's direction by how hard the hit was (B.imp), and it
   wobbles back (a damped spring); its light pool (frameLights) takes the same shape. b.lit: 1 right after a hit, fading. */
const BUMP=Object.assign({col:'#d8344c',cap:'#ffd34d',light:'#ffd34d',litSeconds:.22,squashPer:1100,squashMax:.5,wobble:38,damp:7,glow:.3,glowHit:1.4,glowRadius:2.8},TH.bumpers||{});
const NOBUMP=[];
function bumperShape(B,S){const t=S.t-(B.hit==null?-9:B.hit);if(!(B.imp>0)||t>.7||reduce)return null;const amt=Math.min(BUMP.squashMax,B.imp/BUMP.squashPer),q=amt*Math.exp(-t*BUMP.damp)*Math.cos(t*BUMP.wobble);
 return{a:Math.atan2(B.ny,B.nx),sx:Math.max(.35,1-q),sy:1+q*.6}}
function bumperBalls(S){if(!S.bumpers)return NOBUMP;const out=[];for(const B of S.bumpers){const o=B.vb||(B.vb={alive:true,bumper:true,kind:'bumper',col:BUMP.col,roll:Math.PI,vx:0,vy:0,flash:0,id:-1});
  o.x=B.x;o.y=B.y;o.r=B.r;const t=S.t-(B.hit==null?-9:B.hit);o.lit=t<BUMP.litSeconds?1-t/BUMP.litSeconds:0;o._sh=bumperShape(B,S);out.push(o)}return out}
/* The Pinball boss looks like the Pinball augment's glossy blue marble: per-pixel n.l tones from the picture's own blues, a wide gloss, a white
   specular point and a bright reflected rim on the side away from the light, all following the mouse light. */
const PINB_HEX=['#0c3d87','#1450aa','#2368d0','#5491ed','#97c1ff','#d8e8ff','#f0f6ff','#ffffff'];let PINB=null;   // rgb made on first use (rgbOf's cache is declared further down)
function pinTone(nx,ny,lx,ly,lz,hx,hy,hz,lh){const nz=Math.sqrt(Math.max(0,1-nx*nx-ny*ny)),ndl=nx*lx+ny*ly+nz*lz,t=.5+.5*ndl,ndh=Math.max(0,nx*hx+ny*hy+nz*hz);
 let k=t<.3?0:t<.46?1:t<.62?2:t<.8?3:4;const gl=Math.pow(ndh,10);if(gl>.42&&k>=3)k=gl>.7?6:5;   // the soft gloss sits between the middle and the light
 if(ndl>.985)k=7;   // 12-06 (David): the brightest point is where the surface faces the light, so a low light puts it out at the edge
 /* Rim light (12-06, David): the same light as the glint, not a second one. It grows smoothly as the light gets lower: 0 while the glint is near
    the middle, full brightness once the glint reaches the edge (sideways part of the light about .9), and it wraps further round the lit
    side as it gets stronger. In stepped tones, "smoothly" means more pixels cross each step as R rises. No rim on the far side. */
 const nr=Math.hypot(nx,ny);if(lh>.35&&nr>.72){const R=Math.min(1,(lh-.35)/.55),fa=(nx*lx+ny*ly)/(nr*lh),an=Math.max(0,(fa+.35)/1.35),ed=Math.min(1,(nr-.72)/.2),v=R*an*an*ed*(.55+.45*R);
  if(v>.1)k=Math.max(k,v>.72?7:v>.48?6:v>.28?5:4)}
 return k}
function ballShape(b,dt){
 if(!SQ.enabled||reduce)return null;
 const sp=Math.hypot(b.vx,b.vy),span=Math.max(1,SQ.fullSpeed-SQ.startSpeed);
 let m=shapeMem.get(b.id);if(!m){m={vx:b.vx,vy:b.vy,t:0,a:0,amt:0};shapeMem.set(b.id,m)}
 const osp=Math.hypot(m.vx,m.vy);
 if(sp>1&&osp>1&&(b.vx*m.vx+b.vy*m.vy)/(sp*osp)<.5){const k=clamp((Math.max(sp,osp)-SQ.startSpeed)/span,0,1);
  if(k>0){m.t=SQ.bounceSeconds;m.a=Math.atan2(b.vy-m.vy,b.vx-m.vx);m.amt=SQ.bounceSquash*(.3+.7*k)}}
 m.vx=b.vx;m.vy=b.vy;
 if(m.t>0){const s=1-m.amt*(m.t/SQ.bounceSeconds);m.t-=dt;return{a:m.a,sx:s,sy:1/s}}
 if(b.stun>0)return null;
 const k=clamp((sp-SQ.startSpeed)/span,0,1);if(k<=0)return null;
 const s=1+SQ.maxStretch*k;return{a:Math.atan2(b.vy,b.vx),sx:s,sy:1/s};
}
/* Draws one ball: sprite or coloured circle (squashed or stretched when it is fast), status rings, then the HP number. */
/* ---------- ball look: stepped shading, floor shadows, a rolling stripe, and a light that follows the mouse ----------
   Settings: theme.ballLook. The light sits wherever the mouse is on the page (the same pointer that lights the augment cards), so every ball is
   lit from the side the mouse is on and casts its shadow the other way. With no mouse (touch, or before it moves) the light is top left.
   A ball with its own sprite (assets.images.balls) keeps the sprite and only gets the floor shadow. */
const BL=Object.assign({shading:true,shadow:true,stripe:true,mouseLight:true,shadowOpacity:.42,stripeOpacity:.55,highlight:true},TH.ballLook||{});
const SHADES={},CAN_FILTER='filter' in ctx;
/* Pixel layer: shadows, ball bodies and light pools are drawn on a small canvas (one pixel = PXL arena units) and scaled up without smoothing,
   so shading steps, the highlight, the outline and the mouse light come out as chunky pixels like the card frames. 0 = off (smooth). */
const PXL=BL.pixelArt===false?0:(+BL.pixel||1.5);
let lpix=null,lpg=null,viewK=0;   // viewK: canvas pixels per arena unit while the your-ball window is drawn (0 = the arena)
/* Pixel pass: shadows and ball bodies are worked out pixel by pixel on the small layer, so every edge is hard: no blended in-between colours.
   Same rules as the smooth drawing: tones stepped toward the light, a highlight, a coloured tint from the strongest nearby light, a 1 or 2 pixel
   outline (2 for your ball and bosses), the hit flash, and squash and stretch. Balls with their own sprite are left to drawTop(). */
const RGB={},WHITE3=[255,255,255];
function rgbOf(c){if(RGB[c])return RGB[c];let m=/^#?([0-9a-f]{6})$/i.exec(c);let v;if(m)v=[0,2,4].map(i=>parseInt(m[1].substr(i,2),16));else{m=/rgba?\(([^)]+)\)/.exec(c);v=m?m[1].split(',').slice(0,3).map(Number):[255,255,255]}return RGB[c]=v}
/* V is the part of the arena to work out: {ox, oy, w, h} in arena units, with its own small canvas kept on it. The arena itself is PMAIN;
   the your-ball window passes a small square around your ball, on the same pixel grid, so it comes out pixel for pixel the same. */
const PMAIN={ox:0,oy:0,w:AW,h:AH};
function pixelPass(S,dt,V){
 V=V||PMAIN;const P=PXL,ox=V.ox,oy=V.oy,W=Math.ceil(V.w/P),H=Math.ceil(V.h/P);
 if(!V.c||V.c.width!==W||V.c.height!==H){V.c=document.createElement('canvas');V.c.width=W;V.c.height=H;V.g=V.c.getContext('2d');V.img=V.g.createImageData(W,H);V.p32=new Uint32Array(V.img.data.buffer)}
 const p32=V.p32;p32.fill(0);
 // shadows (alpha only, black); the strongest wins where two overlap
 const BB=bumperBalls(S),ALLB=BB.length?BB.concat(S.balls):S.balls;   // The Pinball's bumpers go first, under the balls
 if(BL.shadow)for(const b of ALLB){if(!b.alive)continue;const sh=shadowsFor(b);
  for(const[cx,cy,ra,rb,an,al]of sh){const A=Math.round(al*255);if(A<4)continue;const ca=Math.cos(an),sa=Math.sin(an),R_=Math.max(ra,rb);
   const x0=Math.max(0,Math.floor((cx-R_-ox)/P)),x1=Math.min(W-1,Math.ceil((cx+R_-ox)/P)),y0=Math.max(0,Math.floor((cy-R_-oy)/P)),y1=Math.min(H-1,Math.ceil((cy+R_-oy)/P));
   for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){const dx=(x+.5)*P+ox-cx,dy=(y+.5)*P+oy-cy,u=(dx*ca+dy*sa)/ra,v=(-dx*sa+dy*ca)/rb;if(u*u+v*v>1)continue;const i=y*W+x,cur=p32[i]>>>24;if(A>cur)p32[i]=A<<24}}}
 // ball bodies
 const A_=TH.arena;
 for(const b of ALLB){if(!b.alive||IMG['ball.'+b.kind])continue;
  const C=shades(b.col),D=rgbOf(C.dark),M=rgbOf(C.mid),B=rgbOf(C.base),Lt=rgbOf(C.lit),ls=sampleLight(b),L=ls.dir,r=b.r,sh=b._sh;
  const bowl=b.kind==='bowling'?rollBall(b):null;   // The Bowling Ball: three finger holes and a marbled swirl that roll with it
  const pinb=b.kind==='pinballboss'&&BL.shading,PLz=Math.sqrt(Math.max(0,1-L.x*L.x-L.y*L.y)),PLh=Math.hypot(L.x,L.y),PHn=Math.hypot(L.x,L.y,PLz+1)||1,PHx=L.x/PHn,PHy=L.y/PHn,PHz=(PLz+1)/PHn;   // The Pinball's marble
  const bump=b.bumper?{cap:(b.r*.48)*(b.r*.48),C:[D,M,B,Lt].map((_,k)=>rgbOf(shades(BUMP.cap)[['dark','mid','base','lit'][k]])),lit:b.lit||0}:null;   // bumper: a yellow cap, brighter right after a hit
  const pool=b.kind==='pool'||(b.kind==='eight'&&b.boss)?rollBall(b):null,PW=pool?[D,M,B,Lt].map((_,k)=>rgbOf(shades(POOL_WHITE)[['dark','mid','base','lit'][k]])):null,PC=[D,M,B,Lt];   // pool balls: stripes and number circles roll with the ball
  const OC=rgbOf(b.player||b.twin?A_.playerOutline:b.boss?A_.bossOutline:A_.outline),ow=P;   // one pixel for every ball
  const mx=b.x+L.x*r*.16,my=b.y+L.y*r*.16,bx=b.x+L.x*r*.3,by=b.y+L.y*r*.3,hx=b.x+L.x*r*.45,hy=b.y+L.y*r*.45,wx=hx+L.x*r*.04,wy=hy+L.y*r*.04,hr=Math.max(r*.2,P*.9),wr=Math.max(r*.08,P*.55);
  const T=ls.top,tA=T&&T.w>.05?Math.min(.32,T.w*.16):0,TC=tA?rgbOf(T.col):null,tx=T?b.x+T.x*r*.55:0,ty=T?b.y+T.y*r*.55:0,fl=b.flash>0;
  const ca=sh?Math.cos(sh.a):1,sa=sh?Math.sin(sh.a):0,sx=sh?sh.sx:1,sy=sh?sh.sy:1,ext=r*Math.max(sx,sy)+P;
  const x0=Math.max(0,Math.floor((b.x-ext-ox)/P)),x1=Math.min(W-1,Math.ceil((b.x+ext-ox)/P)),y0=Math.max(0,Math.floor((b.y-ext-oy)/P)),y1=Math.min(H-1,Math.ceil((b.y+ext-oy)/P));
  // squared distances instead of Math.hypot and no arrays made per pixel: the same pixels, much less work with many balls (David 12-05: stutter with lots of balls)
  const r2=r*r,ri2=(r-ow)*(r-ow),mR2=(r*.96)*(r*.96),bR2=(r*.76)*(r*.76),hr2=hr*hr,wr2=wr*wr,tR2=(r*.85)*(r*.85),shade=BL.shading,hl=BL.highlight,FLAT=shade?null:rgbOf(b.col);
  const mdx=mx-b.x,mdy=my-b.y,bdx=bx-b.x,bdy=by-b.y,hdx=hx-b.x,hdy=hy-b.y,wdx=wx-b.x,wdy=wy-b.y,tdx=tx-b.x,tdy=ty-b.y,OCv=(255<<24)|(OC[2]<<16)|(OC[1]<<8)|OC[0];
  for(let y=y0;y<=y1;y++){const dy0=(y+.5)*P+oy-b.y;for(let x=x0;x<=x1;x++){
   let dx=(x+.5)*P+ox-b.x,dy=dy0;
   if(sh){const u=(dx*ca+dy*sa)/sx,v=(-dx*sa+dy*ca)/sy;dx=u*ca-v*sa;dy=u*sa+v*ca}   // back into the ball's round shape
   const d2=dx*dx+dy*dy;if(d2>r2)continue;
   const i=y*W+x;
   if(r<=ow||d2>ri2){p32[i]=OCv;continue}
   let c=D,z=0,e,f;if(shade){e=dx-mdx;f=dy-mdy;if(e*e+f*f<mR2){c=M;z=1}e=dx-bdx;f=dy-bdy;if(e*e+f*f<bR2){c=B;z=2}
    if(hl){e=dx-hdx;f=dy-hdy;if(e*e+f*f<hr2){c=Lt;z=3}e=dx-wdx;f=dy-wdy;if(e*e+f*f<wr2){c=WHITE3;z=4}}}else{c=FLAT;z=2}
   if(pinb){const k=pinTone(dx/r,dy/r,L.x,L.y,PLz,PHx,PHy,PHz,PLh);c=(PINB||(PINB=PINB_HEX.map(rgbOf)))[k];z=k>=7?4:Math.min(3,k>>1)}
   if(bump&&d2<bump.cap&&z<4)c=bump.C[z];
   if(pool&&z<4){const R_=pool,nx=dx/r,ny=dy/r,nz=Math.sqrt(Math.max(0,1-nx*nx-ny*ny)),by_=R_[1]*nx+R_[4]*ny+R_[7]*nz,bz_=R_[2]*nx+R_[5]*ny+R_[8]*nz;   // this pixel in the ball's own frame
    const white=Math.abs(bz_)>.82||(b.stripe&&Math.abs(by_)>.5);c=(white?PW:PC)[z]}
   if(bowl&&z<4){const R_=bowl,nx=dx/r,ny=dy/r,nz=Math.sqrt(Math.max(0,1-nx*nx-ny*ny)),u=R_[0]*nx+R_[3]*ny+R_[6]*nz,w=R_[1]*nx+R_[4]*ny+R_[7]*nz,h=R_[2]*nx+R_[5]*ny+R_[8]*nz;
    let hole=-1;for(let q=0;q<3;q++){const Hq=BOWL_HOLES[q],dd=u*Hq[0]+w*Hq[1]+h*Hq[2];if(dd>Hq[3]){hole=dd>Hq[4]?1:0;break}}
    if(hole>=0)c=BOWL_HOLE[hole];else if(Math.sin(u*6.5+Math.sin(w*5.2+h*2)*2.4)>.8)c=PC[Math.min(3,z+1)]}
   let R0=c[0],G0=c[1],B0=c[2];
   if(tA){e=dx-tdx;f=dy-tdy;if(e*e+f*f<tR2){R0=Math.min(255,R0+TC[0]*tA);G0=Math.min(255,G0+TC[1]*tA);B0=Math.min(255,B0+TC[2]*tA)}}
   if(fl){R0+=(255-R0)*.8;G0+=(255-G0)*.8;B0+=(255-B0)*.8}
   if(bump&&bump.lit>0){const q=bump.lit*.6;R0+=(255-R0)*q;G0+=(255-G0)*q;B0+=(255-B0)*q*.6}
   p32[i]=(255<<24)|((B0|0)<<16)|((G0|0)<<8)|(R0|0)}}}
 V.g.putImageData(V.img,0,0);ctx.save();ctx.imageSmoothingEnabled=false;ctx.drawImage(V.c,ox,oy,V.w,V.h);ctx.restore();
}
/* Pixel effects: particles, rings, lightning, cracks and the speed trail are drawn as squares on the same grid as the pixel layer (PXL),
   each grid square at most once per shape, so they read as pixel art and fade evenly. */
const pxSnap=v=>Math.floor(v/PXL)*PXL;
function pxFill(keys,w,col){ctx.fillStyle=col;const s=w*PXL;for(const k of keys){const i=k.indexOf(',');ctx.fillRect(+k.slice(0,i)*PXL,+k.slice(i+1)*PXL,s,s)}}
function pxDotKey(set,x,y){set.add(Math.floor(x/PXL)+','+Math.floor(y/PXL))}
function pxLine(set,x1,y1,x2,y2){const n=Math.max(1,Math.ceil(Math.hypot(x2-x1,y2-y1)/(PXL*.7)));for(let i=0;i<=n;i++){const q=i/n;pxDotKey(set,x1+(x2-x1)*q,y1+(y2-y1)*q)}}
function pxRing(set,x,y,r){const n=Math.max(8,Math.ceil(TAU*r/(PXL*.7)));for(let i=0;i<n;i++){const a=i/n*TAU;pxDotKey(set,x+Math.cos(a)*r,y+Math.sin(a)*r)}}
/* Pixel circles and arcs for in-game effects (6 Dec 2026, David: effect circles and curves as pixel art): worked out row by row on the
   pixel grid, so rings have no gaps and no blended edges, and nothing is built per pixel. pxArc: the cells whose centre is within r and
   more than t pixels in from it; a0/a1 limit it to an arc (radians, clockwise from +x); dash (arena units) skips every other stretch.
   pxRingFx: the same from a smooth ring's numbers (radius R, line width w), with an optional ink outline. pxDiscFx: a filled disc. */
function pxArc(x,y,r,t,col,a0,a1,dash){const P=PXL,ri=Math.max(0,r-t*P),ro2=r*r,ri2=ri*ri,full=a1==null||a1-a0>=TAU-1e-6,span=full?TAU:a1-a0;
 ctx.fillStyle=col;
 for(let gy=Math.floor((y-r)/P),g1=Math.floor((y+r)/P);gy<=g1;gy++){const cy=(gy+.5)*P-y,c2=cy*cy;if(c2>ro2)continue;
  const ho=Math.sqrt(ro2-c2),gx0=Math.ceil((x-ho)/P-.5),gx1=Math.floor((x+ho)/P-.5);if(gx1<gx0)continue;
  let L0=gx0,L1=gx1,R0=1,R1=0;if(c2<ri2){const hi=Math.sqrt(ri2-c2);L1=Math.min(gx1,Math.floor((x-hi)/P-.5));R0=Math.max(gx0,Math.ceil((x+hi)/P-.5));R1=gx1}
  for(const[u0,u1]of[[L0,L1],[R0,R1]]){if(u1<u0)continue;
   if(full&&!dash){ctx.fillRect(u0*P,gy*P,(u1-u0+1)*P,P);continue}
   for(let gx=u0;gx<=u1;gx++){const cx=(gx+.5)*P-x;let d=Math.atan2(cy,cx)-(full?-Math.PI:a0);d=((d%TAU)+TAU)%TAU;if(d>span)continue;
    if(dash&&Math.floor(d*r/dash)%2)continue;ctx.fillRect(gx*P,gy*P,P,P)}}}}
function pxRingFx(x,y,R,w,col,a0,a1,dash,ink){const t=Math.max(1,Math.round(w/PXL)),ro=R+w/2;
 if(ink){const e=a1==null?null:PXL/Math.max(1,ro);pxArc(x,y,ro+PXL,t+2,ink,a1==null?0:a0-e,a1==null?null:a1+e,dash)}
 pxArc(x,y,ro,t,col,a0,a1,dash)}
function pxDiscFx(x,y,r,col){pxArc(x,y,r,1e6,col)}
function pxDisc(set,x,y,r){const R_=Math.max(r,PXL*.5);for(let gy=Math.floor((y-R_)/PXL);gy<=Math.floor((y+R_)/PXL);gy++)for(let gx=Math.floor((x-R_)/PXL);gx<=Math.floor((x+R_)/PXL);gx++)if(Math.hypot((gx+.5)*PXL-x,(gy+.5)*PXL-y)<=R_)set.add(gx+','+gy)}
function lightLayer(){if(!lpix){lpix=document.createElement('canvas');lpix.width=Math.ceil(AW/PXL);lpix.height=Math.ceil(AH/PXL);lpg=lpix.getContext('2d')}
 lpg.setTransform(1,0,0,1,0,0);lpg.clearRect(0,0,lpix.width,lpix.height);lpg.setTransform(1/PXL,0,0,1/PXL,0,0);return lpg}
/* Pool balls roll: each keeps a rotation (b.rot, 3 x 3, ball frame to view) turned by how far it moved since the last frame, as if rolling on the
   table without slipping. Stripes are the band around the ball's own y axis; number circles sit at both ends of its z axis. Drawing only. */
const POOL_WHITE=(TH.page&&TH.page.chalk)||'#f6f0e4';
/* The Bowling Ball's finger holes: direction in the ball's own frame, then the cosine of the hole's edge and of its darker centre. */
const BOWL_HOLES=[[0,-.38,.92,.19],[.2,.17,.96,.15],[-.2,.17,.96,.15]].map(([x,y,z,a])=>{const n=Math.hypot(x,y,z);return[x/n,y/n,z/n,Math.cos(a),Math.cos(a*.55)]}),BOWL_HOLE=[[34,22,48],[10,6,16]];
function rollBall(b){
 if(!b.rot){const a=Math.random()*TAU,c=Math.cos(a),s=Math.sin(a);b.rot=[c,-s,0,s,c,0,0,0,1];b._rx=b.x;b._ry=b.y;b._rn=0}
 const dx=b.x-b._rx,dy=b.y-b._ry,d=Math.hypot(dx,dy);b._rx=b.x;b._ry=b.y;
 if(d>1e-3&&d<b.r*3){const ax=-dy/d,ay=dx/d,t=d/b.r,c=Math.cos(t),s=Math.sin(t),k=1-c,R=b.rot;   // axis = z × v, angle = distance / radius
  const M=[c+ax*ax*k,ax*ay*k,ay*s, ay*ax*k,c+ay*ay*k,-ax*s, -ay*s,ax*s,c],o=new Array(9);
  for(let i=0;i<3;i++)for(let j=0;j<3;j++)o[i*3+j]=M[i*3]*R[j]+M[i*3+1]*R[3+j]+M[i*3+2]*R[6+j];
  if(++b._rn%60===0){for(let j=0;j<3;j++){let n=Math.hypot(o[j],o[3+j],o[6+j]);o[j]/=n;o[3+j]/=n;o[6+j]/=n}}   // keep it a rotation
  b.rot=o}
 return b.rot}
function mixHex(a,b,t){const h=x=>{x=String(x);const r=/rgba?\(([^)]+)\)/.exec(x);if(r)return r[1].split(',').slice(0,3).map(Number);x=x.replace('#','');return[0,2,4].map(i=>parseInt(x.substr(i,2),16))},A=h(a),B=h(b);return'rgb('+A.map((v,i)=>Math.round(v+(B[i]-v)*t)).join(',')+')'}
function shades(col){return SHADES[col]||(SHADES[col]={dark:mixHex(col,'#140a1e',.45),mid:mixHex(col,'#140a1e',.18),base:col,lit:mixHex(col,'#ffffff',.3),band:mixHex(col,'#ffffff',.55)})}
let lightAt={x:-AW*.4,y:-AH*.6};   // where the mouse light is, in arena units (from MouseLight, below)
/* The mouse light's spot on the page, shared by the arena, the your-ball window and the weapon pictures (wlight.js), so they all move together.
   It follows the pointer on a critically damped spring (ballLook.lightSmooth seconds, 0.05): it keeps up closely, starts and stops without
   jumps, and never overshoots, and pointer events arriving unevenly between frames are smoothed out. It runs on real time, so it keeps moving
   during impact frames, pauses and any game speed. With no mouse it glides (lightHomeSmooth, slower) to above the arena's top left corner. */
const MouseLight=(()=>{let tgt=null,pos=null,lastT=0;const vel={x:0,y:0};
 document.addEventListener('pointermove',e=>{if(e.pointerType==='touch'||!BL.mouseLight)return;tgt={x:e.clientX,y:e.clientY}},{passive:true});
 document.documentElement.addEventListener('pointerleave',()=>{tgt=null});
 const home=()=>{const r=cv.getBoundingClientRect();return{x:r.left-.4*r.width,y:r.top-.6*r.height}};
 function step(ts){   // once per animation frame (ts: the frame's timestamp; a second call in the same frame changes nothing)
  if(pos&&ts===lastT)return pos;const dt=lastT?Math.max(0,Math.min(.05,(ts-lastT)/1000)):0;lastT=ts;
  const t=tgt||home();if(!pos){pos={x:t.x,y:t.y};return pos}
  const T=Math.max(.005,tgt?(BL.lightSmooth==null?.05:BL.lightSmooth):(BL.lightHomeSmooth||.35)),w=2/T,x=w*dt,ex=1/(1+x+.48*x*x+.235*x*x*x);
  for(const k of ['x','y']){const ch=pos[k]-t[k],tmp=(vel[k]+w*ch)*dt;vel[k]=(vel[k]-w*tmp)*ex;pos[k]=t[k]+(ch+tmp)*ex}
  return pos}
 return{step,get:()=>pos,on:()=>!!tgt}})();
window.MouseLight=MouseLight;
function stepLight(ts){const p=MouseLight.step(ts),r=cv.getBoundingClientRect();if(!p||!r.width)return;lightAt.x=(p.x-r.left)/r.width*AW;lightAt.y=(p.y-r.top)/r.height*AH}   // the shared spot, in arena units
/* The light hangs lightHeight above the table, so a ball right under the mouse is lit from straight above (centred highlight, shadow underneath)
   and the lighting turns smoothly as the mouse passes over a ball instead of flipping. Returns the sideways part of the light direction (length 0 to 1). */
function lightDir(b){const dx=lightAt.x-b.x,dy=lightAt.y-b.y,h=BL.lightHeight||120,d=Math.hypot(dx,dy,h);return{x:dx/d,y:dy/d}}
/* ---------- lighting (theme.lighting) ----------
   Two modes. 'simple' is one light: the mouse (or top left). 'full' adds lights from the fight: short flashes (lightning, blasts, Earthquake, impact
   frames) and glows that follow things (burning or frozen balls, some bosses, warning marks). Lightning briefly dims the whole arena so its light and
   the shadows it throws stand out. Every ball, shadow and weapon reads the same per-ball sample (b._ls), so anything drawn later can join in.
   The mode is a header button and is remembered; if full lighting makes frames slow, the game drops to simple once and says so. */
const LT=Object.assign({mode:'full',ambient:0,maxDim:.6,autoSimpleMs:14,flashes:{},glows:{},bossGlow:{}},TH.lighting||{});
let lightMode=LT.mode==='simple'?'simple':'full',flashes=[],frameL=[],dimNow=0,frameNo=0;
/* A short light from something that happened: kind is a key of theme.lighting.flashes; col overrides its colour, scale its strength. */
function addFlash(kind,x,y,scale,col){const f=LT.flashes[kind];if(!f||lightMode!=='full'||flashes.length>24)return;const k=scale||1;
 flashes.push({x,y,h:f.height||60,col:col||f.color,i:f.intensity*k,r:f.radius*Math.sqrt(k),l:f.life,m:f.life,dim:(f.dim||0)*(reduce?.35:1)})}
/* Builds this frame's lights: live flashes (fading) and glows from balls, the boss and warning marks. Sets dimNow. */
function frameLights(S,dt){
 frameNo++;frameL=[];dimNow=0;if(lightMode!=='full')return;
 for(let i=flashes.length-1;i>=0;i--){const f=flashes[i];f.l-=dt;if(f.l<=0){flashes.splice(i,1);continue}const q=f.l/f.m,e=q*q;frameL.push({x:f.x,y:f.y,h:f.h,col:f.col,i:f.i*e,r:f.r,flash:1});dimNow=Math.max(dimNow,f.dim*e)}
 dimNow=Math.min(LT.maxDim,dimNow);
 const G_=LT.glows;
 for(const b of S.balls){if(!b.alive)continue;
  if(b.burn>0&&G_.burn)frameL.push({x:b.x,y:b.y,h:G_.burn.height||30,col:G_.burn.color,i:Math.min(G_.burn.max||1,G_.burn.intensity+(G_.burn.perStack||0)*b.burn),r:G_.burn.radius+b.r,src:b});
  if(b.frozen>0&&G_.frozen)frameL.push({x:b.x,y:b.y,h:G_.frozen.height||30,col:G_.frozen.color,i:G_.frozen.intensity,r:G_.frozen.radius+b.r,src:b});
  const bg=b.boss&&LT.bossGlow[b.kind];if(bg)frameL.push({x:b.x,y:b.y,h:bg.height||40,col:bg.color,i:bg.intensity,r:bg.radius+b.r,src:b})}
 for(const o of bumperBalls(S)){const sh=o._sh;frameL.push({x:o.x,y:o.y,h:22,col:BUMP.light,i:BUMP.glow+BUMP.glowHit*o.lit,r:o.r*BUMP.glowRadius,core:1/BUMP.glowRadius,sh,src:o})}   // The Pinball's bumpers: a pool of light the shape of the bumper, bright after a hit
 if(G_.mark)for(const m of S.marks){const q=1-m.t/(m.t0||1);frameL.push({x:m.x,y:m.y,h:G_.mark.height||40,col:m.src&&m.src.col||G_.mark.color,i:G_.mark.intensity*q,r:G_.mark.radius+m.r})}
}
/* How one ball is lit this frame: dir (sideways light direction, length 0 to 1) for shading and the key shadow, key (how strong the mouse light still
   is, lower while lightning dims the room), and the strongest other light (top) for a second shadow and a coloured tint. Cached per frame. */
function sampleLight(b){
 if(b._lf===frameNo&&b._ls)return b._ls;
 const K=lightDir(b),kw=1-dimNow*.85;let vx=K.x*kw,vy=K.y*kw,W=kw,top=null,tw=0;
 for(const L of frameL){if(L.src===b)continue;const dx=L.x-b.x,dy=L.y-b.y,dd=Math.hypot(dx,dy),f=1-dd/L.r;if(f<=0)continue;const w=L.i*f*f;if(w<.02)continue;
  const n=Math.hypot(dx,dy,L.h);vx+=dx/n*w;vy+=dy/n*w;W+=w;if(w>tw){tw=w;top={x:dx/n,y:dy/n,w,col:L.col,h:L.h,lx:L.x,ly:L.y}}}
 const ls={dir:{x:vx/Math.max(W,1e-6),y:vy/Math.max(W,1e-6)},key:kw,top};b._ls=ls;b._lf=frameNo;return ls}
/* After balls and projectiles: the dimmed room, then each light added on top as a soft pool of its colour. Effects drawn after this stay bright. */
function drawLightPass(){
 if(lightMode!=='full'||Impact.active)return;   // an impact frame shows the plain scene, as before the lighting
 const a=Math.min(.85,(LT.ambient||0)+dimNow);
 if(a>.01){ctx.fillStyle=rgba('#05030a',a);ctx.fillRect(0,0,AW,AH)}
 if(!frameL.length)return;const c=PXL?lightLayer():ctx;c.save();c.globalCompositeOperation='lighter';
 for(const L of frameL){const al=Math.min(.55,L.i*(L.flash?.22:.14));if(al<.01)continue;
  if(L.core){c.save();c.translate(L.x,L.y);if(L.sh){c.rotate(L.sh.a);c.scale(L.sh.sx,L.sh.sy)}const g=c.createRadialGradient(0,0,0,0,0,L.r);g.addColorStop(0,rgba(L.col,al));g.addColorStop(L.core,rgba(L.col,al*.85));g.addColorStop(Math.min(1,L.core*1.6),rgba(L.col,al*.35));g.addColorStop(1,rgba(L.col,0));c.fillStyle=g;c.fillRect(-L.r,-L.r,L.r*2,L.r*2);c.restore();continue}   // shaped light (bumpers): squashes with its bumper
  const g=c.createRadialGradient(L.x,L.y,0,L.x,L.y,L.r);g.addColorStop(0,rgba(L.col,al));g.addColorStop(.35,rgba(L.col,al*.55));g.addColorStop(1,rgba(L.col,0));c.fillStyle=g;c.fillRect(L.x-L.r,L.y-L.r,L.r*2,L.r*2)}
 c.restore();if(PXL){ctx.save();ctx.globalCompositeOperation='lighter';ctx.imageSmoothingEnabled=false;ctx.drawImage(lpix,0,0,AW,AH);ctx.restore()}}
let drawMs=0,slowFor=0;
function watchFrame(ms,dt){drawMs+=(ms-drawMs)*.05;if(lightMode!=='full'||G.lightChosen||G.phase!=='fight')return;slowFor=drawMs>LT.autoSimpleMs?slowFor+dt:0;
 if(slowFor>3){lightMode='simple';G.lightAuto=true;flashes=[];renderCtl();const n=$('#notice');if(n){n.hidden=false;n.textContent=TX.lightAutoSimple||'Frames were slow, so lighting switched to Simple. Change it with the Lighting button.';setTimeout(()=>{n.hidden=true},6000)}}}
/* Floor shadows go under every ball before any ball is drawn, so a shadow never covers a neighbour. */
/* The shadows one ball casts this frame: [centreX, centreY, long radius, short radius, angle, opacity]. A ball's shadow starts under it and stretches
   away from each light: the further the light is to the side (compared with its height), the longer and fainter the shadow; with the light right
   above, it is a round dark patch under the ball. The strongest nearby light (flash or glow)
   adds a second shadow the same way. */
function shadowsFor(b){
 const ls=sampleLight(b),out=[],k=(BL.shadowLength||.5)*2;
 const cast=(lx,ly,h,al)=>{const dx=b.x-lx,dy=b.y-ly,hd=Math.hypot(dx,dy),ux=hd>.01?dx/hd:.6,uy=hd>.01?dy/hd:.8;
  const len=b.r*Math.min(2.8,Math.max(.12,hd/h))*k,ang=Math.atan2(uy,ux),fade=1/(1+hd/(h*4)),a=al*(.55+.45*fade);
  const cx=b.x+ux*len*.5,cy=b.y+uy*len*.5;
  out.push([cx,cy,b.r*.95+len*.46,b.r*.86,ang,a*.85])};
 if(ls.key>.02)cast(lightAt.x,lightAt.y,BL.lightHeight||120,BL.shadowOpacity*ls.key);
 const T=ls.top;if(T&&T.w>.12)cast(T.lx,T.ly,Math.max(15,T.h),Math.min(.6,T.w*.45));
 return out}
function drawShadows(S,g){
 if(!BL.shadow)return;
 for(const b of bumperBalls(S).concat(S.balls)){if(!b.alive)continue;for(const[cx,cy,ra,rb,an,al]of shadowsFor(b)){g.fillStyle=rgba('#000000',Math.min(.85,al));g.beginPath();g.ellipse(cx,cy,ra,rb,an,0,TAU);g.fill()}}
}
/* The ball itself: three flat tones stepped toward the light, a stripe that rolls with the distance travelled, and a hard highlight. */
function shadeBall(b,dt,g){
 const C=shades(b.col),ls=sampleLight(b),L=ls.dir,r=b.r;
 if(b.kind==='pinballboss'){g.save();g.beginPath();g.arc(b.x,b.y,r,0,TAU);g.clip();const P_=['#0c3d87','#1450aa','#2368d0','#5491ed','#97c1ff','#d8e8ff','#f0f6ff'];   // The Pinball: glossy blue marble (smooth drawing)
  const gr=g.createRadialGradient(b.x+L.x*r*.45,b.y+L.y*r*.45,r*.05,b.x,b.y,r*1.05);gr.addColorStop(0,P_[5]);gr.addColorStop(.25,P_[4]);gr.addColorStop(.45,P_[3]);gr.addColorStop(.7,P_[2]);gr.addColorStop(1,P_[0]);g.fillStyle=gr;g.fillRect(b.x-r,b.y-r,r*2,r*2);
  {const lh=Math.hypot(L.x,L.y),R=clamp((lh-.35)/.55,0,1);if(R>.02){const a2=Math.atan2(L.y,L.x),sp=.45+1.35*R;g.lineWidth=r*(.08+.1*R);g.strokeStyle=rgba('#f0f6ff',R);g.beginPath();g.arc(b.x,b.y,r*.9,a2-sp,a2+sp);g.stroke()}   // rim light: the glint's own light, growing as the light gets lower
   g.fillStyle='#ffffff';g.beginPath();g.arc(b.x+L.x*r*.95,b.y+L.y*r*.95,r*.12,0,TAU);g.fill()}g.restore();return}
 if(dt>0){const sp=Math.hypot(b.vx,b.vy);if(sp>1){b.roll=(b.roll||0)+sp*dt/r;b.rollA=Math.atan2(b.vy,b.vx)}}
 g.save();g.beginPath();g.arc(b.x,b.y,r,0,TAU);g.clip();
 g.fillStyle=C.dark;g.fillRect(b.x-r,b.y-r,r*2,r*2);
 g.fillStyle=C.mid;g.beginPath();g.arc(b.x+L.x*r*.16,b.y+L.y*r*.16,r*.96,0,TAU);g.fill();
 g.fillStyle=C.base;g.beginPath();g.arc(b.x+L.x*r*.3,b.y+L.y*r*.3,r*.76,0,TAU);g.fill();
 if(BL.stripe){const ph=b.roll||0,front=Math.cos(ph);   // the band is on the near side of the ball half the time
  if(front>0){const a=b.rollA||0,off=Math.sin(ph)*r,w=r*.3*Math.max(.35,front);g.save();g.translate(b.x+Math.cos(a)*off,b.y+Math.sin(a)*off);g.rotate(a);
   g.globalAlpha=BL.stripeOpacity;g.fillStyle=C.band;g.fillRect(-w,-r*1.2,w*2,r*2.4);g.restore()}}
 if(BL.highlight){const hx=b.x+L.x*r*.45,hy=b.y+L.y*r*.45;g.fillStyle=C.lit;g.beginPath();g.arc(hx,hy,r*.2,0,TAU);g.fill();
  g.fillStyle='#ffffff';g.beginPath();g.arc(hx+L.x*r*.04,hy+L.y*r*.04,r*.08,0,TAU);g.fill()}
 const T=ls.top;if(T&&T.w>.05){g.globalCompositeOperation='lighter';g.fillStyle=rgba(T.col,Math.min(.32,T.w*.16));g.beginPath();g.arc(b.x+T.x*r*.55,b.y+T.y*r*.55,r*.85,0,TAU);g.fill();g.globalCompositeOperation='source-over'}   // coloured light on the side facing a flash or glow
 g.restore();
}
/* A ball is drawn in two passes. The body (shading, highlight, flash, outline) can go to the pixel layer (theme.ballLook.pixelArt), so it comes out
   as chunky pixels; the top (status rings, wind-up marks, HP number) and the weapons always go straight to the arena, sharp. */
function drawBody(b,dt,g,sh){
 const A=TH.arena;
 if(sh){g.save();g.translate(b.x,b.y);g.rotate(sh.a);g.scale(sh.sx,sh.sy);g.rotate(-sh.a);g.translate(-b.x,-b.y)}
 if(BL.shading)shadeBall(b,dt,g);else{g.beginPath();g.arc(b.x,b.y,b.r,0,TAU);g.fillStyle=b.col;g.fill()}
 if(b.flash>0){g.beginPath();g.arc(b.x,b.y,b.r,0,TAU);g.fillStyle=BL.shading?rgba('#ffffff',.8):'#fff';g.fill()}
 const ow=1.8;g.beginPath();g.arc(b.x,b.y,b.r-(PXL?ow/2:0),0,TAU);g.lineWidth=PXL?Math.max(ow,PXL):ow;g.strokeStyle=b.player||b.twin?A.playerOutline:b.boss?A.bossOutline:A.outline;g.stroke();
 if(sh)g.restore();
}
function drawTop(b,S){
 if(b.pin){drawPin(b);return}
 const im=IMG['ball.'+b.kind],A=TH.arena,sh=b._sh;
 if(im){
  if(sh){ctx.save();ctx.translate(b.x,b.y);ctx.rotate(sh.a);ctx.scale(sh.sx,sh.sy);ctx.rotate(-sh.a);ctx.translate(-b.x,-b.y)}
  ctx.drawImage(im,b.x-b.r,b.y-b.r,b.r*2,b.r*2);
  if(b.flash>0){ctx.globalAlpha=.6;ctx.beginPath();ctx.arc(b.x,b.y,b.r,0,TAU);ctx.fillStyle='#fff';ctx.fill();ctx.globalAlpha=1}
  if(OPT.ballOutlineOnSprites){ctx.beginPath();ctx.arc(b.x,b.y,b.r,0,TAU);ctx.lineWidth=b.player||b.twin||b.boss?2.6:1.8;ctx.strokeStyle=b.player||b.twin?A.playerOutline:b.boss?A.bossOutline:A.outline;ctx.stroke()}
  if(sh)ctx.restore();
 }
 if(PXL){const SM=RULES.status||{};   // status rings as pixel art: Poison, Burn, Shock (dashed), Chill, Frozen shell
  if(b.bleed>0){const a=S.t*2.5;pxRingFx(b.x,b.y,b.r+3.2,2,TH.effects.bleedRing||'#d0283e',a,a+Math.min(TAU,.6+b.bleed*.08))}   // Vampiric Contract
  if(b.poison>0){const a=S.t*2;pxRingFx(b.x,b.y,b.r+3.2,2,TH.effects.poisonRing,a,a+Math.min(TAU,.6+b.poison*.12))}
  if(b.burn>0){const a=-S.t*3;pxRingFx(b.x,b.y,b.r+5.8,2,TH.effects.burnRing,a,a+Math.min(TAU,.6+b.burn*.25))}
  if(b.shock>0)pxRingFx(b.x,b.y,b.r+11,2,TH.effects.shock||'#8fe3ff',Math.PI/2,Math.PI/2+TAU*Math.min(1,b.shock/(SM.shockMax||10)),3);
  if(b.chill>0)pxRingFx(b.x,b.y,b.r+8.4,2,TH.effects.chill||'#a8e6ff',-Math.PI/2,-Math.PI/2+TAU*Math.min(1,b.chill/(SM.chillMax||10)));
  if(b.frozen>0){const fc=TH.effects.freeze||'#d9f4ff';pxDiscFx(b.x,b.y,b.r,rgba(fc,.5));pxRingFx(b.x,b.y,b.r,2.2,fc)}
 }else{
 if(b.bleed>0){ctx.lineWidth=2;ctx.strokeStyle=TH.effects.bleedRing||'#d0283e';ctx.beginPath();ctx.arc(b.x,b.y,b.r+3.2,S.t*2.5,S.t*2.5+Math.min(TAU,.6+b.bleed*.08));ctx.stroke()}
 if(b.poison>0){ctx.lineWidth=2;ctx.strokeStyle=TH.effects.poisonRing;ctx.beginPath();ctx.arc(b.x,b.y,b.r+3.2,S.t*2,S.t*2+Math.min(TAU,.6+b.poison*.12));ctx.stroke()}
 if(b.burn>0){ctx.lineWidth=2;ctx.strokeStyle=TH.effects.burnRing;ctx.beginPath();ctx.arc(b.x,b.y,b.r+5.8,-S.t*3,-S.t*3+Math.min(TAU,.6+b.burn*.25));ctx.stroke()}
 if(b.shock>0){ctx.lineWidth=2;ctx.strokeStyle=TH.effects.shock||'#8fe3ff';ctx.setLineDash([3,2]);ctx.beginPath();ctx.arc(b.x,b.y,b.r+11,Math.PI/2,Math.PI/2+TAU*Math.min(1,b.shock/((RULES.status&&RULES.status.shockMax)||10)));ctx.stroke();ctx.setLineDash([])}   // Shock: a dashed ring filling toward its max
 if(b.chill>0){const CM=(RULES.status&&RULES.status.chillMax)||10;ctx.lineWidth=2;ctx.strokeStyle=TH.effects.chill||'#a8e6ff';ctx.beginPath();ctx.arc(b.x,b.y,b.r+8.4,-Math.PI/2,-Math.PI/2+TAU*Math.min(1,b.chill/CM));ctx.stroke()}   // Chill: fills toward Freeze
 if(b.frozen>0){ctx.beginPath();ctx.arc(b.x,b.y,b.r,0,TAU);ctx.fillStyle=rgba(TH.effects.freeze||'#d9f4ff',.5);ctx.fill();ctx.lineWidth=2.2;ctx.strokeStyle=TH.effects.freeze||'#d9f4ff';ctx.stroke()}   // Frozen: an icy shell
 }
 drawBallMarks(b,S);
 if(b.inv>0&&PXL)pxRingFx(b.x,b.y,b.r+4,2,rgba(TH.page.gold,.8),null,null,4);
 else if(b.inv>0){ctx.lineWidth=2;ctx.strokeStyle=rgba(TH.page.gold,.8);ctx.setLineDash([4,4]);ctx.beginPath();ctx.arc(b.x,b.y,b.r+4,0,TAU);ctx.stroke();ctx.setLineDash([])}
 if(OPT.showHpOnBalls===false||b.r<8)return;
 let fs=Math.max(7,b.r*.84)*DFS,tc=dark(b.col)?TH.page.chalk:TH.page.ink;
 const outlined=!im&&(b.kind==='eight'||b.kind==='pool');if(outlined){tc=TH.page.chalk;fs=Math.max(7,b.r*.7)*DFS}   // pool balls: the circles roll, so the HP number gets an outline instead
 const s=fmt(b.hp);if(s.length>3)fs*=.72;
 ctx.font=fs+'px '+FONT_D;ctx.textAlign='center';ctx.textBaseline='middle';
 if(im||outlined){ctx.lineJoin='round';ctx.lineWidth=fs*(outlined?.3:.22);ctx.strokeStyle=INK;ctx.strokeText(s,b.x,b.y+fs*.07);ctx.fillStyle='#fff'}
 else ctx.fillStyle=b.flash>0?TH.page.ink:tc;
 ctx.fillText(s,b.x,b.y+fs*.07);
}
const JUMP=Object.assign({height:44,rise:.72,grow:.2,shake:16,dust:46},RULES.feel.gavelJump||{});   // The Gavel's leap and landing (rules.feel.gavelJump)
function draw(dt){
 const S=G.S,k=cv.width/AW,A=TH.arena;
 ctx.setTransform(k,0,0,k,0,0);ctx.imageSmoothingEnabled=OPT.smoothImages!==false;
 ctx.fillStyle=A.floor;ctx.fillRect(0,0,AW,AH);
 if(!S)return;
 if(shake>0){ctx.translate((Math.random()-.5)*shake,(Math.random()-.5)*shake);shake=Math.max(0,shake-dt*22)}
 if(IMG.floor)ctx.drawImage(IMG.floor,0,0,AW,AH);
 else if(A.dotsOpacity>0){ctx.fillStyle=rgba(A.dots,A.dotsOpacity);for(let x=30;x<AW;x+=30)for(let y=30;y<AH;y+=30)ctx.fillRect(x-1,y-1,2,2)}
 for(const m of S.marks){const c=m.src.col;if(PXL){const q=1-m.t/(m.t0||1);pxDiscFx(m.x,m.y,m.r,rgba(c,.1+.2*q));pxDiscFx(m.x,m.y,m.r*q,rgba(c,.12));pxRingFx(m.x,m.y,m.r,1.5,c,null,null,5);continue}   // strike and slam warnings: pixel disc, a pixel core growing to the rim, dashed pixel rim
  ctx.beginPath();ctx.arc(m.x,m.y,m.r,0,TAU);ctx.fillStyle=rgba(c,.1+.2*(1-m.t/(m.t0||1)));ctx.fill();ctx.lineWidth=1.5;ctx.strokeStyle=c;ctx.setLineDash([5,5]);ctx.stroke();ctx.setLineDash([])}
 for(let i=cracks.length-1;i>=0;i--){const c=cracks[i];c.l-=dt;if(c.l<=0){cracks.splice(i,1);continue}ctx.globalAlpha=Math.min(1,c.l/c.m*1.6);ctx.lineJoin='round';ctx.lineCap='round';
  if(PXL){const k=new Set();for(let j=1;j<c.pts.length;j++)pxLine(k,c.pts[j-1][0],c.pts[j-1][1],c.pts[j][0],c.pts[j][1]);const o=new Set();for(const q of k){const[a,b]=q.split(',').map(Number);for(const[u,v]of[[1,0],[-1,0],[0,1],[0,-1]])o.add((a+u)+','+(b+v))}pxFill(o,1,INK);pxFill(k,1,c.c)}
  else{ctx.beginPath();ctx.moveTo(c.pts[0][0],c.pts[0][1]);for(let k=1;k<c.pts.length;k++)ctx.lineTo(c.pts[k][0],c.pts[k][1]);ctx.lineWidth=4.5;ctx.strokeStyle=INK;ctx.stroke();ctx.lineWidth=1.8;ctx.strokeStyle=c.c;ctx.stroke()}ctx.globalAlpha=1;ctx.lineCap='butt'}
 const pl=S.player;
 if(pl.alive&&pl.spd>330){trail.push({x:pl.x,y:pl.y});if(trail.length>12)trail.shift();trail.forEach((q,i)=>{if(PXL){const k=new Set();pxDisc(k,q.x,q.y,pl.r*(i/12));pxFill(k,1,rgba(pl.col,i/12*.25))}else{ctx.beginPath();ctx.arc(q.x,q.y,pl.r*(i/12),0,TAU);ctx.fillStyle=rgba(pl.col,i/12*.25);ctx.fill()}})}else if(trail.length)trail.shift();
 for(const b of S.balls)if(b.alive&&b.healT&&b.healT.alive&&PXL){const k=new Set();pxLine(k,b.x,b.y,b.healT.x,b.healT.y);pxFill(k,1,rgba(DT.heal,.6))}
 else if(b.alive&&b.healT&&b.healT.alive){ctx.lineWidth=2;ctx.strokeStyle=rgba(DT.heal,.6);ctx.beginPath();ctx.moveTo(b.x,b.y);ctx.lineTo(b.healT.x,b.healT.y);ctx.stroke()}
 {const b=S.boss;if(b&&b.alive&&b.kind==='pinballboss'&&b.spd0){const sp=Math.hypot(b.vx,b.vy),T=b._tr||(b._tr=[]),n=Math.round(Math.min(16,Math.max(0,(sp/b.spd0-1.3)*4)));   // The Pinball: a longer trail the faster it goes
  if(n>0&&dt>0){T.push({x:b.x,y:b.y});while(T.length>n)T.shift()}else if(T.length)T.shift();
  T.forEach((q,i)=>{const f=(i+1)/(T.length+1),col=rgba('#5491ed',f*.4);if(PXL){const k=new Set();pxDisc(k,q.x,q.y,b.r*(.35+.6*f));pxFill(k,1,col)}else{ctx.beginPath();ctx.arc(q.x,q.y,b.r*(.35+.6*f),0,TAU);ctx.fillStyle=col;ctx.fill()}})}}
 drawArenaRules(S);frameLights(S,dt);
 const lifted=[];for(const b of S.balls){if(!b.alive||!b.jump)continue;const u=clamp((S.t-b.jump.t0)/(b.jump.T||1),0,1),H=JUMP.height,z=u<JUMP.rise?H*Math.sin(u/JUMP.rise*Math.PI/2):H*(1-Math.pow((u-JUMP.rise)/(1-JUMP.rise),2));   // The Gavel's leap
  const sa=.45*(1-.55*z/H),sr=b.r*(1-.35*z/H);if(PXL)pxDiscFx(b.x,b.y+b.r*.55,sr,rgba('#000000',sa));else{ctx.fillStyle=rgba('#000000',sa);ctx.beginPath();ctx.ellipse(b.x,b.y+b.r*.55,sr,sr*.45,0,0,TAU);ctx.fill()}
  lifted.push([b,b.y,b.r]);b.y-=z;b.r*=1+JUMP.grow*z/H}
 for(const b of S.balls)if(b.alive)b._sh=ballShape(b,dt);
 if((S.trails&&S.trails.length)||(S._tp&&S._tp.length))drawTrails(S);   // Phantom Barrel trails (and their particles) lie on the floor, under shadows and balls
 if(PXL)pixelPass(S,dt);   // shadows and ball bodies as hard-edged pixel art
 else{drawShadows(S,ctx);for(const o of bumperBalls(S)){drawBody(o,0,ctx,o._sh);ctx.save();if(o._sh){ctx.translate(o.x,o.y);ctx.rotate(o._sh.a);ctx.scale(o._sh.sx,o._sh.sy);ctx.rotate(-o._sh.a);ctx.translate(-o.x,-o.y)}ctx.beginPath();ctx.arc(o.x,o.y,o.r*.48,0,TAU);ctx.fillStyle=o.lit>0?'#fff6c8':BUMP.cap;ctx.fill();ctx.restore()}   // bumpers under the balls
  for(const b of S.balls)if(b.alive&&!IMG['ball.'+b.kind])drawBody(b,dt,ctx,b._sh)}
 for(const b of S.balls){if(!b.alive)continue;drawTop(b,S);for(const w of b.ws)drawWeapon(b,w);if(b.gun)drawSidearm(b,S,dt)}
 for(const[b,y,r]of lifted){b.y=y;b.r=r}
 for(const p of S.projs){const im=IMG[p.team===0?'proj.player':'proj.enemy'];ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.ang||0);
  if(p.bolt){const c=TH.weapons.lightning||TH.effects.lightning||'#ffe66d';ctx.lineJoin='round';ctx.beginPath();ctx.moveTo(-12,-3);ctx.lineTo(-4,2);ctx.lineTo(0,-2);ctx.lineTo(8,3);ctx.lineTo(12,0);
   ctx.lineWidth=6;ctx.strokeStyle=INK;ctx.stroke();ctx.lineWidth=3;ctx.strokeStyle=c;ctx.stroke();ctx.fillStyle=c;ctx.beginPath();ctx.arc(12,0,3.4,0,TAU);ctx.fill()}   // The Storm's lightning arrow
  else if(im){const L=14,h=L*im.height/im.width;ctx.drawImage(im,-L/2,-h/2,L,h)}
  else{ctx.fillStyle=p.team===0?TH.projectiles.player:TH.projectiles.enemy;ctx.strokeStyle=INK;ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(6,0);ctx.lineTo(-5,-3);ctx.lineTo(-5,3);ctx.closePath();ctx.fill();ctx.stroke()}
  ctx.restore()}
 drawLightPass();
 for(let i=rings.length-1;i>=0;i--){const r=rings[i];r.l-=dt;if(r.l<=0){rings.splice(i,1);continue}const q=1-r.l/r.m;ctx.globalAlpha=1-q;
  if(PXL){const k=new Set();pxRing(k,r.x,r.y,r.r*q);pxRing(k,r.x,r.y,r.r*q-PXL);pxFill(k,1,r.c)}else{ctx.lineWidth=3;ctx.strokeStyle=r.c;ctx.beginPath();ctx.arc(r.x,r.y,r.r*q,0,TAU);ctx.stroke()}ctx.globalAlpha=1}
 for(let i=zaps.length-1;i>=0;i--){const z=zaps[i];z.l-=dt;if(z.l<=0){zaps.splice(i,1);continue}
  const pts=[[z.x1,z.y1]];for(let s=1;s<5;s++){const q=s/5;pts.push([z.x1+(z.x2-z.x1)*q+(Math.random()-.5)*14,z.y1+(z.y2-z.y1)*q+(Math.random()-.5)*14])}pts.push([z.x2,z.y2]);
  if(PXL){const k=new Set();for(let s=1;s<pts.length;s++)pxLine(k,pts[s-1][0],pts[s-1][1],pts[s][0],pts[s][1]);pxFill(k,1,TH.effects.lightning)}
  else{ctx.lineWidth=2;ctx.strokeStyle=TH.effects.lightning;ctx.beginPath();ctx.moveTo(pts[0][0],pts[0][1]);for(let s=1;s<pts.length;s++)ctx.lineTo(pts[s][0],pts[s][1]);ctx.stroke()}}
 for(let i=parts.length-1;i>=0;i--){const p=parts[i];p.l-=dt;if(p.l<=0){parts.splice(i,1);continue}p.x+=p.vx*dt;p.y+=p.vy*dt;p.vx*=.94;p.vy*=.94;ctx.globalAlpha=p.l/p.m;
  if(PXL){const n=p.r>2.6?2:1;ctx.fillStyle=p.c;ctx.fillRect(pxSnap(p.x),pxSnap(p.y),n*PXL,n*PXL)}else{ctx.fillStyle=p.c;ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,TAU);ctx.fill()}ctx.globalAlpha=1}   // pixel squares, 1 or 2 pixels
 ctx.textAlign='center';ctx.textBaseline='middle';ctx.lineJoin='round';
 for(let i=floats.length-1;i>=0;i--){const f=floats[i];f.l-=dt;if(f.l<=0){floats.splice(i,1);continue}if(!f.still)f.y-=26*dt;const q=f.l/f.m;ctx.globalAlpha=Math.min(1,q*2.2);ctx.font=f.body?f.z+'px '+FONT_B:f.z*DFS+'px '+FONT_D;ctx.lineWidth=2.6;ctx.strokeStyle=INK;ctx.strokeText(f.s,clampX(f.x),f.y);ctx.fillStyle=f.c;ctx.fillText(f.s,clampX(f.x),f.y);ctx.globalAlpha=1}
 if(window.DmgFX)DmgFX.draw(ctx,dt,S);   // damage numbers, crit sparks and the crit combo (dmgfx.js)
 ctx.setTransform(k,0,0,k,0,0);
 if(S.boss&&!S.preview){let hp=0;for(const b of S.balls)if(b.alive&&b.boss)hp+=b.hp;const q=clamp(hp/S.boss.maxhp,0,1);
  ctx.fillStyle=rgba(INK,.7);ctx.fillRect(60,8,AW-120,9);ctx.fillStyle=TH.page.mult;ctx.fillRect(61,9,(AW-122)*q,7);
  ctx.font='8px '+FONT_B;ctx.fillStyle=TH.page.chalk;ctx.textAlign='center';ctx.fillText(S.bossDef.name.toUpperCase(),AW/2,24);
  if(S.bossNote){ctx.fillStyle=TH.page.gold;ctx.fillText(S.bossNote,AW/2,34)}
  if(S.bossNote2){ctx.font='7px '+FONT_B;ctx.fillStyle=TH.page.chalk;ctx.fillText(S.bossNote2,AW/2,44)}}   // The Reflection: what the augment it took does for it   // boss state: armor left, socket switched off, what it resists...
 if(S.overtime>1&&!S.done){ctx.font=10*DFS+'px '+FONT_D;ctx.fillStyle=TH.page.accent;ctx.textAlign='center';ctx.fillText(t('overtime',{mult:S.overtime.toFixed(1)}),AW/2,AH-12)}
 if(S.preview||S.demo){ctx.font='9px '+FONT_B;ctx.fillStyle=rgba(TH.page.chalk,.55);ctx.textAlign='center';ctx.fillText(S.preview?TX.warmup:TX.demo,AW/2,AH-10)}
}
const clampX=x=>clamp(x,14,AW-14);
/* The Bowling Ball's pins, seen from above: the white belly is the ball itself (pixel pass); on top, two red neck stripes and the small white head. */
const PIN_RED=(TH.effects&&TH.effects.pinStripe)||'#d62828';
function drawPin(b){const r=b.r;
 if(PXL){pxRingFx(b.x,b.y,r*.66,PXL,PIN_RED);pxRingFx(b.x,b.y,r*.66-PXL*2,PXL,PIN_RED);pxDiscFx(b.x,b.y,r*.34,rgba(INK,.55));pxDiscFx(b.x,b.y,r*.34-PXL*.6,'#ffffff');return}
 ctx.lineWidth=1.4;ctx.strokeStyle=PIN_RED;for(const k of[.66,.5]){ctx.beginPath();ctx.arc(b.x,b.y,r*k,0,TAU);ctx.stroke()}
 ctx.beginPath();ctx.arc(b.x,b.y,r*.34,0,TAU);ctx.fillStyle='#ffffff';ctx.fill();ctx.lineWidth=1;ctx.strokeStyle=rgba(INK,.55);ctx.stroke()}
/* The Bowling Ball's time stop: the room turns cold and still, everything frozen gets a dotted ring, and a dashed line marks its roll at you. */
function drawBowl(S){const W=S.bowl,b=S.boss,p=S.player;if(!W||!b||!b.alive||!W.stop)return;
 const q=Math.min(1,W.t/.25);ctx.fillStyle=rgba(TH.effects.timeStop||'#8f84c9',.16*q);ctx.fillRect(0,0,AW,AH);
 const len=Math.hypot(p.x-b.x,p.y-b.y),c=rgba('#ffffff',.55+.3*Math.sin(S.t*14));
 if(PXL){const k=new Set();for(let d=b.r+6;d<len-p.r-4;d+=11)pxLine(k,b.x+W.dx*d,b.y+W.dy*d,b.x+W.dx*Math.min(d+5,len-p.r-4),b.y+W.dy*Math.min(d+5,len-p.r-4));pxFill(k,1,c)}
 else{ctx.setLineDash([5,6]);ctx.lineWidth=1.5;ctx.strokeStyle=c;ctx.beginPath();ctx.moveTo(b.x+W.dx*(b.r+6),b.y+W.dy*(b.r+6));ctx.lineTo(p.x-W.dx*(p.r+4),p.y-W.dy*(p.r+4));ctx.stroke();ctx.setLineDash([])}
 for(const o of S.balls)if(o.alive&&o!==b&&!o.pin){if(PXL)pxRingFx(o.x,o.y,o.r+3,1.2,rgba('#d8d0ff',.7),null,null,3);else{ctx.setLineDash([3,3]);ctx.lineWidth=1.2;ctx.strokeStyle=rgba('#d8d0ff',.7);ctx.beginPath();ctx.arc(o.x,o.y,o.r+3,0,TAU);ctx.stroke();ctx.setLineDash([])}}}

/* Updates the few HTML bits that change during a fight: the Power × Mult readout, HP bar, ramp line, augment flashes. */
function liveDom(){
 const S=G.S;if(!S||S.preview||!['fight','payout','over','victory'].includes(G.phase))return;
 if(G.phase==='fight'&&S.last&&S.last.n!==lastN){lastN=S.last.n;const L=S.last;const rp=$('#roP'),rm=$('#roM'),d=$('#roD');if(rp)rp.textContent=num(L.p);if(rm)rm.textContent='×'+num(L.m);if(d){d.textContent=fmt(L.d)+(L.c?'!':'');const box=d.closest('.ro');   // the Last hit box lights up gold on every hit (brighter, with a pop, on a crit)
   const tn=performance.now();   // restarting the flash forces a page layout, so with many balls hitting it restarts at most every 90 ms (a crit can still take over a plain flash)
   if(box&&(!(tn-(box._hn||0)<90)||(L.c&&!box._hc))){box._hn=tn;box._hc=L.c;box.classList.remove('hot','hotc');void box.offsetWidth;box.classList.add(L.c?'hotc':'hot');clearTimeout(box._ht);box._ht=setTimeout(()=>box.classList.remove('hot','hotc'),L.c?220:140);
    if(!reduce){d.classList.remove('bump');void d.offsetWidth;d.classList.add('bump')}}}}
 if(++liveTick%4)return;
 const run=G.run,p=S.player,hf=$('#hpfill');
 if(G.admin){const n=$('#adm-note');if(n){const s=impactNote();if(n.textContent!==s)n.textContent=s}}
 if(hf){liveStats(S);hf.style.width=clamp(p.hp/p.maxhp*100,0,100)+'%';{const hb=$('#hpblood');if(hb){const bw=p.blood>0?clamp(Math.min(p.blood,Math.max(0,p.hp))/p.maxhp*100,0,100):0;hb.style.width=bw+'%';hb.style.left=clamp(Math.max(0,p.hp-p.blood)/p.maxhp*100,0,100)+'%';hb.hidden=!(bw>0)}}$('#hptxt').textContent=fmt(Math.max(0,p.hp))+' / '+fmt(p.maxhp);
  const R=S.ramp,N=TX.statNames,bits=[];if(R.pow)bits.push('+'+num(R.pow)+' '+N.power);if(R.mult)bits.push('+'+num(R.mult)+' '+N.mult);if(R.spin>1)bits.push('+'+Math.round((R.spin-1)*100)+'% '+N.spin);if(R.reach)bits.push('+'+Math.round(R.reach)+' '+N.reach);if(R.arrows>=1)bits.push('+'+Math.floor(R.arrows)+' '+TX.arrows);if(R.spd>0)bits.push('+'+Math.round(R.spd*100)+'% '+N.speed);if(R.crit>0)bits.push('+'+Math.round(R.crit*100)+'% '+N.crit);if(R.armor>0)bits.push('+'+num(R.armor)+' '+N.armor);
  $('#rampline').innerHTML='<b>'+TX.rampLabel+'</b> '+(bits.length?rich(bits.join(', ')):TX.rampNothing)+(S.chill<1?' · '+t('chilled',{percent:Math.round(S.chill*100)}):'')}
 {const ev=$('#evtrack');if(ev){const C=S.count||{},v={hits:C.hits||0,bounces:C.bounces||0,crits:C.crits||0,collisions:(C.collisions||0)+(C.enemyCollisions||0),kills:C.kills||0},top=Math.max(...Object.values(v));
  for(const sp of ev.querySelectorAll('[data-ev]')){const k=sp.dataset.ev,em=sp.querySelector('em');if(em.textContent!==''+v[k])em.textContent=v[k];sp.classList.toggle('top',v[k]===top&&top>0)}}}   // event counts for Singularity, Eight-Ball Rack, Kinetic Battery
 if(G.phase!=='fight')return;
 (run.void||[]).forEach((id,k)=>{const d=AUG[id],lv=document.getElementById('lvv'+k);if(lv&&d&&d.live){const s=d.live(srcState(run,'void:'+id),S,cdV(S,d,d.v))||'';if(lv.textContent!==s)lv.textContent=s}});
 run.augs.forEach((a,i)=>{const el=document.getElementById('aug'+i);if(!el)return;if(S.off)el.classList.toggle('off',S.off.has(a));el.classList.toggle('on',S.pulses[i]!=null&&S.t-S.pulses[i]<.3);
  const sh=a.id==='mirror'&&a.sh&&AUG[a.sh.id]?a.sh:null,d=AUG[sh?sh.id:a.id],lv=document.getElementById('lv'+i);if(lv&&d&&d.live){const s=d.live(sh||a,S,cdV(S,d,augV(sh?run.augs[i+1]:a,d)))||'';if(lv.textContent!==s)lv.textContent=s}});
}

/* ---------- 7. main loop ---------- */
/* Each animation frame: run as many fixed 1/120s steps as the speed setting asks for, then draw once. */
let last=0,acc=0;
function frame(ts){
 const dt=Math.min(.05,(ts-last)/1000||0);last=ts;
 const S=G.S;
 if(S&&!(G.paused&&G.phase==='fight')){
  const sp=G.phase==='fight'?G.speed:1;
  if(G.hold>0)G.hold-=dt;   // impact frame: the fight stands still in real time, whatever the speed setting
  else{acc+=dt*sp;let n=0;
   while(acc>=H&&n<480){acc-=H;n++;if(S.freeze>0&&sp<=2&&!reduce){S.freeze-=H;continue}S.freeze=0;step(S,H);if(S.done)break;if(S.hold){S.hold=false;acc=0;break}}
   if(n>=480)acc=0}
  drain(S);
  if(G.phase==='fight'&&!S.done&&G.run)achTick(G.run,S);   // achievements count up live
  if(G.phase==='fight'&&S.done&&G.hold<=0){acc=0;endFight()}
  if(G.phase==='title'&&S.done){G.demoWait+=dt;if(G.demoWait>1.6){G.demoWait=0;startDemo()}}
 }
 Impact.tick(performance.now());holdTick(performance.now());
 stepLight(ts);   // the mouse light moves on real time, also during impact frames and pauses
 {const t0=performance.now();draw(G.hold>0?0:dt);watchFrame(performance.now()-t0,dt)}Impact.draw();drawBallView(dt);liveDom();
 requestAnimationFrame(frame);
}
function fit(){
 const stage=$('.stage'),arena=$('#arena'),wide=window.matchMedia('(min-width: 900px)').matches;
 const avail=wide?Math.max(240,stage.clientHeight-(viewtabs.hidden?0:viewtabs.offsetHeight+12)):9999;   // the Shop / Warm-up tabs sit above the arena
 arena.style.width=Math.min(stage.clientWidth,avail)+'px';
 const px=Math.round(arena.clientWidth*Math.min(2,window.devicePixelRatio||1));
 if(px>0&&cv.width!==px){cv.width=px;cv.height=px}
}
window.addEventListener('resize',()=>{fit();fitPick()});
/* Clicking your own ball in the arena opens or closes the live stats during a fight, and brings the Your ball card into view in the shop. */
function onBall(e){
 const S=G.S,p=S&&S.player;if(!p||!p.alive||G.phase==='title'||S.demo)return false;
 const r=cv.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*AW,y=(e.clientY-r.top)/r.height*AH;
 return Math.hypot(x-p.x,y-p.y)<=p.r+8;   // a little slack: the ball is moving
}
cv.addEventListener('pointermove',e=>{const on=onBall(e);if(cv.style.cursor!==(on?'pointer':''))cv.style.cursor=on?'pointer':''});
cv.addEventListener('click',e=>{
 if(!onBall(e))return;
 const how={block:'nearest',behavior:reduce?'auto':'smooth'};
 if(G.phase==='fight'){G.statsOpen=!G.statsOpen;savePrefs();const f=$('#livestats'),bt=$('[data-act="stats"]');
  if(f)f.classList.toggle('open',G.statsOpen);if(bt)bt.setAttribute('aria-expanded',G.statsOpen);const c=$('.ballcard');if(c&&G.statsOpen)c.scrollIntoView(how)}
 else{const c=$('#yourball');if(c){c.scrollIntoView(how);c.classList.remove('flash');void c.offsetWidth;c.classList.add('flash')}}
});
if(window.ResizeObserver)new ResizeObserver(fit).observe($('.stage'));

/* Achievements (ach.js). */
const ACH=makeAchievements({G,TX,$,esc,fmt,play,renderCtl,closeSettings:()=>closeSettings(),saveProfile:()=>saveProfile(),seenAdd:(k,ids)=>seenAdd(k,ids),prof:()=>PROF,icon:(g,id)=>icon(g,id),augCard:o=>augCard(o),unknownCard:x=>unknownCard(x),fixTips:()=>fixTips()});
const {achShopSeen,achSetup,achBadge,openAch,closeAch,renderAch,achEvaluate,achFightStart,achFightEnd,achTick,achShop,achUsed}=ACH;
/* data is the last snapshot when the page is hot-swapped to a new version, or {} on a fresh load. */
function start(data){
 loadPrefs();loadProfile();applyTheme();const wait=loadAssets();settingsSetup();achSetup();
 preload(wait).then(()=>startGame(data));
}
function startGame(data){
 const r=data&&data.run,usable=r&&r.enc&&r.shop&&WEAPONS[r.weapon]&&r.augs.every(a=>AUG[a.id])&&r.trophies.every(id=>TROPHY[id]);
 if(usable){G.run=r;try{if(r.pending){r.pending=r.pending.filter(id=>TROPHY[id]);if(!r.pending.length)r.pending=null}if(r.plan&&r.planTier===r.tier&&r.plan[r.stage])r.enc=r.plan[r.stage];else planTier(r);rollShop(r);fit();toPrep()}catch(e){fit();toTitle()}}else{fit();toTitle()}
 window.GAME_STARTED=true;
 requestAnimationFrame(frame);
}
const hot=window.claude&&window.claude.hot;
if(hot&&hot.snapshot)hot.snapshot(()=>({run:G.run&&G.phase!=='over'?JSON.parse(JSON.stringify(G.run)):null}));
if(hot&&hot.ready)hot.ready(start);else start((hot&&hot.data)||{});
})();
