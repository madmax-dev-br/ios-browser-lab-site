const __G = globalThis.__iosBundle ??= { mods: Object.create(null), cache: Object.create(null), chunks: Object.create(null) };
const __base = import.meta.url;
const __def = __G.def ??= (e, map) => {
  const d = Object.create(null);
  for (const k in map) d[k] = { enumerable: true, configurable: true, get: map[k] };
  Object.defineProperties(e, d);
};
const __r = __G.req ??= (id) => {
  let e = __G.cache[id];
  if (e) return e;
  const entry = __G.mods[id];
  if (!entry) throw new Error('Bundle missing module: ' + id);
  e = __G.cache[id] = Object.create(null);
  entry[0](e, __r, { url: entry[1] });
  return e;
};
const __imp = __G.imp ??= (chunkRel, id) => {
  if (__G.mods[id]) return Promise.resolve(__r(id));
  const href = new URL(chunkRel, __base).href;
  return (__G.chunks[href] ??= import(href)).then(() => __r(id));
};
const __reg = __G.reg ??= (list) => { for (const id in list) if (!__G.mods[id]) __G.mods[id] = list[id]; };
__reg({
"engines/binary/sysimage-warm.mjs": [(__e, __r, __m) => {
__def(__e, { createSystemImageWarm: () => createSystemImageWarm });

const { CACHE_NAME, WARM_CHANNEL, cacheKeyOf, closureOf, configFiles } = __r("engines/binary/sysimage.mjs");
const hex=(buffer)=>[...new Uint8Array(buffer)].map((b)=>b.toString(16).padStart(2,'0')).join('');
const canDecompress=(format)=>{try{new DecompressionStream(format);return true;}catch{return false;}};
const idle=()=>new Promise((resolve)=>(typeof requestIdleCallback==='function'?requestIdleCallback(()=>resolve(),{timeout:2000}):setTimeout(resolve,50)));
function createSystemImageWarm({base,manifestName='manifest.json',onEvent=()=>{},concurrency=2,paused=()=>false}){
const stats={state:'idle',files:0,cached:0,fetched:0,failed:0,transferBytes:0,bytes:0,ms:0};
let queue=[],inFlight=new Map(),stopped=false,channel=null,cache=null,started=null,t0=0;
const post=(msg)=>{try{channel?.postMessage(msg);}catch{}};
async function one(item){
const{path,entry,url}=item;
if(await cache.match(cacheKeyOf(base,entry.sha256))){stats.cached++;return;}
const forms=[];
if(entry.brSize&&canDecompress('brotli'))forms.push({suffix:'.br',format:'brotli'});
if(entry.gzSize&&canDecompress('gzip'))forms.push({suffix:'.gz',format:'gzip'});
forms.push({suffix:'',format:null});
for(const form of forms){
try{
const response=await fetch(url+form.suffix,{priority:'low'});
if(!response.ok)continue;
let transfer=0;const counted=response.body.pipeThrough(new TransformStream({transform(chunk,c){transfer+=chunk.length;c.enqueue(chunk);}}));
const head=await new Response(counted).arrayBuffer();
const raw=new Uint8Array(head),decoded=form.format&&!(form.format==='gzip'&&!(raw[0]===0x1f&&raw[1]===0x8b))?new Uint8Array(await new Response(new ReadableStream({start(c){c.enqueue(raw);c.close();}}).pipeThrough(new DecompressionStream(form.format))).arrayBuffer()):raw;
if(decoded.length!==entry.size)throw new Error(`${decoded.length} bytes, the manifest says ${entry.size}`);
const digest=hex(await crypto.subtle.digest('SHA-256',decoded));if(digest!==entry.sha256)throw new Error(`sha256 ${digest} does not match the manifest`);
await cache.put(cacheKeyOf(base,entry.sha256),new Response(decoded,{headers:{'content-type':'application/octet-stream'}}));
stats.fetched++;stats.transferBytes+=transfer;stats.bytes+=decoded.length;return;
}catch(error){if(!form.format)throw new Error(`${path}: ${error.message}`);}
}
throw new Error(`${path}: no form could be fetched`);
}
async function worker(){
while(!stopped&&queue.length){
await idle();while(!stopped&&paused())await new Promise((r)=>setTimeout(r,250));if(stopped)return;
const item=queue.shift();if(!item)return;
inFlight.set(item.entry.sha256,item);
try{await one(item);}catch(error){stats.failed++;onEvent(`system image warm-up: ${error.message}`);}
finally{inFlight.delete(item.entry.sha256);post({sha256:item.entry.sha256});}
}
}
return{
stats,
start({config='release',tcache=true,sharedMemory=globalThis.crossOriginIsolated===true&&typeof SharedArrayBuffer==='function'}={}){
if(started)return started;
const tcacheField=sharedMemory?'tcacheShared':'tcache',tcacheSuffix=sharedMemory?'.shared.tcache':'.tcache';
const interactField=sharedMemory?'tcacheSharedInteract':'tcacheInteract',interactSuffix=sharedMemory?'.shared.interact.tcache':'.interact.tcache';
started=(async()=>{
if(typeof caches!=='object'||typeof crypto?.subtle?.digest!=='function'){stats.state='unavailable (no Cache API or no SubtleCrypto in this context)';return stats;}
t0=performance.now();stats.state='running';
try{channel=new BroadcastChannel(WARM_CHANNEL);}catch{channel=null;}
cache=await caches.open(CACHE_NAME);
const response=await fetch(new URL(manifestName,base),{cache:'no-cache',priority:'low'});
if(!response.ok){stats.state=`no manifest (${response.status})`;return stats;}
const manifest=await response.json(),files=configFiles(manifest,manifest.served?.configuration?.startsWith('release only')?'release':config);
if(!Array.isArray(manifest.common)||!Object.values(manifest.files).some((e)=>e?.deps)){stats.state='not offered by this system image (no dependency records)';return stats;}
const releaseBase=new URL('../system-image-release/',base).href,urlOf=(p,e)=>new URL(p.slice(1),e.variant==='release'?releaseBase:base).href;
const sidecars=[],interact=[];
for(const p of closureOf(files,manifest.common)){
const e=files[p];if(!e||e.notPublished||e.onDemand||!e.sha256)continue;
queue.push({path:p,entry:e,url:urlOf(p,e)});
if(tcache&&e[tcacheField]&&!e.link)queue.push({path:`${p}${tcacheSuffix}`,entry:e[tcacheField],url:`${urlOf(p,e)}${tcacheSuffix}`});
if(tcache&&e[interactField]&&!e.link)interact.push({path:`${p}${interactSuffix}`,entry:e[interactField],url:`${urlOf(p,e)}${interactSuffix}`});
if(e.symbols?.sha256&&!e.link)sidecars.push({path:`${p}.symbols`,entry:e.symbols,url:`${urlOf(p,e)}.symbols`});
}
queue.push(...sidecars,...interact);
stats.files=queue.length;
onEvent(`system image warm-up: ${queue.length} files of the libraries every app maps (${config}), ${concurrency} at a time while the page is idle`);
await Promise.all(Array.from({length:concurrency},worker));
stats.ms=Math.round(performance.now()-t0);
if(!stopped){stats.state='done';onEvent(`system image warm-up: done in ${stats.ms} ms: ${stats.fetched} fetched (${(stats.transferBytes/1048576).toFixed(1)} MiB transferred), ${stats.cached} already in the cache${stats.failed?`, ${stats.failed} failed`:''}`);}
return stats;
})().catch((error)=>{stats.state=`failed (${error.message})`;onEvent(`system image warm-up: ${error.message}`);return stats;}).finally(()=>{if(!inFlight.size){try{channel?.close();}catch{}}});
return started;
},
stop(){
const was=stats.state;stopped=true;queue=[];
if(was==='running')stats.state='stopped by a Run';
const shas=[...inFlight.keys()];
const text=was==='idle'?'not started':`${stats.state}: ${stats.fetched} fetched, ${stats.cached} already cached${shas.length?`, ${shas.length} still in flight (the Worker waits for them)`:''}`;
return{inFlight:shas,text};
},
};
}

}, new URL("../engines/binary/sysimage-warm.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3", __base).href],
"engines/binary/sysimage.mjs": [(__e, __r, __m) => {
__def(__e, { CACHE_NAME: () => CACHE_NAME, WARM_CHANNEL: () => WARM_CHANNEL, readDependencies: () => readDependencies, releaseOnly: () => releaseOnly, cacheKeyOf: () => cacheKeyOf, closureOf: () => closureOf, configFiles: () => configFiles, fetchManifest: () => fetchManifest, SystemImage: () => SystemImage, fetchDependencies: () => fetchDependencies });

const { selectArm64 } = __r("engines/binary/runtime/macho/macho.js");
const { gunzip, sha256Hex } = __r("engines/binary/sync-codec.mjs");
const CACHE_NAME='ios-lab-system-image-v1',WARM_CHANNEL='ios-lab-system-image-warm';
const LC_LOAD_DYLIB=0xc,LC_ID_DYLIB=0xd,LC_RPATH=0x8000001c,DEP_KINDS={0xc:'load',0x80000018:'weak',0x8000001f:'reexport',0x80000023:'upward',0x20:'lazy'};
const text=new TextDecoder();
function readDependencies(bytes){
const{bytes:thin}=selectArm64(bytes),dv=new DataView(thin.buffer,thin.byteOffset,thin.byteLength);
const out={installName:null,dylibs:[],rpaths:[]},ncmds=dv.getUint32(16,true),cstr=(at,end)=>{let e=at;while(e<end&&thin[e]!==0)e++;return text.decode(thin.subarray(at,e));};
for(let i=0,o=32;i<ncmds;i++){
const cmd=dv.getUint32(o,true),size=dv.getUint32(o+4,true);
if(DEP_KINDS[cmd])out.dylibs.push({name:cstr(o+dv.getUint32(o+8,true),o+size),kind:DEP_KINDS[cmd]});
else if(cmd===LC_ID_DYLIB)out.installName=cstr(o+dv.getUint32(o+8,true),o+size);
else if(cmd===LC_RPATH)out.rpaths.push(cstr(o+dv.getUint32(o+8,true),o+size));
o+=size;
}
void LC_LOAD_DYLIB;return out;
}
function releaseOnly(manifest){
if(/release only/i.test(manifest?.served?.configuration??''))return manifest.served.configuration;
const p=Object.entries(manifest?.files??{}).find(([,e])=>e?.notPublished)?.[0];
return p?`${p} is not published`:null;
}
const hex=(buffer)=>[...new Uint8Array(buffer)].map((b)=>b.toString(16).padStart(2,'0')).join('');
const canDecompress=(format)=>{try{new DecompressionStream(format);return true;}catch{return false;}};
const isGzip=(b)=>b.length>=2&&b[0]===0x1f&&b[1]===0x8b;
const cacheKeyOf=(base,sha256)=>new Request(new URL(`.by-hash/${sha256}`,base).href);
function closureOf(files,roots){
const canon=(p)=>files[p]?.link??p,seen=new Set(),order=[];
const level=(paths)=>{const fresh=[];for(const p0 of paths){const p=canon(p0);if(!seen.has(p)&&files[p]){seen.add(p);order.push(p);fresh.push(p);}}return fresh;};
const visit=(p)=>{for(const d of level(files[p].deps??[]))visit(d);};
for(const p of level(roots))visit(p);
return order;
}
function configFiles(manifest,config){
const files={...manifest.files};
if(config==='release')for(const[p,e]of Object.entries(manifest.release??{})){const was=files[p];files[p]={...e,installName:was?.installName??null,variant:'release'};}
return files;
}
async function fetchManifest(base,core=null){
if(core&&core!=='manifest.json'){
try{
const response=await fetch(new URL(core,base),{cache:'no-cache'});
if(response.ok){
const manifest=await response.json(),partPath=manifest.onDemandPart?.path??null;
if(typeof manifest.of==='string'&&manifest.files){
const onDemand=partPath?fetch(new URL(partPath,base),{cache:'no-cache'}).then((r)=>(r.ok?r.json():null)):null;onDemand?.catch(()=>{});
return{manifest,onDemand:onDemand??Promise.resolve({of:manifest.of,files:{}}),how:`${core}${partPath?` and ${partPath}`:''}`};
}
}
}catch{}
}
const response=await fetch(new URL('manifest.json',base),{cache:'no-cache'});
if(!response.ok)throw new Error(`the system image manifest ${new URL('manifest.json',base).pathname} answered ${response.status}: run tools/sync-binary-engine.sh`);
return{manifest:await response.json(),onDemand:null,how:'manifest.json'};
}
async function collect(stream,size,what){
const reader=stream.getReader(),chunks=[];let out=size===null?null:new Uint8Array(size),received=0;
for(;;){
const{done,value}=await reader.read();if(done)break;
if(out){if(received+value.length>size)throw new Error(`${what} is larger than the manifest says (${size} bytes)`);out.set(value,received);}else chunks.push(value);
received+=value.length;
}
if(!out){out=new Uint8Array(received);let at=0;for(const c of chunks){out.set(c,at);at+=c.length;}}
else if(received!==size)throw new Error(`${what}: ${received} bytes, the manifest says ${size}`);
return out;
}
class SystemImage{
constructor(base,{onProgress=()=>{},onEvent=()=>{},encodings={br:true,gz:true},nativeDecompression=true,sharedTcacheBlobs=null,sharedSystemBytes=null,deferCachePuts=false,preopenedCache=null,isBusy=null}={}){
this.base=base;this.onProgress=onProgress;this.onEvent=onEvent;
this.sharedTcacheBlobs=sharedTcacheBlobs;
this.sharedSystemBytes=sharedSystemBytes;
this.preopenedCache=preopenedCache;this.cacheKeys=null;this.isBusy=isBusy;
this.deferCachePuts=deferCachePuts===true;this.pendingPutQueue=[];this.pendingPutBytes=0;this.deferredBySha=new Map();this.deferPutTimer=null;this.putActive=0;this.putStreamQueue=[];
this.files={};this.dirs=new Set();this.loaded=new Map();this.sidecars=new Map();this.onDemandRead=new Set();this.warmed=new Set();this.handed=new Set();
this.native={br:nativeDecompression&&canDecompress('brotli'),gz:nativeDecompression&&canDecompress('gzip')};
this.allowed=encodings;
this.progress={received:0,total:0,files:0,done:0};
this.prefetchJobs=new Map();this.prefetchSettled=new Set();this.prefetchQueue=[];this.prefetchQueued=new Set();this.prefetchActive=0;this.prefetchConcurrency=2;this.prefetchEpoch=0;this.heldCompressed=new Map();this.prefetchedNet=new Map();
this.tcacheQueue=[];this.tcacheActive=0;this.tcacheConcurrency=2;
this.largeDecompActive=0;this.largeDecompLimit=2;this.largeDecompQueue=[];
this.prefetchedReady=new Map();this.prefetchedReadyBytes=0;this.pendingPuts=new Set();
this.prefetchStats={started:0,network:0,cache:0,failed:0,waitedForPage:0,peakInFlight:0,bytesHeldPeak:0};
const isLoopback=/^(?:https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::|\/)|file:\/\/)/.test(String(base))&&!/[?&]verify=1\b/.test(globalThis.location?.search??'');
this.stats={prefetch:this.prefetchStats,fetched:[],networkBytes:0,transferBytes:0,cacheBytes:0,networkFiles:0,cacheFiles:0,syncFetches:[],cacheAvailable:true,verified:!isLoopback&&typeof crypto?.subtle?.digest==='function',decompression:{brotli:this.native.br?'DecompressionStream':'not offered by this browser',gzip:this.native.gz?'DecompressionStream':'the page\'s own inflate (lib/inflate.js)'},fallbacks:[]};
}
async init(config='debug',{manifest:given=null,core=null}={}){
const cacheJob=(async()=>{
try{
if(this.preopenedCache){
const pre=await this.preopenedCache;
this.preopenedCache=null;
if(pre?.cache){this.cache=pre.cache;this.cacheKeys=pre.keys??null;return;}
}
this.cache=await caches.open(CACHE_NAME);
try{
const keys=await this.cache.keys();
this.cacheKeys=new Set(keys.map((r)=>r.url));
}catch{this.cacheKeys=null;}
}catch{this.cache=null;this.cacheKeys=null;this.stats.cacheAvailable=false;}
})();
const got=given??await fetchManifest(this.base,core),manifest=got.manifest;this.manifestHow=got.how;
this.files={...manifest.files};this.commonRoots=Array.isArray(manifest.common)?manifest.common:[];this.hasGraph=Object.values(manifest.files).some((e)=>Array.isArray(e?.deps));this.releaseBase=new URL('../system-image-release/',this.base).href;this.served=manifest.served??null;
const only=releaseOnly(manifest);
if(config!=='release'&&only){this.configForced=`the ${config} SwiftUI image is not served here (${only}): running the release image`;this.onEvent(`system image: ${this.configForced}`);config='release';}
this.config=config;
if(config==='release')for(const[p,e]of Object.entries(manifest.release??{})){const was=this.files[p];this.files[p]={...e,installName:was?.installName??null,variant:'release'};}
for(const[path,e]of Object.entries(this.files)){
let d=path;while((d=d.slice(0,d.lastIndexOf('/'))))this.dirs.add(d);
if(e.symbols&&!e.notPublished)this.sidecars.set(`${path}.symbols`,{...e.symbols,variant:e.variant,onDemand:true,sidecar:true});
if(e.tcache&&!e.notPublished&&!e.link)this.sidecars.set(`${path}.tcache`,{...e.tcache,variant:e.variant,onDemand:true,sidecar:true});
if(e.tcacheShared&&!e.notPublished&&!e.link)this.sidecars.set(`${path}.shared.tcache`,{...e.tcacheShared,variant:e.variant,onDemand:true,sidecar:true});
if(e.tcacheInteract&&!e.notPublished&&!e.link)this.sidecars.set(`${path}.interact.tcache`,{...e.tcacheInteract,variant:e.variant,onDemand:true,sidecar:true});
if(e.tcacheSharedInteract&&!e.notPublished&&!e.link)this.sidecars.set(`${path}.shared.interact.tcache`,{...e.tcacheSharedInteract,variant:e.variant,onDemand:true,sidecar:true});
}
this.onDemandReady=got.onDemand?this.#mergeOnDemand(manifest,got.onDemand):Promise.resolve(0);
await cacheJob;
}
async#mergeOnDemand(core,part){
let files=null;
try{const p=await part;if(p?.of===core.of&&p.files)files=p.files;}catch{}
if(!files){
const response=await fetch(new URL('manifest.json',this.base),{cache:'no-cache'}),raw=response.ok?new Uint8Array(await response.arrayBuffer()):null;
if(!raw||hex(await crypto.subtle.digest('SHA-256',raw))!==core.of)throw new Error(`the system image manifest changed while the page read it (its on-demand part is not of the same manifest${raw?'':`, and manifest.json answered ${response.status}`}): reload the page`);
files=Object.fromEntries(Object.entries(JSON.parse(text.decode(raw)).files).filter(([,e])=>e?.onDemand));
this.onEvent('system image: the on-demand part of the manifest was not the core\'s; manifest.json (the same manifest) gave its entries');
}
let n=0;
for(const[path,e]of Object.entries(files)){if(Object.hasOwn(this.files,path))continue;this.files[path]=e;n++;let d=path;while((d=d.slice(0,d.lastIndexOf('/'))))this.dirs.add(d);}
return n;
}
#entry(path){return this.files[path]??this.sidecars.get(path);}
urlOf(path){return new URL(path.slice(1),this.#entry(path)?.variant==='release'?this.releaseBase:this.base).href;}
has(path){return Object.hasOwn(this.files,path)||this.sidecars.has(path);}
canon(path){return this.files[path]?.link??path;}
identity(path){return this.canon(path);}
isDir(path){return this.dirs.has(path);}
release(path){this.loaded.delete(this.canon(path));}
#key(sha256){return cacheKeyOf(this.base,sha256);}
#listKey(){return new Request(new URL(`.by-hash/on-demand-${this.config}.json`,this.base).href);}
#plan(entry){
const plan=[];
if(entry.brSize&&this.allowed.br&&this.native.br)plan.push({suffix:'.br',enc:'br',size:entry.brSize});
if(entry.gzSize&&this.allowed.gz)plan.push({suffix:'.gz',enc:'gz',size:entry.gzSize});
plan.push({suffix:'',enc:'identity',size:entry.size});
return plan;
}
#tick(path,n){if(this.quiet?.has(path))return;const p=this.progress;p.received+=n;const now=performance.now();if(now-(this.lastReport??0)>100){this.lastReport=now;this.onProgress({path,...p});}}
async#withLargeDecompSlot(size,fn){
if(size<=1024*1024)return fn();
if(this.largeDecompActive>=this.largeDecompLimit)await new Promise((resolve)=>this.largeDecompQueue.push(resolve));
this.largeDecompActive++;
try{return await fn();}
finally{
this.largeDecompActive--;
const next=this.largeDecompQueue.shift();
if(next)next();
}
}
async#download(path,entry,form){
const response=await fetch(this.urlOf(path)+form.suffix);
if(!response.ok){if(form.enc==='identity')throw new Error(`fetching ${path} answered ${response.status}`);return{missing:response.status};}
if(form.enc==='identity'){
const buf=await response.arrayBuffer();
if(buf.byteLength!==entry.size)throw new Error(`${path}: ${buf.byteLength} bytes, the manifest says ${entry.size}`);
this.#tick(path,buf.byteLength);
return{bytes:new Uint8Array(buf),transfer:buf.byteLength,how:'uncompressed'};
}
return this.#withLargeDecompSlot(entry.size,async()=>{
const reader=response.body.getReader(),first=await reader.read();let transfer=0;
const count=(v)=>{transfer+=v.length;this.#tick(path,v.length);};
const source=new ReadableStream({
start(c){if(first.done)c.close();else{count(first.value);c.enqueue(first.value);}},
async pull(c){const{done,value}=await reader.read();if(done)c.close();else{count(value);c.enqueue(value);}},
cancel(reason){return reader.cancel(reason);},
});
const hostDecoded=form.enc==='gz'&&!first.done&&!isGzip(first.value);
let bytes,how=form.enc==='identity'?'uncompressed':hostDecoded?'gzip decoded by the server':null;
if(how)bytes=await collect(source,entry.size,path);
else if(this.native[form.enc]){bytes=await collect(source.pipeThrough(new DecompressionStream(form.enc==='gz'?'gzip':'brotli')),entry.size,`${path}${form.suffix}`);how=`${form.enc==='gz'?'gzip':'brotli'} (DecompressionStream)`;}
else{bytes=gunzip(await collect(source,null,`${path}${form.suffix}`),entry.size);how='gzip (the page\'s inflate)';}
return{bytes,transfer,how};
});
}
closure(paths){return closureOf(this.files,paths);}
commonClosure(){return this.hasGraph?this.closure(this.commonRoots):[];}
prefetch(paths){
if(this.prefetchOff||!this.hasGraph)return 0;
let n=0;
for(const p of this.closure(paths.map((x)=>this.canon(x)))){
const e=this.files[p];
if(!e||e.notPublished||e.onDemand||this.loaded.has(p)||this.pendingEnsure?.has(p)||this.prefetchJobs.has(p)||this.prefetchSettled.has(p)||this.prefetchQueued.has(p)||this.heldCompressed.has(p)||this.prefetchedNet.has(p))continue;
this.prefetchQueued.add(p);this.prefetchQueue.push(p);n++;
}
this.#pump();return n;
}
cancelPrefetch(){
this.prefetchEpoch++;
this.prefetchQueue.length=0;this.prefetchQueued.clear();this.prefetchedReady.clear();this.prefetchedReadyBytes=0;
if(this.deferPutTimer!==null){clearTimeout(this.deferPutTimer);this.deferPutTimer=null;}
}
clearPrefetchMemory(){
this.prefetchEpoch++;
this.prefetchQueue.length=0;this.prefetchQueued.clear();
this.prefetchedReady.clear();this.prefetchedReadyBytes=0;
this.heldCompressed.clear();this.prefetchedNet.clear();this.loaded.clear();
this.deferredBySha.clear();
this.tcacheReadyBlobs?.clear();this.onTcacheBlob=null;
this.symbolJobs?.clear();
this.flushDeferredPuts();
}
#scheduleDeferredFlush(delay=50){
if(this.deferPutTimer!==null||!this.pendingPutQueue.length)return;
this.deferPutTimer=setTimeout(()=>{this.deferPutTimer=null;this.#flushDeferredStep();},delay);
}
#flushDeferredStep(){
if(!this.pendingPutQueue.length){this.deferCachePuts=false;return;}
while(this.pendingPutQueue.length){
const[sha256,bytes]=this.pendingPutQueue.shift();
this.pendingPutBytes=Math.max(0,this.pendingPutBytes-(bytes?.byteLength??0));
this.deferredBySha.delete(sha256);
this.#enqueuePut(sha256,bytes);
}
this.deferCachePuts=false;
}
#pumpPutStream(){
while(this.putActive<1&&this.putStreamQueue.length){
const[sha256,bytes]=this.putStreamQueue.shift();
this.putActive++;
this.#putCacheNow(sha256,bytes);
}
}
#enqueuePut(sha256,bytes){
if(!this.cache)return;
this.cacheKeys?.add(this.#key(sha256).url);
if(this.putActive<1){
this.putActive++;
this.#putCacheNow(sha256,bytes);
}else{
this.putStreamQueue.push([sha256,bytes]);
}
}
#putCacheNow(sha256,bytes){
if(!this.cache){this.putActive=Math.max(0,this.putActive-1);return;}
const key=this.#key(sha256);
this.cacheKeys?.add(key.url);
const p=this.cache.put(key,new Response(bytes,{headers:{'content-type':'application/octet-stream'}}))
.catch(()=>{this.stats.cacheAvailable=false;})
.finally(()=>{
this.pendingPuts.delete(p);
this.putActive=Math.max(0,this.putActive-1);
this.#pumpPutStream();
});
this.pendingPuts.add(p);
}
flushDeferredPuts(){
if(this.deferPutTimer!==null){clearTimeout(this.deferPutTimer);this.deferPutTimer=null;}
this.deferCachePuts=false;
this.deferredBySha.clear();
while(this.pendingPutQueue.length){
const[sha256,bytes]=this.pendingPutQueue.shift();
this.pendingPutBytes=Math.max(0,this.pendingPutBytes-(bytes?.byteLength??0));
this.#enqueuePut(sha256,bytes);
}
}
#putCache(sha256,bytes){
if(!this.cache)return;
this.cacheKeys?.add(this.#key(sha256).url);
const len=bytes?.byteLength??0;
if(this.deferCachePuts&&len<=512*1024&&this.pendingPutBytes+len<=4*1048576){
this.deferredBySha.set(sha256,bytes);
this.pendingPutQueue.push([sha256,bytes]);
this.pendingPutBytes+=len;
return;
}
this.#enqueuePut(sha256,bytes);
}
async flushCache(){
this.flushDeferredPuts();
while(this.pendingPuts.size||this.putStreamQueue.length){
this.#pumpPutStream();
if(this.pendingPuts.size)await Promise.allSettled([...this.pendingPuts]);
else break;
}
}
#pump(){
while(this.prefetchActive<this.prefetchConcurrency&&this.prefetchQueue.length){
const p=this.prefetchQueue.shift();if(!this.prefetchQueued.delete(p))continue;
this.prefetchActive++;this.prefetchStats.started++;this.prefetchStats.peakInFlight=Math.max(this.prefetchStats.peakInFlight,this.prefetchActive);
const job=this.#prefetchOne(p,this.files[p]).catch((error)=>{this.prefetchStats.failed++;this.onEvent(`system image: prefetch of ${p} failed (${error.message}); it is fetched when the loader asks for it`);return null;})
.finally(()=>{this.prefetchActive--;this.prefetchJobs.delete(p);this.prefetchSettled.add(p);this.#pump();});
this.prefetchJobs.set(p,job);
}
}
async#prefetchOne(path,entry){
const started=performance.now(),epoch=this.prefetchEpoch;
(this.requested??=new Set()).add(path);if(this.prefetchTcache)this.ensureTcache(path);
if(this.prefetchSymbols===true||this.prefetchSymbols==='beside')this.ensureSymbols(path);
const ramSys=this.sharedSystemBytes&&!entry.sidecar?this.sharedSystemBytes.get(entry.sha256):null;
if(ramSys&&ramSys.byteLength===entry.size){
this.prefetchStats.cache++;
const got={bytes:ramSys,transfer:0,how:'cache',source:'cache'};
if(epoch===this.prefetchEpoch&&this.prefetchedReadyBytes+got.bytes.length<=8*1048576){
this.prefetchedReady.set(path,got);
this.prefetchedReadyBytes+=got.bytes.length;
}
return got;
}
if(this.cache){
const waited=await this.#waitForPage(entry.sha256);
if(waited){this.prefetchStats.waitedForPage++;this.cacheKeys?.add(this.#key(entry.sha256).url);}
const key=this.#key(entry.sha256);
if(!this.cacheKeys||this.cacheKeys.has(key.url)){
try{
const hit=await this.cache.match(key);
if(hit){
this.prefetchStats.cache++;
if(epoch===this.prefetchEpoch&&this.prefetchedReadyBytes+entry.size<=8*1048576){
const buffer=await hit.arrayBuffer();
if(buffer.byteLength===entry.size){
const u8=new Uint8Array(buffer);
if(this.sharedSystemBytes&&!entry.sidecar&&!entry.onDemand&&entry.size<=8*1048576&&((this.sharedSystemBytes._bytes??0)+u8.length<=24*1048576)){
this.sharedSystemBytes.set(entry.sha256,u8);
this.sharedSystemBytes._bytes=(this.sharedSystemBytes._bytes??0)+u8.length;
}
const got={bytes:u8,transfer:0,how:'cache',source:'cache'};
if(epoch===this.prefetchEpoch){
this.prefetchedReady.set(path,got);
this.prefetchedReadyBytes+=got.bytes.length;
}
return got;
}
}
return null;
}
}catch{}
}
const got=await this.#fetchVerified(path,entry);
this.#putCache(entry.sha256,got.bytes);
if(this.sharedSystemBytes&&!entry.sidecar&&!entry.onDemand&&entry.size<=8*1048576&&((this.sharedSystemBytes._bytes??0)+got.bytes.length<=24*1048576)){
this.sharedSystemBytes.set(entry.sha256,got.bytes);
this.sharedSystemBytes._bytes=(this.sharedSystemBytes._bytes??0)+got.bytes.length;
}
if(epoch===this.prefetchEpoch&&this.prefetchedReadyBytes+got.bytes.length<=8*1048576){
this.prefetchedReady.set(path,got);
this.prefetchedReadyBytes+=got.bytes.length;
}
this.prefetchStats.network++;this.prefetchedNet.set(path,{transfer:got.transfer,how:got.how,ms:performance.now()-started});
return got;
}
const form=this.#plan(entry)[0],raw=await this.#downloadRaw(path,form);
if(raw.missing)return null;
this.heldCompressed.set(path,{raw:raw.bytes,form,ms:performance.now()-started});this.prefetchStats.network++;
const held=[...this.heldCompressed.values()].reduce((a,h)=>a+h.raw.length,0);this.prefetchStats.bytesHeldPeak=Math.max(this.prefetchStats.bytesHeldPeak,held);
return null;
}
async#waitForPage(sha256){
if(!this.pageInFlight?.has(sha256))return false;
this.pageWaits??=new Map();
if(!this.pageWaits.has(sha256)){
this.pageWaits.set(sha256,new Promise((resolve)=>{
let channel=null,poll=null;const t0=performance.now();
const done=()=>{clearInterval(poll);try{channel?.close();}catch{}this.pageInFlight.delete(sha256);resolve(true);};
try{channel=new BroadcastChannel(WARM_CHANNEL);channel.onmessage=(e)=>{if(e.data?.sha256===sha256)done();};}catch{}
poll=setInterval(()=>{if(performance.now()-t0>60000){done();return;}this.cache?.match(this.#key(sha256)).then((hit)=>{if(hit)done();},()=>{});},250);
}));
}
return this.pageWaits.get(sha256);
}
async#downloadRaw(path,form){
const response=await fetch(this.urlOf(path)+form.suffix);
if(!response.ok)return{missing:response.status};
const reader=response.body.getReader(),chunks=[];let n=0;
for(;;){const{done,value}=await reader.read();if(done)break;chunks.push(value);n+=value.length;this.#tick(path,value.length);}
const bytes=new Uint8Array(n);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length;}
return{bytes};
}
async#decodeHeld(path,entry){
const h=this.heldCompressed.get(path);if(!h)return null;this.heldCompressed.delete(path);
try{
let bytes,how;
if(h.form.enc==='identity'||(h.form.enc==='gz'&&!isGzip(h.raw))){bytes=h.raw;how=h.form.enc==='identity'?'uncompressed':'gzip decoded by the server';}
else if(this.native[h.form.enc]){bytes=await collect(new ReadableStream({start(c){c.enqueue(h.raw);c.close();}}).pipeThrough(new DecompressionStream(h.form.enc==='gz'?'gzip':'brotli')),entry.size,`${path}${h.form.suffix}`);how=`${h.form.enc==='gz'?'gzip':'brotli'} (DecompressionStream)`;}
else{bytes=gunzip(h.raw,entry.size);how='gzip (the page\'s inflate)';}
if(bytes.length!==entry.size)throw new Error(`${bytes.length} bytes, the manifest says ${entry.size}`);
if(this.stats.verified){const digest=hex(await crypto.subtle.digest('SHA-256',bytes));if(digest!==entry.sha256)throw new Error(`sha256 ${digest} does not match the manifest (${entry.sha256})`);}
return{bytes,transfer:h.raw.length,how};
}catch(error){this.stats.fallbacks.push(`${path}${h.form.suffix} (prefetched): ${error.message}`);this.onEvent(`system image: ${path}${h.form.suffix} prefetched could not be used (${error.message}); fetched again`);return null;}
}
async ensure(path){
path=this.canon(path);
if(this.loaded.has(path))return this.loaded.get(path);
if(this.pendingEnsure?.has(path))return this.pendingEnsure.get(path);
this.prefetchQueued.delete(path);
const entry=this.files[path];if(!entry)return null;
if(entry.notPublished)throw new Error(`${path} is not served by this site: ${entry.notPublished}`);
(this.requested??=new Set()).add(path);if(this.prefetchTcache)this.ensureTcache(path);
if(this.prefetchSymbols===true||this.prefetchSymbols==='beside')this.ensureSymbols(path);
const job=this.#ensure(path,entry);(this.pendingEnsure??=new Map()).set(path,job);
try{return await job;}finally{this.pendingEnsure.delete(path);}
}
async#fetchVerified(path,entry){
const plan=this.#plan(entry),counted=!this.quiet?.has(path);if(counted){this.progress.files++;this.progress.total+=plan[0].size;}
try{
for(const form of plan){
try{
const got=await this.#download(path,entry,form);
if(got.missing){this.stats.fallbacks.push(`${path}${form.suffix}: ${got.missing}`);this.onEvent(`system image: ${path}${form.suffix} answered ${got.missing}; trying the next form`);continue;}
if(this.stats.verified){const digest=hex(await crypto.subtle.digest('SHA-256',got.bytes));if(digest!==entry.sha256)throw new Error(`sha256 ${digest} does not match the manifest (${entry.sha256})`);}
return got;
}catch(error){
if(form.enc==='identity')throw new Error(`${path}: ${error.message}`);
this.stats.fallbacks.push(`${path}${form.suffix}: ${error.message}`);this.onEvent(`system image: ${path}${form.suffix} could not be used (${error.message}); trying the next form`);
}
}
throw new Error(`${path}: no form could be fetched`);
}finally{if(counted)this.progress.done++;}
}
async#ensure(path,entry){
const started=performance.now();let bytes=null,source='network',how='cache',transfer=0,prefetched=false;
const job=this.prefetchJobs.get(path);
if(job){const got=await job;if(got?.bytes){({bytes,transfer,how}=got);source=got.source??'network';prefetched=true;if(this.prefetchedReady.delete(path))this.prefetchedReadyBytes=Math.max(0,this.prefetchedReadyBytes-got.bytes.length);this.prefetchedNet.delete(path);}}
if(!bytes&&this.prefetchedReady.has(path)){
const got=this.prefetchedReady.get(path);this.prefetchedReady.delete(path);this.prefetchedReadyBytes=Math.max(0,this.prefetchedReadyBytes-got.bytes.length);
({bytes,transfer,how}=got);prefetched=true;source=got.source??'network';this.prefetchedNet.delete(path);
}
if(!bytes&&this.sharedSystemBytes&&!entry.sidecar){
const b=this.sharedSystemBytes.get(entry.sha256);
if(b&&b.byteLength===entry.size){bytes=b;source='cache';}
}
if(!bytes&&this.deferredBySha.has(entry.sha256)){const b=this.deferredBySha.get(entry.sha256);if(b.byteLength===entry.size){bytes=b;source='cache';}}
if(!bytes&&this.cache&&!this.prefetchJobs.has(path)&&await this.#waitForPage(entry.sha256)){this.prefetchStats.waitedForPage++;this.cacheKeys?.add(this.#key(entry.sha256).url);}
if(!bytes&&this.cache){
const key=this.#key(entry.sha256);
if(!this.cacheKeys||this.cacheKeys.has(key.url)){
try{const hit=await this.cache.match(key);if(hit){const buffer=await hit.arrayBuffer();if(buffer.byteLength===entry.size){bytes=new Uint8Array(buffer);source='cache';}}}catch{}
}
}
const net=this.prefetchedNet.get(path);
if(bytes&&source==='cache'&&net){this.prefetchedNet.delete(path);source='network';({transfer,how}=net);prefetched=true;}
if(!bytes&&this.heldCompressed.has(path)){const got=await this.#decodeHeld(path,entry);if(got){({bytes,transfer,how}=got);prefetched=true;}}
if(!bytes){
({bytes,transfer,how}=await this.#fetchVerified(path,entry));
this.#putCache(entry.sha256,bytes);
}
if(bytes&&this.cache&&this.sharedSystemBytes&&!entry.sidecar&&!entry.onDemand&&entry.size<=8*1048576&&!this.sharedSystemBytes.has(entry.sha256)&&((this.sharedSystemBytes._bytes??0)+bytes.length<=24*1048576)){
this.sharedSystemBytes.set(entry.sha256,bytes);
this.sharedSystemBytes._bytes=(this.sharedSystemBytes._bytes??0)+bytes.length;
}
if(prefetched)how=`${how}, prefetched`;
const ms=performance.now()-started;
this.stats.fetched.push({path,size:entry.size,transfer,ms,source,how,...(prefetched?{prefetched:true}:{})});
if(source==='network'){this.stats.networkBytes+=entry.size;this.stats.transferBytes+=transfer;this.stats.networkFiles++;}else{this.stats.cacheBytes+=entry.size;this.stats.cacheFiles++;}
this.onEvent(`system image: ${path} ${(entry.size/1048576).toFixed(2)} MiB from the ${source}${source==='network'?` (${how}, ${(transfer/1048576).toFixed(2)} MiB transferred)`:''} in ${ms.toFixed(0)} ms`);
this.loaded.set(path,bytes);return bytes;
}
get tcacheSuffix(){return this.tcacheShared===true?'.shared.tcache':'.tcache';}
tcacheBlobNow(path){
const canon=this.canon(path);
const ready=this.tcacheReadyBlobs?.get(canon);
if(ready)return ready;
return this.sharedTcacheBlobs?.get(`${canon}${this.tcacheSuffix}`)??null;
}
ensureTcache(path){
const canon=this.canon(path),p=`${canon}${this.tcacheSuffix}`,entry=this.sidecars.get(p);if(!entry)return Promise.resolve(null);
this.tcacheJobs??=new Map();if(this.tcacheJobs.has(p))return this.tcacheJobs.get(p);
const ramHit=this.sharedTcacheBlobs?.get(p);
if(ramHit){
(this.tcacheReadyBlobs??=new Map()).set(canon,ramHit);
const job=Promise.resolve(ramHit);
this.tcacheJobs.set(p,job);
return job;
}
const runEnsure=()=>this.#ensure(p,entry).then((b)=>{
this.loaded.delete(p);
if(b){
(this.tcacheReadyBlobs??=new Map()).set(canon,b);
if(this.sharedTcacheBlobs&&((this.sharedTcacheBlobs._bytes??0)+b.length<=16*1048576)){
this.sharedTcacheBlobs.set(p,b);
this.sharedTcacheBlobs._bytes=(this.sharedTcacheBlobs._bytes??0)+b.length;
}
try{this.onTcacheBlob?.(canon,b);}catch{}
}
return b;
}).catch((error)=>{this.onEvent(`system image: ${p} could not be read (${error.message}); this image translates without its shipped cache`);return null;});
const pumpTcache=()=>{
while(this.tcacheActive<this.tcacheConcurrency&&this.tcacheQueue.length){
const next=this.tcacheQueue.shift();
this.tcacheActive++;
next();
}
};
const job=new Promise((resolve)=>{
this.tcacheQueue.push(()=>{
runEnsure().then(resolve).finally(()=>{this.tcacheActive--;pumpTcache();});
});
pumpTcache();
});
this.tcacheJobs.set(p,job);return job;
}
startTcaches(){
this.prefetchTcache=true;let n=0;
for(const p of this.requested??[])if(!this.tcacheJobs?.has(`${this.canon(p)}${this.tcacheSuffix}`)&&this.sidecars.has(`${this.canon(p)}${this.tcacheSuffix}`)){this.ensureTcache(p);n++;}
return n;
}
ensureSymbols(path){
const p=`${this.canon(path)}.symbols`,entry=this.sidecars.get(p);if(!entry||this.loaded.has(p))return Promise.resolve(null);
this.symbolJobs??=new Map();if(this.symbolJobs.has(p))return this.symbolJobs.get(p);
const job=this.#ensure(p,entry).catch((error)=>{this.onEvent(`system image: ${p} could not be read ahead (${error.message}); the loader reads it when it names an address`);return null;});
this.symbolJobs.set(p,job);return job;
}
symbolHints(path){const e=this.sidecars.get(path);return e?.sidecar&&typeof e.low==='string'?{low:e.low,at:e.at??{}}:null;}
isLoaded(path){return this.loaded.has(this.canon(path));}
startSymbols(){
let n=0;
for(const p of this.requested??[]){const side=`${this.canon(p)}.symbols`;if(this.sidecars.has(side)&&!this.symbolJobs?.has(side)&&!this.handed.has(side)){this.ensureSymbols(p);n++;}}
return n;
}
async symbolsReady(){let n=0;const jobs=[...(this.symbolJobs?.values()??[])];this.symbolJobs?.clear();for(const job of jobs)if(await job)n++;return n;}
get tcacheInteractSuffix(){return this.tcacheShared===true?'.shared.interact.tcache':'.interact.tcache';}
hasTcacheInteract(){for(const p of this.requested??[])if(this.sidecars.has(`${this.canon(p)}${this.tcacheInteractSuffix}`))return true;return false;}
async interactTcaches({concurrency=2}={}){
const todo=[...new Set([...(this.requested??[])].map((p)=>this.canon(p)))].filter((p)=>this.sidecars.has(`${p}${this.tcacheInteractSuffix}`)),out=new Map();
const one=async(path)=>{
const p=`${path}${this.tcacheInteractSuffix}`;
const ramHit=this.sharedTcacheBlobs?.get(p);
if(ramHit){out.set(path,ramHit);return;}
(this.quiet??=new Set()).add(p);
const b=await this.#ensure(p,this.sidecars.get(p)).catch((error)=>{this.onEvent(`system image: ${p} could not be read (${error.message}); its interaction code is translated when it runs`);return null;});
this.loaded.delete(p);
if(b){
if(this.sharedTcacheBlobs&&((this.sharedTcacheBlobs._bytes??0)+b.length<=16*1048576)){
this.sharedTcacheBlobs.set(p,b);
this.sharedTcacheBlobs._bytes=(this.sharedTcacheBlobs._bytes??0)+b.length;
}
out.set(path,b);
}
};
const queue=todo.slice();await Promise.all(Array.from({length:Math.max(1,Math.min(concurrency,queue.length))},async()=>{while(queue.length)await one(queue.shift());}));
return out;
}
async tcacheReady(){
const out=new Map(),jobs=[...(this.tcacheJobs?.entries()??[])];
this.tcacheJobs?.clear();
for(const[p,job]of jobs){const b=await job;this.loaded.delete(p);if(b)out.set(p.slice(0,-(p.endsWith('.shared.tcache')?'.shared.tcache':'.tcache').length),b);}
this.tcacheReadyBlobs?.clear();
return out;
}
async warmOnDemand(){
if(!this.cache)return 0;let n=0;
try{
const listKey=this.#listKey();
if(this.cacheKeys&&!this.cacheKeys.has(listKey.url))return 0;
await this.onDemandReady;
const list=await(await this.cache.match(listKey))?.json()??[];
await Promise.all(list.map(async(path)=>{
const e=this.#entry(path);if(!e||this.loaded.has(path)||this.requested?.has(path))return;
const key=this.#key(e.sha256);
if(this.cacheKeys&&!this.cacheKeys.has(key.url))return;
const hit=await this.cache.match(key);if(!hit)return;const b=new Uint8Array(await hit.arrayBuffer());if(b.length===e.size){this.warmed.add(path);this.loaded.set(path,b);this.stats.cacheBytes+=b.length;this.stats.cacheFiles++;n++;}
}));
}catch{}
return n;
}
async recordOnDemand(){
if(!this.cache||!this.onDemandRead.size)return;
try{const listKey=this.#listKey();const was=await(await this.cache.match(listKey))?.json()??[];const all=[...new Set([...was,...this.onDemandRead])];this.cacheKeys?.add(listKey.url);await this.cache.put(listKey,new Response(JSON.stringify(all),{headers:{'content-type':'application/json'}}));}catch{}
}
bytes(path){
path=this.canon(path);
const have=this.loaded.get(path);if(have){if(this.#entry(path)?.onDemand||this.warmed.has(path))this.onDemandRead.add(path);this.handed.add(path);return have;}
const entry=this.#entry(path);if(!entry||entry.notPublished)return null;
const started=performance.now();let bytes=null,transfer=0,how=null;
try{this.onSyncFetch?.(path,entry.size);}catch{}
for(const form of this.#plan(entry).filter((f)=>f.enc!=='br')){
const request=new XMLHttpRequest();request.open('GET',this.urlOf(path)+form.suffix,false);request.responseType='arraybuffer';
try{request.send();}catch(error){this.stats.fallbacks.push(`${path}${form.suffix}: ${error.message}`);continue;}
if(request.status!==200){this.stats.fallbacks.push(`${path}${form.suffix}: ${request.status}`);continue;}
const body=new Uint8Array(request.response);
try{
const out=form.enc==='gz'&&isGzip(body)?gunzip(body,entry.size):body;
if(out.length!==entry.size)throw new Error(`${out.length} bytes, the manifest says ${entry.size}`);
const digest=sha256Hex(out);if(digest!==entry.sha256)throw new Error(`sha256 ${digest} does not match the manifest (${entry.sha256})`);
bytes=out;transfer=body.length;how=form.enc==='gz'?(isGzip(body)?'gzip (the page\'s inflate, in-line)':'gzip decoded by the server'):'uncompressed';break;
}catch(error){this.stats.fallbacks.push(`${path}${form.suffix}: ${error.message}`);this.onEvent(`system image: ${path}${form.suffix} could not be used (${error.message})`);}
}
try{this.onSyncFetch?.(path,entry.size,performance.now()-started);}catch{}
if(!bytes){this.onEvent(`system image: ${path} could not be fetched synchronously`);return null;}
this.loaded.set(path,bytes);this.onDemandRead.add(path);this.handed.add(path);
const ms=performance.now()-started;
this.stats.syncFetches.push({path,size:bytes.length,transfer,ms,how});this.stats.networkBytes+=bytes.length;this.stats.transferBytes+=transfer;this.stats.networkFiles++;
const putKey=this.#key(entry.sha256);this.cacheKeys?.add(putKey.url);
this.cache?.put(putKey,new Response(bytes,{headers:{'content-type':'application/octet-stream'}})).catch(()=>{});
this.onEvent(`system image: ${path} fetched synchronously (${(bytes.length/1048576).toFixed(2)} MiB, ${how}, ${(transfer/1048576).toFixed(2)} MiB transferred, ${ms.toFixed(0)} ms)${entry.onDemand?'':': the loader asked for it after start-up, so the dependency walk did not know it'}`);
return bytes;
}
}
async function fetchDependencies({image,appFiles,executable,hleNames,alwaysLoad=[]}){
const dirname=(p)=>p.slice(0,p.lastIndexOf('/'))||'/';
const normalize=(p)=>{const out=[];for(const part of p.split('/')){if(part==='..')out.pop();else if(part&&part!=='.')out.push(part);}return`/${out.join('/')}`;};
const isHle=(name)=>hleNames.includes(name)||name.startsWith('/usr/lib/system/');
const seen=new Set(),order=[],mainDir=dirname(executable);
let mainRpaths=null;
const appBytes=(p)=>(typeof appFiles.ensure==='function'?appFiles.ensure(p):Promise.resolve(appFiles.get(p)));
const visit=async(path,bytes)=>{
const deps=readDependencies(bytes);if(path===executable)mainRpaths=deps.rpaths;
const next=[];
for(const d of deps.dylibs){
if(isHle(d.name))continue;
const candidates=[];
if(d.name.startsWith('@executable_path/'))candidates.push(normalize(`${mainDir}/${d.name.slice(17)}`));
else if(d.name.startsWith('@loader_path/'))candidates.push(normalize(`${dirname(path)}/${d.name.slice(13)}`));
else if(d.name.startsWith('@rpath/'))for(const rp of[...deps.rpaths,...(mainRpaths??[])])candidates.push(normalize(`${rp.startsWith('@executable_path')?mainDir+rp.slice(16):rp.startsWith('@loader_path')?dirname(path)+rp.slice(12):rp}/${d.name.slice(7)}`));
else candidates.push(d.name);
const hit=candidates.find((c)=>appFiles.has(c)||image.has(c));
if(!hit||seen.has(hit))continue;
seen.add(hit);
if(appFiles.has(hit))next.push(appBytes(hit).then((b)=>visit(hit,b)));
else next.push(image.ensure(hit).then((b)=>{order.push(hit);return visit(hit,b);}));
}
await Promise.all(next);
};
seen.add(executable);await visit(executable,await appBytes(executable));
await Promise.all(alwaysLoad.filter((p)=>image.has(p)&&!seen.has(p)).map((p)=>{seen.add(p);return image.ensure(p).then((b)=>{order.push(p);return visit(p,b);});}));
return order;
}

}, new URL("../engines/binary/sysimage.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3", __base).href],
"engines/binary/runtime/macho/macho.js": [(__e, __r, __m) => {
__def(__e, { MH_MAGIC_64: () => MH_MAGIC_64, FAT_MAGIC: () => FAT_MAGIC, FAT_MAGIC_64: () => FAT_MAGIC_64, CPU_TYPE_ARM64: () => CPU_TYPE_ARM64, CPU_SUBTYPE_ARM64E: () => CPU_SUBTYPE_ARM64E, MH: () => MH, LC: () => LC, DYLIB_USE: () => DYLIB_USE, PLATFORM: () => PLATFORM, S: () => S, VM_PROT: () => VM_PROT, decodeName: () => decodeName, cstr: () => cstr, selectArm64: () => selectArm64, describeSlices: () => describeSlices, parseMachO: () => parseMachO, uleb: () => uleb, ulebBig: () => ulebBig, sleb: () => sleb, EXPORT: () => EXPORT, parseExportsTrie: () => parseExportsTrie, trieLookup: () => trieLookup, LazyExports: () => LazyExports, readSymbols: () => readSymbols, symtabExports: () => symtabExports });

const { APKError } = __r("engines/binary/runtime/engine/apk-error.js");
const MH_MAGIC_64=0xfeedfacf,FAT_MAGIC=0xcafebabe,FAT_MAGIC_64=0xcafebabf;
const CPU_TYPE_ARM64=0x0100000c,CPU_SUBTYPE_ARM64E=2;
const MH={EXECUTE:2,DYLIB:6,BUNDLE:8,TWOLEVEL:0x80,PIE:0x200000,HAS_TLV_DESCRIPTORS:0x800000};
const LC={
SEGMENT_64:0x19,SYMTAB:0x2,DYSYMTAB:0xb,LOAD_DYLIB:0xc,ID_DYLIB:0xd,LOAD_DYLINKER:0xe,ID_DYLINKER:0xf,UNIXTHREAD:0x5,
LOAD_WEAK_DYLIB:0x80000018,UUID:0x1b,RPATH:0x8000001c,CODE_SIGNATURE:0x1d,SEGMENT_SPLIT_INFO:0x1e,REEXPORT_DYLIB:0x8000001f,
LAZY_LOAD_DYLIB:0x20,ENCRYPTION_INFO:0x21,DYLD_INFO:0x22,DYLD_INFO_ONLY:0x80000022,LOAD_UPWARD_DYLIB:0x80000023,VERSION_MIN_MACOSX:0x24,
VERSION_MIN_IPHONEOS:0x25,FUNCTION_STARTS:0x26,DYLD_ENVIRONMENT:0x27,MAIN:0x80000028,DATA_IN_CODE:0x29,SOURCE_VERSION:0x2a,
DYLIB_CODE_SIGN_DRS:0x2b,ENCRYPTION_INFO_64:0x2c,LINKER_OPTION:0x2d,LINKER_OPTIMIZATION_HINT:0x2e,BUILD_VERSION:0x32,
DYLD_EXPORTS_TRIE:0x80000033,DYLD_CHAINED_FIXUPS:0x80000034,FILESET_ENTRY:0x80000035,ATOM_INFO:0x36,FUNCTION_VARIANTS:0x37,
FUNCTION_VARIANT_FIXUPS:0x38,TARGET_TRIPLE:0x39,LAZY_LOAD_DYLIB_INFO:0x3a,
};
const DYLIB_USE={MARKER:0x1a741800,SIZE:28,WEAK_LINK:1,REEXPORT:2,UPWARD:4,DELAYED_INIT:8};
const LC_NAME=Object.fromEntries(Object.entries(LC).map(([k,v])=>[v,'LC_'+k]));
const PLATFORM={1:'macOS',2:'iOS',3:'tvOS',4:'watchOS',5:'bridgeOS',6:'macCatalyst',7:'iOS Simulator',8:'tvOS Simulator',9:'watchOS Simulator',10:'DriverKit',11:'visionOS',12:'visionOS Simulator'};
const S={ZEROFILL:0x1,MOD_INIT_FUNC_POINTERS:0x9,MOD_TERM_FUNC_POINTERS:0xa,GB_ZEROFILL:0xc,THREAD_LOCAL_REGULAR:0x11,THREAD_LOCAL_ZEROFILL:0x12,THREAD_LOCAL_VARIABLES:0x13,THREAD_LOCAL_VARIABLE_POINTERS:0x14,THREAD_LOCAL_INIT_FUNCTION_POINTERS:0x15,INIT_FUNC_OFFSETS:0x16};
const VM_PROT={READ:1,WRITE:2,EXECUTE:4};
const { utf8: utf8text } = __r("engines/binary/runtime/engine/text.js");
const utf8=new TextEncoder();
function decodeName(bytes,at,end){let s='';for(let i=at;i<end;i++){const b=bytes[i];if(b>=0x80)return utf8text.decode(bytes.subarray(at,end));s+=String.fromCharCode(b);}return s;}
function cstr(bytes,at,end=bytes.length){let e=at;while(e<end&&bytes[e]!==0)e++;return decodeName(bytes,at,e);}
const version=v=>`${v>>>16}.${(v>>>8)&0xff}.${v&0xff}`;
function selectArm64(bytes){
const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),magic=dv.getUint32(0,false);
if(magic===FAT_MAGIC||magic===FAT_MAGIC_64){
const n=dv.getUint32(4,false),wide=magic===FAT_MAGIC_64,archs=[];
for(let i=0;i<n;i++){
const o=8+i*(wide?32:20),cputype=dv.getUint32(o,false),sub=dv.getUint32(o+4,false)&0x00ffffff;
const offset=wide?Number(dv.getBigUint64(o+8,false)):dv.getUint32(o+8,false),size=wide?Number(dv.getBigUint64(o+16,false)):dv.getUint32(o+12,false);
archs.push({cputype,sub,offset,size});
}
const plain=archs.filter(a=>a.cputype===CPU_TYPE_ARM64&&a.sub!==CPU_SUBTYPE_ARM64E);
const arm64e=archs.filter(a=>a.cputype===CPU_TYPE_ARM64&&a.sub===CPU_SUBTYPE_ARM64E);
const arm64=plain.find(a=>a.sub===0)??plain.find(a=>a.sub===1)??plain[0]??arm64e[0];
if(!arm64){
const names=archs.map(a=>a.cputype===CPU_TYPE_ARM64?(a.sub===CPU_SUBTYPE_ARM64E?'arm64e':`arm64/${a.sub}`):`cputype 0x${a.cputype.toString(16)}`);
throw new APKError(`Mach-O: the fat file has no arm64 or arm64e slice (it has ${names.join(', ')})`,{kind:'macho-arch'});
}
const sliceNames=archs.map(a=>a.cputype===CPU_TYPE_ARM64?(a.sub===CPU_SUBTYPE_ARM64E?'arm64e':a.sub===0?'arm64':`arm64/${a.sub}`):`cputype 0x${a.cputype.toString(16)}`);
const all=archs.map((a,i)=>({index:i,arch:sliceNames[i],cputype:a.cputype,subtype:a.sub,offset:a.offset,size:a.size,...slicePlatform(bytes,a.offset,a.size)}));
return{bytes:bytes.subarray(arm64.offset,arm64.offset+arm64.size),fatOffset:arm64.offset,slices:archs.length,slice:{index:archs.indexOf(arm64),of:sliceNames,subtype:arm64.sub,graded:arm64.sub===0||arm64.sub===1,all}};
}
return{bytes,fatOffset:0,slices:1};
}
function slicePlatform(bytes,offset,size){
try{
const dv=new DataView(bytes.buffer,bytes.byteOffset+offset,Math.min(size,bytes.length-offset)),magic=dv.getUint32(0,true);
if(magic!==MH_MAGIC_64&&magic!==0xfeedface)return{platform:null,minos:null};
let o=magic===MH_MAGIC_64?32:28;const n=dv.getUint32(16,true),legacy={0x24:'macOS',0x25:'iOS',0x2f:'tvOS',0x30:'watchOS'};let found=null;
for(let i=0;i<n&&o+8<=dv.byteLength;i++){
const cmd=dv.getUint32(o,true),sz=dv.getUint32(o+4,true);
if(cmd===LC.BUILD_VERSION)return{platform:PLATFORM[dv.getUint32(o+8,true)]??`platform ${dv.getUint32(o+8,true)}`,minos:version(dv.getUint32(o+12,true))};
if(legacy[cmd])found??={platform:legacy[cmd],minos:version(dv.getUint32(o+8,true))};
if(sz<8)break;o+=sz;
}
return found??{platform:null,minos:null};
}catch{return{platform:null,minos:null};}
}
const describeSlices=slice=>slice.all.map(s=>`${s.index+1} ${s.arch}${s.cputype===CPU_TYPE_ARM64?` (cpusubtype ${s.subtype})`:''} at ${s.offset}${s.platform?`, ${s.platform} ${s.minos}`:', no platform command'}`).join('; ');
function parseMachO(fileBytes,path='?'){
try{return parseMachOInner(fileBytes,path);}
catch(error){
if(error instanceof RangeError)throw new APKError(`Mach-O: ${path} is truncated or malformed (${error.message}; ${fileBytes?.length??'?'} bytes)`,{kind:'macho-format'});
throw error;
}
}
function parseMachOInner(fileBytes,path){
const{bytes,fatOffset,slice=null}=selectArm64(fileBytes);
const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
const u32=o=>dv.getUint32(o,true),u64=o=>Number(dv.getBigUint64(o,true));
if(u32(0)!==MH_MAGIC_64)throw new APKError(`Mach-O: ${path} is not a 64-bit Mach-O (magic 0x${u32(0).toString(16)})`,{kind:'macho-format'});
const cputype=u32(4),rawSubtype=u32(8),cpusubtype=rawSubtype&0x00ffffff;
if(cputype!==CPU_TYPE_ARM64)throw new APKError(`Mach-O: ${path} is for cputype 0x${cputype.toString(16)}, not arm64`,{kind:'macho-arch'});
const arm64e=cpusubtype===CPU_SUBTYPE_ARM64E;
const ptrAuthABI=(rawSubtype&0x80000000)!==0?((rawSubtype>>>24)&0x7f):null;
const m={path,bytes,fatOffset,slice,arm64e,ptrAuthABI,filetype:u32(12),flags:u32(24),segments:[],sections:[],dylibs:[],rpaths:[],commands:[],unknownCommands:[]};
const ncmds=u32(16),sizeofcmds=u32(20);let o=32;
if(32+sizeofcmds>bytes.length)throw new APKError(`Mach-O: ${path}: its load commands (${sizeofcmds} bytes) run past the end of the file (${bytes.length} bytes): truncated`,{kind:'macho-format'});
for(let i=0;i<ncmds;i++){
const cmd=u32(o),size=u32(o+4);
if(size<8||o+size>32+sizeofcmds)throw new APKError(`Mach-O: ${path}: load command ${i} of ${ncmds} (0x${cmd.toString(16)}) has size ${size} at offset ${o}, outside the ${sizeofcmds} bytes of load commands`,{kind:'macho-format'});
m.commands.push(LC_NAME[cmd]??`0x${cmd.toString(16)}`);
switch(cmd){
case LC.SEGMENT_64:{
const seg={headerOffset:o,name:cstr(bytes,o+8,o+24),vmaddr:u64(o+24),vmsize:u64(o+32),fileoff:u64(o+40),filesize:u64(o+48),maxprot:u32(o+56),initprot:u32(o+60),flags:u32(o+68),sections:[],index:m.segments.length};
const nsects=u32(o+64);
for(let s=0;s<nsects;s++){
const so=o+72+s*80;
const sect={name:cstr(bytes,so,so+16),segname:cstr(bytes,so+16,so+32),addr:u64(so+32),size:u64(so+40),offset:u32(so+48),align:u32(so+52),flags:u32(so+64),reserved1:u32(so+68),reserved2:u32(so+72),segment:seg};
sect.type=sect.flags&0xff;sect.headerOffset=so;seg.sections.push(sect);m.sections.push(sect);
}
m.segments.push(seg);break;
}
case LC.LOAD_DYLIB:case LC.LOAD_WEAK_DYLIB:case LC.REEXPORT_DYLIB:case LC.LOAD_UPWARD_DYLIB:{
const name=cstr(bytes,o+u32(o+8),o+size),d={name,cmd:LC_NAME[cmd],ordinal:m.dylibs.length+1,current:version(u32(o+16)),compatibility:version(u32(o+20))};
if(u32(o+12)===DYLIB_USE.MARKER&&u32(o+8)===DYLIB_USE.SIZE&&size>=DYLIB_USE.SIZE){
let f=u32(o+24);d.useFlags=f;
if((f&DYLIB_USE.REEXPORT)&&(f&DYLIB_USE.DELAYED_INIT))f&=~DYLIB_USE.DELAYED_INIT;
if((f&DYLIB_USE.REEXPORT)&&(f&DYLIB_USE.WEAK_LINK))f&=~DYLIB_USE.WEAK_LINK;
d.kind=f&DYLIB_USE.REEXPORT?'reexport':f&DYLIB_USE.WEAK_LINK?'weak':f&DYLIB_USE.UPWARD?'upward':'load';
d.weak=!!(f&DYLIB_USE.WEAK_LINK);d.upward=!!(f&DYLIB_USE.UPWARD);d.delayInit=!!(f&DYLIB_USE.DELAYED_INIT);
}else d.kind={[LC.LOAD_DYLIB]:'load',[LC.LOAD_WEAK_DYLIB]:'weak',[LC.REEXPORT_DYLIB]:'reexport',[LC.LOAD_UPWARD_DYLIB]:'upward'}[cmd];
m.dylibs.push(d);break;
}
case LC.LAZY_LOAD_DYLIB:(m.lazyDylibCommands??=[]).push(cstr(bytes,o+u32(o+8),o+size));break;
case LC.LAZY_LOAD_DYLIB_INFO:(m.lazyLoadDylibInfo??=[]).push([u32(o+8),u32(o+12)]);break;
case LC.FUNCTION_VARIANTS:m.functionVariants=[u32(o+8),u32(o+12)];break;
case LC.FUNCTION_VARIANT_FIXUPS:m.functionVariantFixups=[u32(o+8),u32(o+12)];break;
case LC.TARGET_TRIPLE:m.targetTriple=cstr(bytes,o+u32(o+8),o+size);break;
case LC.ID_DYLIB:m.installName=cstr(bytes,o+u32(o+8),o+size);m.currentVersion=version(u32(o+16));break;
case LC.RPATH:m.rpaths.push(cstr(bytes,o+u32(o+8),o+size));break;
case LC.LOAD_DYLINKER:m.dylinker=cstr(bytes,o+u32(o+8),o+size);break;
case LC.MAIN:m.entryoff=u64(o+8);m.stacksize=u64(o+16);break;
case LC.UNIXTHREAD:m.unixThread=true;break;
case LC.SYMTAB:m.symtab={symoff:u32(o+8),nsyms:u32(o+12),stroff:u32(o+16),strsize:u32(o+20)};break;
case LC.DYSYMTAB:m.dysymtab={ilocalsym:u32(o+8),nlocalsym:u32(o+12),iextdefsym:u32(o+16),nextdefsym:u32(o+20),iundefsym:u32(o+24),nundefsym:u32(o+28),indirectsymoff:u32(o+56),nindirectsyms:u32(o+60)};break;
case LC.DYLD_INFO:case LC.DYLD_INFO_ONLY:m.exportsFrom='LC_DYLD_INFO export area';m.dyldInfo={rebase:[u32(o+8),u32(o+12)],bind:[u32(o+16),u32(o+20)],weakBind:[u32(o+24),u32(o+28)],lazyBind:[u32(o+32),u32(o+36)],exportInfo:[u32(o+40),u32(o+44)]};break;
case LC.DYLD_CHAINED_FIXUPS:m.chainedFixups=[u32(o+8),u32(o+12)];break;
case LC.DYLD_EXPORTS_TRIE:m.exportsFrom='LC_DYLD_EXPORTS_TRIE';m.exportsTrie=[u32(o+8),u32(o+12)];break;
case LC.ENCRYPTION_INFO_64:case LC.ENCRYPTION_INFO:m.encryption={cryptoff:u32(o+8),cryptsize:u32(o+12),cryptid:u32(o+16)};break;
case LC.BUILD_VERSION:{const platform=u32(o+8);m.build={platform,platformName:PLATFORM[platform]??`platform ${platform}`,minos:version(u32(o+12)),sdk:version(u32(o+16))};break;}
case LC.VERSION_MIN_IPHONEOS:m.build??={platform:2,platformName:'iOS',minos:version(u32(o+8)),sdk:version(u32(o+12)),legacy:true};break;
case LC.CODE_SIGNATURE:m.codeSignature={dataoff:u32(o+8),datasize:u32(o+12)};break;
case LC.UUID:m.uuid=[...bytes.subarray(o+8,o+24)].map(b=>b.toString(16).padStart(2,'0')).join('');break;
case LC.FUNCTION_STARTS:m.functionStarts=[u32(o+8),u32(o+12)];break;
case LC.DATA_IN_CODE:{
const dataoff=u32(o+8),datasize=u32(o+12);m.dataInCode=[];
for(let e=dataoff;e+8<=dataoff+datasize&&e+8<=bytes.length;e+=8)m.dataInCode.push({fileoff:u32(e),length:dv.getUint16(e+4,true)});
break;
}
case LC.SOURCE_VERSION:case LC.DYLIB_CODE_SIGN_DRS:case LC.LINKER_OPTION:case LC.LINKER_OPTIMIZATION_HINT:case LC.SEGMENT_SPLIT_INFO:case LC.ATOM_INFO:break;
case LC.DYLD_ENVIRONMENT:(m.dyldEnvironment??=[]).push(cstr(bytes,o+u32(o+8),o+size));break;
default:m.unknownCommands.push(`0x${cmd.toString(16)}`);
}
o+=size;
}
if(!m.dylibs.length&&m.filetype!==7&&!(m.installName??'').startsWith('/usr/lib/system/'))m.dylibs.push({name:'/usr/lib/libSystem.B.dylib',kind:'load',ordinal:1,synthesized:true,current:'1.0.0',compatibility:'1.0.0'});
m.exports=m.exportsFrom==='LC_DYLD_EXPORTS_TRIE'?{from:m.exportsFrom,range:m.exportsTrie}:m.exportsFrom?{from:m.exportsFrom,range:m.dyldInfo.exportInfo}:{from:'LC_SYMTAB (no export trie)',range:null};
return m;
}
function uleb(bytes,at){let result=0,shift=0,b;do{b=bytes[at++];result+=(b&0x7f)*2**shift;shift+=7;}while(b&0x80);if(result>Number.MAX_SAFE_INTEGER)throw new Error(`ULEB128 value at byte ${at} is above 2^53: read it with ulebBig`);return[result,at];}
function ulebBig(bytes,at){let result=0n,shift=0n,b;do{b=bytes[at++];result|=BigInt(b&0x7f)<<shift;shift+=7n;}while(b&0x80);return[result,at];}
const exportValue=(bytes,at)=>{const[v,next]=ulebBig(bytes,at);return[v<=BigInt(Number.MAX_SAFE_INTEGER)?Number(v):v,next];};
function sleb(bytes,at){let result=0n,shift=0n,b;do{b=bytes[at++];result|=BigInt(b&0x7f)<<shift;shift+=7n;}while(b&0x80);if(b&0x40)result-=1n<<shift;return[result,at];}
const EXPORT={KIND_MASK:3,REGULAR:0,THREAD_LOCAL:1,ABSOLUTE:2,WEAK_DEFINITION:4,REEXPORT:8,STUB_AND_RESOLVER:0x10,STATIC_RESOLVER:0x20,FUNCTION_VARIANT:0x20};
function parseExportsTrie(bytes,start,size){
const out=new Map();if(!size)return out;
const end=start+size,stack=[[start,'']],seen=new Set();
while(stack.length){
const[node,prefix]=stack.pop();let p=node;
if(node>=end||seen.has(node))continue;seen.add(node);
let terminal;[terminal,p]=uleb(bytes,p);
if(terminal){
let q=p,flags;[flags,q]=uleb(bytes,q);
if(flags&EXPORT.REEXPORT){let ordinal;[ordinal,q]=uleb(bytes,q);const name=cstr(bytes,q,end);out.set(prefix,{flags,reexport:{ordinal,name:name||prefix}});}
else{let offset;[offset,q]=exportValue(bytes,q);const entry={flags,offset};if(flags&EXPORT.STUB_AND_RESOLVER){let r;[r,q]=uleb(bytes,q);entry.resolver=r;}out.set(prefix,entry);}
}
p+=terminal;
const children=bytes[p++];
for(let i=0;i<children;i++){
let e=p;while(bytes[e]!==0)e++;
const label=decodeName(bytes,p,e);p=e+1;
let child;[child,p]=uleb(bytes,p);
stack.push([start+child,prefix+label]);
}
}
return out;
}
function trieLookup(bytes,start,size,name){
if(!size)return undefined;
let ascii=true;const nlen=name.length;
for(let k=0;k<nlen;k++)if(name.charCodeAt(k)>=0x80){ascii=false;break;}
const key=ascii?null:utf8.encode(name),keyLen=ascii?nlen:key.length;
const end=start+size;let node=start,i=0,depth=0,visited=null;
while(node<end){
let p=node,terminal=bytes[p++];
if(terminal&0x80){
let r=terminal&0x7f,sh=7,b;
do{b=bytes[p++];r+=(b&0x7f)*(sh<28?(1<<sh):2**sh);sh+=7;}while(b&0x80);
terminal=r;
}
if(i===keyLen&&terminal){
let q=p,flags;[flags,q]=uleb(bytes,q);
if(flags&EXPORT.REEXPORT){let ordinal;[ordinal,q]=uleb(bytes,q);const other=cstr(bytes,q,end);return{flags,reexport:{ordinal,name:other||name}};}
let offset;[offset,q]=exportValue(bytes,q);const entry={flags,offset};if(flags&EXPORT.STUB_AND_RESOLVER){let r;[r,q]=uleb(bytes,q);entry.resolver=r;}return entry;
}
p+=terminal;if(p>=end)return undefined;
const children=bytes[p++];let next=-1;
const c0=i<keyLen?(ascii?name.charCodeAt(i):key[i]):-1;
for(let c=0;c<children&&next<0;c++){
const b0=bytes[p];
if(b0!==0&&b0!==c0){
p++;
while(p<end&&bytes[p]!==0)p++;
p++;
while(bytes[p++]&0x80){}
continue;
}
let k=0,matched=true;
if(ascii){
while(p<end&&bytes[p]!==0){if(matched&&(i+k>=keyLen||name.charCodeAt(i+k)!==bytes[p]))matched=false;p++;k++;}
}else{
while(p<end&&bytes[p]!==0){if(matched&&(i+k>=keyLen||key[i+k]!==bytes[p]))matched=false;p++;k++;}
}
p++;
let child=bytes[p++];
if(child&0x80){
let r=child&0x7f,sh=7,b;
do{b=bytes[p++];r+=(b&0x7f)*(sh<28?(1<<sh):2**sh);sh+=7;}while(b&0x80);
child=r;
}
if(matched){
if(child===0||child>size)return undefined;
const target=start+child;
if(target===node)return undefined;
if(++depth>12){
if(visited===null)visited=new Set([0,node-start]);
if(visited.has(child))return undefined;
visited.add(child);
}
next=target;i+=k;
}
}
if(next<0)return undefined;
node=next;
}
return undefined;
}
class LazyExports{
constructor(bytes,start,size,sharedCache=null){this.bytes=bytes;this.start=start;this.size=size;this.cache=sharedCache??new Map();}
get(name){let v=this.cache.get(name);if(v===undefined&&!this.cache.has(name)){v=trieLookup(this.bytes,this.start,this.size,name);this.cache.set(name,v);}return v;}
has(name){return this.get(name)!==undefined;}
}
function readSymbols(m){
if(!m.symtab)return[];
const{symoff,nsyms,stroff,strsize}=m.symtab,dv=new DataView(m.bytes.buffer,m.bytes.byteOffset,m.bytes.byteLength),out=new Array(nsyms);
for(let i=0;i<nsyms;i++){
const o=symoff+16*i,strx=dv.getUint32(o,true);
out[i]={name:strx?cstr(m.bytes,stroff+strx,stroff+strsize):'',type:m.bytes[o+4],sect:m.bytes[o+5],desc:dv.getUint16(o+6,true),value:(v=>v<=BigInt(Number.MAX_SAFE_INTEGER)?Number(v):v)(dv.getBigUint64(o+8,true))};
}
return out;
}
function symtabExports(m,textVmaddr){
const out=new Map(),d=m.dysymtab,all=readSymbols(m);
const globals=d&&d.nextdefsym?all.slice(d.iextdefsym,d.iextdefsym+d.nextdefsym):all;
for(const s of globals){if(!(s.type&0x01)||(s.type&0xe0)||(s.type&0x0e)!==0x0e||out.has(s.name))continue;out.set(s.name,{flags:s.desc&0x80?EXPORT.WEAK_DEFINITION:0,offset:s.value-textVmaddr});}
return out;
}

}, new URL("../engines/binary/runtime/macho/macho.js?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3", __base).href],
"engines/binary/sync-codec.mjs": [(__e, __r, __m) => {
__def(__e, { gunzip: () => gunzip, sha256Hex: () => sha256Hex });

const { inflateRaw } = __r("lib/inflate.js");
function gunzip(bytes,size){
if(bytes.length<18||bytes[0]!==0x1f||bytes[1]!==0x8b||bytes[2]!==8)throw new Error('not a gzip member (magic 1f 8b, method 8)');
const flg=bytes[3];let o=10;
if(flg&4)o+=2+(bytes[o]|(bytes[o+1]<<8));
if(flg&8){while(bytes[o++]!==0);}
if(flg&16){while(bytes[o++]!==0);}
if(flg&2)o+=2;
const out=inflateRaw(bytes.subarray(o,bytes.length-8),size);
const isize=(bytes[bytes.length-4]|(bytes[bytes.length-3]<<8)|(bytes[bytes.length-2]<<16)|(bytes[bytes.length-1]<<24))>>>0;
if(isize!==(size>>>0))throw new Error(`gzip trailer says ${isize} bytes, the manifest ${size}`);
return out;
}
const K=new Uint32Array([
0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
const SHA_W=new Uint32Array(64);
const SHA_TAIL=new Uint8Array(128);
const SHA_TAIL_DV=new DataView(SHA_TAIL.buffer);
function sha256Hex(bytes){
let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a;
let h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
const w=SHA_W,total=bytes.length,fullEnd=total&~63;
const compressBlock=(buf,off)=>{
for(let i=0;i<16;i++){
const p=off+(i<<2);
w[i]=((buf[p]<<24)|(buf[p+1]<<16)|(buf[p+2]<<8)|buf[p+3])>>>0;
}
for(let i=16;i<64;i++){
const s0a=w[i-15],s1a=w[i-2];
const s0=((s0a>>>7)|(s0a<<25))^((s0a>>>18)|(s0a<<14))^(s0a>>>3);
const s1=((s1a>>>17)|(s1a<<15))^((s1a>>>19)|(s1a<<13))^(s1a>>>10);
w[i]=(w[i-16]+s0+w[i-7]+s1)>>>0;
}
let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,k=h7;
for(let i=0;i<64;i++){
const S1=((e>>>6)|(e<<26))^((e>>>11)|(e<<21))^((e>>>25)|(e<<7));
const ch=(e&f)^(~e&g);
const t1=(k+S1+ch+K[i]+w[i])>>>0;
const S0=((a>>>2)|(a<<30))^((a>>>13)|(a<<19))^((a>>>22)|(a<<10));
const maj=(a&b)^(a&c)^(b&c);
const t2=(S0+maj)>>>0;
k=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
}
h0=(h0+a)>>>0;h1=(h1+b)>>>0;h2=(h2+c)>>>0;h3=(h3+d)>>>0;
h4=(h4+e)>>>0;h5=(h5+f)>>>0;h6=(h6+g)>>>0;h7=(h7+k)>>>0;
};
for(let off=0;off<fullEnd;off+=64)compressBlock(bytes,off);
const rem=total-fullEnd;
const tailLen=rem+9<=64?64:128;
SHA_TAIL.fill(0,0,tailLen);
if(rem)SHA_TAIL.set(bytes.subarray(fullEnd,total),0);
SHA_TAIL[rem]=0x80;
SHA_TAIL_DV.setUint32(tailLen-8,Math.floor(total/0x20000000),false);
SHA_TAIL_DV.setUint32(tailLen-4,(total<<3)>>>0,false);
compressBlock(SHA_TAIL,0);
if(tailLen===128)compressBlock(SHA_TAIL,64);
const hex=(x)=>(x>>>0).toString(16).padStart(8,'0');
return hex(h0)+hex(h1)+hex(h2)+hex(h3)+hex(h4)+hex(h5)+hex(h6)+hex(h7);
}

}, new URL("../engines/binary/sync-codec.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3", __base).href],
"engines/binary/runtime/engine/apk-error.js": [(__e, __r, __m) => {
__def(__e, { APKError: () => APKError });

class APKError extends Error{
constructor(message,details=null){super(message);this.name='APKError';if(details)this.details=details;}
}

}, new URL("../engines/binary/runtime/engine/apk-error.js?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3", __base).href],
"engines/binary/runtime/engine/text.js": [(__e, __r, __m) => {
__def(__e, { utf8: () => utf8 });

const decoder=new TextDecoder();
const needsCopy=bytes=>bytes?.buffer?.resizable===true||(typeof SharedArrayBuffer!=='undefined'&&bytes?.buffer instanceof SharedArrayBuffer);
const utf8=Object.freeze({decode:(bytes=new Uint8Array(0))=>decoder.decode(needsCopy(bytes)?bytes.slice():bytes)});

}, new URL("../engines/binary/runtime/engine/text.js?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3", __base).href],
});
