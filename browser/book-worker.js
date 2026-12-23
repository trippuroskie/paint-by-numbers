// Gift book conversion. book.js appends this to the single-photo worker in index.html, so both
// share blur, components, merge and place. Everything here works at the printed size:
// PPI grid pixels are one inch on paper.
const PPI=102.4;
onmessage=e=>{
  const d=e.data;
  try{
    if(d.op==='faces')postMessage({id:d.id,faces:faces(d.gray,d.w,d.h,d.finder)});
    else if(d.op==='palette')postMessage({id:d.id,palette:pool(d.photos.map(ready),d.count)});
    else{const r=art(d);postMessage({id:d.id,art:r},[r.pots.buffer,r.labels.buffer,r.line.buffer,r.lineAt.buffer,r.ring.buffer,r.ringAt.buffer,r.ringPot.buffer])}
  }catch(err){postMessage({id:d.id,error:String(err&&err.message||err)})}
};

// Colors are picked and matched in OKLab with extra weight on hue, so skin never turns into gray.
const LIN=Float32Array.from({length:256},(_,i)=>{const v=i/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});
function lab(r,g,b,o,i){
  const R=LIN[r],G=LIN[g],B=LIN[b];
  const l=Math.cbrt(.4122214708*R+.5363325363*G+.0514459929*B),m=Math.cbrt(.2119034982*R+.6806995451*G+.1073969566*B),s=Math.cbrt(.0883024619*R+.2817188376*G+.6299787005*B);
  const v=.2104542553*l+.793617785*m-.0040720468*s,t=1.170873786*v-.206; // lightness, evened out in the darks
  o[i]=50*(t+Math.sqrt(t*t+.141269768*v));
  o[i+1]=220*(1.9779984951*l-2.428592205*m+.4505937099*s);
  o[i+2]=220*(.0259040371*l+.7827717662*m-.808675766*s);
}
const labs=colors=>{const o=new Float32Array(colors.length*3);colors.forEach((c,j)=>lab(c[0],c[1],c[2],o,j*3));return o};

// Get a photo ready to paint, the way a kit designer would: open up the shadows where a subject is hiding, give
// flat light some contrast, and strengthen soft colors so water reads as blue and leaves as green.
function grade(px,w,h,lift=.3,vivid=.45){
  const N=w*h,Y=new Uint8Array(N),nx=Math.max(2,Math.round(w/Math.min(w,h)*3)),ny=Math.max(2,Math.round(h/Math.min(w,h)*3)),maps=[],o=new Uint8ClampedArray(N*4);
  for(let p=0;p<N;p++)Y[p]=.3*px[p*4]+.59*px[p*4+1]+.11*px[p*4+2]+.5;
  // One tone curve per tile, made from its histogram, with a cap so flat areas stay flat.
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    const H=new Float64Array(256),x0=i*w/nx|0,x1=(i+1)*w/nx|0,y0=j*h/ny|0,y1=(j+1)*h/ny|0,n=(x1-x0)*(y1-y0)||1;
    for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)H[Y[y*w+x]]++;
    const cap=n/256*3;let over=0;for(let v=0;v<256;v++)if(H[v]>cap){over+=H[v]-cap;H[v]=cap}
    const m=new Float32Array(256);let c=0;for(let v=0;v<256;v++){c+=H[v]+over/256;m[v]=c/n*255}
    maps.push(m);
  }
  for(let y=0,p=0;y<h;y++){
    const v=Math.min(ny-1,Math.max(0,(y+.5)*ny/h-.5)),j=Math.min(ny-2,v|0),fy=v-j;
    for(let x=0;x<w;x++,p++){
      const u=Math.min(nx-1,Math.max(0,(x+.5)*nx/w-.5)),i=Math.min(nx-2,u|0),fx=u-i,k=Y[p],q=p*4;
      const t=(maps[j*nx+i][k]*(1-fx)+maps[j*nx+i+1][k]*fx)*(1-fy)+(maps[(j+1)*nx+i][k]*(1-fx)+maps[(j+1)*nx+i+1][k]*fx)*fy;
      // Brightening fades out toward white, so pale water and skies keep their color.
      const to=k+(t-k)*lift*(t>k?1-(k/255)**2:1),r=px[q],g=px[q+1],b=px[q+2],c=Math.max(r,g,b)-Math.min(r,g,b);
      // Near grays are left alone, or white walls and dresses would take on a tint. Skin tones only get a little.
      const warm=r>g&&g>b&&(g-b)/(r-b)>.15&&(g-b)/(r-b)<.75?.3:1,s=Math.min(2,(to+12)/(k+12))**.7*(1+vivid*warm*Math.min(1,Math.max(0,(c-8)/28))*Math.max(0,1-c/150));
      o[q]=to+(r-k)*s;o[q+1]=to+(g-k)*s;o[q+2]=to+(b-k)*s;o[q+3]=255;
    }
  }
  return o;
}
// A small photo copy for choosing paints. Pixels in detail spots count four times extra, so a face gets the paints it needs.
function ready({px,w,h,hot}){
  const g=grade(px,w,h);if(!hot)return g;
  let n=0;for(let p=0;p<w*h;p++)n+=hot[p];
  const o=new Uint8ClampedArray(g.length+n*16);o.set(g);let i=g.length;
  for(let p=0;p<w*h;p++)if(hot[p])for(let k=0;k<4;k++,i+=4)o.set(g.subarray(p*4,p*4+4),i);
  return o;
}

// Strong colors are often a small part of a photo but the part people remember, so they count for more.
// So do skin tones, dark to light, which sit in a narrow band of hue and strength.
function pull(L,i){const a=L[i+1]/220,b=L[i+2]/220,c=Math.hypot(a,b),t=Math.atan2(b,a)*57.3;return(1+c*18)*(L[i]>30&&L[i]<92&&c>.028&&c<.125&&t>28&&t<78?2:1)}

// Choose a set of paints for one or many pictures: spread-out starting points, then weighted averages.
function paints(px,count){
  const B=4096,n=new Float64Array(B),sum=new Float64Array(B*3);
  for(let i=0;i<px.length;i+=4){const k=(px[i]>>4)<<8|(px[i+1]>>4)<<4|px[i+2]>>4;n[k]++;for(let c=0;c<3;c++)sum[k*3+c]+=px[i+c]}
  const S=[],W=[];for(let k=0;k<B;k++)if(n[k]){S.push([0,1,2].map(c=>Math.round(sum[k*3+c]/n[k])));W.push(n[k])}
  const L=labs(S);
  for(let i=0;i<S.length;i++)W[i]*=pull(L,i*3);
  const m=S.length,near=new Float64Array(m).fill(Infinity),d2=(i,c)=>(L[i*3]-c[0])**2+(L[i*3+1]-c[1])**2+(L[i*3+2]-c[2])**2,pick=i=>[L[i*3],L[i*3+1],L[i*3+2]];
  const C=[pick(W.indexOf(W.reduce((a,b)=>Math.max(a,b))))];
  while(C.length<Math.min(count,m)){
    let at=0,far=-1;for(let i=0;i<m;i++){near[i]=Math.min(near[i],d2(i,C[C.length-1]));const v=Math.sqrt(near[i])*W[i]**.4;if(v>far){far=v;at=i}}
    C.push(pick(at));
  }
  let rgb=[];
  for(let it=0;it<16;it++){
    const acc=C.map(()=>[0,0,0,0,0,0,0]);
    for(let i=0;i<m;i++){let j=0,bd=Infinity;for(let k=0;k<C.length;k++){const v=d2(i,C[k]);if(v<bd){bd=v;j=k}}const a=acc[j],v=W[i]**.8;for(let c=0;c<3;c++){a[c]+=L[i*3+c]*v;a[c+3]+=S[i][c]*v}a[6]+=v}
    acc.forEach((a,j)=>{if(a[6])C[j]=[a[0]/a[6],a[1]/a[6],a[2]/a[6]]});
    rgb=acc.filter(a=>a[6]).map(a=>[a[3]/a[6],a[4]/a[6],a[5]/a[6]]);
  }
  // Averages look dull, so restore a little saturation and lift near whites, like the single-photo palette.
  const out=[],lum=c=>.299*c[0]+.587*c[1]+.114*c[2];
  for(const c of rgb.sort((a,b)=>lum(a)-lum(b))){
    const mu=(c[0]+c[1]+c[2])/3,hl=Math.min(35,Math.max(0,(mu-190)*.8))*Math.max(0,1-(Math.max(...c)-Math.min(...c))/30),v=c.map(v=>Math.round(Math.min(255,Math.max(0,v+(v-mu)*.12+hl))));
    // Near twins are hard to tell apart in the pot, so keep one of them.
    const q=labs([v]);if(!out.some(o=>{const w=labs([o]);return Math.hypot(w[0]-q[0],w[1]-q[1],w[2]-q[2])<4.5}))out.push(v);
  }
  return out;
}

// One set of paints for several pictures. Each picture first names the colors it needs, so a small patch of
// turquoise in one photo is not outvoted by the browns in all the others. Then the closest pairs are joined.
function pool(list,count){
  if(list.length<2)return paints(list[0],count);
  const C=[],q=new Float32Array(3);
  for(const px of list){
    const c=paints(px,14),L=labs(c),n=new Float64Array(c.length);
    for(let i=0;i<px.length;i+=4){lab(px[i],px[i+1],px[i+2],q,0);let b=0,bd=Infinity;for(let j=0;j<c.length;j++){const v=(q[0]-L[j*3])**2+(q[1]-L[j*3+1])**2+(q[2]-L[j*3+2])**2;if(v<bd){bd=v;b=j}}n[b]++}
    c.forEach((v,j)=>{if(n[j])C.push({v,l:[L[j*3],L[j*3+1],L[j*3+2]],w:Math.sqrt(n[j]*4/px.length)})});
  }
  while(C.length>count){
    let a=0,b=1,bd=Infinity;
    for(let i=0;i<C.length;i++)for(let j=i+1;j<C.length;j++){const A=C[i],B=C[j],v=A.w*B.w/(A.w+B.w)*((A.l[0]-B.l[0])**2+(A.l[1]-B.l[1])**2+(A.l[2]-B.l[2])**2);if(v<bd){bd=v;a=i;b=j}}
    const A=C[a],B=C[b],w=A.w+B.w,mix=k=>A[k].map((v,i)=>(v*A.w+B[k][i]*B.w)/w);C.splice(b,1);C[a]={v:mix('v'),l:mix('l'),w};
  }
  const lum=c=>.299*c[0]+.587*c[1]+.114*c[2];
  return C.map(c=>c.v.map(Math.round)).sort((a,b)=>lum(a)-lum(b));
}

// How far a picture's colors are from the nearest paint, on average.
function miss(px,colors){
  const L=labs(colors),q=new Float32Array(3);let sum=0,n=0;
  for(let p=0;p<px.length;p+=8){lab(px[p],px[p+1],px[p+2],q,0);let bd=Infinity;for(let j=0;j<L.length;j+=3)bd=Math.min(bd,(q[0]-L[j])**2+(q[1]-L[j+1])**2+(q[2]-L[j+2])**2);sum+=Math.sqrt(bd);n++}
  return sum/n;
}
// True when a set made just for this picture would match it clearly better.
function far(px,colors,limit){const m=miss(px,colors);return m>7.5&&m>1.4*miss(px,paints(px,limit))}

// Pick the paints from the set that serve one picture best: drop the least missed until the limit.
function subset(px,colors,limit){
  const K=colors.length,n=px.length/4,L=labs(colors),D=new Float32Array(n*K),q=new Float32Array(3),wt=new Float32Array(n);let live=colors.map((c,i)=>i);
  for(let p=0;p<n;p++){lab(px[p*4],px[p*4+1],px[p*4+2],q,0);wt[p]=pull(q,0);for(let j=0;j<K;j++)D[p*K+j]=(q[0]-L[j*3])**2+(q[1]-L[j*3+1])**2+(q[2]-L[j*3+2])**2}
  while(live.length>limit){
    const cost=new Float64Array(K);
    for(let p=0;p<n;p++){let a=-1,x=Infinity,y=Infinity;for(const j of live){const v=D[p*K+j];if(v<x){y=x;x=v;a=j}else if(v<y)y=v}cost[a]+=(y-x)*wt[p]}
    const drop=live.reduce((a,b)=>cost[b]<cost[a]?b:a);live=live.filter(j=>j!==drop);
  }
  return live;
}

// Give each pixel the most common paint in the (2r+1) square around it, which evens out ragged edges.
function majority(pots,w,h,K,r,focus){
  const out=pots.slice(),bins=new Int32Array(K);
  for(let y=0;y<h;y++){
    const y0=Math.max(0,y-r)*w,y1=Math.min(h-1,y+r)*w;
    bins.fill(0);
    for(let o=y0;o<=y1;o+=w)for(let x=0;x<Math.min(r,w);x++)bins[pots[o+x]]++;
    for(let x=0;x<w;x++){
      if(x+r<w)for(let o=y0+x+r;o<=y1+x+r;o+=w)bins[pots[o]]++;
      if(x-r-1>=0)for(let o=y0+x-r-1;o<=y1+x-r-1;o+=w)bins[pots[o]]--;
      const p=y*w+x;if(focus&&focus[p]>127)continue;
      let b=pots[p],n=bins[b];for(let j=0;j<K;j++)if(bins[j]>n){n=bins[j];b=j}
      out[p]=b;
    }
  }
  return out;
}

// Pixels that belong to a solid (2r+1) square of one paint. The rest are strips thinner than that.
function solid(pots,w,h,r){
  const N=w*h,run=new Uint8Array(N),core=new Uint8Array(N),wide=new Uint8Array(N),ok=new Uint8Array(N);
  for(let y=0;y<h;y++){ // rows: is every pixel within r the same paint? Past the picture's edge counts as the same.
    const o=y*w;let s=0;
    for(let x=0;x<w;x=s){s=x+1;while(s<w&&pots[o+s]===pots[o+x])s++;for(let i=x===0?0:x+r;i<(s===w?w:s-r);i++)run[o+i]=1}
  }
  for(let x=0;x<w;x++){let s=0;for(let y=0;y<h;y=s){s=y+1;if(!run[y*w+x])continue;while(s<h&&run[s*w+x]&&pots[s*w+x]===pots[y*w+x])s++;for(let i=y===0?0:y+r;i<(s===h?h:s-r);i++)core[i*w+x]=1}}
  for(let y=0;y<h;y++){let last=-1e9;const o=y*w;for(let x=0;x<w;x++){if(core[o+x])last=x;if(x-last<=r)wide[o+x]=1}last=1e9;for(let x=w-1;x>=0;x--){if(core[o+x])last=x;if(last-x<=r)wide[o+x]=1}}
  for(let x=0;x<w;x++){let last=-1e9;for(let y=0;y<h;y++){if(wide[y*w+x])last=y;if(y-last<=r)ok[y*w+x]=1}last=1e9;for(let y=h-1;y>=0;y--){if(wide[y*w+x])last=y;if(last-y<=r)ok[y*w+x]=1}}
  return ok;
}

// Remove strips narrower than a brush stroke and let the paint beside them grow into the gap.
// Inside a detail spot the limit is about half as wide.
function brushable(pots,w,h,r,focus){
  const N=w*h,ok=solid(pots,w,h,r);
  if(focus){const fine=solid(pots,w,h,Math.max(1,r>>1));for(let p=0;p<N;p++)if(focus[p]>127)ok[p]=fine[p]}
  const out=pots.slice();let edge=[];
  for(let p=0;p<N;p++)if(ok[p])edge.push(p);
  if(!edge.length)return out;
  while(edge.length){
    const next=[];
    for(const p of edge){const x=p%w;for(let k=0;k<4;k++){const q=k===0?(x>0?p-1:-1):k===1?(x<w-1?p+1:-1):k===2?p-w:p+w;if(q>=0&&q<N&&!ok[q]){ok[q]=1;out[q]=out[p];next.push(q)}}}
    edge=next;
  }
  return out;
}

// Smooth away grain, fur and other fine texture but keep the edges of objects sharp, so outlines follow the
// objects. A soft copy decides where the real edges are, then colors spread along rows and columns up to them.
function keepEdges(px,w,h,soft,reach){
  const N=w*h,base=blur(px,w,h,.7),ax=new Float32Array(N),ay=new Float32Array(N),row=w*3,rate=-Math.SQRT2*Math.sqrt(63)/(reach*Math.sqrt(3)*4),k=reach/60;
  let g=blur(px,w,h,soft);
  for(let round=0;round<3;round++){
    const o=round<2?base.slice():base;
    for(let y=0,p=0,i=0;y<h;y++)for(let x=0;x<w;x++,p++,i+=3){
      if(x)ax[p]=Math.exp(rate*(1+k*(Math.abs(g[i]-g[i-3])+Math.abs(g[i+1]-g[i-2])+Math.abs(g[i+2]-g[i-1]))));
      if(y)ay[p]=Math.exp(rate*(1+k*(Math.abs(g[i]-g[i-row])+Math.abs(g[i+1]-g[i+1-row])+Math.abs(g[i+2]-g[i+2-row]))));
    }
    for(let pass=0;pass<3;pass++){
      if(pass)for(let p=0;p<N;p++){ax[p]*=ax[p];ay[p]*=ay[p]} // each pass reaches half as far
      for(let y=0;y<h;y++){
        const s=y*w;
        for(let p=s+1,i=p*3;p<s+w;p++,i+=3){const a=ax[p];o[i]+=a*(o[i-3]-o[i]);o[i+1]+=a*(o[i-2]-o[i+1]);o[i+2]+=a*(o[i-1]-o[i+2])}
        for(let p=s+w-2,i=p*3;p>=s;p--,i-=3){const a=ax[p+1];o[i]+=a*(o[i+3]-o[i]);o[i+1]+=a*(o[i+4]-o[i+1]);o[i+2]+=a*(o[i+5]-o[i+2])}
      }
      for(let p=w,i=row;p<N;p++,i+=3){const a=ay[p];o[i]+=a*(o[i-row]-o[i]);o[i+1]+=a*(o[i+1-row]-o[i+1]);o[i+2]+=a*(o[i+2-row]-o[i+2])}
      for(let p=N-w-1,i=p*3;p>=0;p--,i-=3){const a=ay[p+w];o[i]+=a*(o[i+row]-o[i]);o[i+1]+=a*(o[i+1+row]-o[i+1]);o[i+2]+=a*(o[i+2+row]-o[i+2])}
    }
    g=o;
  }
  return g;
}
// Faces are small on paper. Deepen what is darker than the skin around it, so eyes, brows and mouths stay.
function deepen(f,px,w,h,face){
  let x0=w,y0=h,x1=-1,y1=-1;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(face[y*w+x]){if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;y1=y}
  if(x1<0)return;
  const pad=24;x0=Math.max(0,x0-pad);y0=Math.max(0,y0-pad);x1=Math.min(w-1,x1+pad);y1=Math.min(h-1,y1+pad);
  const W=x1-x0+1,H=y1-y0+1,part=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)part.set(px.subarray(((y+y0)*w+x0)*4,((y+y0)*w+x0+W)*4),y*W*4);
  const around=blur(part,W,H,14);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const p=(y+y0)*w+x+x0,t=face[p]/255;if(!t)continue;
    const i=p*3,j=(y*W+x)*3,d=.3*(f[i]-around[j])+.59*(f[i+1]-around[j+1])+.11*(f[i+2]-around[j+2]),v=d*t*(d<0?.9:.22);
    for(let c=0;c<3;c++)f[i+c]=Math.min(255,Math.max(0,f[i+c]+v));
  }
}

function art(d){
  const {w,h,focus,face,limit,soft,reach,minArea,minPt}=d,N=w*h,px=grade(d.px,w,h),small=ready(d.small);
  let colors=d.colors||paints(small,limit);
  const use=d.colors?subset(small,colors,limit):colors.map((c,i)=>i);
  // Smooth lightly inside detail spots and more elsewhere.
  const b=keepEdges(px,w,h,soft,reach);
  if(focus){const f=blur(px,w,h,Math.max(.6,soft*.41));if(face)deepen(f,px,w,h,face);for(let p=0;p<N;p++){const t=focus[p]/255;for(let c=0;c<3;c++)b[p*3+c]+=(f[p*3+c]-b[p*3+c])*t}}
  let pots=new Uint8Array(N);
  const L=labs(colors),q=new Float32Array(3);
  for(let p=0;p<N;p++){lab(b[p*3]+.5|0,b[p*3+1]+.5|0,b[p*3+2]+.5|0,q,0);let bj=0,bd=Infinity;for(const j of use){const v=(q[0]-L[j*3])**2+(q[1]-L[j*3+1])**2+(q[2]-L[j*3+2])**2;if(v<bd){bd=v;bj=j}}pots[p]=bj}
  pots=majority(pots,w,h,colors.length,d.tidy,focus);
  pots=majority(brushable(pots,w,h,d.brush,focus),w,h,colors.length,d.brush,focus);
  const spot=ids=>{ // share of each region that lies in a detail spot
    if(!focus)return null;
    let n=0;for(let p=0;p<N;p++)if(ids[p]>n)n=ids[p];
    const s=new Float64Array(n+1),c=new Float64Array(n+1);for(let p=0;p<N;p++){s[ids[p]]+=focus[p];c[ids[p]]++}
    return s.map((v,i)=>c[i]?v/c[i]/255:0);
  };
  // A region that stands out from its surroundings, such as an eye, may be smaller than a faint one.
  const areaPx=minArea*PPI*PPI;
  let f=spot(components(pots,w,h).ids);
  pots=merge(pots,w,h,areaPx*1.2,colors,(u,size,dist)=>size>=areaPx*(1.2-.75*Math.min(1,Math.max(0,(dist-25)/70)))*(f?1-.75*f[u]:1));
  // Then make sure every number fits at a readable size; fold in slivers where none does.
  const room=(s,n)=>s/(n>9?1.25:1.7)*(n>9?1.6:2.15)*72/PPI; // point size that fits the widest spot, for the narrow digits font
  let labels;
  for(let round=0;round<9;round++){
    const L=place(pots,w,h),n=L.values.length-1,thin=new Uint8Array(n+1),size0=new Float64Array(n+1);
    labels=L.labels;f=spot(L.ids);let any=0;
    for(let i=0;i<labels.length;i+=5){const r=labels[i+4],need=f&&f[r]>.5?Math.min(minPt,6):minPt;if(room(labels[i+3],labels[i+2])<need&&n>1){thin[r]=1;any=1}}
    if(!any||round===8)break;
    for(let p=0;p<N;p++)size0[L.ids[p]]++;
    pots=merge(pots,w,h,Infinity,colors,(u,size)=>!thin[u]||size!==size0[u]);
  }
  if(!d.colors){ // number the picture's own paints without gaps
    const map=new Map();for(let j=0;j<colors.length;j++)if(pots.includes(j))map.set(j,map.size);
    for(let p=0;p<N;p++)pots[p]=map.get(pots[p]);
    for(let i=0;i<labels.length;i+=5)labels[i+2]=map.get(labels[i+2]-1)+1;
    colors=colors.filter((c,j)=>map.has(j));
  }
  // Labels become x, y, number, point size at print size.
  const tags=new Float32Array(labels.length/5*4);let low=Infinity;
  for(let i=0,o=0;i<labels.length;i+=5,o+=4){tags[o]=labels[i];tags[o+1]=labels[i+1];tags[o+2]=labels[i+2];const s=Math.min(9,Math.max(5,room(labels[i+3],labels[i+2])));tags[o+3]=s;if(s<low)low=s}
  const area=new Array(colors.length).fill(0);for(let p=0;p<N;p++)area[pots[p]]+=1/PPI/PPI;
  return {w,h,pots,labels:tags,regions:tags.length/4,smallest:low,far:!!d.colors&&far(small,use.map(j=>colors[j]),limit),area,colors,...shapes(pots,w,h,d.smooth)};
}

// Turn the grid into smooth shared curves. Each edge between two regions is traced once, smoothed and
// simplified, then used both as an outline and as the border of the two color shapes it separates.
function shapes(pots,w,h,even){
  const W=w+1,P=W*(h+1),adj=new Int32Array(P*4),deg=new Uint8Array(P),at=(x,y)=>x<0||y<0||x>=w||y>=h?255:pots[y*w+x];
  const link=(a,b)=>{adj[a*4+deg[a]++]=b;adj[b*4+deg[b]++]=a};
  for(let y=0;y<=h;y++)for(let x=0;x<w;x++)if(at(x,y-1)!==at(x,y))link(y*W+x,y*W+x+1);
  for(let y=0;y<h;y++)for(let x=0;x<=w;x++)if(at(x-1,y)!==at(x,y))link(y*W+x,(y+1)*W+x);
  const stop=new Uint8Array(P);for(let p=0;p<P;p++)if(deg[p]&&deg[p]!==2)stop[p]=1;
  for(const p of[0,w,h*W,h*W+w])stop[p]=1;
  const take=a=>{const b=adj[a*4+(--deg[a])],o=b*4,dg=deg[b];for(let j=0;j<dg;j++)if(adj[o+j]===a){adj[o+j]=adj[o+dg-1];break}deg[b]--;return b};
  const arcs=[];
  const walk=s=>{while(deg[s]){
    const pts=[s];let a=s;while(deg[a]){a=take(a);pts.push(a);if(stop[a]||a===s)break}
    const m=Math.min(pts[0],pts[1]),x=m%W,y=(m/W)|0,flat=Math.abs(pts[0]-pts[1])===1;
    arcs.push({a:pts[0],b:pts[pts.length-1],u:flat?at(x,y-1):at(x-1,y),v:at(x,y),xy:curve(pts.map(p=>p%W),pts.map(p=>(p/W)|0),!stop[s]&&a===s,even)});
  }};
  for(let p=0;p<P;p++)if(stop[p])walk(p);
  for(let p=0;p<P;p++)if(deg[p])walk(p);
  const line=[],lineAt=[0],ring=[],ringAt=[0],ringPot=[];
  for(const c of arcs)if(c.u!==255&&c.v!==255){for(const v of c.xy)line.push(v);lineAt.push(line.length/2)}
  const by=new Map();
  for(const c of arcs)for(const k of[c.u,c.v])if(k!==255){if(!by.has(k))by.set(k,[]);by.get(k).push(c)}
  for(const [pot,list] of [...by].sort((a,b)=>a[0]-b[0])){
    const ends=new Map(),used=new Set(),add=(p,c)=>{if(!ends.has(p))ends.set(p,[]);ends.get(p).push(c)};
    for(const c of list){add(c.a,c);if(c.b!==c.a)add(c.b,c)}
    for(const first of list){
      if(used.has(first))continue;
      used.add(first);for(const v of first.xy)ring.push(v);
      let end=first.b;
      while(end!==first.a){
        const c=ends.get(end).find(c=>!used.has(c)&&c.a!==c.b);if(!c)break;
        used.add(c);const m=c.xy.length/2;
        if(c.a===end){for(let i=1;i<m;i++)ring.push(c.xy[2*i],c.xy[2*i+1]);end=c.b}
        else{for(let i=m-2;i>=0;i--)ring.push(c.xy[2*i],c.xy[2*i+1]);end=c.a}
      }
      ringAt.push(ring.length/2);ringPot.push(pot);
    }
  }
  return {line:new Float32Array(line),lineAt:new Uint32Array(lineAt),ring:new Float32Array(ring),ringAt:new Uint32Array(ringAt),ringPot:new Uint8Array(ringPot)};
}

// Average along a line, then add back what that took off its bends, so shapes don't shrink. Ends stay put.
function flow(A,loop,sd){
  const n=A.length,m=n-1;if(n<4)return A;
  sd=Math.max(.6,Math.min(sd,loop?m/9:m/4));
  const r=Math.ceil(sd*3),k=new Float64Array(2*r+1);let t=0;for(let i=-r;i<=r;i++)t+=k[i+r]=Math.exp(-i*i/(2*sd*sd));
  const pass=A=>{
    const e=new Float64Array(n+2*r),o=new Float64Array(n);
    for(let i=0;i<n;i++)e[i+r]=A[i];
    for(let i=1;i<=r;i++){e[r-i]=loop?A[((m-i)%m+m)%m]:2*A[0]-e[r+i];e[r+m+i]=loop?A[i%m]:2*A[m]-e[r+m-i]}
    for(let i=0;i<n;i++){let v=0;for(let j=0;j<=2*r;j++)v+=k[j]*e[i+j];o[i]=v/t}
    if(!loop){o[0]=A[0];o[m]=A[m]}
    return o;
  };
  const a=pass(A),b=pass(A.map((v,i)=>v-a[i]));
  return a.map((v,i)=>v+b[i]);
}
// Turn pixel steps into one even stroke between corners, then drop points on straight runs.
function curve(X,Y,loop,even){
  let n=X.length;
  if(n>3){
    X=flow(Float64Array.from(X),loop,1.3);Y=flow(Float64Array.from(Y),loop,1.3);
    // A corner turns clearly within a few steps and is the sharpest point nearby. Small loops have none.
    const s=6,m=n-1,turn=new Float64Array(n),at=i=>loop?(i+m)%m:i,cut=[];
    if(n>(loop?10:2)*s)for(let i=loop?0:s;i<(loop?m:n-s);i++){
      const a=at(i-s),b=at(i+s),ux=X[i]-X[a],uy=Y[i]-Y[a],vx=X[b]-X[i],vy=Y[b]-Y[i];turn[i]=Math.abs(Math.atan2(ux*vy-uy*vx,ux*vx+uy*vy));
    }
    for(let i=0;i<(loop?m:n);i++)if(turn[i]>.9){let top=true;for(let j=1;j<=s;j++){const a=loop?at(i-j):Math.max(0,i-j),b=loop?at(i+j):Math.min(m,i+j);if((a!==i&&turn[a]>=turn[i])||turn[b]>turn[i])top=false}if(top)cut.push(i)}
    if(loop&&!cut.length){X=flow(X,true,even);Y=flow(Y,true,even)}
    else{
      if(loop){const q=cut[0],spin=A=>Float64Array.from({length:n},(_,i)=>A[(q+i)%m]);X=spin(X);Y=spin(Y);for(let i=0;i<cut.length;i++)cut[i]-=q}
      const ends=[0,...cut.filter(i=>i>0&&i<m),m];
      for(let j=1;j<ends.length;j++){const a=ends[j-1],b=ends[j]+1;X.set(flow(X.slice(a,b),false,even),a);Y.set(flow(Y.slice(a,b),false,even),a)}
    }
  }
  const keep=new Uint8Array(n),st=[];keep[0]=keep[n-1]=1;
  if(loop&&n>4){const m=n>>1;keep[m]=1;st.push([0,m],[m,n-1])}else st.push([0,n-1]);
  while(st.length){
    const [a,b]=st.pop(),dx=X[b]-X[a],dy=Y[b]-Y[a],len=Math.hypot(dx,dy);let far=.1,at=-1;
    for(let i=a+1;i<b;i++){const t=len?Math.abs(dx*(Y[i]-Y[a])-dy*(X[i]-X[a]))/len:Math.hypot(X[i]-X[a],Y[i]-Y[a]);if(t>far){far=t;at=i}}
    if(at>0){keep[at]=1;st.push([a,at],[at,b])}
  }
  const out=[];for(let i=0;i<n;i++)if(keep[i])out.push(X[i],Y[i]);
  return out;
}

/* Finds faces so they can keep more detail. Adapted from pico.js by Nenad Markus (MIT, see vendor/pico-LICENSE.txt).
   `finder` holds many small decision trees; a square that passes all of them is a face. */
function faces(px,w,h,finder){
  const v=new DataView(finder.buffer,finder.byteOffset,finder.byteLength),leaf=1<<v.getInt32(8,true),n=v.getInt32(12,true),depth=Math.log2(leaf),trees=[];
  for(let t=0,p=16;t<n;t++){trees.push(p-4);p+=4*leaf-4+4*leaf+4} // node tests, leaf scores, then the score needed to go on
  const at=(r,c,s)=>{
    r*=256;c*=256;let sum=0,need=0;
    for(const p of trees){
      let i=1;
      for(let d=0;d<depth;d++){const q=p+4*i,a=k=>v.getInt8(q+k)*s;i=2*i+(px[(r+a(0)>>8)*w+(c+a(1)>>8)]<=px[(r+a(2)>>8)*w+(c+a(3)>>8)])}
      sum+=v.getFloat32(p+4*leaf+4*(i-leaf),true);need=v.getFloat32(p+8*leaf,true);
      if(sum<=need)return 0;
    }
    return sum-need;
  };
  let hits=[];
  for(let s=Math.max(20,Math.min(w,h)*.05);s<=Math.min(w,h);s*=1.1){
    const step=Math.max(1,s*.1|0),o=(s/2+1)|0;
    for(let r=o;r<=h-o;r+=step)for(let c=o;c<=w-o;c+=step){const q=at(r,c,s);if(q>0)hits.push([c,r,s,q])}
  }
  // Overlapping hits are one face. A real face is found many times, so weak groups are dropped.
  hits.sort((a,b)=>b[3]-a[3]);const out=[];
  while(hits.length){
    const a=hits[0],near=[],rest=[];
    for(const b of hits){
      const over=k=>Math.max(0,Math.min(a[k]+a[2]/2,b[k]+b[2]/2)-Math.max(a[k]-a[2]/2,b[k]-b[2]/2)),x=over(0)*over(1);
      (x/(a[2]*a[2]+b[2]*b[2]-x)>.2?near:rest).push(b);
    }
    const m=k=>near.reduce((t,b)=>t+b[k],0)/near.length;
    out.push({x:m(0)/w,y:m(1)/h,size:m(2)/w,score:m(3)*near.length});hits=rest;
  }
  return out.sort((a,b)=>b.score-a.score);
}
