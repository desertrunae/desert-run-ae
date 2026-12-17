/* Darb landing score: game-timed sample sections, scheduled on the existing audio clock.
 * JuliusH, Bandari (Pixabay Content License). Compiled from the exact incumbent track.
 * Rolling PCM sections preserve the source sequence; no standalone media container or route. */
const rate=44100;
const sections=[
  [132300,()=>import('./landing-section-00.js?v=1f9fdbfd5a74')],
  [441000,()=>import('./landing-section-01.js?v=0d789d07654d')],
  [441000,()=>import('./landing-section-02.js?v=d28f38110b21')],
  [441000,()=>import('./landing-section-03.js?v=08affd94c7e1')],
  [441000,()=>import('./landing-section-04.js?v=6950d5f12f93')],
  [441000,()=>import('./landing-section-05.js?v=459e1f34c976')],
  [441000,()=>import('./landing-section-06.js?v=887ac821ce45')],
  [441000,()=>import('./landing-section-07.js?v=14b9965a5c31')],
  [441000,()=>import('./landing-section-08.js?v=6e6f2812b1f1')],
  [441000,()=>import('./landing-section-09.js?v=6a4470b50a96')],
  [441000,()=>import('./landing-section-10.js?v=3c1ffdfd737a')],
  [441000,()=>import('./landing-section-11.js?v=ad0758d5fbd7')],
  [441000,()=>import('./landing-section-12.js?v=3691e7f3a332')],
  [405972,()=>import('./landing-section-13.js?v=da8abf0e4dac')]
];
const total=sections.reduce((v,x)=>v+x[0],0);
const offsets=sections.reduce((v,x)=>{v.push(v[v.length-1]+x[0]);return v;},[0]);
const bank=new Map();
function bytesOf(s){const a=atob(s), b=new Uint8Array(a.length);for(let i=0;i<a.length;i++)b[i]=a.charCodeAt(i);return b;}
async function expand(bytes){
  if(typeof DecompressionStream==='function')try{return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());}catch(_){}
  const {gunzipSync}=await import('../vendor/fflate.js?v=8cc1f687e015');return gunzipSync(bytes);
}
function section(ctx,i){
  if(bank.has(i))return bank.get(i);
  const [n,read]=sections[i];
  const ready=read().then(m=>expand(bytesOf(m.default))).then(p=>{
    if(p.length!==n*4)throw Error('Landing score section did not validate');
    const buffer=ctx.createBuffer(2,n,rate);
    for(let channel=0;channel<2;channel++){
      const to=buffer.getChannelData(channel), base=channel*n*2;
      let sample=0;for(let j=0;j<n;j++){sample=(sample+p[base+j]+256*p[base+n+j])&65535;to[j]=(sample>=32768?sample-65536:sample)/32768;}
    }
    return buffer;
  }).catch(e=>{if(bank.get(i)===ready)bank.delete(i);throw e;});
  bank.set(i,ready);
  return ready;
}
function keepNear(i){for(const k of bank.keys())if(k!==0&&k!==i&&k!==(i+1)%sections.length&&k!==(i+sections.length-1)%sections.length)bank.delete(k);}
export function warmLandingScore(ctx){
  if (!ctx) return sections[0][1]();
  return section(ctx,0).then(()=>section(ctx,1));
}
export function createLandingScore(ctx,mix){
  const gain=ctx.createGain();gain.gain.value=2/3;gain.connect(mix);
  let playing=false, token=0, parked=0, cursor=0, readyAt=0, wait=null, queue=[], pending=null, tally=0;
  const nowFrame=()=>{
    if(!playing)return parked;
    const now=ctx.currentTime;
    const active=queue.find(x=>x.start<=now&&x.end>now);
    if(active)return active.frame+(now-active.start)*rate;
    if(queue.length&&now<queue[0].start)return queue[0].frame;
    return cursor;
  };
  function fill(){
    if(!playing)return;
    const now=ctx.currentTime;
    queue=queue.filter(x=>x.end>now-.1);
    if(pending||readyAt>now+.75)return;
    const gen=token, frame=cursor|0, i=offsets.findIndex((x,j)=>j<sections.length&&x<=frame&&offsets[j+1]>frame), intra=frame-offsets[i];
    if(i<0){cursor=0;return;}
    const req=section(ctx,i);
    pending=req;
    req.then(buffer=>{
      if(token!==gen||!playing)return;
      const when=Math.max(readyAt,ctx.currentTime+.018), duration=(buffer.length-intra)/rate;
      const node=ctx.createBufferSource();node.buffer=buffer;node.connect(gain);node.start(when,intra/rate);
      node.onended=()=>node.disconnect();queue.push({start:when,end:when+duration,node,frame});
      cursor=offsets[i+1]%total;readyAt=when+duration;tally++;
      keepNear(i);section(ctx,(i+1)%sections.length).catch(()=>{});
    }).catch(()=>{}).finally(()=>{if(pending===req)pending=null;});
  }
  return {
    get paused(){return !playing||tally===0;},get currentTime(){return nowFrame()/rate;},
    play(){if(playing)return Promise.resolve();playing=true;token++;cursor=parked|0;readyAt=ctx.currentTime;fill();wait=setInterval(fill,90);return Promise.resolve();},
    pause(){if(!playing)return;parked=nowFrame()%total;playing=false;token++;pending=null;clearInterval(wait);for(const {node} of queue){try{node.stop();node.disconnect();}catch(_){}}queue=[];},
  };
}
