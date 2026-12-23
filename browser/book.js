/* Gift book: many photos in one spiral-bound paint-by-numbers book.
   Borrows color sheet, saving and small helpers from index.html through window.PBN.
   Every page is drawn by one function on a "surface", either the screen or the PDF, so the preview
   and the printed page match. Page units are points: 72 to the inch, y downward. */
{
const {$,mk,fitCanvas,data,loadImg,hexRgb,lum,clamp,isHex,toast,mark,fillRange,loadPdf,canSave}=PBN;

/* ---------- print format ---------- */
const PAGE={w:792,h:612},EDGE={top:54,side:36},AREA={x:36,y:54,w:720,h:522}; // Letter landscape, 0.75 in on the bound edge, 0.5 in elsewhere
const PPI=102.4; // conversion grid, same as book-worker.js
const SHEET_IN=.0135; // thickness of 270 gsm uncoated cover stock
const ML_PER_IN2=.25; // two thin coats plus a little waste
const MAX=30;
const DETAIL={ // sizes on paper: area in square inches, brush width and smoothing in grid pixels
  Simple:{soft:3,reach:20,minPt:8,tidy:4,brush:3,even:5,side:27},
  Standard:{soft:2.2,reach:14,minPt:7,tidy:3,brush:2,even:4,side:20},
  Fine:{soft:1.4,reach:8,minPt:6.5,tidy:2,brush:1,even:3,side:15}};

/* ---------- state ---------- */
const blank=()=>({v:1,cover:{title:'',sub:'',src:null,own:null,style:'half',split:'all',bg:null},msg:{to:'',text:'',from:''},paintings:[],
  paint:{count:null,custom:null,own:false},pages:{cover:true,message:true,guide:true,paints:true,refs:true},place:'each',line:30,num:50,
  print:{copies:1,coil:'Black',front:true,back:true},colorsFollow:true}); // paintings with no color count of their own follow the paint set
let B=blank(),ready=false,opening=null;
let tab='paintings',edTab='adjust',edit=null,view='outline',at=0,zoom=1,guides=false,spotSel=-1;
let auto=[],autoKey='';               // shared paints chosen from the photos
const arts=new Map(),photos=new Map(),blobs=new Map(); // conversions, decoded photos, stored photos
const uid=()=>Math.random().toString(36).slice(2,10);
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const plural=(n,w)=>n+' '+w+(n===1?'':'s');
const named=p=>p.title.trim()||'Painting '+(B.paintings.indexOf(p)+1);
const find=id=>B.paintings.find(p=>p.id===id);
const paintsOf=p=>p.own?(arts.get(p.id)?.palette||[]):(B.paint.custom||auto);
// With two or more paintings the cover shows all of them, unless one photo was picked for it.
const isCollage=()=>B.paintings.length>1&&!(B.cover.src==='own'&&B.cover.own)&&!find(B.cover.src);
const coverArt=()=>B.cover.src==='own'&&B.cover.own?B.cover.own:find(B.cover.src)||B.paintings[0];

/* ---------- saved on this device ---------- */
const db=new Promise((res,rej)=>{try{const q=indexedDB.open('pbn-book',1);q.onupgradeneeded=()=>q.result.createObjectStore('kv');q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error)}catch(e){rej(e)}});
db.catch(()=>{});
const store=async(mode,fn)=>{try{const d=await db;return await new Promise((res,rej)=>{const t=d.transaction('kv',mode),q=fn(t.objectStore('kv'));t.oncomplete=()=>res(q&&q.result);t.onerror=t.onabort=()=>rej(t.error)})}catch(e){return undefined}};
const put=(k,v)=>store('readwrite',s=>s.put(v,k)),get=k=>store('readonly',s=>s.get(k)),del=k=>store('readwrite',s=>s.delete(k));
let saveT=0;
function persist(){clearTimeout(saveT);saveT=setTimeout(()=>{if(ready)put('book',JSON.stringify(B))},400)}
addEventListener('pagehide',()=>{if(ready)put('book',JSON.stringify(B))});
async function restore(){
  let o=null;try{o=JSON.parse(await get('book')||'null')}catch(e){}
  if(!o||o.v!==1)return;
  const b=blank();for(const k in b)if(o[k]!==undefined)b[k]=Array.isArray(b[k])||typeof b[k]!=='object'||b[k]===null?o[k]:{...b[k],...o[k]};
  const keep=[];
  for(const p of b.paintings){const f=await get('img:'+p.id);if(f){blobs.set(p.id,f);keep.push(p)}}
  b.paintings=keep;
  // Books from before the color count followed the paint set all started at 12.
  if(!o.colorsFollow)for(const p of b.paintings)if(p.colors===12)p.colors=null;
  if(b.cover.own){const f=await get('img:'+b.cover.own.id);if(f)blobs.set(b.cover.own.id,f);else{b.cover.own=null;if(b.cover.src==='own')b.cover.src=null}}
  B=b;
  const known=new Set([...blobs.keys()].map(k=>'img:'+k));
  for(const k of await store('readonly',s=>s.getAllKeys())||[])if(String(k).startsWith('img:')&&!known.has(k))del(k);
}

/* ---------- photos and framing ---------- */
async function photoOf(p){
  if(photos.has(p.id)){const c=photos.get(p.id);photos.delete(p.id);photos.set(p.id,c);return c}
  const u=URL.createObjectURL(blobs.get(p.id));
  try{const img=await loadImg(u),c=fitCanvas(img,2600);photos.set(p.id,c);while(photos.size>3)photos.delete(photos.keys().next().value);return c}
  finally{URL.revokeObjectURL(u)}
}
const crossLoss=(r,t)=>1-Math.min(r/t,t/r);
let finder=null;
// Faces found on this device become detail spots, so eyes and smiles survive. Returns [] if nothing is found.
async function facesIn(c){
  try{
    await startCrew();finder??=Uint8Array.from(atob((await (await fetch('vendor/facefinder.txt')).text()).trim()),c=>c.charCodeAt(0));
    const t=fitCanvas(c,640),d=data(t),gray=new Uint8Array(t.width*t.height);
    for(let i=0;i<gray.length;i++)gray[i]=.3*d[4*i]+.59*d[4*i+1]+.11*d[4*i+2];
    const r=await ask({op:'faces',gray,w:t.width,h:t.height,finder});
    return (r?r.faces:[]).filter(f=>f.score>12).slice(0,8).map(f=>({x:f.x,y:f.y,r:Math.min(.4,f.size*.6),face:true}));
  }catch(e){return[]}
}
async function make(img,name,title){
  const c=fitCanvas(img,2600),r=c.width/c.height,t=fitCanvas(c,260),id=uid();
  const f=await new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error('photo')),'image/jpeg',.93));
  blobs.set(id,f);photos.set(id,c);await put('img:'+id,f);
  const faces=await facesIn(c),mean=k=>faces.reduce((n,f)=>n+f[k],0)/faces.length;
  return {id,name,title:title||'',date:'',place:'',note:'',ow:c.width,oh:c.height,thumb:t.toDataURL('image/jpeg',.8),
    fit:crossLoss(r,10/7.25)>.2?'whole':'fill',turn:false,zoom:1,cx:faces.length?mean('x'):.5,cy:faces.length?mean('y')+.06:r<1.2?.4:.5,spots:faces,colors:null,detail:'Standard',min:DETAIL.Standard.side,own:B.paint.own};
}
// The part of the photo in use (fractions) and its printed size in inches.
function frame(p){
  const [tw,th]=p.turn?[7.25,10]:[10,7.25],r=p.ow/p.oh;
  if(p.fit==='whole'){const s=Math.min(tw/p.ow,th/p.oh);return{x:0,y:0,w:1,h:1,W:p.ow*s,H:p.oh*s}}
  const w=Math.min(1,tw/th/r)/p.zoom,h=Math.min(1,r*th/tw)/p.zoom;
  return{x:clamp(p.cx-w/2,0,1-w),y:clamp(p.cy-h/2,0,1-h),w,h,W:tw,H:th};
}
// Where the painting sits on its page, in points.
function placed(p){const f=frame(p),w=(p.turn?f.H:f.W)*72,h=(p.turn?f.W:f.H)*72;return{x:AREA.x+(AREA.w-w)/2,y:AREA.y+(AREA.h-h)/2,w,h,turn:p.turn}}
async function cropped(p,long,up){
  const c=await photoOf(p),f=frame(p),w=Math.max(1,Math.round(f.w*c.width)),h=Math.max(1,Math.round(f.h*c.height)),t=mk(w,h),x=t.getContext('2d');
  x.drawImage(c,f.x*c.width,f.y*c.height,f.w*c.width,f.h*c.height,0,0,w,h);
  return fitCanvas(t,long,up);
}
const spotsIn=p=>{const f=frame(p);return p.spots.map(s=>({x:(s.x-f.x)/f.w,y:(s.y-f.y)/f.h,rx:s.r/f.w,ry:s.r*p.ow/p.oh/f.h,face:s.face}))};
// Small copy for choosing paints. Detail spots count extra so a face gets the paints it needs.
async function sample(p){
  const c=await cropped(p,220),d=data(c),w=c.width,h=c.height,out=[d];
  const s=spotsIn(p);
  if(s.length){const ex=[];for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(s.some(s=>((x/w-s.x)/s.rx)**2+((y/h-s.y)/s.ry)**2<1)){const q=(y*w+x)*4;for(let k=0;k<4;k++)ex.push(d[q],d[q+1],d[q+2],255)}out.push(Uint8ClampedArray.from(ex))}
  return join(out);
}
function join(list){const o=new Uint8ClampedArray(list.reduce((n,a)=>n+a.length,0));let i=0;for(const a of list){o.set(a,i);i+=a.length}return o}

/* ---------- conversions ---------- */
let workerUrl=null;const crew=[],waiting=[],lanes=Math.max(1,Math.min(3,(navigator.hardwareConcurrency||2)-1));
async function startCrew(){
  workerUrl??=URL.createObjectURL(new Blob([PBN.worker+await (await fetch('book-worker.js')).text()],{type:'text/javascript'}));
  while(crew.length<lanes){
    const w={k:new Worker(workerUrl),job:null};
    w.k.onmessage=e=>{const j=w.job;w.job=null;pump();e.data.error?j.rej(new Error(e.data.error)):j.res(e.data)};
    w.k.onerror=e=>{e.preventDefault();const j=w.job;w.job=null;pump();j&&j.rej(new Error('worker'))};
    crew.push(w);
  }
}
function pump(){for(const w of crew)if(!w.job&&waiting.length){w.job=waiting.shift();w.k.postMessage(w.job.msg,w.job.move)}}
const ask=(msg,move)=>new Promise((res,rej)=>{waiting.push({msg,move,res,rej});pump()});
const frameKey=p=>JSON.stringify([p.id,frame(p),p.spots]);
// Colors in one painting. Until someone picks a number it follows the paints: all of an uploaded set, or about
// two thirds of a set chosen from the photos.
const mostColors=p=>p.own?24:Math.max(3,(B.paint.custom||auto).length||24);
const colorsIn=p=>{const n=mostColors(p);return p.colors?Math.min(p.colors,n):p.own?12:B.paint.custom?n:Math.min(n,Math.max(12,Math.round(n*2/3)))};
const artKey=p=>JSON.stringify([frameKey(p),colorsIn(p),p.detail,p.min,p.own?0:B.paint.custom||auto]);
const everyone=()=>{const c=coverArt();return c&&c===B.cover.own&&B.cover.style!=='photo'?[...B.paintings,c]:B.paintings};
const doneAll=()=>paletteDone()&&everyone().every(p=>arts.get(p.id)?.key===artKey(p));
const sharers=()=>B.paintings.filter(p=>!p.own);
// Until someone picks a number: 18 paints for a small book, 24 (a common set size) when more photos share them.
const paintCount=()=>B.paint.count||(sharers().length>3?24:18);
const wantKey=()=>JSON.stringify([paintCount(),...sharers().map(frameKey)]);
const paletteDone=()=>!!B.paint.custom||!sharers().length||autoKey===wantKey();
let turn=0,runT=0,settled=[];
function refresh(wait=220){clearTimeout(runT);runT=setTimeout(run,wait);progress()}
async function run(){
  const my=++turn;
  // Drop conversions that are out of date, but let face searches for new photos finish.
  for(let i=waiting.length-1;i>=0;i--)if(waiting[i].msg.op!=='faces')waiting.splice(i,1)[0].res(null);
  try{
    await startCrew();
    if(!paletteDone()){
      const key=wantKey(),n=paintCount(),list=[];
      for(const p of sharers()){list.push(await sample(p));if(my!==turn)return}
      const samples=join(list),r=await ask({op:'palette',samples,count:n},[samples.buffer]);
      if(my!==turn||!r)return;
      auto=r.palette.map(toHex);autoKey=key;panels();
    }
    const todo=everyone().filter(p=>arts.get(p.id)?.key!==artKey(p));
    // Convert the painting being looked at first.
    const first=edit||(pages()[at]||{}).p;todo.sort((a,b)=>(b===first)-(a===first));
    const lane=async()=>{for(let p;(p=todo.shift())&&my===turn;)await convert(p,my)};
    await Promise.all(crew.map(lane));
  }catch(e){if(my===turn){toast('One photo could not be prepared');console.warn(e)}}
  progress();
}
async function convert(p,my){
  const key=artKey(p),f=frame(p),c=await cropped(p,Math.round(Math.max(f.W,f.H)*PPI),true),w=c.width,h=c.height,S=DETAIL[p.detail],s=spotsIn(p);
  // Detail spots as a soft mask, and the ones that are faces as a second.
  const mask=s=>{if(!s.length)return null;const m=new Uint8Array(w*h);for(let y=0;y<h;y++)for(let x=0;x<w;x++){let v=0;for(const q of s){const d=Math.hypot((x/w-q.x)/q.rx,(y/h-q.y)/q.ry);v=Math.max(v,d<.8?255:d<1?255*(1-d)/.2:0)}m[y*w+x]=v}return m};
  const focus=mask(s),face=mask(s.filter(q=>q.face));
  const small=await sample(p),set=p.own?null:(B.paint.custom||auto).map(hexRgb),px=data(c);
  if(my!==turn)return;
  const r=await ask({op:'art',w,h,px,small,focus,face,limit:colorsIn(p),colors:set,minArea:(p.min/100)**2,soft:S.soft,reach:S.reach,minPt:S.minPt,tidy:S.tidy,brush:S.brush,smooth:S.even},[px.buffer,small.buffer]);
  if(!r||artKey(p)!==key)return;
  const a=r.art;a.key=key;a.palette=a.colors.map(toHex);a.used=[...new Set(a.ringPot)].sort((x,y)=>x-y);delete a.pots;
  arts.set(p.id,a);progress();panels();show();
}
const toHex=c=>'#'+c.map(v=>v.toString(16).padStart(2,'0')).join('');
function progress(){
  const all=everyone(),left=all.filter(p=>arts.get(p.id)?.key!==artKey(p)).length,ok=doneAll();
  $('bkCard').classList.toggle('working',!ok);
  $('bkBusy').textContent=!paletteDone()?'Choosing paints':all.length>1?`Preparing ${Math.min(all.length,all.length-left+1)} of ${all.length}`:'Preparing painting';
  if(ok&&canSave()&&!$('exNote').classList.contains('run'))$('exNote').textContent='';
  if(ok)for(const f of settled.splice(0))f();
}
const whenReady=()=>doneAll()?Promise.resolve():new Promise(res=>{settled.push(res);refresh(0)});

/* ---------- paint names ---------- */
const NAMES='Black 0b0b0c,Charcoal 33363a,Slate gray 5d6670,Stone gray 8b8d8c,Silver gray b4b6b8,Pale gray d6d8d9,White ffffff,Ivory fff8e7,Cream fdebc8,Linen efe0cc,Sand d9c29c,Khaki b8a77e,Taupe 8a7766,Mushroom a89a8c,Driftwood 9c8468,Espresso 2b1a12,Dark brown 4a2f1e,Chestnut 6e3b22,Walnut 6b4c33,Saddle brown 8a5a33,Caramel b67c45,Tan c69c6d,Bronze 8c6a2f,Ochre c58a2b,Mustard d3a625,Gold e4b33c,Honey efb55a,Butter f8dc8a,Pale yellow fbeeb0,Lemon f8e04a,Peach f8c29c,Apricot f3a76f,Shell pink f6d8cc,Blush ecbcae,Rose beige d3a493,Dusty rose b97d78,Clay a9623f,Terracotta c2613d,Rust 9d3f1c,Burnt orange cc561c,Orange ee7b2b,Tangerine f79443,Coral f0805f,Salmon ee9d88,Tomato red dc4530,Red c4202a,Brick red 8f2f27,Crimson 9c1230,Burgundy 5f1526,Wine 7a2a42,Raspberry b82a5c,Hot pink e2508c,Pink f0a0b8,Pale pink f7d3dc,Mauve a97f94,Plum 5b2a52,Eggplant 341c38,Purple 6b3a93,Violet 8a61b8,Lavender b9a6da,Pale lilac dcd3ec,Indigo 2f2766,Navy 16244a,Midnight 141a2c,Royal blue 2a4fae,Cobalt 2766c4,Blue 3b82cf,Denim 48698f,Steel blue 6f8fae,Sky blue 7db4e4,Light blue a9cdee,Pale blue d2e4f4,Blue gray 9aabba,Deep teal 0f4a50,Teal 1c7f84,Turquoise 35aeb0,Aqua 7fd0cc,Pale aqua c4e9e4,Gray green 7d8d80,Sage a3b18f,Forest green 1f4526,Pine 23382c,Green 3a8544,Leaf green 6aa043,Lime a6c644,Pale green c9dfb4,Mint a9dcbc,Emerald 1a8a62,Olive 6b6a28,Dark olive 41401b,Moss 86893f'.split(',').map(s=>{const i=s.lastIndexOf(' ');return{n:s.slice(0,i),c:ok(hexRgb('#'+s.slice(i+1)))}});
function ok([r,g,b]){
  const f=v=>(v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4,R=f(r),G=f(g),Q=f(b);
  const l=Math.cbrt(.4122214708*R+.5363325363*G+.0514459929*Q),m=Math.cbrt(.2119034982*R+.6806995451*G+.1073969566*Q),s=Math.cbrt(.0883024619*R+.2817188376*G+.6299787005*Q);
  return[.2104542553*l+.793617785*m-.0040720468*s,2.2*(1.9779984951*l-2.428592205*m+.4505937099*s),2.2*(.0259040371*l+.7827717662*m-.808675766*s)];
}
const gap=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
// Everyday names, each used once per set.
const nameCache=new Map();
function names(set){
  const k=set.join();if(nameCache.has(k))return nameCache.get(k);
  const c=set.map(h=>ok(hexRgb(h))),pairs=[],out=[],used=new Set();
  c.forEach((v,i)=>NAMES.forEach((n,j)=>pairs.push([gap(v,n.c),i,j])));
  pairs.sort((a,b)=>a[0]-b[0]);
  for(const [,i,j] of pairs)if(!out[i]&&!used.has(j)){out[i]=NAMES[j].n;used.add(j)}
  if(nameCache.size>60)nameCache.clear();
  nameCache.set(k,out);return out;
}

/* ---------- type ---------- */
const FACE={title:'title',serif:'serif',sans:'sans',bold:'bold',digits:'digits'},fontData={};
let fontsLoading=null;
const loadFonts=()=>fontsLoading??=Promise.all(Object.keys(FACE).map(async k=>{
  const b=await (await fetch(`fonts/${k}.ttf`)).arrayBuffer();fontData[k]=new Uint8Array(b);
  const f=new FontFace('PBN '+k,b.slice(0));await f.load();document.fonts.add(f);
})).catch(e=>{fontsLoading=null;throw e});
const fam=(f,s)=>`${s}px "PBN ${f}",system-ui,sans-serif`,mx=mk(1,1).getContext('2d');
try{mx.fontKerning='none'}catch(e){}
const wide=(s,f,z)=>{mx.font=fam(f,100);return mx.measureText(s).width*z/100};
function wrap(text,f,z,w,max=99){
  const out=[];
  for(const para of String(text).normalize('NFC').replace(/\r/g,'').split('\n')){
    let line='';
    for(let word of para.split(/\s+/).filter(Boolean)){
      while(wide(word,f,z)>w){let n=word.length-1;while(n>1&&wide(word.slice(0,n),f,z)>w)n--;if(line){out.push(line);line=''}out.push(word.slice(0,n));word=word.slice(n)}
      const t=line?line+' '+word:word;if(wide(t,f,z)<=w)line=t;else{out.push(line);line=word}
    }
    out.push(line);
  }
  while(out.length>1&&!out[out.length-1])out.pop();
  if(out.length>max){let l=out[max-1];while(l&&wide(l+'…',f,z)>w)l=l.slice(0,-1);out.length=max;out[max-1]=l.trimEnd()+'…'}
  return out;
}
// Largest size at which the text fits the width in the given number of lines.
function fitText(text,f,big,small,w,lines){let z=big;while(z>small&&(wrap(text,f,z,w).length>lines))z-=1;return{z,lines:wrap(text,f,z,w,lines)}}
const clip1=(s,f,z,w)=>wrap(s,f,z,w,1)[0]||'';
// The embedded fonts cover Latin letters. Anything else, such as emoji, is placed as a sharp picture.
const plain=s=>/^[\x20-\x7e\xa0-\u0148\u014a-\u017e\u01a0\u01a1\u01af\u01b0\u1ea0-\u1ef9\u2013\u2014\u2018-\u201a\u201c-\u201e\u2022\u2026\u2032\u2033\u20ac\u2122\u2212]*$/.test(s);

/* ---------- surfaces ---------- */
const tone=c=>typeof c==='number'?`rgb(${c},${c},${c})`:c;
function screen(ctx){
  const box=(x,y,w,h,r)=>{ctx.beginPath();r?ctx.roundRect(x,y,w,h,r):ctx.rect(x,y,w,h)};
  const paint=o=>{if(o.dash)ctx.setLineDash(o.dash);if(o.fill!=null){ctx.fillStyle=tone(o.fill);ctx.fill()}if(o.stroke!=null){ctx.strokeStyle=tone(o.stroke);ctx.lineWidth=o.lw||.75;ctx.stroke()}ctx.setLineDash([])};
  const grid=(a,b)=>{const s=b.turn?b.w/a.h:b.w/a.w;ctx.save();if(b.turn){ctx.translate(b.x+a.h*s,b.y);ctx.rotate(Math.PI/2)}else ctx.translate(b.x,b.y);ctx.scale(s,s);return s};
  const trail=(c,st,i,p,shut)=>{let a=st[i];p.moveTo(c[2*a],c[2*a+1]);for(a++;a<st[i+1];a++)p.lineTo(c[2*a],c[2*a+1]);if(shut)p.closePath()};
  return{
    rect(x,y,w,h,o){box(x,y,w,h,o.r);paint(o)},
    circle(x,y,r,o){ctx.beginPath();ctx.arc(x,y,r,0,7);paint(o)},
    line(x,y,u,v,o){ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);paint(o)},
    text(s,x,y,f,z,c){ctx.font=fam(f,z);ctx.fillStyle=tone(c);ctx.textBaseline='alphabetic';ctx.textAlign='left';ctx.fillText(s,x,y)},
    image(c,x,y,w,h){ctx.imageSmoothingQuality='high';ctx.drawImage(c,x,y,w,h)},
    clip(x,y,w,h){ctx.save();box(x,y,w,h);ctx.clip()},unclip(){ctx.restore()},
    fills(a,b){
      a.shape??=(()=>{const m=new Map();for(let i=0;i<a.ringPot.length;i++){const k=a.ringPot[i];if(!m.has(k))m.set(k,new Path2D());trail(a.ring,a.ringAt,i,m.get(k),true)}return m})();
      grid(a,b);ctx.lineJoin='round';ctx.lineWidth=.6;
      for(const [k,p] of a.shape){ctx.fillStyle=ctx.strokeStyle=a.palette[k];ctx.fill(p,'evenodd');ctx.stroke(p)}
      ctx.restore();
    },
    lines(a,b,line,num,thin){
      a.edge??=(()=>{const p=new Path2D();for(let i=0;i+1<a.lineAt.length;i++)trail(a.line,a.lineAt,i,p);return p})();
      const s=grid(a,b);ctx.lineJoin=ctx.lineCap='round';ctx.lineWidth=(thin||.75)/s;ctx.strokeStyle=tone(line);ctx.stroke(a.edge);
      ctx.fillStyle=tone(num);ctx.textAlign='center';ctx.textBaseline='alphabetic';
      if(num!=null)for(let i=0;i<a.labels.length;i+=4){const z=a.labels[i+3]*PPI/72;ctx.font=fam('digits',z);ctx.fillText(a.labels[i+2],a.labels[i],a.labels[i+1]+.355*z)}
      ctx.restore();
    }};
}
const f2=v=>+v.toFixed(2);
function paper(doc){
  const out=s=>doc.internal.write(s),Y=y=>PAGE.h-y;
  const ink=(c,op)=>typeof c==='number'?f3(c/255)+(op?' G':' g'):hexRgb(c).map(v=>f3(v/255)).join(' ')+(op?' RG':' rg');
  const f3=v=>+v.toFixed(4);
  const arc=(x,y,w,h,r)=>{ // rounded rectangle as path operators
    const k=r*.5523,X=x+w,B=y+h,p=(...n)=>n.map((v,i)=>f2(i%2?Y(v):v)).join(' ');
    return r?`${p(x+r,y)} m ${p(X-r,y)} l ${p(X-r+k,y,X,y+r-k,X,y+r)} c ${p(X,B-r)} l ${p(X,B-r+k,X-r+k,B,X-r,B)} c ${p(x+r,B)} l ${p(x+r-k,B,x,B-r+k,x,B-r)} c ${p(x,y+r)} l ${p(x,y+r-k,x+r-k,y,x+r,y)} c h`:`${p(x,y)} m ${p(X,y)} l ${p(X,B)} l ${p(x,B)} l h`;
  };
  const paint=(path,o)=>{let s='q ';if(o.fill!=null)s+=ink(o.fill)+' ';if(o.stroke!=null)s+=ink(o.stroke,1)+` ${o.lw||.75} w `;if(o.dash)s+=`[${o.dash.join(' ')}] 0 d `;out(s+path+(o.fill!=null&&o.stroke!=null?' B':o.fill!=null?' f':' S')+' Q')};
  const grid=(a,b)=>{const s=b.turn?b.w/a.h:b.w/a.w;out(b.turn?`q 0 ${-s} ${-s} 0 ${f2(b.x+a.h*s)} ${f2(Y(b.y))} cm`:`q ${s} 0 0 ${-s} ${f2(b.x)} ${f2(Y(b.y))} cm`);return s};
  const trail=(c,st,i)=>{const t=[];for(let a=st[i],n=a;a<st[i+1];a++)t.push(f2(c[2*a])+' '+f2(c[2*a+1])+(a===n?' m':' l'));return t.join('\n')};
  const jpeg=async c=>new Uint8Array(await (await new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error('image')),'image/jpeg',.93))).arrayBuffer());
  return{
    rect(x,y,w,h,o){paint(arc(x,y,w,h,o.r||0),o)},
    circle(x,y,r,o){paint(arc(x-r,y-r,2*r,2*r,r),o)},
    line(x,y,u,v,o){paint(`${f2(x)} ${f2(Y(y))} m ${f2(u)} ${f2(Y(v))} l`,o)},
    text(s,x,y,f,z,c){
      if(!s.trim())return;
      if(!plain(s)){const k=600/72,w=wide(s,f,z)+z,t=mk(Math.ceil(w*k),Math.ceil(z*1.7*k)),g=t.getContext('2d');g.scale(k,k);g.font=fam(f,z);g.fillStyle=tone(c);g.fillText(s,z*.2,z*1.2);doc.addImage(t,'PNG',x-z*.2,y-z*1.2,t.width/k,t.height/k,undefined,'FAST');return}
      doc.setFont('PBN '+f,'normal');doc.setFontSize(z);doc.setTextColor(c);doc.text(s,x,y);
    },
    async image(c,x,y,w,h){doc.addImage(await jpeg(c),'JPEG',x,y,w,h,undefined,'NONE')},
    clip(x,y,w,h){out('q '+arc(x,y,w,h,0)+' W n')},unclip(){out('Q')},
    fills(a,b){
      grid(a,b);out('1 j .6 w');
      const by=new Map();for(let i=0;i<a.ringPot.length;i++){const k=a.ringPot[i];if(!by.has(k))by.set(k,[]);by.get(k).push(trail(a.ring,a.ringAt,i)+' h')}
      for(const [k,p] of by){out(ink(a.palette[k])+' '+ink(a.palette[k],1));out(p.join('\n')+'\nB*')}
      out('Q');
    },
    lines(a,b,line,num,thin){
      const s=grid(a,b);out(`1 J 1 j ${f3((thin||.75)/s)} w `+ink(line,1));
      for(let i=0;i+1<a.lineAt.length;i++)out(trail(a.line,a.lineAt,i));
      out('S Q');
      if(num==null)return;
      doc.setFont('PBN digits','normal');doc.setTextColor(num);
      const k=s/(72/PPI);
      for(let i=0;i<a.labels.length;i+=4){
        const n=String(a.labels[i+2]),z=a.labels[i+3]*k,u=a.labels[i]*s,v=a.labels[i+1]*s,w=wide(n,'digits',z)/2;
        doc.setFontSize(z);
        if(b.turn)doc.text(n,b.x+a.h*s-v-.355*z,b.y+u-w,{angle:-90});else doc.text(n,b.x+u-w,b.y+v+.355*z);
      }
    }};
}

/* ---------- pages ---------- */
const INK=34,SOFT=105,FAINT=150,HAIR=205;
const gray=v=>Math.round(255*(100-v)/100);
const mix=(h,k)=>toHex(hexRgb(h).map(v=>Math.round(v+(255-v)*k)));
const onDark=h=>lum(hexRgb(h))<150;
// Backgrounds for the cover: deep shades of the colors that stand out most in it, a pale tint and white.
function coverColors(){
  const set=B.paint.custom||auto,c=coverArt(),on=(isCollage()?B.paintings:c?[c]:[]).filter(p=>!p.own),area=set.map((h,i)=>on.reduce((n,p)=>n+(arts.get(p.id)?.area[i]||0),0)),all=area.reduce((n,v)=>n+v,0)||1,out=[];
  const rank=set.map((h,i)=>{const [l,u,v]=ok(hexRgb(h));return{h,l,w:Math.hypot(u,v)*Math.sqrt(.02+area[i]/all)}}).filter(o=>o.l>.24&&o.l<.8).sort((a,b)=>b.w-a.w);
  for(const o of rank){const d=deepen(o.h,.4);if(out.length<4&&!out.some(h=>gap(ok(hexRgb(h)),ok(hexRgb(d)))<.12))out.push(d)}
  const deep=out[0]||'#26424a';
  return [...(out.length?out:[deep]),mix(deep,.88),'#ffffff'];
}
const deepen=(h,l)=>{let c=hexRgb(h);while(ok(c)[0]>l)c=c.map(v=>Math.round(v*.95));return toHex(c)};
const coverBg=()=>B.cover.bg||coverColors()[0];
const contain=(r,x,y,w,h)=>{let W=w,H=w/r;if(H>h){H=h;W=h*r}return{x:x+(w-W)/2,y:y+(h-H)/2,w:W,h:H}};
async function picture(g,p,b,style,hi){ // photo, painted, or half outline and half painted
  const a=arts.get(p.id);
  if(style==='photo'||!a)return g.image(await cropped(p,Math.round(Math.max(b.w,b.h)/72*hi)),b.x,b.y,b.w,b.h);
  const upright={...b,turn:false};
  g.fills(a,upright);
  if(style==='half'){const m=b.w/2;g.clip(b.x-2,b.y-2,m+2,b.h+4);g.rect(b.x-2,b.y-2,m+2,b.h+4,{fill:255});g.lines(a,upright,gray(48),gray(62));g.unclip();g.line(b.x+m,b.y,b.x+m,b.y+b.h,{stroke:255,lw:2.5})}
}
/* Collage: the paintings in book order, in rows or columns that fill the box with little cropping. */
function strips(R,W,H,gap){ // R: width over height of each picture. Returns the best split into rows for a W by H box.
  const n=R.length;let best=null;
  for(let k=1;k<=n;k++){
    const goal=R.reduce((a,b)=>a+b)/k,cost=[[0]],cut=[[]]; // rows of nearly equal length, keeping the order
    for(let r=1;r<=k;r++){cost[r]=[];cut[r]=[];for(let e=r;e<=n-(k-r);e++){let sum=0;cost[r][e]=Infinity;for(let b=e-1;b>=r-1;b--){sum+=R[b];const v=(cost[r-1][b]??Infinity)+(sum-goal)**2;if(v<cost[r][e]){cost[r][e]=v;cut[r][e]=b}}}}
    const rows=[];for(let r=k,e=n;r>0;r--){const b=cut[r][e];rows.unshift([b,e]);e=b}
    const tall=rows.map(([b,e])=>(W-gap*(e-b-1))/R.slice(b,e).reduce((a,v)=>a+v,0)),want=(H-gap*(k-1))/tall.reduce((a,v)=>a+v,0);
    // Stretching a row crops its pictures, so allow a little. If the box still isn't full, the collage is smaller.
    const st=clamp(want,.72,1.35),fill=Math.min(want/st,st/want),score=Math.abs(Math.log(st))+1.8*(1-fill)+.2*(Math.max(...tall)/Math.min(...tall)-1);
    if(!best||score<best.score)best={score,rows,tall,st,q:Math.min(1,want/st)};
  }
  const {rows,tall,st,q}=best,w=W*q,out=[];let y=0;
  rows.forEach(([b,e],r)=>{const h=tall[r]*st*q,sum=R.slice(b,e).reduce((a,v)=>a+v,0),room=w-gap*(e-b-1);let x=0;for(let i=b;i<e;i++){const v=room*R[i]/sum;out.push([x,y,v,h]);x+=v+gap}y+=h+gap});
  return{score:best.score,w,h:y-gap,out};
}
function tiles(list,box,gap){
  const R=list.map(p=>{const f=frame(p);return clamp(f.W/f.H,.62,1.9)}),rows=strips(R,box.w,box.h,gap),cols=strips(R.map(r=>1/r),box.h,box.w,gap),turned=cols.score<rows.score,o=turned?cols:rows;
  const w=turned?o.h:o.w,h=turned?o.w:o.h,X=box.x+(box.w-w)/2,Y=box.y+(box.h-h)/2;
  return{b:{x:X,y:Y,w,h},cells:o.out.map((c,i)=>{const [x,y,v,u]=turned?[c[1],c[0],c[3],c[2]]:c;return{p:list[i],x:X+x,y:Y+y,w:v,h:u}})};
}
const small=new Map(); // screen-size photos for the collage
async function smallPhoto(p){const k=frameKey(p);if(small.get(p.id)?.k!==k){if(small.size>40)small.clear();small.set(p.id,{k,c:await cropped(p,480)})}return small.get(p.id).c}
async function collage(g,{b,cells},style,hi){
  const mid=b.x+b.w/2,each=B.cover.split==='each'; // one split across the collage, or one in every picture
  for(const {p,x,y,w,h} of cells){
    const f=frame(p),r=f.W/f.H,W=Math.max(w,h*r),H=W/r,s=spotsIn(p).filter(o=>o.x>0&&o.x<1&&o.y>0&&o.y<1),at=k=>s.reduce((n,o)=>n+o[k],0)/s.length;
    // Cover the cell and keep faces in view.
    const pic={x:x+clamp(w/2-(s.length?at('x'):.5)*W,w-W,0),y:y+clamp(h/2-(s.length?at('y'):.5)*H,h-H,0),w:W,h:H,turn:false},a=arts.get(p.id);
    g.clip(x,y,w,h);
    if(style==='photo'){const px=Math.round(Math.max(W,H)/72*hi);await g.image(px<=480?await smallPhoto(p):await cropped(p,px),pic.x,pic.y,W,H)}
    else if(!a)g.rect(x,y,w,h,{fill:236});
    else{
      let left=style==='half'?clamp((each?x+w/2:mid)-x,0,w):0;const k=W/72/Math.max(f.W,f.H*r);
      if(left<.18*w)left=0;else if(left>.82*w)left=w; // no thin slivers where the split falls near an edge
      if(left<w){g.clip(x+left,y,w-left,h);g.fills(a,pic);g.unclip()}
      if(left>0){g.clip(x,y,left,h);g.lines(a,pic,gray(58),k*9>=2.6?gray(64):null,Math.max(.32,.62*Math.sqrt(k)));g.rect(x+.25,y+.25,w-.5,h-.5,{stroke:gray(34),lw:.5});g.unclip()}
      if(left>0&&left<w)g.line(x+left,y,x+left,y+h,{stroke:255,lw:each?1.6:2.5});
    }
    g.unclip();
  }
}
async function drawCover(g,hi){
  const bg=coverBg(),dark=onDark(bg),ink=dark?'#ffffff':'#222222',soft=dark?mix(bg,.78):'#5c5c5c',{x,y,w,h}=AREA,p=coverArt();
  if(bg!=='#ffffff')g.rect(x,y,w,h,{fill:bg});
  const title=B.cover.title.trim()||'Paint by numbers',sub=B.cover.sub.trim(),f=frame(p),r=f.W/f.H,set=(B.paint.custom||auto);
  const step=Math.max(1,set.length/10),dots=set.length?Array.from({length:Math.min(10,set.length)},(_,i)=>set[Math.floor(i*step)]):[];
  const row=(cx,cy)=>dots.forEach((c,i)=>g.circle(cx+i*17,cy,5.5,{fill:c,stroke:'#ffffff',lw:1.2}));
  const mat=b=>g.rect(b.x-7,b.y-7,b.w+14,b.h+14,{fill:'#ffffff',...(bg==='#ffffff'?{stroke:'#d9d9d9',lw:.75}:{})});
  const all=isCollage();
  if(all||r>=1.12){
    const t=fitText(title,'title',38,20,620,1),s=sub?fitText(sub,'serif',16,11,600,1):null,foot=s?116:98;
    const set=all&&tiles(B.paintings,{x:x+44,y:y+30,w:w-88,h:h-30-foot-8},4.5),b=all?set.b:contain(r,x+60,y+32,w-120,h-32-foot-8);
    mat(b);await(all?collage(g,set,B.cover.style,hi):picture(g,p,b,B.cover.style,hi));
    let ty=y+h-foot+36;
    g.text(t.lines[0],x+(w-wide(t.lines[0],'title',t.z))/2,ty,'title',t.z,ink);
    if(s)g.text(s.lines[0],x+(w-wide(s.lines[0],'serif',s.z))/2,ty+=24,'serif',s.z,soft);
    row(x+w/2-(dots.length-1)*8.5,ty+23);
  }else{
    const b=contain(r,x+w-30-370,y+30,370,h-60);b.x=x+w-34-b.w;
    mat(b);await picture(g,p,b,B.cover.style,hi);
    const room=b.x-x-34-40,t=fitText(title,'title',40,20,room,4),s=sub?fitText(sub,'serif',16,11,room,4):null;
    const tall=t.lines.length*t.z*1.08+(s?14+s.lines.length*s.z*1.4:0)+34;let ty=y+(h-tall)/2+t.z*.8;
    for(const l of t.lines){g.text(l,x+38,ty,'title',t.z,ink);ty+=t.z*1.08}
    if(s){ty+=6;for(const l of s.lines){g.text(l,x+38,ty,'serif',s.z,soft);ty+=s.z*1.4}}
    row(x+44,ty+12);
  }
}
async function drawMessage(g){
  const w=470,cx=PAGE.w/2,m=B.msg,to=m.to.trim(),from=m.from.trim();
  let z=17,body,tall;
  for(;;z-=.5){body=m.text.trim()?wrap(m.text.trim(),'serif',z,w):[];tall=(to?46:0)+body.length*z*1.6+(from?40:0);if(tall<AREA.h-70||z<=9)break}
  let y=AREA.y+(AREA.h-tall)/2+18;const x=cx-w/2;
  if(to){const t=fitText(to,'title',28,16,w,1);g.text(t.lines[0],x,y,'title',t.z,INK);y+=46}
  for(const l of body){if(l)g.text(l,x,y,'serif',z,60);y+=z*1.6}
  if(from){const t=fitText(from,'serif',17,10,w,1);g.text(t.lines[0],x,y+16,'serif',t.z,INK)}
}
const STEPS=[
  ['Match the numbers','Every area has a number. Paint it with the paint of the same number. The color reference sheet shows the finished picture.'],
  ['Test the color first','Dab each paint in its test circle on the paint list. Printed colors are a guide, so go with what looks right to you.'],
  ['Use two thin coats','Thin coats hide the gray lines and numbers better than one thick coat, and they keep the paper flat. Let the first coat dry.'],
  ['Work from the top down','Start at the top and move down so your hand stays off wet paint. Do the large areas first, then the small ones.'],
  ['Paint just over the lines','Let each color cover the gray line, so no white shows between neighbors.'],
  ['Go easy on water','The paper is thick but it is still paper. Blot the brush after rinsing, and let a page dry fully before you turn it.']];
async function drawGuide(g){
  const {x,y,w}=AREA;
  g.text('How to paint this book',x,y+30,'title',30,INK);
  g.text('Take your time. There is no wrong place to start.',x,y+52,'serif',13,SOFT);
  const cw=(w-44)/2;
  STEPS.forEach(([t,d],i)=>{
    const cx=x+(i%2)*(cw+44),cy=y+92+(i>>1)*104;
    g.circle(cx+13,cy+9,12.5,{stroke:FAINT,lw:1});const n=String(i+1);g.text(n,cx+13-wide(n,'bold',12)/2,cy+13.4,'bold',12,INK);
    g.text(t,cx+38,cy+13,'bold',13,INK);
    wrap(d,'sans',10.5,cw-38,4).forEach((l,k)=>g.text(l,cx+38,cy+31+k*15,'sans',10.5,70));
  });
  const by=y+414;g.line(x,by,x+w,by,{stroke:HAIR,lw:.75});
  g.text('Have ready',x,by+26,'bold',13,INK);
  ['Small round brushes, sizes 1 and 3','A 1/4-inch flat brush for large areas','A cup of water and a paper towel','Scrap card to slide under the page'].forEach((s,i)=>{const cx=x+(i%2)*(cw+44),cy=by+50+(i>>1)*22;g.rect(cx+.5,cy-8.5,9,9,{stroke:FAINT,lw:.9,r:2});g.text(s,cx+18,cy,'sans',10.5,70)});
}
// Paint needed for each pot across the paintings that share the set.
function usage(set,list){
  const u=set.map(()=>({ml:0,on:[]}));
  for(const p of list){const a=arts.get(p.id);if(a)a.used.forEach(k=>{if(u[k]){u[k].ml+=a.area[k]*ML_PER_IN2;u[k].on.push(B.paintings.indexOf(p)+1)}})}
  return u;
}
const ml=v=>v?`about ${Math.max(1,Math.ceil(v))} ml`:'not used';
function spans(n){const o=[];for(let i=0;i<n.length;i++){let j=i;while(n[j+1]===n[j]+1)j++;o.push(j>i+1?n[i]+'–'+n[j]:j>i?n[i]+', '+n[j]:n[i]);i=j}return o.join(', ')}
async function drawPaints(g){
  const {x,y,w}=AREA,list=sharers(),set=B.paint.custom||auto,u=usage(set,list),nm=names(set),need=u.filter(v=>v.on.length).length,all=list.length===B.paintings.length;
  g.text('Your paints',x,y+30,'title',30,INK);
  g.text(`${plural(need,'numbered paint')} ${need===1?'covers':'cover'} ${list.length===1?'the painting':all?`all ${list.length} paintings`:`${list.length} paintings`}. Label one pot for each number.`,x,y+52,'serif',13,SOFT);
  const cw=w/4,rows=Math.ceil(set.length/4),rh=Math.min(58,348/rows);
  set.forEach((c,i)=>{
    const cx=x+(i%4)*cw,cy=y+76+(i>>2)*rh,on=u[i].on.length,s=Math.min(42,rh-12),n=String(i+1);
    g.rect(cx,cy,s,s,{fill:c,stroke:HAIR,lw:.6,r:8});
    g.text(n,cx+s+9,cy+13,'bold',14,INK);
    g.text(clip1(nm[i],'sans',9.5,cw-s-9-wide(n,'bold',14)-42),cx+s+14+wide(n,'bold',14),cy+12.6,'sans',9.5,INK);
    g.text(ml(u[i].ml),cx+s+9,cy+25,'sans',8,SOFT);
    if(on)g.text(clip1((u[i].on.length>1?'Paintings ':'Painting ')+spans(u[i].on),'sans',8,cw-s-46),cx+s+9,cy+36,'sans',8,SOFT);
    g.circle(cx+cw-22,cy+s/2,12,{stroke:FAINT,lw:.7,dash:[2,2]});
  });
  const by=y+438;g.line(x,by,x+w,by,{stroke:HAIR,lw:.75});
  const cols=[['Test circles','Paint a dab of each color in its dotted circle and compare it with the printed square before you begin.'],['How much paint','Amounts are estimates for two thin coats. Many paint-by-numbers pots hold 3 ml. A 2 oz craft bottle holds 59 ml.'],['Also useful','Round brushes 1 and 3, a 1/4-inch flat brush, water cup, paper towels, and labels for the pots.']],c3=(w-48)/3;
  cols.forEach(([t,d],i)=>{const cx=x+i*(c3+24);g.text(t,cx,by+24,'bold',11.5,INK);wrap(d,'sans',9.5,c3,4).forEach((l,k)=>g.text(l,cx,by+40+k*13.5,'sans',9.5,70))});
}
// Paintings with a set of their own: pots are tagged with the painting number, such as 3-1.
async function drawOwn(g,list){
  const {x,y,w}=AREA;
  g.text('Paints for single paintings',x,y+30,'title',30,INK);
  g.text('These paintings have their own numbers. Label the pots with the tag, painting number first, so the sets stay apart.',x,y+52,'serif',12.5,SOFT);
  list.forEach((p,j)=>{
    const set=paintsOf(p),u=usage(set,[p]),nm=names(set),n=B.paintings.indexOf(p)+1,top=y+82+j*146,cw=w/8;
    g.text(clip1(p.title.trim()?`Painting ${n} · ${p.title.trim()}`:'Painting '+n,'bold',12.5,w),x,top+4,'bold',12.5,INK);
    set.forEach((c,i)=>{const cx=x+(i%8)*cw,cy=top+16+(i>>3)*38,t=n+'-'+(i+1);
      g.rect(cx,cy,26,26,{fill:c,stroke:HAIR,lw:.6,r:6});g.text(t,cx+32,cy+10,'bold',10,INK);g.text(clip1(nm[i],'sans',7.5,cw-36),cx+32,cy+19,'sans',7.5,SOFT);g.text(ml(u[i].ml),cx+32,cy+28,'sans',7.5,SOFT)});
  });
}
async function drawRef(g,p,hi){
  const {x,y,w,h}=AREA,n=B.paintings.indexOf(p)+1,a=arts.get(p.id),f=frame(p),set=paintsOf(p),title=p.title.trim(),when=[p.date.trim(),p.place.trim()].filter(Boolean).join(' · '),note=p.note.trim(),roomy=f.W/f.H>1.2&&(!a||a.used.length<=15),lw=roomy?582:512; // wide pictures get more room, with paints in one column
  const big=title||'Painting '+n,t=fitText(big,'title',26,15,w-(when?230:0),1);
  g.text(t.lines[0],x,y+24,'title',t.z,INK);
  const right=fitText([title?'Painting '+n:'',when].filter(Boolean).join(' · '),'sans',10,7.5,224,1),rt=right.lines[0];if(rt)g.text(rt,x+w-wide(rt,'sans',right.z),y+22,'sans',right.z,SOFT);
  const nt=note?fitText(note,'serif',12.5,9.5,lw,4):null,nh=nt?nt.lines.length*nt.z*1.45+16:0,top=y+42,b=contain(f.W/f.H,x,top,lw,h-42-nh);
  b.x=x;b.y=top;
  if(a){g.clip(b.x,b.y,b.w,b.h);g.fills(a,b);g.unclip()}else await picture(g,p,b,'photo',hi);
  edge(g,b,HAIR,.6);
  if(nt)nt.lines.forEach((l,k)=>g.text(l,x,b.y+b.h+22+k*nt.z*1.45,'serif',nt.z,60));
  const rx=x+lw+22,rw=w-lw-22,ph=contain(f.W/f.H,rx,top,rw,150);ph.x=rx;ph.y=top;
  await g.image(await cropped(p,Math.round(Math.max(ph.w,ph.h)/72*hi)),ph.x,ph.y,ph.w,ph.h);
  let py=ph.y+ph.h+24;
  g.text(p.own?'Its own paints':roomy?'Paints used':'Paints for this painting',rx,py,'bold',10.5,INK);py+=14;
  if(!a)return;
  const nm=names(set),use=a.used,half=Math.ceil(use.length/2),two=!roomy&&use.length>9,rh=Math.min(30,(y+h-py)/(two?half:use.length)),s=Math.min(20,rh-4),z=two?7.6:8.5;
  use.forEach((k,i)=>{const col=two&&i>=half?1:0,cx=rx+col*(rw/2+3),cy=py+(two&&col?i-half:i)*rh,num=p.own?n+'-'+(k+1):String(k+1);
    g.rect(cx,cy,s,s,{fill:set[k],stroke:HAIR,lw:.5,r:4});g.text(num,cx+s+6,cy+s/2+3.6,'bold',10,INK);
    const nx=cx+s+6+Math.max(15,wide(num,'bold',10)+4);g.text(clip1(nm[k],'sans',z,(two?rw/2+3:rw)-(nx-cx)-3),nx,cy+s/2+3,'sans',z,SOFT)});
}
async function drawArt(g,p,hi){
  const a=arts.get(p.id),b=placed(p);
  if(a){g.clip(b.x,b.y,b.w,b.h);g.lines(a,b,gray(B.line),gray(B.num));g.unclip()}
  edge(g,b,gray(B.line),.75);
}
// Frame drawn just inside the picture, so its line never crosses the margin.
function edge(g,b,stroke,lw){g.rect(b.x+lw/2,b.y+lw/2,b.w-lw,b.h-lw,{stroke,lw})}
// The book in order. color marks pages that need a color printer.
function pages(){
  const out=[],P=B.paintings,I=B.pages,add=(id,name,color,draw,sig,p)=>out.push({id,name,color,draw,sig:()=>JSON.stringify(sig()),p});
  if(!P.length)return out;
  const key=p=>[arts.get(p.id)?.key,p.title,p.date,p.place,p.note,p.turn,P.indexOf(p)],text=(...s)=>s.some(t=>!plain(t.replace(/\s/g,' ').normalize('NFC')));
  const ref=p=>add('ref:'+p.id,named(p)+' reference',true,(g,hi)=>drawRef(g,p,hi),()=>[key(p),p.own,frameKey(p)],p);
  if(I.cover)add('cover','Cover',true,drawCover,()=>[B.cover,coverBg(),(isCollage()?B.paintings:[coverArt()]).map(p=>[key(p),frameKey(p)]),B.paint.custom||auto]);
  if(I.message&&(B.msg.to+B.msg.text+B.msg.from).trim())add('msg','Message',text(B.msg.to,B.msg.text,B.msg.from),drawMessage,()=>[B.msg]);
  if(I.guide)add('guide','How to paint',false,drawGuide,()=>[]);
  if(I.paints)out.push(...paintPages());
  if(I.refs&&B.place==='front')P.forEach(ref);
  for(const p of P){
    if(I.refs&&B.place==='each')ref(p);
    add('art:'+p.id,named(p),false,(g,hi)=>drawArt(g,p,hi),()=>[key(p),B.line,B.num,frameKey(p)],p);
  }
  return out;
}
function paintPages(){
  const out=[],own=B.paintings.filter(p=>p.own),sig=()=>JSON.stringify([B.paint.custom||auto,B.paintings.map(p=>[p.id,p.own,p.own&&p.title,arts.get(p.id)?.key])]);
  if(sharers().length)out.push({id:'paints',name:'Paint list',color:true,draw:drawPaints,sig});
  for(let i=0;i<own.length;i+=3)out.push({id:'own'+i,name:'Paints for single paintings',color:true,draw:g=>drawOwn(g,own.slice(i,i+3)),sig});
  return out;
}

/* ---------- screen preview ---------- */
const HEAD=22,FOOT=16,SIDE=18; // room around the page, with the spiral on top
async function render(page,scale,o={}){
  const top=o.coil?HEAD:0,side=o.coil?SIDE:0,c=mk(Math.round((PAGE.w+2*side)*scale),Math.round((PAGE.h+top+(o.coil?FOOT:0))*scale)),x=c.getContext('2d');
  x.scale(scale,scale);x.translate(side,top);
  if(o.coil){x.shadowColor='rgba(0,0,0,.2)';x.shadowBlur=9*scale;x.shadowOffsetY=3*scale}
  x.fillStyle='#fff';x.fillRect(0,0,PAGE.w,PAGE.h);x.shadowColor='transparent';
  try{x.fontKerning='none'}catch(e){}
  await page.draw(screen(x),o.hi||110);
  if(o.guides){x.save();x.setLineDash([6,5]);x.lineWidth=1.2;x.strokeStyle='#1e88e5';x.strokeRect(AREA.x,AREA.y,AREA.w,AREA.h);x.fillStyle='rgba(30,136,229,.1)';x.fillRect(0,0,PAGE.w,EDGE.top);x.fillStyle='#1565c0';x.font=fam('sans',11);x.textAlign='right';x.fillText('Binding margin 0.75 in',PAGE.w-40,44);x.restore()}
  if(o.coil)spiral(x);
  return c;
}
function spiral(x){
  const c={Black:['#1c1c1e','#55555a'],White:['#e9e9ec','#ffffff'],Clear:['rgba(170,190,205,.55)','rgba(255,255,255,.75)']}[B.print.coil];
  for(let i=0;i<43;i++){
    const cx=18+i*18;
    x.fillStyle='#cfcfd4';x.beginPath();x.arc(cx,15,3.4,0,7);x.fill();
    x.lineCap='round';x.lineWidth=3.6;x.strokeStyle=c[0];x.beginPath();x.moveTo(cx,15);x.bezierCurveTo(cx-3,-4,cx+1,-HEAD+3,cx+5,-HEAD+4);x.bezierCurveTo(cx+10,-HEAD+5,cx+10,-6,cx+9,-1);x.stroke();
    x.lineWidth=1;x.strokeStyle=c[1];x.beginPath();x.moveTo(cx-.6,10);x.bezierCurveTo(cx-3.4,-4,cx,-HEAD+4,cx+4,-HEAD+4);x.stroke();
  }
}
// While editing, the same page shows the filled painting or the photo being framed.
function editPage(){
  const p=edit;
  if(view==='outline')return{draw:(g,hi)=>drawArt(g,p,hi)};
  if(view==='filled')return{draw:async g=>{const a=arts.get(p.id),b=placed(p);if(a)g.fills(a,b);edge(g,b,gray(B.line),.75)}};
  return{draw:async()=>{}};
}
async function drawPhoto(x,p,px){ // px: page units in one screen pixel
  const b=placed(p),f=frame(p),c=await photoOf(p);
  x.save();x.beginPath();x.rect(b.x,b.y,b.w,b.h);x.clip();
  if(b.turn){x.translate(b.x+b.w,b.y);x.rotate(Math.PI/2)}else x.translate(b.x,b.y);
  const w=b.turn?b.h:b.w,h=b.turn?b.w:b.h;
  x.imageSmoothingQuality='high';x.drawImage(c,f.x*c.width,f.y*c.height,f.w*c.width,f.h*c.height,0,0,w,h);
  spotsIn(p).forEach((s,i)=>{x.beginPath();x.ellipse(s.x*w,s.y*h,s.rx*w,s.ry*h,0,0,7);x.lineWidth=px*(i===spotSel?5.5:4.5);x.strokeStyle='rgba(0,0,0,.4)';x.stroke();x.lineWidth=px*(i===spotSel?3:2.2);x.strokeStyle=i===spotSel?'#ff5c86':'#fff';x.stroke()});
  x.restore();
}
let showN=0,showQ=0;
function show(){if(!showQ)showQ=requestAnimationFrame(()=>{showQ=0;draw()})}
async function draw(){
  if(document.body.dataset.mode!=='book'||!B.paintings.length||!ready)return;
  const list=pages();at=clamp(at,0,Math.max(0,list.length-1));
  const my=++showN,sc=$('bkScroll'),W=sc.clientWidth;if(!W)return;
  const mh=innerWidth>=900?Math.max(300,innerHeight-(edit?210:310)):Math.max(200,innerHeight*.4),full=PAGE.h+HEAD+FOOT,across=PAGE.w+2*SIDE,fit=Math.min(W/across,mh/full),s=fit*zoom;
  const cw=across*s,ch=full*s;let pr=Math.min(devicePixelRatio||1,3);if(cw*ch*pr*pr>14e6)pr=Math.sqrt(14e6/(cw*ch));
  const page=edit?editPage():list[at];
  if(page){
    const c=await render(page,s*pr,{coil:true,guides,hi:Math.min(300,s*pr*72*1.1)});
    if(edit&&view==='photo'){const x=c.getContext('2d');await drawPhoto(x,edit,1/s)}
    if(my!==showN)return;
    const cv=$('bkCv');cv.width=c.width;cv.height=c.height;cv.getContext('2d').drawImage(c,0,0);
    $('bkStage').style.width=cw+'px';$('bkStage').style.height=ch+'px';sc.style.height=Math.round(full*fit)+'px';
    $('bkCard').classList.toggle('framing',!!edit&&view==='photo');
  }
  $('bkZout').disabled=zoom<=1;$('bkZin').disabled=zoom>=4;
  nav(list);
}
function nav(list){
  $('bkNav').hidden=$('bkStrip').hidden=!!edit;$('bkView').hidden=!edit;
  if(edit)return;
  $('bkPage').textContent=list.length?`Page ${at+1} of ${list.length}`:'No pages';$('bkName').textContent=list[at]?.name||'';
  $('bkPrev').disabled=at<=0;$('bkNext').disabled=at>=list.length-1;
  thumbs($('bkStrip'),list);if(!$('pgScrim').hidden)thumbs($('pgGrid'),list);
}
// Page thumbnails, redrawn one at a time only when their page changed.
const thumbSig=new WeakMap();let thumbRun=0;
async function thumbs(box,list){
  while(box.children.length>list.length)box.lastChild.remove();
  while(box.children.length<list.length){const b=document.createElement('button');b.innerHTML='<canvas width="1" height="1"></canvas><span></span>';b.onclick=()=>{at=[...box.children].indexOf(b);zoom=1;closeAll();show()};box.append(b)}
  list.forEach((p,i)=>{const b=box.children[i];b.classList.toggle('on',i===at);b.setAttribute('aria-label',`Page ${i+1}, ${p.name}`);b.setAttribute('aria-current',i===at);b.lastChild.textContent=i+1});
  if(box.id==='bkStrip'){const b=box.children[at];if(b&&box.clientWidth){const l=b.offsetLeft-box.offsetLeft;if(l<box.scrollLeft||l+b.offsetWidth>box.scrollLeft+box.clientWidth)box.scrollLeft=l-box.clientWidth/2+b.offsetWidth/2}else if(!box.clientWidth)return}
  const my=++thumbRun;
  for(let i=0;i<list.length;i++){
    const b=box.children[i],sig=list[i].id+list[i].sig();if(!b||thumbSig.get(b)===sig)continue;
    await new Promise(r=>setTimeout(r,8));if(my!==thumbRun||edit)return;
    try{const c=await render(list[i],.32,{hi:40});if(my!==thumbRun)return;const t=b.firstChild;t.width=c.width;t.height=c.height;t.getContext('2d').drawImage(c,0,0);thumbSig.set(b,sig)}catch(e){}
  }
}
const go=n=>{const m=clamp(at+n,0,pages().length-1);if(m!==at){at=m;zoom=1;show()}};
const jump=id=>{const i=pages().findIndex(p=>p.id===id);if(i>=0)at=i;show()};

/* ---------- controls ---------- */
const change=()=>{persist();refresh();panels();show()};
const range=(id,v,label)=>{const e=$(id);e.value=v;$(id+'V').textContent=label;fillRange(e)};
const quiet=(id,v)=>{const e=$(id);if(document.activeElement!==e||e.value===''&&v==='')e.value=v};
function panels(){
  const n=B.paintings.length,has=n>0,list=pages(),set=B.paint.custom||auto;
  $('bkEmpty').hidden=has||!ready;$('bkCol').hidden=$('bkSide').hidden=!has;
  if(!has){$('bkUse0').hidden=!PBN.photo();return}
  $('bkHome').hidden=!!edit;$('bkEdit').hidden=!edit;
  $('bkN').textContent=n;$('bkP').textContent=list.length;
  const own=B.paintings.filter(p=>p.own),count=(sharers().length?set.length:0)+own.reduce((t,p)=>t+paintsOf(p).length,0);
  $('bkC').textContent=count||'–';
  mark($('bkTabs'),tab);for(const s of document.querySelectorAll('[data-bk]'))s.hidden=s.dataset.bk!==tab;
  if(edit)return editor();
  if(tab==='paintings')listing();
  if(tab==='cover')coverPane();
  if(tab==='paints')paintPane(set,own);
  if(tab==='print')printPane(list);
}
function listing(){
  const box=$('bkList');if(box.dataset.drag)return;
  box.innerHTML=B.paintings.map((p,i)=>{const a=arts.get(p.id);return `<li data-id="${p.id}"><button class="grip" aria-label="Move ${esc(named(p))}. Use the up and down arrow keys."><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M5 9h14M5 15h14"/></svg></button><button class="pOpen"><img src="${p.thumb}" alt=""><span><b>${esc(named(p))}</b><small>${p.title.trim()?`Painting ${i+1} · `:''}${a?`${plural(a.used.length,'color')}, ${plural(a.regions,'area')}`:'Preparing'}</small></span><svg class="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button></li>`}).join('');
  $('bkAdd').disabled=B.paintings.length>=MAX;
}
function coverPane(){
  quiet('cvTitle',B.cover.title);quiet('cvSub',B.cover.sub);quiet('msTo',B.msg.to);quiet('msText',B.msg.text);quiet('msFrom',B.msg.from);
  mark($('cvStyle'),B.cover.style);mark($('cvSplit'),B.cover.split);$('cvSplitRow').hidden=!isCollage()||B.cover.style!=='half';
  const all=isCollage(),c=all?null:coverArt(),own=B.cover.own;
  $('cvPicks').innerHTML=(B.paintings.length>1?`<button data-id="all" class="all${all?' on':''}" aria-pressed="${all}" aria-label="Collage of all paintings">${B.paintings.slice(0,4).map(p=>`<img src="${p.thumb}" alt="">`).join('')}<span>All</span></button>`:'')+[...B.paintings.map(p=>[p.id,p]),...(own?[['own',own]]:[])].map(([id,p])=>`<button data-id="${id}" class="${p===c?'on':''}" aria-pressed="${p===c}" aria-label="${esc(id==='own'?'Your cover photo':named(p))}"><img src="${p.thumb}" alt=""></button>`).join('')+'<button data-id="new" class="new" aria-label="Upload a cover photo"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg></button>';
  const bg=coverBg(),opts=coverColors();if(!opts.includes(bg))opts.unshift(bg);
  $('cvBg').innerHTML=opts.map(h=>`<button data-c="${h}" class="${h===bg?'on':''}" style="background:${h}" aria-pressed="${h===bg}" aria-label="Background ${h==='#ffffff'?'white':names([h])[0].toLowerCase()}"></button>`).join('');
}
function paintPane(set,own){
  const n=B.paintings.length,all=own.length===n;
  mark($('ptMode'),own.length===0?'shared':all?'own':'');
  $('ptNote').textContent=own.length===0?(n>1?`The same numbered paints work for all ${n} paintings.`:'New photos will use the same numbered paints.'):all?'Each painting gets its own colors and its own pots. This needs more paint, but each picture matches its photo more closely.':`${plural(own.length,'painting')} ${own.length===1?'uses':'use'} a separate set. The rest share one.`;
  $('ptAuto').hidden=$('ptMine').hidden=all;
  range('ptCount',B.paint.custom?B.paint.custom.length:paintCount(),B.paint.custom?`${B.paint.custom.length} of yours`:paintCount());$('ptCount').disabled=!!B.paint.custom;
  quiet('ptHex',B.paint.custom?B.paint.custom.join(', '):'');$('ptAutoBtn').disabled=!B.paint.custom;
  $('ptMsg').textContent=B.paint.custom?`Using your ${B.paint.custom.length} paints in pot order. Each painting can use all of them, and takes the closest match for each part of the photo.`:'Colors are picked from your photos. Paste 2 to 24 codes to use your own set instead.';
  const cell=(h,tag,name,v)=>`<div class="ptCell"><i style="background:${h};color:${lum(hexRgb(h))>150?'#111':'#fff'}">${tag}</i><span>${esc(name)}<small>${v}</small></span></div>`;
  let html='';
  if(!all){const u=usage(set,sharers()),nm=names(set);html+=set.map((h,i)=>cell(h,i+1,nm[i],ml(u[i].ml))).join('')}
  for(const p of own){const s=paintsOf(p),u=usage(s,[p]),nm=names(s),k=B.paintings.indexOf(p)+1;html+=`<h4>${esc(named(p))}</h4>`+s.map((h,i)=>cell(h,k+'-'+(i+1),nm[i],ml(u[i].ml))).join('')}
  $('ptGrid').innerHTML=html;
}
const INC={inCover:'cover',inMessage:'message',inGuide:'guide',inPaints:'paints',inRefs:'refs'};
const thick=n=>n*SHEET_IN+(B.print.back?.03:0)+(B.print.front?.01:0);
const COILS=[.25,.3125,.375,.4375,.5,.5625,.625,.75,.875,1,1.125,1.25,1.5,1.75,2],FR={.25:'1/4',.3125:'5/16',.375:'3/8',.4375:'7/16',.5:'1/2',.5625:'9/16',.625:'5/8',.75:'3/4',.875:'7/8',1:'1',1.125:'1 1/8',1.25:'1 1/4',1.5:'1 1/2',1.75:'1 3/4',2:'2'};
const coilFor=n=>FR[COILS.find(c=>c>=thick(n)+.12)||2];
function printPane(list){
  for(const k in INC)$(k).checked=B.pages[INC[k]];
  $('refRow').hidden=!B.pages.refs;mark($('refPlace'),B.place);
  range('bkLine',B.line,B.line);range('bkNum',B.num,B.num);
  $('cpN').textContent=B.print.copies;$('cpLess').disabled=B.print.copies<=1;$('cpMore').disabled=B.print.copies>=50;
  mark($('coil'),B.print.coil);$('inFront').checked=B.print.front;$('inBack').checked=B.print.back;$('guides').checked=guides;
  const c=list.filter(p=>p.color).length;
  $('prNote').textContent=`${plural(c,'color page')} and ${plural(list.length-c,'black and white page')}, printed on one side. About ${thick(list.length).toFixed(2)} in thick on 100 lb cover, so a ${coilFor(list.length)}-inch spiral should fit.`;
}
/* editing one painting */
function editor(){
  const p=edit,a=arts.get(p.id),f=frame(p),most=mostColors(p),many=colorsIn(p);
  $('edT').textContent='Painting '+(B.paintings.indexOf(p)+1);
  mark($('edTabs'),edTab);for(const s of document.querySelectorAll('[data-ed]'))s.hidden=s.dataset.ed!==edTab;mark($('bkView'),view);
  $('edColors').max=most;range('edColors',many,p.colors?many:'Auto, '+many);$('edAuto').hidden=!p.colors;mark($('edDetail'),p.detail);range('edMin',p.min,(p.min/100).toFixed(2)+' in');$('edOwn').checked=p.own;
  if(a){const n=a.regions,feel=n<130?'A relaxed painting':n<260?'A moderate painting':'A detailed painting';$('edStat').textContent=`${feel} with ${plural(n,'area')}. ${p.own?'':`It uses ${a.used.length} of the ${(B.paint.custom||auto).length} ${B.paint.custom?'paints you added':'shared paints'}. `}The smallest number prints ${(a.smallest*.711*.3528).toFixed(1)} mm tall. ${p.detail==='Fine'||n>=320?'For easier painting, choose less detail or a larger smallest area.':'Areas narrower than a small brush stroke are merged for you.'}${!a.far?'':B.paint.custom?' Your paints are not a close match for this photo, so its colors will look different. Its own paint set would look closer.':' The shared paints are not a close match for this photo. Its own paint set, or more shared paints, would look closer.'}`}else $('edStat').textContent='Preparing painting';
  mark($('edFit'),p.fit);$('edZoomRow').hidden=p.fit!=='fill';range('edZoom',Math.round(p.zoom*100),Math.round(p.zoom*100)+'%');
  $('edTurnRow').hidden=p.ow>=p.oh&&!p.turn;$('edTurn').checked=p.turn;
  const s=p.spots[spotSel]||p.spots[p.spots.length-1];$('edSpotRow').hidden=$('edNoSpots').hidden=!s;if(s)range('edSpot',Math.round(s.r*100),Math.round(s.r*100)+'%');
  const tip=[];
  const seen=p.spots.filter(s=>s.face).length;
  tip.push((seen?`${seen===1?'A face was':seen+' faces were'} found and ${seen===1?'keeps':'keep'} more detail. `:'')+`Tap ${seen?'anything else':'a face or anything else'} important in the photo to keep more detail there. Tap a spot again to remove it.`);
  if(p.fit==='fill')tip.unshift('Drag the photo to choose what fits on the page.');
  if(!p.turn&&p.ow<p.oh){const q={...p,turn:true,fit:'fill',zoom:1},g=frame(q),x=g.W*g.H/(f.W*f.H);if(x>1.4)tip.push(`Turned sideways, this painting would be ${x.toFixed(1)} times larger.`)}
  const dpi=f.w*p.ow/f.W;if(dpi<60)tip.push('This part of the photo is small, so shapes may look soft. Zoom out or use a larger original if you can.');
  $('edTip').textContent=tip.join(' ');
  quiet('meTitle',p.title);quiet('meDate',p.date);quiet('mePlace',p.place);quiet('meNote',p.note);
}
const upTop=()=>{if(innerWidth<900)scrollTo(0,0)};
function startEdit(p){edit=p;upTop();edTab='adjust';view='outline';zoom=1;spotSel=-1;panels();show();$('edBack').focus({preventScroll:true})}
function endEdit(){const p=edit;edit=null;upTop();zoom=1;tab='paintings';panels();if(p)jump('art:'+p.id);else show()}
function remove(p){
  const i=B.paintings.indexOf(p),src=B.cover.src;
  B.paintings.splice(i,1);if(src===p.id)B.cover.src=null;edit=null;zoom=1;change();
  toast('Removed '+(p.title.trim()||'painting'),'Undo',()=>{B.paintings.splice(Math.min(i,B.paintings.length),0,p);B.cover.src=src;put('img:'+p.id,blobs.get(p.id));change()});
}

/* adding photos */
async function add(files){
  await open();
  const list=[...files].filter(f=>/^image\//.test(f.type)||/\.(jpe?g|png|webp|heic)$/i.test(f.name||'')),room=MAX-B.paintings.length;
  if(!list.length){toast('Choose JPEG or PNG photos');return}
  if(list.length>room)toast(room>0?`A book holds ${MAX} paintings, so the first ${room} were added`:`A book holds ${MAX} paintings`);
  let bad=0,n=0;const take=list.slice(0,Math.max(0,room));
  $('bkCard').classList.add('working');
  for(const f of take){
    $('bkBusy').textContent=`Opening ${++n} of ${take.length}`;
    const u=URL.createObjectURL(f);
    try{const img=await loadImg(u);if(img.naturalWidth*img.naturalHeight>50e6)throw new Error('large');B.paintings.push(await make(img,f.name));panels();show()}
    catch(e){bad++}finally{URL.revokeObjectURL(u)}
  }
  if(bad)toast(`${plural(bad,'photo')} couldn't be opened. Use JPEG or PNG under 50 megapixels.`);
  change();
}
async function addCanvas(c,name){await open();if(B.paintings.length>=MAX){toast(`A book holds ${MAX} paintings`);return}B.paintings.push(await make(c,name));change();toast('Added to your book')}

/* ---------- opening ---------- */
function open(){
  return opening??=(async()=>{
    try{await loadFonts()}catch(e){toast('The book fonts did not load. Reload to try again.')}
    await restore();ready=true;panels();refresh(0);show();
  })();
}
const enter=()=>open().then(()=>{panels();show()});

/* ---------- export ---------- */
const b64=u=>{let s='';for(let i=0;i<u.length;i+=32768)s+=String.fromCharCode(...u.subarray(i,i+32768));return btoa(s)};
const slug=()=>(B.cover.title.trim().normalize('NFKD').replace(/[^\w-]+/g,'-').replace(/^-+|-+$/g,'').toLowerCase().slice(0,40)||'paint-by-numbers')+'-';
async function pdf(list,title,say=()=>{}){
  const jsPDF=await loadPdf(),o={unit:'pt',format:[PAGE.h,PAGE.w],orientation:'landscape',compress:true,putOnlyUsedFonts:true},doc=new jsPDF(o);
  for(const k in FACE){doc.addFileToVFS(k+'.ttf',b64(fontData[k]));doc.addFont(k+'.ttf','PBN '+k,'normal')}
  doc.setProperties({title});
  doc.viewerPreferences({PrintScaling:'None',Duplex:'Simplex',DisplayDocTitle:true},true);
  const g=paper(doc),whole=pages();
  for(let i=0;i<list.length;i++){
    say(i,list.length);await new Promise(r=>setTimeout(r));
    if(i)doc.addPage(o.format,'landscape');
    await list[i].draw(g,300);
    const k=whole.findIndex(p=>p.id===list[i].id);
    if(list.length>1)doc.outline.add(null,(k<0?'':`${k+1}. `)+list[i].name,{pageNumber:i+1});
  }
  // jsPDF writes the character collection as "Identity-H". The standard name is "Identity"; same length keeps the file index valid.
  const u=new Uint8Array(doc.output('arraybuffer')),bad=[...'(Identity-H)'].map(c=>c.charCodeAt(0)),good=[...'(Identity)  '].map(c=>c.charCodeAt(0));
  for(let i=u.indexOf(40);i>=0;i=u.indexOf(40,i+1))if(bad.every((c,k)=>u[i+k]===c))u.set(good,i);
  return new Blob([u],{type:'application/pdf'});
}
// One page to hand to the print shop.
const INFO={id:'info',name:'Print instructions',color:false,draw:async g=>{
  const {x,y,w}=AREA,list=pages(),nums=c=>spans(list.map((p,i)=>p.color===c?i+1:0).filter(Boolean))||'none',P=B.print,c=list.filter(p=>p.color).length,n=list.length;
  g.text('Print instructions',x,y+28,'title',28,INK);
  g.text(clip1(B.cover.title.trim()?`Spiral-bound book: ${B.cover.title.trim()}`:'Spiral-bound paint-by-numbers book','serif',13,430),x,y+48,'serif',13,SOFT);
  const rows=[['Quantity',`${P.copies===1?'1 copy':P.copies+' copies'}, ${plural(n,'sheet')}${P.copies>1?' each':''}`],['Size','US Letter, 11 × 8.5 in, landscape'],['Paper','100 lb cover (270 gsm), white, uncoated. Please no gloss or coating: the pages will be painted.'],['Sides','Single-sided. Backs stay blank.'],['Scale','100 percent, actual size. Do not fit or shrink to page.'],['Color pages',`${c} of ${n}: ${nums(true)}`],['Black and white',`${n-c} of ${n}: ${nums(false)}. These use light gray lines on purpose, so please do not darken them.`],['Binding',`${P.coil} plastic spiral (coil) along the top 11-inch edge, so pages flip up. About ${thick(n).toFixed(2)} in thick; ${coilFor(n)}-inch coil suggested.`],['Margins','0.75 in on the top bound edge and 0.5 in on the other sides are already in the file. No bleed and no trimming.'],['Finishing',[P.front?'Clear plastic sheet in front':'No plastic front sheet',P.back?'stiff back cover':'no extra back cover'].join(', ')+'. No lamination.']];
  let ty=y+82;
  for(const [k,v] of rows){g.text(k,x,ty,'bold',10.5,INK);const l=wrap(v,'sans',10.5,330,3);l.forEach((s,i)=>g.text(s,x+104,ty+i*14,'sans',10.5,55));ty+=l.length*14+10;g.line(x,ty-9,x+436,ty-9,{stroke:228,lw:.6});ty+=6}
  // Diagram of the page with its bound edge.
  const dx=x+478,dy=y+44,dw=241,k=dw/PAGE.w,dh=PAGE.h*k;
  g.rect(dx,dy,dw,dh,{fill:255,stroke:110,lw:1});
  for(let i=0;i<22;i++)g.circle(dx+7.5+i*10.8,dy+6,1.9,{fill:110});
  g.rect(dx+AREA.x*k,dy+AREA.y*k,AREA.w*k,AREA.h*k,{fill:240,stroke:150,lw:.7,dash:[3,2]});
  const mid=(s,cx,cy,f='sans',z=9.5,t=60)=>g.text(s,cx-wide(s,f,z)/2,cy,f,z,t);
  mid('Top edge, 11 in: bind here',dx+dw/2,dy-9,'bold',10,INK);mid('Artwork 10 × 7.25 in',dx+dw/2,dy+dh/2+6);mid('0.5 in margins, left, right and bottom',dx+dw/2,dy+dh+16);
  let fy=dy+dh+50;g.text('Files',dx,fy,'bold',11,INK);
  for(const [t,d] of [['Complete book','Every page in order. Use this one if your printer sorts color and black and white for you.'],['Color pages and grayscale pages','The same book split in two for cheaper printing. Page numbers above show where each sheet goes when the stacks are put together.']]){fy+=18;g.text(t,dx,fy,'bold',9.5,INK);for(const l of wrap(d,'sans',9.5,dw,4))g.text(l,dx,fy+=13,'sans',9.5,70)}
}};
const shopText=()=>{const list=pages(),P=B.print,c=list.filter(p=>p.color).length,n=list.length;return `${n}-page booklet, quantity ${P.copies}. US Letter landscape (11 x 8.5 in), single-sided, 100% scale (no fit to page). Paper: 100 lb white uncoated cover (270 gsm). Color pages: ${spans(list.map((p,i)=>p.color?i+1:0).filter(Boolean))||'none'}. All other pages black and white. Bind with ${P.coil.toLowerCase()} plastic spiral along the TOP 11-inch edge. ${P.front?'Clear plastic front sheet. ':''}${P.back?'Stiff back cover. ':''}No coating or lamination.`};
const allRefs=()=>B.paintings.map(p=>({id:'ref',name:named(p)+' reference',draw:(g,hi)=>drawRef(g,p,hi)})),allArt=()=>B.paintings.map(p=>({id:'art',name:named(p),draw:(g,hi)=>drawArt(g,p,hi)}));
const EXPORTS=[
  {id:'book',t:'Complete book',s:l=>`${plural(l.length,'page')} in order, ready to print`,f:'book',l:()=>pages(),main:1,ic:'book'},
  {id:'info',t:'Print instructions',s:()=>'One page to hand to the print shop',f:'print-instructions',l:()=>[INFO],main:1,ic:'doc'},
  {id:'color',t:'Color pages',s:l=>`${plural(l.length,'page')} for the color printer`,f:'color-pages',l:()=>pages().filter(p=>p.color),main:1,ic:'drop'},
  {id:'mono',t:'Black and white pages',s:l=>`${plural(l.length,'page')} at the lower black and white price`,f:'grayscale-pages',l:()=>pages().filter(p=>!p.color),main:1,ic:'half'},
  {id:'zip',t:'Everything in one .zip',s:()=>'All of these files, named and in order',main:1,ic:'box'},
  {id:'arts',t:'Painting pages',s:l=>plural(l.length,'numbered outline'),f:'paintings',l:allArt},
  {id:'refs',t:'Color reference sheets',s:()=>'Print a loose set to keep beside you while painting',f:'reference-sheets',l:allRefs},
  {id:'cover',t:'Cover',s:()=>'Full color, one page',f:'cover',l:()=>[{id:'cover',name:'Cover',draw:drawCover}]},
  {id:'paints',t:'Paint list and supplies',s:()=>'Every paint the book needs, with amounts',f:'paint-list',l:paintPages}];
const ICON={book:'<rect x="3" y="6" width="18" height="15" rx="2"/><path d="M7 8V3M12 8V3M17 8V3"/>',doc:'<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5"/>',drop:'<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',half:'<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',box:'<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8"/>'};
function openExport(){
  $('exScrim').hidden=false;
  const row=e=>{const l=e.l?e.l():[],off=e.l&&!l.length;return `<button class="opt" data-ex="${e.id}"${off||!canSave()?' disabled':''}>${e.ic?`<span class="ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[e.ic]}</svg></span>`:''}<span><b>${e.t}</b><small>${off?'No pages of this kind in the book':e.s(l)}</small></span></button>`};
  $('exMain').innerHTML=EXPORTS.filter(e=>e.main).map(row).join('')+'<button class="opt" data-ex="text"><span class="ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="3"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></span><span><b>Copy notes for an online order</b><small>Paste them into the special instructions box</small></span></button>';
  $('exParts').innerHTML=EXPORTS.filter(e=>!e.main).map(row).join('');
  const n=$('exNote');n.className='exNote'+(canSave()?'':' warn');
  if(canSave())n.textContent=doneAll()?'':'Some paintings are still being prepared. Exports wait for them.';
  else n.innerHTML='Files can’t be saved from this view. That is the case when someone else’s shared link is open. You can design the whole book here, and the free copy <a href="https://github.com/trippuroskie/paint-by-numbers#browser-only-version" target="_blank" rel="noopener">on GitHub</a> can save files.';
  $('exX').focus();
}
async function runExport(id){
  if(id==='text'){try{await navigator.clipboard.writeText(shopText());toast('Copied the order notes')}catch(e){toast('Copying is not available here')}return}
  const e=EXPORTS.find(e=>e.id===id),note=$('exNote'),close=()=>{$('exScrim').hidden=true;$('bkExport').focus()};
  const say=(t,i,n)=>{note.className='exNote run';note.textContent=`${t}: page ${i+1} of ${n}`};
  try{
    await PBN.save(slug()+(e.f?e.f+'.pdf':'print-files.zip'),async()=>{
      note.className='exNote run';note.textContent='Getting the paintings ready';
      await whenReady();
      const title=B.cover.title.trim()||'Paint by numbers book';
      if(e.f)return pdf(e.l(),title+(e.id==='book'?'':' – '+e.t.toLowerCase()),(i,n)=>say(e.t,i,n));
      const files=[];let k=0;
      for(const x of EXPORTS)if(x.f){const l=x.l();if(l.length)files.push([`${++k}-${x.f}.pdf`,new Uint8Array(await (await pdf(l,title+' – '+x.t.toLowerCase(),(i,n)=>say(x.t,i,n))).arrayBuffer())])}
      return zip(files);
    },$('exSheet'),close);
  }finally{note.className='exNote';note.textContent=''}
}
// Plain .zip container. PDFs are already compressed, so files are stored as they are.
const CRC=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?n>>>1^0xedb88320:n>>>1;return n>>>0});
function zip(files){
  const parts=[],dir=[];let off=0;const le=(v,n)=>Array.from({length:n},(_,i)=>v>>>8*i&255),now=new Date(),t=now.getHours()<<11|now.getMinutes()<<5|now.getSeconds()>>1,d=(now.getFullYear()-1980)<<9|(now.getMonth()+1)<<5|now.getDate();
  for(const [name,u] of files){
    let c=~0;for(let i=0;i<u.length;i++)c=CRC[(c^u[i])&255]^c>>>8;c=~c>>>0;
    const nm=new TextEncoder().encode(name),head=[...le(20,2),...le(2048,2),0,0,...le(t,2),...le(d,2),...le(c,4),...le(u.length,4),...le(u.length,4),...le(nm.length,2),0,0];
    parts.push(new Uint8Array([80,75,3,4,...head]),nm,u);dir.push(new Uint8Array([80,75,1,2,...le(20,2),...head,0,0,0,0,0,0,0,0,0,0,...le(off,4)]),nm);off+=30+nm.length+u.length;
  }
  const size=dir.reduce((n,a)=>n+a.length,0);
  return new Blob([...parts,...dir,new Uint8Array([80,75,5,6,0,0,0,0,...le(files.length,2),...le(files.length,2),...le(size,4),...le(off,4),0,0])],{type:'application/zip'});
}

/* ---------- events ---------- */
const closeAll=()=>{$('exScrim').hidden=$('pgScrim').hidden=true};
const pickSeg=(id,fn)=>$(id).addEventListener('click',e=>{const b=e.target.closest('button');if(b&&b.dataset.v)fn(b.dataset.v)});
$('bkAdd0').onclick=$('bkAdd').onclick=()=>PBN.pick();
$('bkUse0').onclick=()=>{const s=PBN.photo();if(s)addCanvas(s.photo,s.name)};
pickSeg('bkTabs',v=>{tab=v;upTop();panels();if(v==='cover'&&B.pages.cover)jump('cover');if(v==='paints'&&B.pages.paints)jump('paints')});
$('bkPrev').onclick=()=>go(-1);$('bkNext').onclick=()=>go(1);
$('bkWhere').onclick=()=>{$('pgScrim').hidden=false;thumbs($('pgGrid'),pages());$('pgX').focus()};
$('pgX').onclick=()=>{$('pgScrim').hidden=true;$('bkWhere').focus()};
$('exX').onclick=()=>{$('exScrim').hidden=true;$('bkExport').focus()};
for(const id of['exScrim','pgScrim'])$(id).addEventListener('click',e=>{if(e.target===$(id))closeAll()});
addEventListener('keydown',e=>{
  if(document.body.dataset.mode!=='book')return;
  if(e.key==='Escape')closeAll();
  if((e.key==='ArrowLeft'||e.key==='ArrowRight')&&!edit&&!e.target.closest('input,textarea,.seg,.sheet,.stepper'))go(e.key==='ArrowLeft'?-1:1);
});
$('bkExport').onclick=openExport;
$('exSheet').addEventListener('click',e=>{const b=e.target.closest('[data-ex]');if(b)runExport(b.dataset.ex)});
const setZoom=z=>{const s=$('bkScroll'),g=$('bkStage'),cx=(s.scrollLeft+s.clientWidth/2)/g.offsetWidth,cy=(s.scrollTop+s.clientHeight/2)/g.offsetHeight;zoom=clamp(z,1,4);draw().then(()=>{s.scrollLeft=cx*g.offsetWidth-s.clientWidth/2;s.scrollTop=cy*g.offsetHeight-s.clientHeight/2})};
$('bkZin').onclick=()=>setZoom([1.5,2,3,4].find(z=>z>zoom+.01)||4);$('bkZout').onclick=()=>setZoom([3,2,1.5,1].find(z=>z<zoom-.01)||1);

/* list: open, drag to reorder, arrow keys on the handle */
const list=$('bkList');
list.addEventListener('click',e=>{const li=e.target.closest('li');if(li&&e.target.closest('.pOpen'))startEdit(find(li.dataset.id))});
const reorder=ids=>{B.paintings.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));change()};
list.addEventListener('keydown',e=>{
  const g=e.target.closest('.grip'),d={ArrowUp:-1,ArrowDown:1}[e.key];if(!g||!d)return;e.preventDefault();
  const id=g.closest('li').dataset.id,ids=B.paintings.map(p=>p.id),i=ids.indexOf(id),j=clamp(i+d,0,ids.length-1);if(i===j)return;
  ids.splice(i,1);ids.splice(j,0,id);reorder(ids);list.querySelector(`[data-id="${id}"] .grip`)?.focus();
});
list.addEventListener('pointerdown',e=>{
  const g=e.target.closest('.grip');if(!g||e.button)return;e.preventDefault();
  const li=g.closest('li');list.dataset.drag='1';li.classList.add('lift');g.setPointerCapture(e.pointerId);
  let y0=e.clientY;
  const move=e=>{
    li.style.transform=`translateY(${e.clientY-y0}px)`;
    for(const o of [li.previousElementSibling,li.nextElementSibling]){
      if(!o)continue;const r=o.getBoundingClientRect(),up=o===li.previousElementSibling;
      if(up?e.clientY<r.top+r.height/2:e.clientY>r.top+r.height/2){const was=li.offsetTop;up?o.before(li):o.after(li);y0+=li.offsetTop-was;li.style.transform=`translateY(${e.clientY-y0}px)`;break}
    }
  };
  // Moving the row in the list can drop pointer capture, so listen on the window.
  const up=()=>{removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);delete list.dataset.drag;li.classList.remove('lift');li.style.transform='';reorder([...list.children].map(l=>l.dataset.id))};
  addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',up);
});
let sure=0;
$('bkReset').onclick=e=>{
  const b=e.currentTarget;
  if(!sure){b.textContent='Tap again to delete this book';b.classList.add('warn');sure=setTimeout(()=>{sure=0;b.textContent='Start a new book';b.classList.remove('warn')},4000);return}
  clearTimeout(sure);sure=0;b.textContent='Start a new book';b.classList.remove('warn');
  for(const k of blobs.keys())del('img:'+k);blobs.clear();photos.clear();arts.clear();auto=[];autoKey='';B=blank();at=0;edit=null;tab='paintings';change();
};

/* cover and message */
const bind=(id,get,key)=>$(id).addEventListener('input',e=>{const o=get();if(!o)return;o[key]=e.target.value;persist();show();if(id==='meTitle')$('edT').title=o[key]});
bind('cvTitle',()=>B.cover,'title');bind('cvSub',()=>B.cover,'sub');bind('msTo',()=>B.msg,'to');bind('msText',()=>B.msg,'text');bind('msFrom',()=>B.msg,'from');
for(const id of['cvTitle','cvSub'])$(id).addEventListener('focus',()=>jump('cover'));
for(const id of['msTo','msText','msFrom']){$(id).addEventListener('focus',()=>jump('msg'));$(id).addEventListener('input',()=>{jump('msg');$('bkP').textContent=pages().length})}
pickSeg('cvStyle',v=>{B.cover.style=v;change();jump('cover')});
pickSeg('cvSplit',v=>{B.cover.split=v;change();jump('cover')});
$('cvBg').addEventListener('click',e=>{const b=e.target.closest('button');if(b){B.cover.bg=b.dataset.c;change();jump('cover')}});
$('cvPicks').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.id==='new'){$('coverFile').click();return}
  B.cover.src=b.dataset.id==='all'?null:b.dataset.id;change();jump('cover');
});
$('coverFile').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;const u=URL.createObjectURL(f);
  try{const p=await make(await loadImg(u),f.name),old=B.cover.own;if(old){blobs.delete(old.id);del('img:'+old.id)}p.own=false;B.cover.own=p;B.cover.src='own';change();jump('cover')}
  catch(err){toast("That photo couldn't be opened. Try a JPEG or PNG.")}finally{URL.revokeObjectURL(u)}
};

/* paints */
pickSeg('ptMode',v=>{B.paint.own=v==='own';for(const p of B.paintings)p.own=B.paint.own;change()});
$('ptCount').addEventListener('input',e=>{B.paint.count=+e.target.value;$('ptCountV').textContent=e.target.value;fillRange(e.target);persist();refresh(450)});
const useSet=set=>{B.paint.custom=set;change();toast(set?`Using your ${set.length} paints`:'Paints are picked from your photos')};
$('ptChart').onclick=()=>PBN.openChart({paints:B.paint.custom||[],use:useSet,from:$('ptChart')});
$('ptForm').addEventListener('submit',e=>{
  e.preventDefault();const v=$('ptHex').value.split(/[\s,;]+/).filter(Boolean).map(p=>'#'+p.replace(/^#/,'').toLowerCase());
  if(v.length<2||v.length>24||!v.every(isHex)){$('ptMsg').textContent='Use 2 to 24 six-digit hex codes, like #19343e.';return}
  useSet(v);
});
$('ptAutoBtn').onclick=()=>useSet(null);

/* print choices */
for(const k in INC)$(k).onchange=e=>{B.pages[INC[k]]=e.target.checked;change()};
pickSeg('refPlace',v=>{B.place=v;change()});
for(const [id,k] of [['bkLine','line'],['bkNum','num']]){$(id).addEventListener('input',e=>{B[k]=+e.target.value;$(id+'V').textContent=B[k];fillRange(e.target);persist();const l=pages();if(!l[at]?.id.startsWith('art:')){const i=l.findIndex(p=>p.id.startsWith('art:'));if(i>=0)at=i}show()})}
$('cpLess').onclick=()=>{B.print.copies=Math.max(1,B.print.copies-1);change()};$('cpMore').onclick=()=>{B.print.copies=Math.min(50,B.print.copies+1);change()};
pickSeg('coil',v=>{B.print.coil=v;change()});
$('inFront').onchange=e=>{B.print.front=e.target.checked;change()};$('inBack').onchange=e=>{B.print.back=e.target.checked;change()};
$('guides').onchange=e=>{guides=e.target.checked;show()};

/* editor */
$('edBack').onclick=endEdit;$('edDel').onclick=()=>edit&&remove(edit);
pickSeg('edTabs',v=>{edTab=v;upTop();if(v==='frame')view='photo';else if(view==='photo')view='outline';zoom=1;panels();show()});
pickSeg('bkView',v=>{view=v;if(v==='photo'){edTab='frame';zoom=1}else if(edTab==='frame')edTab='adjust';panels();show()});
const tweak=fn=>{if(!edit)return;fn(edit);persist();refresh(350);editor();show()};
$('edAuto').onclick=()=>{edit.colors=null;change()};
$('edColors').addEventListener('input',e=>tweak(p=>{p.colors=+e.target.value}));
pickSeg('edDetail',v=>tweak(p=>{p.detail=v;p.min=DETAIL[v].side}));
$('edMin').addEventListener('input',e=>tweak(p=>{p.min=+e.target.value}));
$('edOwn').onchange=e=>tweak(p=>{p.own=e.target.checked});
$('edAll').onclick=()=>{const {colors,detail,min}=edit;for(const p of B.paintings)Object.assign(p,{colors,detail,min});change();toast('Applied to every painting')};
pickSeg('edFit',v=>tweak(p=>{p.fit=v;p.zoom=1}));
$('edZoom').addEventListener('input',e=>tweak(p=>{p.zoom=e.target.value/100;view='photo'}));
$('edTurn').onchange=e=>tweak(p=>{p.turn=e.target.checked;const [a,b]=p.turn?[7.25,10]:[10,7.25];p.fit=crossLoss(p.ow/p.oh,a/b)>.2?'whole':'fill';p.zoom=1});
$('edSpot').addEventListener('input',e=>tweak(p=>{const s=p.spots[spotSel]||p.spots[p.spots.length-1];if(s)s.r=e.target.value/100;view='photo'}));
$('edNoSpots').onclick=()=>tweak(p=>{p.spots=[];spotSel=-1});
bind('meTitle',()=>edit,'title');bind('meDate',()=>edit,'date');bind('mePlace',()=>edit,'place');bind('meNote',()=>edit,'note');

/* the page itself: drag to frame or tap for a detail spot while editing, swipe to turn pages otherwise */
{
  const st=$('bkStage');let g=null;
  const where=e=>{const r=$('bkCv').getBoundingClientRect(),k=(PAGE.w+2*SIDE)/r.width,p=edit,b=placed(p),X=(e.clientX-r.left)*k-SIDE-b.x,Y=(e.clientY-r.top)*k-HEAD-b.y;return b.turn?{u:Y/b.h,v:1-X/b.w}:{u:X/b.w,v:Y/b.h}};
  st.addEventListener('pointerdown',e=>{
    if(e.button)return;const framing=edit&&view==='photo';
    if(framing){const q=where(e),f=frame(edit);g={framing,q,x:e.clientX,y:e.clientY,cx:f.x+f.w/2,cy:f.y+f.h/2,moved:false};st.setPointerCapture(e.pointerId)}
    else if(!edit&&zoom===1)g={x:e.clientX,y:e.clientY};
  });
  st.addEventListener('pointermove',e=>{
    if(!g||!g.framing)return;if(!g.moved&&Math.hypot(e.clientX-g.x,e.clientY-g.y)<6)return;g.moved=true;
    if(edit.fit!=='fill')return;
    const q=where(e),f=frame(edit);edit.cx=clamp(g.cx-(q.u-g.q.u)*f.w,f.w/2,1-f.w/2);edit.cy=clamp(g.cy-(q.v-g.q.v)*f.h,f.h/2,1-f.h/2);show();
  });
  st.addEventListener('pointerup',e=>{
    const d=g;g=null;if(!d)return;
    if(!d.framing){const dx=e.clientX-d.x;if(Math.abs(dx)>45&&Math.abs(dx)>1.5*Math.abs(e.clientY-d.y))go(dx<0?1:-1);return}
    if(d.moved){tweak(()=>{});return}
    const q=where(e),f=frame(edit),x=f.x+q.u*f.w,y=f.y+q.v*f.h;if(q.u<0||q.u>1||q.v<0||q.v>1)return;
    const asp=edit.ow/edit.oh,hit=edit.spots.findIndex(s=>Math.hypot(x-s.x,(y-s.y)/asp)<s.r);
    tweak(p=>{if(hit>=0){p.spots.splice(hit,1);spotSel=-1}else if(p.spots.length>=16)toast('16 detail spots is the most a painting can hold');else{const last=p.spots[p.spots.length-1];p.spots.push({x,y,r:last?last.r:Math.min(.3,Math.max(.06,.13*f.w))});spotSel=p.spots.length-1}});
  });
  st.addEventListener('pointercancel',()=>{g=null});
}
$('bkScroll').addEventListener('wheel',e=>{if(!(e.ctrlKey||e.metaKey))return;e.preventDefault();setZoom(zoom*Math.exp(-e.deltaY*.01))},{passive:false});
new ResizeObserver(show).observe($('bkCard'));addEventListener('resize',show);

PBN.book={open:enter,add,addCanvas};
if(document.body.dataset.mode==='book')enter();
}
