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
"code-browser.mjs": [(__e, __r, __m) => {
__def(__e, { parseBreakpointSpec: () => parseBreakpointSpec, createCodeBrowser: () => createCodeBrowser });

const { readContainer, parseMachO, readSymbols, libraryShortName } = __r("ios/macho.mjs");
const { readClassMetadata, classRows } = __r("ios/objc-classes.mjs");
const { shortSwiftName, shortSwiftNamesIn } = __r("swift-names.mjs");
const { parsePlist } = __r("ios/plist.mjs");
const { createPlistViewer, plistToXml } = __r("plist-viewer.mjs");
const PANES_KEY='iosweb.codePanes.v1';
const WATCH_KEY='iosweb.debugger.watch.v1';
const SYMBOL_LIMIT=200000;
const MIN_LEFT=180,MIN_RIGHT=230,MIN_CODE=260;
const hex=(n)=>(n===null||n===undefined?'—':`0x${BigInt(n).toString(16)}`);
const formatBytes=(n)=>(n<1024?`${n} B`:n<1048576?`${(n/1024).toFixed(1)} KB`:`${(n/1048576).toFixed(1)} MB`);
const shortAddr=(hexStr)=>{
if(!hexStr)return'';
const clean=String(hexStr).replace(/^0x/i,'');
return clean.length>6?clean.slice(-6):clean;
};
function parseBreakpointSpec(raw){
const expr=String(raw??'').trim();
if(!expr)return null;
if(/^0x[0-9a-f]+$/i.test(expr)){
const addr=parseInt(expr,16);
if(!Number.isSafeInteger(addr)||addr<=0)return null;
return{addr,label:`0x${addr.toString(16)}`};
}
const off=/^(.+?)\+0x([0-9a-f]+)$/i.exec(expr);
if(off){
const offset=parseInt(off[2],16);
if(!Number.isSafeInteger(offset)||offset<0)return null;
return{imagePath:off[1].trim(),offset,label:`${off[1].trim()}+0x${offset.toString(16)}`};
}
if(!expr.startsWith('_')&&!expr.startsWith('$')&&expr.includes('.')&&!expr.includes(' ')){
const lastDot=expr.lastIndexOf('.');
const cls=expr.slice(0,lastDot).trim();
const meth=expr.slice(lastDot+1).trim();
if(cls&&meth)return{className:cls,method:meth,label:`${cls}.${meth}`};
}
return{symbol:expr,label:expr};
}
function h(tag,props={},...children){
const node=document.createElement(tag);
for(const[k,v]of Object.entries(props)){
if(v===undefined||v===null||v===false)continue;
if(k==='class')node.className=v;
else if(k==='text')node.textContent=v;
else if(k.startsWith('on'))node.addEventListener(k.slice(2),v);
else node.setAttribute(k,v===true?'':String(v));
}
for(const c of children.flat())if(c!==null&&c!==undefined&&c!==false)node.append(c);
return node;
}
const SWIFT_KW=/\b(class|struct|enum|protocol|extension|func|var|let|init|deinit|static|private|public|internal|open|fileprivate|override|final|throws|async|await|return|call|get|set|some|any|Void|Bool|Int|Double|String|@interface|@implementation|@property|@end)\b/g;
const ASM_REG=/\b(x(?:[0-2]?[0-9]|30)|w(?:[0-2]?[0-9]|30)|[sdq](?:[0-2]?[0-9]|3[01])|sp|wsp|fp|lr|xzr|wzr)\b/g;
const ASM_MNEM=/^(\s*(?:0x[0-9a-f]+:\s*)?)([a-z][a-z0-9.]*)/i;
function highlightLine(text,language,findHits){
const frag=document.createDocumentFragment();
if(findHits?.length){
let cur=0;
for(const[s,e,isCur]of findHits){
if(s>cur)frag.append(text.slice(cur,s));
frag.append(h('mark',{class:`cb-hit${isCur?' is-current':''}`,text:text.slice(s,e)}));
cur=e;
}
if(cur<text.length)frag.append(text.slice(cur));
return frag;
}
let codePart=text;
let commentPart='';
const semiIdx=language==='asm'?text.indexOf('  ;'):-1;
const slashIdx=text.indexOf('//');
if(semiIdx>=0&&(slashIdx<0||semiIdx<slashIdx)){
codePart=text.slice(0,semiIdx);
commentPart=text.slice(semiIdx);
}else if(slashIdx>=0){
const before=text.slice(0,slashIdx);
if(!before.endsWith(':')){
codePart=before;
commentPart=text.slice(slashIdx);
}
}
if(language==='asm'){
const m=ASM_MNEM.exec(codePart);
if(m){
if(m[1])frag.append(h('span',{class:'t-addr',text:m[1]}));
frag.append(h('span',{class:'t-key',text:m[2]}));
const rest=codePart.slice(m[0].length);
let last=0;
for(const rm of rest.matchAll(ASM_REG)){
if(rm.index>last)frag.append(rest.slice(last,rm.index));
frag.append(h('span',{class:'t-reg',text:rm[0]}));
last=rm.index+rm[0].length;
}
if(last<rest.length)frag.append(rest.slice(last));
}else{
frag.append(codePart);
}
}else if(language==='swift'){
let last=0;
for(const km of codePart.matchAll(SWIFT_KW)){
if(km.index>last)frag.append(codePart.slice(last,km.index));
frag.append(h('span',{class:'t-key',text:km[0]}));
last=km.index+km[0].length;
}
if(last<codePart.length)frag.append(codePart.slice(last));
}else{
frag.append(codePart);
}
if(commentPart){
frag.append(h('span',{class:'t-cmt',text:shortSwiftNamesIn(commentPart)}));
}
return frag;
}
function attachSplitters(body,side,dbg){
let saved={};
try{saved=JSON.parse(localStorage.getItem(PANES_KEY)??'{}')||{};}catch{saved={};}
const save=()=>{try{localStorage.setItem(PANES_KEY,JSON.stringify(saved));}catch{}};
const mkHandle=(which)=>{
const el=h('div',{
class:`cb-splitter cb-splitter-${which}`,
tabindex:'0',
role:'separator',
'aria-orientation':'vertical',
'aria-label':which==='left'?'Resize class list':'Resize debugger',
title:'Drag to resize · double-click to reset',
});
return el;
};
const leftHandle=mkHandle('left');
const rightHandle=mkHandle('right');
body.append(leftHandle,rightHandle);
const apply=()=>{
const total=body.clientWidth||0;
if(Number.isFinite(saved.left)){
const clamped=total?Math.max(MIN_LEFT,Math.min(saved.left,total-MIN_CODE-MIN_RIGHT)):saved.left;
body.style.setProperty('--cb-left',`${Math.round(clamped)}px`);
}else body.style.removeProperty('--cb-left');
if(Number.isFinite(saved.right)){
const clamped=total?Math.max(MIN_RIGHT,Math.min(saved.right,total-MIN_CODE-MIN_LEFT)):saved.right;
body.style.setProperty('--cb-right',`${Math.round(clamped)}px`);
}else body.style.removeProperty('--cb-right');
};
const place=()=>{
const narrow=(body.clientWidth||0)<760;
const mid=(body.clientWidth||0)<1100;
leftHandle.hidden=narrow;
rightHandle.hidden=mid;
if(!leftHandle.hidden)leftHandle.style.left=`${side.offsetLeft+side.offsetWidth-4}px`;
if(!rightHandle.hidden)rightHandle.style.left=`${dbg.offsetLeft-4}px`;
};
for(const[handle,which]of[[leftHandle,'left'],[rightHandle,'right']]){
handle.addEventListener('pointerdown',(e)=>{
if(e.button!==0)return;
e.preventDefault();
const startX=e.clientX;
const startW=which==='left'?side.offsetWidth:dbg.offsetWidth;
handle.setPointerCapture?.(e.pointerId);
handle.classList.add('is-dragging');
document.body.classList.add('cb-resizing');
const move=(ev)=>{
const w=which==='left'?startW+(ev.clientX-startX):startW-(ev.clientX-startX);
saved={...saved,[which]:Math.round(w)};
apply();place();
};
const up=()=>{
handle.removeEventListener('pointermove',move);
handle.removeEventListener('pointerup',up);
handle.removeEventListener('pointercancel',up);
handle.classList.remove('is-dragging');
document.body.classList.remove('cb-resizing');
save();
};
handle.addEventListener('pointermove',move);
handle.addEventListener('pointerup',up);
handle.addEventListener('pointercancel',up);
});
handle.addEventListener('dblclick',()=>{delete saved[which];save();apply();place();});
}
const ro=typeof ResizeObserver==='function'?new ResizeObserver(()=>{apply();place();}):null;
ro?.observe(body);
apply();
requestAnimationFrame(place);
return{refresh(){apply();place();}};
}
function createCodeBrowser({
root,
getBundle,
getEngine=()=>null,
onBreakpointsChange=null,
onDebugCommand=null,
onPausedChange=null,
}){
const body=root.querySelector('.cb-body');
const countEl=root.querySelector('.cb-count');
body.classList.add('has-debugger');
const S={
info:null,
appKey:null,
loaded:null,
running:false,
paused:null,
nextBpId:1,
breakpoints:[],
sideMode:'classes',
showSystem:false,
query:'',
staticClasses:null,
staticSymbols:new Map(),
runtimeClasses:null,
expandedModules:new Set(),
searchResults:null,
filesList:null,
symbolImage:null,
symbolKind:'defined',
doc:null,
tab:'source',
history:[],
selectedLine:-1,
find:{query:'',hits:[],at:-1,hitsByLine:null},
locals:null,
threads:[],
watch:loadWatch(),
watchValues:new Map(),
note:'',
};
function loadWatch(){
try{
const list=JSON.parse(localStorage.getItem(WATCH_KEY)??'[]');
return Array.isArray(list)?list.filter((x)=>typeof x==='string').slice(0,24):[];
}catch{return[];}
}
function saveWatch(){
try{localStorage.setItem(WATCH_KEY,JSON.stringify(S.watch));}catch{}
}
const queryInput=h('input',{class:'cb-query',type:'search',placeholder:'Search classes, methods, symbols…','aria-label':'Search code',spellcheck:'false',autocomplete:'off'});
const sysCheck=h('input',{type:'checkbox',class:'cb-sys'});
const sideSearch=h('div',{class:'cb-search'},queryInput,h('label',{class:'cb-check',title:'Include system frameworks and libraries'},sysCheck,' System'));
const sideModes=['classes','files','symbols','images'].map((m)=>
h('button',{type:'button',class:'cb-mode','data-mode':m,role:'tab','aria-selected':String(m===S.sideMode),text:m[0].toUpperCase()+m.slice(1)})
);
const sideModeBar=h('div',{class:'cb-modes',role:'tablist','aria-label':'Browse mode'},...sideModes);
const sideList=h('div',{class:'cb-list',tabindex:'0',role:'tree','aria-label':'Classes and files'});
const sideStatus=h('p',{class:'cb-side-status',text:'Open an app to browse its classes.'});
const sidePane=h('div',{class:'cb-side'},sideSearch,sideModeBar,sideList,sideStatus);
const backBtn=h('button',{type:'button',class:'cb-button',text:'←',title:'Back (Alt+←)','aria-label':'Back',disabled:true});
const docTitle=h('div',{class:'cb-title',text:'Code'});
const docMeta=h('div',{class:'cb-meta',text:'Pick a class on the left, or search for any class or method.'});
const viewTabs=[
['source','Swift / ObjC'],
['disasm','Disasm'],
['info','Info'],
].map(([id,label])=>h('button',{type:'button',class:'cb-tab','data-tab':id,role:'tab','aria-selected':String(id===S.tab),hidden:true,text:label}));
const findBtn=h('button',{type:'button',class:'cb-button',text:'Find',title:'Find in current view (Ctrl+F)'});
const mainHead=h('div',{class:'cb-head'},backBtn,h('div',{class:'cb-heading'},docTitle,docMeta),h('div',{class:'cb-tabs',role:'tablist'},...viewTabs),h('div',{class:'cb-actions'},findBtn));
const findInput=h('input',{class:'cb-find-input',type:'search',placeholder:'Find in view…','aria-label':'Find in view',spellcheck:'false'});
const findCount=h('span',{class:'cb-find-count'});
const findPrev=h('button',{type:'button',class:'cb-button',text:'↑','aria-label':'Previous match'});
const findNext=h('button',{type:'button',class:'cb-button',text:'↓','aria-label':'Next match'});
const findClose=h('button',{type:'button',class:'cb-button',text:'×','aria-label':'Close find'});
const findBar=h('div',{class:'cb-find',hidden:true},findInput,findCount,findPrev,findNext,findClose);
const emptyStage=h('div',{class:'cb-empty'},
h('p',{class:'cb-empty-title',text:'Browse classes and set breakpoints in one click.'}),
h('p',{text:'Choose a Swift or Objective-C class on the left (or search by name), then click the gutter next to any method or instruction to set a breakpoint.'})
);
const codeView=h('div',{class:'cb-view',tabindex:'0',hidden:true});
const infoView=h('div',{class:'cb-info',hidden:true});
const imageView=h('div',{class:'cb-image',hidden:true});
const stage=h('div',{class:'cb-stage'},emptyStage,codeView,infoView,imageView);
const mainPane=h('div',{class:'cb-main'},mainHead,findBar,stage);
const dbgBtn=(cls,glyph,title,onclick)=>h('button',{type:'button',class:`dbg-tool ${cls}`,title,'aria-label':title,onclick},h('span',{class:'dbg-glyph','aria-hidden':'true',text:glyph}));
const dbgTools={
pause:dbgBtn('dbg-pause','❚❚','Pause execution at next instruction',()=>sendCmd('pause')),
resume:dbgBtn('dbg-resume','▶','Resume (F8)',()=>sendCmd('continue')),
over:dbgBtn('dbg-over','↷','Step over (F10)',()=>sendCmd('step-over')),
into:dbgBtn('dbg-into','↓','Step into (F11)',()=>sendCmd('step')),
out:dbgBtn('dbg-out','↑','Step out (Shift+F11)',()=>sendDebugOp('step',{mode:'out'})),
runTo:dbgBtn('dbg-run-to','⇥','Run to selected line',()=>runToSelected()),
skip:dbgBtn('dbg-skip','»','Skip current instruction (+4 bytes)',()=>sendCmd('skip')),
park:dbgBtn('dbg-park','Park','Park crashing background thread and resume',()=>sendCmd('park-thread')),
stop:dbgBtn('dbg-stop','■','Stop app',()=>sendCmd('stop')),
};
dbgTools.park.querySelector('.dbg-glyph').className='dbg-word';
dbgTools.park.hidden=true;
const dbgToolbar=h('div',{class:'dbg-toolbar',role:'toolbar','aria-label':'Debugger controls'},
dbgTools.pause,dbgTools.resume,h('span',{class:'dbg-sep','aria-hidden':'true'}),
dbgTools.over,dbgTools.into,dbgTools.out,dbgTools.runTo,
h('span',{class:'dbg-spacer'}),
dbgTools.skip,dbgTools.park,dbgTools.stop
);
const dbgStatus=h('p',{class:'dbg-status',role:'status','aria-live':'polite'});
const mkSection=(cls,title,open,...kids)=>h('details',{class:`dbg-section ${cls}`,open},h('summary',{},h('span',{class:'dbg-section-title',text:title}),h('span',{class:'dbg-section-count'})),...kids);
const bpList=h('ul',{class:'dbg-list dbg-breakpoints','aria-label':'Breakpoints'});
const bpInput=h('input',{class:'dbg-input',type:'text',placeholder:'Class.method, 0xaddr, or symbol','aria-label':'Add breakpoint',spellcheck:'false',autocomplete:'off'});
const bpForm=h('form',{
class:'dbg-bp-form',
onsubmit:(e)=>{
e.preventDefault();
const spec=parseBreakpointSpec(bpInput.value);
if(!spec)return;
addBreakpointSpec(spec);
bpInput.value='';
},
},bpInput,h('button',{type:'submit',class:'cb-button',text:'Add'}));
const bpSection=mkSection('dbg-bp-section','Breakpoints',true,bpList,h('p',{class:'dbg-hint',text:'Click the line gutter in Code (or press F9) to toggle a breakpoint.'}),bpForm);
const stackList=h('ol',{class:'dbg-list dbg-stack','aria-label':'Call stack'});
const stackSection=mkSection('dbg-stack-section','Call stack',true,stackList);
const varsList=h('ul',{class:'dbg-list dbg-vars','aria-label':'Variables and Registers'});
const watchInput=h('input',{class:'dbg-input dbg-watch-input',type:'text',placeholder:'Evaluate x0, self.count, d0…','aria-label':'Evaluate expression',spellcheck:'false',autocomplete:'off'});
const watchList=h('ul',{class:'dbg-list dbg-watch','aria-label':'Watch expressions'});
const varsSection=mkSection('dbg-vars-section','Variables & Registers',true,
h('form',{
class:'dbg-watch-form',
onsubmit:(e)=>{
e.preventDefault();
const expr=watchInput.value.trim();
if(!expr)return;
if(!S.watch.includes(expr)){S.watch.push(expr);saveWatch();}
watchInput.value='';
evaluateWatches().then(renderDebugger);
},
},watchInput),
watchList,
varsList
);
const threadsList=h('ul',{class:'dbg-list dbg-threads','aria-label':'Threads'});
const threadsSection=mkSection('dbg-threads-section','Threads',false,threadsList);
const dbgPane=h('aside',{class:'dbg','aria-label':'Debugger'},dbgToolbar,dbgStatus,bpSection,stackSection,varsSection,threadsSection);
body.replaceChildren(sidePane,mainPane,dbgPane);
const splitters=attachSplitters(body,sidePane,dbgPane);
function cleanSpecs(){
return S.breakpoints.map(({id,className,method,signature,imagePath,symbol,vmaddr,offset,addr,label,enabled})=>({
id,className,method,signature,imagePath,symbol,vmaddr,offset,addr,label,enabled,
}));
}
function emitBreakpoints(){
onBreakpointsChange?.(cleanSpecs());
}
function bpMatchesAddr(bp,addrHex,addrNum){
if(!addrHex&&!addrNum)return false;
const normHex=addrHex?String(addrHex).toLowerCase():`0x${Number(addrNum).toString(16)}`;
if(bp.resolvedAddr&&bp.resolvedAddr.toLowerCase()===normHex)return true;
if(Number.isFinite(bp.addr)&&`0x${bp.addr.toString(16)}`===normHex)return true;
return false;
}
function findBreakpoint({addrHex,addrNum,imagePath,vmaddr,symbol,className,method}){
const hasQueryAddr=!!(addrHex||Number.isFinite(addrNum));
return S.breakpoints.find((bp)=>{
const bpHasAddr=!!(bp.resolvedAddr||Number.isFinite(bp.addr));
if(hasQueryAddr){
if(bpMatchesAddr(bp,addrHex,addrNum))return true;
if(bpHasAddr)return false;
}
if(imagePath&&Number.isFinite(vmaddr)&&bp.imagePath===imagePath&&bp.vmaddr===vmaddr)return true;
if(symbol&&bp.symbol===symbol)return true;
if(!hasQueryAddr&&className&&method&&bp.className===className&&bp.method===method)return true;
return false;
})??null;
}
function addBreakpointSpec(spec){
const existing=findBreakpoint({
addrNum:spec.addr,
imagePath:spec.imagePath,
vmaddr:spec.vmaddr,
symbol:spec.symbol,
className:spec.className,
method:spec.method,
});
if(existing){
existing.enabled=true;
}else{
S.breakpoints.push({
id:S.nextBpId++,
...spec,
enabled:true,
resolvedAddr:Number.isFinite(spec.addr)?`0x${spec.addr.toString(16)}`:null,
});
}
emitBreakpoints();
updateHeader();
renderDebugger();
renderCodeLines();
}
function toggleBreakpointSpec(spec){
const existing=findBreakpoint({
addrNum:spec.addr,
imagePath:spec.imagePath,
vmaddr:spec.vmaddr,
symbol:spec.symbol,
className:spec.className,
method:spec.method,
});
if(existing){
S.breakpoints=S.breakpoints.filter((b)=>b.id!==existing.id);
}else{
S.breakpoints.push({
id:S.nextBpId++,
...spec,
enabled:true,
resolvedAddr:Number.isFinite(spec.addr)?`0x${spec.addr.toString(16)}`:null,
});
}
emitBreakpoints();
updateHeader();
renderDebugger();
renderCodeLines();
}
function sendCmd(cmd){
onDebugCommand?.(cmd);
}
async function sendDebugOp(op,args={}){
const eng=getEngine();
if(!eng?.debugOp){
if(op==='step'&&args.mode==='out')sendCmd('step-out');
return;
}
try{await eng.debugOp(op,args);}catch(e){setNote(e?.message??String(e));}
}
async function runToSelected(){
const loc=locationAtLine(S.selectedLine);
if(!loc?.addrNum){setNote('Select a line with an executable address first.');return;}
await sendDebugOp('runTo',{address:loc.addrNum});
}
function setNote(msg){
S.note=msg;
renderDebugger();
}
function updateHeader(){
if(!countEl)return;
if(!S.info||S.info.notAnApp){
countEl.textContent=S.info?.notAnApp?'module':'no app';
return;
}
const clsCount=S.runtimeClasses?.length??S.staticClasses?.rows?.length??null;
const bpText=S.breakpoints.length?` · ${S.breakpoints.length} bp`:'';
if(S.paused){
countEl.textContent=`PAUSED${bpText}`;
}else if(typeof clsCount==='number'&&clsCount>0){
countEl.textContent=`${clsCount} classes${bpText}`;
}else{
const nImages=S.info.images.length+(S.loaded??[]).filter((i)=>i.system).length;
countEl.textContent=`${nImages} image${nImages===1?'':'s'}${bpText}`;
}
}
async function ensureStaticClasses(){
if(S.staticClasses)return S.staticClasses;
const info=S.info,bundle=getBundle();
const record={images:[],rows:[],done:false};
S.staticClasses=record;
if(!info||!bundle||info.notAnApp){record.done=true;return record;}
for(const img of info.images){
if(S.staticClasses!==record)return record;
try{
const bytes=await bundle.read(img.path);
const c=readContainer(bytes);
const slice=c.slices.find((s)=>s.arch==='arm64')??c.slices[0];
const thin=bytes.subarray(slice.offset,slice.offset+slice.size);
const macho=parseMachO(thin);
const meta=readClassMetadata(thin,macho);
const rows=classRows(meta).map((r)=>({...r,image:img.path,shortImage:img.path.split('/').pop(),library:false}));
record.images.push({path:img.path,rows,problems:meta.problems});
record.rows.push(...rows);
}catch(err){
record.images.push({path:img.path,rows:[],error:err.message});
}
}
record.done=true;
updateHeader();
if(root.open&&S.sideMode==='classes'&&!S.query)renderSide();
return record;
}
async function readBundleSymbols(imagePath){
if(S.staticSymbols.has(imagePath))return S.staticSymbols.get(imagePath);
const bundle=getBundle();
if(!bundle)return null;
const bytes=await bundle.read(imagePath);
const c=readContainer(bytes);
const slice=c.slices.find((s)=>s.arch==='arm64')??c.slices[0];
const thin=bytes.subarray(slice.offset,slice.offset+slice.size);
const image=parseMachO(thin);
const symbols=readSymbols(thin,image,{limit:SYMBOL_LIMIT}).filter((s)=>!s.stab&&s.name);
const entry={image,symbols};
S.staticSymbols.set(imagePath,entry);
return entry;
}
async function loadRuntimeClasses(){
const eng=getEngine();
if(!S.running||!eng?.codeService)return null;
try{
const res=await eng.codeService('classes',{includeLibraries:S.showSystem,limit:1500});
S.runtimeClasses=res?.items??[];
updateHeader();
return S.runtimeClasses;
}catch{
return null;
}
}
async function loadFilesList(){
const eng=getEngine();
if(S.running&&eng?.codeService){
try{
const res=await eng.codeService('listFiles',{limit:600});
S.filesList=res?.files??[];
return S.filesList;
}catch{}
}
const bundle=getBundle();
if(bundle?.files){
S.filesList=[...bundle.files.keys()].sort().slice(0,600).map((p)=>({path:p,size:bundle.sizeOf?.(p)??0,modified:false}));
return S.filesList;
}
S.filesList=[];
return S.filesList;
}
function classEntriesForSidebar(){
if(S.runtimeClasses?.length){
return S.runtimeClasses
.filter((c)=>S.showSystem||!c.library)
.map((c)=>({
name:c.className,
kind:c.kind==='swift-struct'?'struct':c.kind==='swift-enum'?'enum':c.swift?'class':'objc',
image:c.image||'App',
library:!!c.library,
swift:!!c.swift,
}));
}
if(S.staticClasses?.rows?.length){
return S.staticClasses.rows.map((r)=>({
name:r.name,
kind:r.kind.includes('struct')?'struct':r.kind.includes('enum')?'enum':r.kind.includes('category')?'cat':r.kind.includes('Swift')?'class':'objc',
image:r.shortImage||r.image,
imagePath:r.image,
superclass:r.superclass,
library:false,
swift:r.kind.includes('Swift'),
}));
}
return[];
}
function groupByModule(entries){
const groups=new Map();
for(const e of entries){
const dot=e.name.indexOf('.');
const mod=dot>0?e.name.slice(0,dot):(e.image||'App');
let arr=groups.get(mod);
if(!arr)groups.set(mod,(arr=[]));
arr.push(e);
}
return[...groups.entries()].sort((a,b)=>{
const aLib=a[1][0]?.library?1:0;
const bLib=b[1][0]?.library?1:0;
return aLib-bLib||a[0].localeCompare(b[0]);
});
}
function renderSide(){
for(const b of sideModes)b.setAttribute('aria-selected',String(b.dataset.mode===S.sideMode));
if(!S.info||S.info.notAnApp){
sideList.replaceChildren();
sideStatus.textContent=S.info?.notAnApp?'Source-built module has no Mach-O images.':'Open an app to browse its code.';
return;
}
if(S.query){
renderSearchResults();
return;
}
if(S.sideMode==='classes'){
const entries=classEntriesForSidebar();
if(!entries.length){
if(!S.staticClasses?.done){
sideList.replaceChildren();
sideStatus.textContent=root.open&&!S.deferStatic?'Reading classes…':'Open Code to inspect classes.';
if(root.open&&!S.deferStatic)ensureStaticClasses();
return;
}
sideList.replaceChildren();
sideStatus.textContent='No classes found in bundle.';
return;
}
const groups=groupByModule(entries);
if(S.expandedModules.size===0&&groups.length){
for(const[mod,arr]of groups){
if(!arr[0]?.library&&S.expandedModules.size<3)S.expandedModules.add(mod);
}
if(S.expandedModules.size===0)S.expandedModules.add(groups[0][0]);
}
const frag=document.createDocumentFragment();
for(const[mod,list]of groups){
const open=S.expandedModules.has(mod);
const modRow=h('div',{
class:'cb-row cb-row-pkg',
style:'padding-left:8px',
role:'treeitem',
'aria-expanded':String(open),
onclick:()=>{
if(S.expandedModules.has(mod))S.expandedModules.delete(mod);
else S.expandedModules.add(mod);
renderSide();
},
},
h('span',{class:'cb-twist',text:open?'▾':'▸'}),
h('span',{class:'cb-row-name',text:mod}),
h('span',{class:'cb-row-meta',text:String(list.length)})
);
frag.append(modRow);
if(open){
for(const item of list.slice(0,400)){
const short=item.name.startsWith(`${mod}.`)?item.name.slice(mod.length+1):item.name;
const current=S.doc?.kind==='class'&&S.doc.className===item.name;
const hasBp=S.breakpoints.some((b)=>b.className===item.name);
const row=h('div',{
class:`cb-row cb-row-class${current?' is-current':''}`,
style:'padding-left:22px',
role:'treeitem',
title:`${item.name} (${item.image})`,
onclick:()=>openClass(item.name,{imagePath:item.imagePath}),
},
h('span',{class:'cb-row-name',text:short}),
hasBp?h('span',{class:'cb-badge cb-badge-bp',text:'●'}):null,
h('span',{class:'cb-badge',text:item.kind})
);
frag.append(row);
}
if(list.length>400){
frag.append(h('div',{class:'cb-row cb-row-more',style:'padding-left:22px',text:`… ${list.length-400} more (use search)`}));
}
}
}
sideList.replaceChildren(frag);
sideStatus.textContent=`${entries.length} ${S.showSystem?'app + system':'app'} types · click any class to view & set breakpoints`;
return;
}
if(S.sideMode==='files'){
if(!S.filesList){
sideList.replaceChildren();
sideStatus.textContent='Listing bundle files…';
loadFilesList().then(()=>{if(S.sideMode==='files')renderSide();});
return;
}
const frag=document.createDocumentFragment();
for(const f of S.filesList.slice(0,500)){
const current=S.doc?.kind==='file'&&S.doc.path===f.path;
frag.append(h('div',{
class:`cb-row cb-row-file${current?' is-current':''}`,
style:'padding-left:10px',
title:f.path,
onclick:()=>openFile(f.path),
},
h('span',{class:'cb-row-name',text:f.path}),
f.modified?h('span',{class:'cb-badge cb-badge-edited',text:'edited'}):null,
h('span',{class:'cb-row-meta',text:formatBytes(f.size??0)})
));
}
sideList.replaceChildren(frag);
sideStatus.textContent=`${S.filesList.length} bundle file${S.filesList.length===1?'':'s'}`;
return;
}
if(S.sideMode==='symbols'){
renderSymbolsSidebar();
return;
}
if(S.sideMode==='images'){
const runtimeMap=new Map((S.loaded??[]).map((i)=>[i.path,i]));
const frag=document.createDocumentFragment();
for(const img of S.info.images){
const rt=runtimeMap.get(img.path);
frag.append(h('div',{
class:'cb-row',
style:'padding-left:10px',
title:`${img.path} (${rt?hex(rt.base):`preferred ${hex(img.textVmaddr)}`})`,
onclick:()=>{S.symbolImage=img.path;S.sideMode='symbols';renderSide();},
},
h('span',{class:'cb-row-name',text:img.path.split('/').pop()}),
h('span',{class:'cb-row-meta',text:rt?hex(rt.base):formatBytes(img.size)})
));
}
const sysImgs=(S.loaded??[]).filter((i)=>i.system);
if(sysImgs.length){
frag.append(h('div',{class:'cb-row cb-row-header',style:'padding-left:10px',text:`System images (${sysImgs.length})`}));
for(const s of sysImgs.slice(0,120)){
frag.append(h('div',{class:'cb-row',style:'padding-left:10px',title:s.path},
h('span',{class:'cb-row-name',text:s.path.split('/').pop()}),
h('span',{class:'cb-row-meta',text:hex(s.base)})
));
}
}
sideList.replaceChildren(frag);
sideStatus.textContent=`${S.info.images.length} bundle + ${sysImgs.length} system images`;
openImagesOverview();
}
}
async function renderSymbolsSidebar(){
const info=S.info;
const choice=S.symbolImage??(info.debugDylib&&info.images.some((i)=>i.path===info.debugDylib)?info.debugDylib:info.images[0]?.path);
S.symbolImage=choice;
const controls=h('div',{class:'cb-sym-controls'});
const imgSel=h('select',{'aria-label':'Image',onchange:()=>{S.symbolImage=imgSel.value;renderSide();}},
...info.images.map((i)=>{const o=h('option',{value:i.path,text:i.path.split('/').pop()});if(i.path===choice)o.selected=true;return o;})
);
const kindSel=h('select',{'aria-label':'Symbol kind',onchange:()=>{S.symbolKind=kindSel.value;renderSide();}},
...[['defined','Defined'],['undefined','Imports'],['all','All']].map(([v,t])=>{const o=h('option',{value:v,text:t});if(v===S.symbolKind)o.selected=true;return o;})
);
controls.append(imgSel,kindSel);
let data;
try{data=await readBundleSymbols(choice);}catch(e){sideList.replaceChildren(controls);sideStatus.textContent=e.message;return;}
if(!data)return;
let shown=data.symbols;
if(S.symbolKind==='defined')shown=shown.filter((s)=>!s.undefined);
else if(S.symbolKind==='undefined')shown=shown.filter((s)=>s.undefined);
const frag=document.createDocumentFragment();
frag.append(controls);
for(const s of shown.slice(0,350)){
const vmaddr=!s.undefined&&s.value?Number(s.value):null;
const readable=shortSwiftName(s.name)??s.name;
const active=vmaddr?!!findBreakpoint({imagePath:choice,vmaddr,symbol:s.name}):false;
const bpBtn=vmaddr?h('button',{
type:'button',
class:'cb-bp-btn',
'data-active':String(active),
text:active?'●':'○',
title:active?`Remove breakpoint on ${readable}`:`Set breakpoint on ${readable}`,
onclick:(e)=>{
e.stopPropagation();
toggleBreakpointSpec({imagePath:choice,symbol:s.name,vmaddr,label:readable});
renderSide();
},
}):h('span',{class:'cb-twist',text:' '});
frag.append(h('div',{
class:'cb-row cb-row-method',
style:'padding-left:6px',
title:`${readable}\n${s.name}`,
onclick:()=>{if(vmaddr)openSymbol(s.name,choice,vmaddr);},
},
bpBtn,
h('span',{class:'cb-row-name',text:readable}),
h('span',{class:'cb-row-meta',text:s.undefined?(data.image.dylibs[s.ordinal-1]?libraryShortName(data.image.dylibs[s.ordinal-1].name):'ext'):shortAddr(hex(s.value))})
));
}
sideList.replaceChildren(frag);
sideStatus.textContent=`${shown.length} symbols in ${choice.split('/').pop()}${shown.length>350?' (first 350 — use search)':''}`;
}
let searchTimer=0;
function scheduleSearch(){
clearTimeout(searchTimer);
S.query=queryInput.value.trim();
if(!S.query){S.searchResults=null;renderSide();return;}
searchTimer=setTimeout(runSearch,140);
}
async function runSearch(){
const q=S.query;
if(!q)return;
sideStatus.textContent='Searching…';
const eng=getEngine();
let results=[];
if(S.running&&eng?.codeService){
try{
const res=await eng.codeService('search',{query:q,includeLibraries:S.showSystem,limit:120});
results=res?.results??[];
}catch{}
}
if(!results.length){
const low=q.toLowerCase();
const entries=classEntriesForSidebar();
for(const e of entries){
if(e.name.toLowerCase().includes(low))results.push({kind:'class',className:e.name,image:e.image,imagePath:e.imagePath,typeKind:e.kind});
}
const primaryImg=S.info?.debugDylib||S.info?.images?.[0]?.path;
if(primaryImg){
try{
const d=await readBundleSymbols(primaryImg);
for(const s of d?.symbols??[]){
if(results.length>=120)break;
if(s.undefined)continue;
const readable=shortSwiftName(s.name)??s.name;
if(readable.toLowerCase().includes(low)||s.name.toLowerCase().includes(low)){
results.push({kind:'symbol',symbol:s.name,displayName:readable,image:primaryImg.split('/').pop(),imagePath:primaryImg,vmaddr:Number(s.value)});
}
}
}catch{}
}
}
if(S.query!==q)return;
S.searchResults=results;
renderSearchResults();
}
function renderSearchResults(){
const list=S.searchResults??[];
if(!list.length){
sideList.replaceChildren(h('div',{class:'cb-row',style:'padding-left:10px;cursor:default',text:`No matches for "${S.query}".`}));
sideStatus.textContent='0 matches';
return;
}
const byKind={class:[],method:[],field:[],symbol:[],string:[]};
for(const r of list)(byKind[r.kind]??byKind.symbol).push(r);
const labels={class:'Classes & Types',method:'Methods',field:'Fields',symbol:'Symbols',string:'Strings'};
const frag=document.createDocumentFragment();
for(const[k,items]of Object.entries(byKind)){
if(!items.length)continue;
frag.append(h('div',{class:'cb-row cb-row-header',style:'padding-left:8px',text:`${labels[k]} (${items.length})`}));
for(const item of items){
if(k==='class'){
frag.append(h('div',{
class:'cb-row cb-row-class',
style:'padding-left:14px',
onclick:()=>openClass(item.className,{imagePath:item.imagePath}),
},h('span',{class:'cb-row-name',text:item.className}),h('span',{class:'cb-badge',text:item.typeKind||'class'})));
}else if(k==='method'){
frag.append(h('div',{
class:'cb-row cb-row-method',
style:'padding-left:14px',
title:`${item.className}.${item.method}`,
onclick:()=>openClass(item.className,{method:item.method}),
},h('span',{class:'cb-row-name',text:item.method}),h('span',{class:'cb-row-meta',text:item.className.split('.').pop()})));
}else if(k==='field'){
frag.append(h('div',{
class:'cb-row cb-row-field',
style:'padding-left:14px',
onclick:()=>openClass(item.className,{field:item.field}),
},h('span',{class:'cb-row-name',text:`${item.field}: ${item.type}`}),h('span',{class:'cb-row-meta',text:item.className.split('.').pop()})));
}else if(k==='symbol'){
const readable=item.displayName||shortSwiftName(item.symbol)||item.symbol;
frag.append(h('div',{
class:'cb-row cb-row-method',
style:'padding-left:14px',
title:item.symbol,
onclick:()=>openSymbol(item.symbol,item.imagePath,item.vmaddr,item.address),
},h('span',{class:'cb-row-name',text:readable}),h('span',{class:'cb-row-meta',text:item.image||''})));
}else if(k==='string'){
frag.append(h('div',{
class:'cb-row cb-row-string',
style:'padding-left:14px',
title:item.value,
},h('span',{class:'cb-row-name',text:JSON.stringify(item.value)}),h('span',{class:'cb-row-meta',text:item.image||''})));
}
}
}
sideList.replaceChildren(frag);
sideStatus.textContent=`${list.length} match${list.length===1?'':'es'} for "${S.query}"`;
}
function pushHistory(){
if(!S.doc)return;
S.history.push({doc:S.doc,tab:S.tab,line:S.selectedLine});
if(S.history.length>50)S.history.shift();
}
function showStage(which){
emptyStage.hidden=which!=='empty';
codeView.hidden=which!=='view';
infoView.hidden=which!=='info';
imageView.hidden=which!=='image';
}
function buildLineMap(lineCount,pairs,methods,defaultImagePath){
const map=new Array(lineCount).fill(null);
const methByName=new Map((methods??[]).map((m)=>[m.name,m]));
for(const entry of pairs??[]){
const[line1,mName,addrHex]=entry;
const idx=line1-1;
if(idx<0||idx>=lineCount)continue;
const m=methByName.get(mName)??null;
const addrNum=addrHex?Number(addrHex):0;
map[idx]={
method:mName,
addrHex:addrHex||null,
addrNum:Number.isFinite(addrNum)&&addrNum>0?addrNum:0,
symbol:m?.symbol??null,
vmaddr:m&&m.address===addrHex?m.vmaddr:(m&&Number.isFinite(m.vmaddr)&&m.address?m.vmaddr+(addrNum-Number(m.address)):null),
imagePath:m?.imagePath??defaultImagePath??null,
};
}
return map;
}
async function buildStaticClassDoc(className,imagePath){
const imgPath=imagePath||S.info?.debugDylib||S.info?.images?.[0]?.path;
const staticRow=S.staticClasses?.rows?.find((r)=>r.name===className)??null;
let matchedSyms=[];
if(imgPath){
try{
const d=await readBundleSymbols(imgPath);
const short=className.split('.').pop();
for(const s of d?.symbols??[]){
if(s.undefined||!s.value)continue;
const readable=shortSwiftName(s.name);
if(readable&&(readable.startsWith(`${className}.`)||readable.includes(` ${className}.`))){
if(/(?:descriptor|metadata|witness table|field offset|type metadata|outlined)/.test(readable))continue;
matchedSyms.push({
name:readable.replace(`${className}.`,''),
symbol:s.name,
vmaddr:Number(s.value),
imagePath:imgPath,
hasCode:true,
});
}else if(s.name.includes(`[${short} `)||s.name.includes(`[${className} `)){
matchedSyms.push({
name:s.name,
symbol:s.name,
vmaddr:Number(s.value),
imagePath:imgPath,
hasCode:true,
});
}
}
}catch{}
}
const lines=[
`// ${imgPath?.split('/').pop()??'Bundle'} — static view (run the app for live ARM64 disassembly & full types)`,
`// Click the line gutter next to any method to place a breakpoint before launch!`,
`${staticRow?.kind?.includes('struct')?'struct':staticRow?.kind?.includes('enum')?'enum':'class'} ${className}${staticRow?.superclass?` : ${staticRow.superclass}`:''} {`,
];
const lineMeta=[null,null,null];
const methods=[];
if(!matchedSyms.length){
lines.push('    // No defined symbols matched statically. Run the app to inspect methods from runtime metadata.');
lineMeta.push(null);
}else{
for(const m of matchedSyms.slice(0,120)){
const startLine=lines.length+1;
lines.push(`    func ${m.name}  // ${hex(m.vmaddr)}`);
lineMeta.push({method:m.name,addrHex:hex(m.vmaddr),addrNum:0,vmaddr:m.vmaddr,symbol:m.symbol,imagePath:m.imagePath,isStaticVmaddr:true});
methods.push({name:m.name,signature:'',symbol:m.symbol,vmaddr:m.vmaddr,imagePath:m.imagePath,hasCode:true,startLine,endLine:startLine});
}
}
lines.push('}');
lineMeta.push(null);
return{
kind:'class',
className,
image:imgPath?.split('/').pop()??null,
imagePath:imgPath,
superclass:staticRow?.superclass??null,
isSwift:staticRow?.kind?.includes('Swift')??className.includes('.'),
staticOnly:true,
source:{lines,language:'swift',meta:lineMeta},
disasm:{lines,language:'swift',meta:lineMeta},
methods,
info:{
className,
superclass:staticRow?.superclass??null,
image:imgPath??null,
fields:[],
properties:[],
methods:methods.map((m)=>({displayName:m.name,name:m.name,signature:m.signature,address:hex(m.vmaddr),symbol:m.symbol})),
},
};
}
async function openClass(className,{method=null,field=null,pc=null,tab=null,imagePath=null,push=true}={}){
if(!className)return;
if(push&&S.doc&&(S.doc.kind!=='class'||S.doc.className!==className))pushHistory();
root.open=true;
docTitle.textContent=className;
docMeta.textContent='Loading…';
const eng=getEngine();
let doc=null;
if(S.running&&eng?.codeService){
try{
const[dec,ci]=await Promise.all([
eng.codeService('decompile',{className}),
eng.codeService('classInfo',{className}).catch(()=>null),
]);
const srcLines=(dec.pseudoSource??dec.source??'').split('\n');
const asmLines=(dec.source??'').split('\n');
doc={
kind:'class',
className:dec.className||className,
typeKind:dec.kind||'class',
image:dec.image??ci?.image??null,
imagePath:dec.imagePath??ci?.imagePath??imagePath??null,
superclass:dec.superclass??ci?.superclass??null,
isSwift:!!dec.isSwift,
staticOnly:false,
source:{
lines:srcLines,
language:'swift',
meta:buildLineMap(srcLines.length,dec.pseudoLines??dec.lines,dec.methods,dec.imagePath),
},
disasm:{
lines:asmLines,
language:'asm',
meta:buildLineMap(asmLines.length,dec.lines,dec.methods,dec.imagePath),
},
methods:dec.methods??[],
info:ci,
};
}catch{
doc=await buildStaticClassDoc(className,imagePath);
}
}else{
doc=await buildStaticClassDoc(className,imagePath);
}
S.doc=doc;
S.tab=tab??(pc?'disasm':(S.tab==='info'?'source':S.tab));
S.selectedLine=-1;
closeFind(true);
renderMainHead();
if(S.tab==='info'){renderInfo();showStage('info');}
else{showStage('view');renderCodeLines();}
if(pc)revealAddress(pc);
else if(method)revealMethod(method);
else if(field)revealField(field);
renderSide();
}
async function openSymbol(symbol,imagePath=null,vmaddr=null,addrHex=null,{push=true}={}){
if(push&&S.doc)pushHistory();
const readable=shortSwiftName(symbol)??symbol;
docTitle.textContent=readable;
docMeta.textContent=symbol;
const eng=getEngine();
if(S.running&&eng?.codeService){
try{
const res=await eng.codeService('disassemble',addrHex?{address:addrHex,maxInstructions:200}:{symbol,maxInstructions:200});
openDisasmResult(readable,symbol,res,imagePath,vmaddr);
return;
}catch{}
}
const lines=[
`// ${imagePath?.split('/').pop()??'Image'} — static symbol (run the app to disassemble ARM64 instructions)`,
`// Click the gutter on line 3 to set a breakpoint before launch:`,
`func ${readable}  // ${symbol} @ ${vmaddr?hex(vmaddr):addrHex??'pending'}`,
];
const meta=[null,null,{method:readable,symbol,imagePath,vmaddr,addrHex:vmaddr?hex(vmaddr):addrHex,addrNum:addrHex?Number(addrHex):0,isStaticVmaddr:!addrHex}];
S.doc={kind:'disasm',title:readable,subtitle:symbol,source:{lines,language:'swift',meta},disasm:{lines,language:'swift',meta}};
S.tab='disasm';S.selectedLine=2;
renderMainHead();showStage('view');renderCodeLines();
}
function openDisasmResult(titleText,subtitle,res,imagePath=null,vmaddr=null){
const lines=[`// ${titleText} (${res.entry??''})`];
const meta=[null];
const entryNum=res.entry?Number(res.entry):0;
for(const insn of res.instructions??[]){
const cmt=insn.comment?`  ; ${insn.comment}`:'';
lines.push(`    ${insn.address}: ${insn.text}${cmt}`);
const num=insn.addressNum||Number(insn.address);
meta.push({
method:titleText,
symbol:num===entryNum?subtitle:null,
addrHex:insn.address,
addrNum:num,
imagePath,
vmaddr:Number.isFinite(vmaddr)&&entryNum?vmaddr+(num-entryNum):null,
});
}
S.doc={kind:'disasm',title:titleText,subtitle:`${res.instructions?.length??0} ARM64 instructions · ${res.entry??''}`,source:{lines,language:'asm',meta},disasm:{lines,language:'asm',meta}};
S.tab='disasm';S.selectedLine=lines.length>1?1:0;
renderMainHead();showStage('view');renderCodeLines();
}
async function openAddress(addrHex,label=null){
const num=Number(addrHex);
if(!Number.isFinite(num)||num<=0)return;
const eng=getEngine();
if(S.doc?.kind==='class'){
const idx=findLineForAddr(S.doc.disasm?.meta,num);
if(idx>=0){
if(S.tab!=='disasm'){S.tab='disasm';renderMainHead();showStage('view');}
revealLine(idx);
return;
}
}
if(S.running&&eng?.codeService){
try{
const res=await eng.codeService('disassemble',{address:num,maxInstructions:120});
const title=label?shortSwiftNamesIn(label):`0x${num.toString(16)}`;
openDisasmResult(title,`0x${num.toString(16)}`,res);
return;
}catch{}
}
if(S.paused?.disasm?.length){
const lines=[`// ${shortSwiftNamesIn(S.paused.where||S.paused.pc)}`];
const meta=[null];
let curIdx=1;
for(const d of S.paused.disasm){
if(d.current)curIdx=lines.length;
lines.push(`    ${d.addr}: ${d.text}`);
meta.push({method:d.where||d.addr,addrHex:d.addr,addrNum:d.num});
}
S.doc={kind:'disasm',title:shortSwiftNamesIn(S.paused.where||S.paused.pc),subtitle:S.paused.pc,source:{lines,language:'asm',meta},disasm:{lines,language:'asm',meta}};
S.tab='disasm';
renderMainHead();showStage('view');renderCodeLines();
revealLine(curIdx);
}
}
async function openFile(path,{push=true}={}){
if(push&&S.doc)pushHistory();
docTitle.textContent=path;
docMeta.textContent='Reading file…';
const eng=getEngine();
const bundle=getBundle();
const isPlistPath=/\.plist$/i.test(path);
let text=null,size=0,plistValue=undefined,isBinaryPlist=false;
if(isPlistPath&&bundle){
try{
const bytes=await bundle.read(path);
size=bytes.length;
isBinaryPlist=bytes.length>=6&&String.fromCharCode(...bytes.subarray(0,6))==='bplist';
try{
plistValue=parsePlist(bytes);
text=isBinaryPlist?plistToXml(plistValue):new TextDecoder().decode(bytes);
}catch{
text=isBinaryPlist?null:new TextDecoder().decode(bytes);
}
}catch{}
}
if(text===null&&S.running&&eng?.codeService){
try{
const res=await eng.codeService('readFile',{path});
text=res.text??res.content??'';
size=res.size??text.length;
if(isPlistPath&&plistValue===undefined&&text.trim().startsWith('<')){
try{plistValue=parsePlist(new TextEncoder().encode(text));}catch{}
}
}catch{}
}
if(text===null){
if(!bundle)return;
try{
const bytes=await bundle.read(path);
size=bytes.length;
let nonPrint=0;
for(let i=0;i<Math.min(bytes.length,512);i++)if(bytes[i]===0||(bytes[i]<9))nonPrint++;
if(nonPrint>8){
const hexLines=[];
for(let off=0;off<Math.min(bytes.length,8192);off+=16){
const slice=bytes.subarray(off,off+16);
const hpart=[...slice].map((b)=>b.toString(16).padStart(2,'0')).join(' ').padEnd(47,' ');
const apart=[...slice].map((b)=>(b>=0x20&&b<0x7f?String.fromCharCode(b):'.')).join('');
hexLines.push(`${off.toString(16).padStart(6,'0')}  ${hpart}  ${apart}`);
}
if(bytes.length>8192)hexLines.push(`… (${formatBytes(bytes.length)} total)`);
text=hexLines.join('\n');
}else{
text=new TextDecoder().decode(bytes);
}
}catch(e){text=`// Could not read ${path}: ${e.message}`;}
}
const lines=String(text).split('\n');
S.doc={
kind:'file',
path,
size,
isBinaryPlist,
plistValue,
source:{lines,language:plistValue!==undefined?'xml':'text',meta:new Array(lines.length).fill(null)},
};
S.selectedLine=-1;
if(plistValue!==undefined){
S.tab='info';
renderMainHead();
renderInfo();
showStage('info');
}else{
S.tab='source';
renderMainHead();
showStage('view');
renderCodeLines();
}
renderSide();
}
function openImagesOverview(){
if(!S.info)return;
const runtimeMap=new Map((S.loaded??[]).map((i)=>[i.path,i]));
const rows=S.info.images.map((i)=>[
i.path,i.arch,i.filetype,
runtimeMap.has(i.path)?hex(runtimeMap.get(i.path).base):`preferred ${hex(i.textVmaddr)}`,
formatBytes(i.size),i.encryption?`cryptid ${i.encryption.cryptid}`:'none',
]);
for(const s of(S.loaded??[]).filter((i)=>i.system)){
rows.push([s.path,s.arch,'system dylib',hex(s.base),'—','none']);
}
S.doc={kind:'images'};
renderMainHead();
docTitle.textContent='Loaded Mach-O Images';
docMeta.textContent=`${S.info.images.length} app + ${(S.loaded??[]).filter((i)=>i.system).length} system images`;
const tbl=h('table',{class:'cb-table'},
h('thead',{},h('tr',{},...['Image','Arch','Type','Address','Size','Encryption'].map((t)=>h('th',{text:t})))),
h('tbody',{},...rows.map((r)=>h('tr',{},...r.map((c)=>h('td',{text:String(c)})))))
);
infoView.replaceChildren(tbl);
showStage('info');
}
function activeBuffer(){
if(!S.doc)return null;
if(S.doc.kind==='class')return S.tab==='disasm'?S.doc.disasm:S.doc.source;
if(S.doc.kind==='disasm')return S.doc.disasm;
if(S.doc.kind==='file')return S.doc.source;
return null;
}
function locationAtLine(lineIdx){
const buf=activeBuffer();
if(!buf||lineIdx<0||lineIdx>=buf.lines.length)return null;
if(buf.meta?.[lineIdx])return{...buf.meta[lineIdx],lineIdx};
if(S.doc?.kind==='class'&&S.doc.methods?.length){
const line1=lineIdx+1;
for(const m of S.doc.methods){
const s=S.tab==='disasm'?m.startLine:(m.pseudoStartLine??m.startLine);
const e=S.tab==='disasm'?m.endLine:(m.pseudoEndLine??m.endLine);
if(line1>=s&&line1<=e&&m.hasCode){
const addrNum=m.address?Number(m.address):0;
return{method:m.name,addrHex:m.address||(m.vmaddr?hex(m.vmaddr):null),addrNum,vmaddr:m.vmaddr,symbol:m.symbol,imagePath:m.imagePath,lineIdx:s-1};
}
}
}
return null;
}
function findLineForAddr(meta,addrNum){
if(!meta||!addrNum)return-1;
const targetHex=`0x${addrNum.toString(16)}`;
for(let i=0;i<meta.length;i++){
if(meta[i]?.addrNum===addrNum||meta[i]?.addrHex?.toLowerCase()===targetHex)return i;
}
return-1;
}
function renderMainHead(){
backBtn.disabled=S.history.length===0;
const d=S.doc;
if(!d){
docTitle.textContent='Code';
docMeta.textContent=S.info?'Pick a class on the left, or search for any class or method.':'Open an app to browse its classes and set breakpoints.';
for(const t of viewTabs)t.hidden=true;
return;
}
if(d.kind==='class'){
docTitle.textContent=d.className;
docMeta.textContent=`${d.image??'App'}${d.superclass?` : ${d.superclass}`:''} · ${d.methods?.length??0} methods${d.staticOnly?' · static (run for live disasm)':''}`;
const classLabels={source:'Swift / ObjC',disasm:'Disasm',info:'Info'};
for(const t of viewTabs){t.hidden=false;t.textContent=classLabels[t.dataset.tab]??t.textContent;t.setAttribute('aria-selected',String(t.dataset.tab===S.tab));}
}else if(d.kind==='disasm'){
docTitle.textContent=d.title;
docMeta.textContent=d.subtitle||'';
for(const t of viewTabs)t.hidden=true;
}else if(d.kind==='file'){
docTitle.textContent=d.path;
docMeta.textContent=`${formatBytes(d.size??0)}${d.plistValue!==undefined?(d.isBinaryPlist?' · Binary Property List (bplist00)':' · XML Property List'):''}`;
if(d.plistValue!==undefined){
const plistLabels={info:'Property List',source:'Raw XML'};
for(const t of viewTabs){
const show=t.dataset.tab==='info'||t.dataset.tab==='source';
t.hidden=!show;
if(show){t.textContent=plistLabels[t.dataset.tab];t.setAttribute('aria-selected',String(t.dataset.tab===S.tab));}
}
}else{
for(const t of viewTabs)t.hidden=true;
}
}else{
for(const t of viewTabs)t.hidden=true;
}
}
function renderInfo(){
const d=S.doc;
if(!d)return;
if(d.kind==='file'&&d.plistValue!==undefined){
const rootLabel=/(?:^|\/)Info\.plist$/i.test(d.path)?'Information Property List':d.path.split('/').pop();
const pv=createPlistViewer({value:d.plistValue,rootLabel,editable:false});
infoView.replaceChildren(pv.element);
return;
}
if(d.kind!=='class')return;
const i=d.info;
const dl=h('dl',{class:'cb-dl'},
h('dt',{text:'Type'}),h('dd',{text:d.className}),
h('dt',{text:'Kind'}),h('dd',{text:d.typeKind||(d.isSwift?'Swift':'Objective-C')}),
h('dt',{text:'Superclass'}),h('dd',{text:d.superclass||'—'}),
h('dt',{text:'Image'}),h('dd',{text:d.imagePath||d.image||'—'})
);
const fields=i?.fields??[];
const fieldTbl=fields.length?h('table',{class:'cb-table'},h('tbody',{},...fields.map((f)=>h('tr',{},h('td',{text:f.name}),h('td',{text:f.type}),h('td',{text:f.offset!==undefined?`+0x${f.offset.toString(16)}`:''}))))):h('p',{class:'cp-note',text:'No ivars/fields.'});
const meths=d.methods??[];
const methTbl=meths.length?h('table',{class:'cb-table'},h('tbody',{},...meths.map((m)=>{
const hasBp=!!findBreakpoint({addrHex:m.address,imagePath:m.imagePath,vmaddr:m.vmaddr,symbol:m.symbol,className:d.className,method:m.name});
return h('tr',{},
h('td',{},h('button',{
type:'button',
class:'cb-bp-btn',
'data-active':String(hasBp),
text:hasBp?'●':'○',
title:`Toggle breakpoint on ${d.className}.${m.name}`,
onclick:()=>{
toggleBreakpointSpec({
className:d.className,
method:m.name,
symbol:m.symbol,
imagePath:m.imagePath,
vmaddr:m.vmaddr,
addr:m.address?Number(m.address):undefined,
label:`${d.className.split('.').pop()}.${m.name}`,
});
renderInfo();
},
})),
h('td',{},h('button',{
type:'button',
class:'cb-link',
text:`${m.static?'static ':''}${m.name}`,
onclick:()=>{S.tab='disasm';renderMainHead();showStage('view');renderCodeLines();revealMethod(m.name);},
})),
h('td',{text:m.address||(m.vmaddr?hex(m.vmaddr):'—')})
);
}))):h('p',{class:'cp-note',text:'No methods listed.'});
infoView.replaceChildren(dl,h('h4',{text:`Fields (${fields.length})`}),fieldTbl,h('h4',{text:`Methods (${meths.length})`}),methTbl);
}
function renderCodeLines(){
const buf=activeBuffer();
if(!buf||codeView.hidden)return;
const pausedNum=S.paused?.pc?Number(S.paused.pc):0;
const digits=Math.max(3,String(buf.lines.length).length);
codeView.style.setProperty('--cb-digits',String(digits));
const frag=document.createDocumentFragment();
for(let i=0;i<buf.lines.length;i++){
const m=buf.meta?.[i]??null;
const bp=m?findBreakpoint({
addrHex:m.addrHex,
addrNum:m.addrNum,
imagePath:m.imagePath,
vmaddr:m.vmaddr,
symbol:m.symbol,
className:S.doc?.className,
method:m.method,
}):null;
const isCur=!!(pausedNum&&m?.addrNum===pausedNum);
let cls='cb-line';
if(i===S.selectedLine)cls+=' is-selected';
if(isCur)cls+=' cb-marker-current';
else if(bp)cls+=bp.enabled===false?' cb-marker-disabled':' cb-marker-breakpoint';
if(m)cls+=' has-pc';
const gutter=h('span',{
class:'cb-gutter',
title:m?(bp?`Click to remove breakpoint at ${m.addrHex||m.method}`:`Click to set breakpoint at ${m.method} (${m.addrHex||'entry'})`):'Line '+(i+1),
},
h('span',{class:'cb-mark','aria-hidden':'true'}),
h('span',{class:'cb-ln',text:String(i+1)}),
h('span',{class:'cb-pc',text:m?.addrHex?shortAddr(m.addrHex):''})
);
const code=h('code',{class:'cb-text'},highlightLine(buf.lines[i],buf.language,S.find.hitsByLine?.get(i)));
frag.append(h('div',{class:cls,'data-line':String(i)},gutter,code));
}
codeView.replaceChildren(frag);
}
function revealLine(idx){
const buf=activeBuffer();
if(!buf)return;
const n=Math.max(0,Math.min(buf.lines.length-1,idx));
S.selectedLine=n;
renderCodeLines();
const row=codeView.querySelector(`.cb-line[data-line="${n}"]`);
row?.scrollIntoView?.({block:'center'});
}
function revealMethod(name){
if(S.doc?.kind!=='class')return;
const m=S.doc.methods?.find((x)=>x.name===name||x.rawName===name||x.symbol===name);
if(!m)return;
const line1=S.tab==='disasm'?m.startLine:(m.pseudoStartLine??m.startLine);
if(line1>0)revealLine(line1-1);
}
function revealField(name){
const buf=activeBuffer();
if(!buf)return;
const idx=buf.lines.findIndex((l)=>l.includes(`var ${name}:`)||l.includes(` ${name}:`));
if(idx>=0)revealLine(idx);
}
function revealAddress(addrHex){
const num=Number(addrHex);
const buf=activeBuffer();
if(!buf||!Number.isFinite(num))return false;
const idx=findLineForAddr(buf.meta,num);
if(idx>=0){revealLine(idx);return true;}
return false;
}
codeView.addEventListener('click',(e)=>{
const lineEl=e.target.closest?.('.cb-line');
if(!lineEl)return;
const n=Number(lineEl.dataset.line);
if(!(n>=0))return;
S.selectedLine=n;
if(e.target.closest?.('.cb-gutter')){
toggleBreakpointAtLine(n);
}else{
renderCodeLines();
}
});
codeView.addEventListener('dblclick',(e)=>{
if(S.doc?.kind!=='class'||S.tab!=='source')return;
const lineEl=e.target.closest?.('.cb-line');
if(!lineEl)return;
const n=Number(lineEl.dataset.line);
const loc=locationAtLine(n);
if(!loc)return;
S.tab='disasm';
renderMainHead();
showStage('view');
renderCodeLines();
if(loc.addrNum&&revealAddress(loc.addrHex))return;
if(loc.method)revealMethod(loc.method);
});
function toggleBreakpointAtLine(lineIdx){
const loc=locationAtLine(lineIdx);
if(!loc){
setNote('Breakpoints go on lines with an executable address in the gutter.');
return;
}
const shortCls=S.doc?.className?S.doc.className.split('.').pop():null;
const label=shortCls&&loc.method
?`${shortCls}.${loc.method}${loc.addrHex&&S.tab==='disasm'?` @ ${shortAddr(loc.addrHex)}`:''}`
:(loc.method||loc.addrHex);
toggleBreakpointSpec({
className:S.doc?.className??undefined,
method:loc.method??undefined,
symbol:loc.symbol??undefined,
imagePath:loc.imagePath??undefined,
vmaddr:Number.isFinite(loc.vmaddr)?loc.vmaddr:undefined,
addr:loc.addrNum>0?loc.addrNum:undefined,
label,
});
}
function openFind(){findBar.hidden=false;findInput.focus();findInput.select();}
function closeFind(silent=false){
if(!silent)findBar.hidden=true;
S.find={query:'',hits:[],at:-1,hitsByLine:null};
findCount.textContent='';
if(!silent){findInput.value='';renderCodeLines();}
}
function runFind(q){
const buf=activeBuffer();
S.find={query:q,hits:[],at:-1,hitsByLine:new Map()};
if(!buf||!q){findCount.textContent='';renderCodeLines();return;}
const needle=q.toLowerCase();
for(let i=0;i<buf.lines.length&&S.find.hits.length<5000;i++){
const hay=buf.lines[i].toLowerCase();
let at=hay.indexOf(needle);
while(at>=0){S.find.hits.push([i,at,at+needle.length]);at=hay.indexOf(needle,at+needle.length);}
}
stepFind(1,true);
}
function stepFind(delta,fromStart=false){
const f=S.find;
if(!f.hits.length){findCount.textContent=f.query?'No matches':'';f.hitsByLine=new Map();renderCodeLines();return;}
if(fromStart)f.at=0;
else f.at=(f.at+delta+f.hits.length)%f.hits.length;
f.hitsByLine=new Map();
for(let i=0;i<f.hits.length;i++){
const[line,s,e]=f.hits[i];
let arr=f.hitsByLine.get(line);
if(!arr)f.hitsByLine.set(line,(arr=[]));
arr.push([s,e,i===f.at]);
}
findCount.textContent=`${f.at+1} of ${f.hits.length}`;
revealLine(f.hits[f.at][0]);
}
async function refreshPausedDetails(){
const eng=getEngine();
if(!S.paused||!eng?.debugOp){S.locals=null;S.threads=[];S.watchValues.clear();renderDebugger();return;}
try{
const[loc,thr]=await Promise.all([
eng.debugOp('locals',{tid:S.paused.tid}).catch(()=>null),
eng.debugOp('threads',{}).catch(()=>null),
]);
S.locals=loc;
S.threads=thr?.threads??[];
await evaluateWatches();
}catch{}
renderDebugger();
}
async function evaluateWatches(){
S.watchValues=new Map();
const eng=getEngine();
if(!S.paused||!eng?.debugOp)return;
for(const expr of S.watch){
try{
const r=await eng.debugOp('evaluate',{expr,tid:S.paused.tid});
S.watchValues.set(expr,{ok:true,value:r.value,signed:r.signed});
}catch(e){
S.watchValues.set(expr,{ok:false,error:e?.message??String(e)});
}
}
}
function renderDebugger(){
const held=!!S.paused;
dbgPane.dataset.state=held?'paused':S.running?'running':'detached';
dbgTools.pause.disabled=!S.running||held;
dbgTools.resume.disabled=!held;
dbgTools.over.disabled=!held;
dbgTools.into.disabled=!held;
dbgTools.out.disabled=!held;
dbgTools.runTo.disabled=!held;
dbgTools.skip.disabled=!held;
dbgTools.park.hidden=!(held&&S.paused.canParkThread);
dbgTools.park.disabled=!(held&&S.paused.canParkThread);
dbgTools.stop.disabled=!S.running;
if(S.note){
dbgStatus.textContent=S.note;
S.note='';
}else if(held){
const who=S.paused.main?'main':`thread ${S.paused.tid}`;
dbgStatus.textContent=`Paused (${S.paused.reason}) on ${who} at ${shortSwiftNamesIn(S.paused.where||S.paused.pc)}`;
}else if(S.running){
dbgStatus.textContent=`Running · ${S.breakpoints.length} breakpoint${S.breakpoints.length===1?'':'s'} · click gutter to set`;
}else{
dbgStatus.textContent=`${S.breakpoints.length?`${S.breakpoints.length} pending breakpoint${S.breakpoints.length===1?'':'s'} · `:''}Not running`;
}
bpSection.querySelector('.dbg-section-count').textContent=S.breakpoints.length?String(S.breakpoints.length):'';
bpList.replaceChildren(...(S.breakpoints.length?S.breakpoints.map((bp)=>{
const chk=h('input',{type:'checkbox',class:'dbg-bp-enabled',checked:bp.enabled!==false,'aria-label':`Enable ${bp.label}`});
chk.addEventListener('change',()=>{bp.enabled=chk.checked;emitBreakpoints();renderCodeLines();renderDebugger();});
const statusTxt=bp.resolvedAddr?shortAddr(bp.resolvedAddr):(S.loaded?'unresolved':'pending');
return h('li',{class:`dbg-row dbg-bp${bp.enabled===false?' is-disabled':''}`,title:`${bp.label} (${bp.resolvedAddr??statusTxt})`},
chk,
h('button',{
type:'button',
class:'dbg-bp-where cb-link',
text:bp.label,
onclick:()=>jumpToBreakpoint(bp),
}),
h('span',{class:'dbg-bp-hits',text:statusTxt}),
h('button',{
type:'button',
class:'dbg-x',
text:'×',
title:'Remove breakpoint',
'aria-label':`Remove ${bp.label}`,
onclick:()=>{S.breakpoints=S.breakpoints.filter((b)=>b.id!==bp.id);emitBreakpoints();updateHeader();renderCodeLines();renderDebugger();},
})
);
}):[h('li',{class:'dbg-empty',text:'None set.'})]));
const frames=held?(S.paused.backtrace??[]):[];
stackSection.querySelector('.dbg-section-count').textContent=frames.length?String(frames.length):'';
stackList.replaceChildren(...(held&&frames.length?frames.map((f,i)=>h('li',{
class:`dbg-frame${i===0?' is-current':''}`,
tabindex:'0',
role:'button',
onclick:()=>{if(f.addr||f.pc)openAddress(f.addr||f.pc,f.where);},
},
h('span',{class:'dbg-frame-name',text:`#${f.index??i} ${shortSwiftNamesIn(f.where||'')}`}),
f.addr?h('span',{class:'dbg-frame-where',text:f.addr}):null
)):[h('li',{class:'dbg-empty',text:S.running?'Running. Pause or hit a breakpoint to inspect stack.':'Not running.'})]));
watchList.replaceChildren(...S.watch.map((expr)=>{
const val=S.watchValues.get(expr);
const txt=!held?'(not paused)':!val?'…':val.ok?(typeof val.value==='object'?JSON.stringify(val.value).slice(0,120):String(val.value)):val.error;
const cls=!held?'v-muted':val?.ok?'v-number':'v-error';
return h('li',{class:'dbg-row dbg-watch-row'},
h('code',{class:'dbg-name',text:expr}),
h('span',{class:`dbg-value ${cls}`,text:txt,title:txt}),
h('button',{type:'button',class:'dbg-x',text:'×',title:`Remove ${expr}`,onclick:()=>{S.watch=S.watch.filter((x)=>x!==expr);saveWatch();renderDebugger();}})
);
}));
const varRows=[];
if(held){
if(S.locals?.self?.value&&typeof S.locals.self.value==='object'){
varRows.push(h('li',{class:'dbg-row dbg-subhead'},h('span',{class:'dbg-name',text:`self (${S.locals.self.handle||'object'})`})));
for(const[k,v]of Object.entries(S.locals.self.value).slice(0,24)){
const vText=typeof v==='object'&&v!==null?JSON.stringify(v).slice(0,80):String(v);
varRows.push(h('li',{class:'dbg-row'},h('span',{class:'dbg-name',text:k}),h('span',{class:'dbg-value v-string',text:vText,title:vText})));
}
}
const regs=S.paused.registers??[];
for(const r of regs){
varRows.push(h('li',{class:'dbg-row',title:r.note?`${r.hex} — ${shortSwiftNamesIn(r.note)}`:r.hex},
h('span',{class:'dbg-name',text:r.name}),
h('span',{class:'dbg-value v-number',text:r.note?`${r.hex} ${shortSwiftNamesIn(r.note).slice(0,40)}`:r.hex})
));
}
}
varsSection.querySelector('.dbg-section-count').textContent=varRows.length?String(varRows.length):'';
varsList.replaceChildren(...(varRows.length?varRows:[h('li',{class:'dbg-empty',text:held?'No registers captured.':'Registers show when paused.'})]));
threadsSection.querySelector('.dbg-section-count').textContent=S.threads.length?String(S.threads.length):'';
threadsList.replaceChildren(...(S.threads.length?S.threads.map((t)=>h('li',{class:`dbg-row dbg-thread${t.tid===S.paused?.tid?' is-current':''}`},
h('span',{class:'dbg-name',text:t.name||`thread ${t.tid}`}),
h('span',{class:'dbg-value v-muted',text:`${t.state}${t.where?` · ${shortSwiftNamesIn(t.where).slice(0,32)}`:''}`})
)):[h('li',{class:'dbg-empty',text:held?'Main thread paused.':'—'})]));
}
async function jumpToBreakpoint(bp){
if(bp.className){
await openClass(bp.className,{method:bp.method,pc:bp.resolvedAddr||(bp.addr?hex(bp.addr):null)});
}else if(bp.resolvedAddr){
await openAddress(bp.resolvedAddr,bp.label);
}else if(bp.symbol){
await openSymbol(bp.symbol,bp.imagePath,bp.vmaddr);
}
}
queryInput.addEventListener('input',scheduleSearch);
sysCheck.addEventListener('change',()=>{
S.showSystem=sysCheck.checked;
if(S.query)runSearch();
else{
if(S.running)loadRuntimeClasses().then(renderSide);
else renderSide();
}
});
for(const b of sideModes){
b.addEventListener('click',()=>{S.sideMode=b.dataset.mode;queryInput.value='';S.query='';S.searchResults=null;renderSide();});
}
for(const t of viewTabs){
t.addEventListener('click',()=>{
S.tab=t.dataset.tab;
renderMainHead();
if(S.tab==='info'){renderInfo();showStage('info');}
else{showStage('view');renderCodeLines();}
});
}
backBtn.addEventListener('click',()=>{
const prev=S.history.pop();
if(!prev)return;
S.doc=prev.doc;S.tab=prev.tab;S.selectedLine=prev.line;
renderMainHead();
if(S.doc.kind==='images')openImagesOverview();
else if(S.tab==='info'){renderInfo();showStage('info');}
else{showStage('view');renderCodeLines();if(S.selectedLine>=0)revealLine(S.selectedLine);}
});
findBtn.addEventListener('click',openFind);
findClose.addEventListener('click',()=>closeFind());
findPrev.addEventListener('click',()=>stepFind(-1));
findNext.addEventListener('click',()=>stepFind(1));
let findTimer=0;
findInput.addEventListener('input',()=>{clearTimeout(findTimer);findTimer=setTimeout(()=>runFind(findInput.value),100);});
findInput.addEventListener('keydown',(e)=>{
if(e.key==='Enter'){e.preventDefault();stepFind(e.shiftKey?-1:1);}
else if(e.key==='Escape'){e.preventDefault();closeFind();}
});
root.addEventListener('keydown',(e)=>{
if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='f'){e.preventDefault();openFind();}
else if(e.altKey&&e.key==='ArrowLeft'){e.preventDefault();backBtn.click();}
else if(e.key==='F9'&&S.selectedLine>=0){e.preventDefault();toggleBreakpointAtLine(S.selectedLine);}
});
document.addEventListener('keydown',(e)=>{
if(!S.paused)return;
if(e.key==='F8'){e.preventDefault();sendCmd('continue');}
else if(e.key==='F10'){e.preventDefault();sendCmd('step-over');}
else if(e.key==='F11'){e.preventDefault();if(e.shiftKey)sendDebugOp('step',{mode:'out'});else sendCmd('step');}
});
root.addEventListener('toggle',()=>{
if(!root.open)return;
S.deferStatic=false;
splitters.refresh();
if(S.running&&!S.runtimeClasses)loadRuntimeClasses().then(renderSide);
else if(!S.staticClasses&&S.info&&!S.info.notAnApp)ensureStaticClasses();
else renderSide();
renderDebugger();
renderCodeLines();
});
renderSide();
renderMainHead();
renderDebugger();
showStage('empty');
return{
setApp(info,{deferStatic=false}={}){
const nextKey=info?`${info.bundleId??''}|${info.executableName??''}`:null;
if(nextKey!==S.appKey){S.breakpoints=[];S.appKey=nextKey;}
S.info=info;S.loaded=null;S.running=false;S.paused=null;S.deferStatic=!!deferStatic;
S.staticClasses=null;S.staticSymbols.clear();S.runtimeClasses=null;S.filesList=null;
S.expandedModules.clear();S.doc=null;S.history=[];S.searchResults=null;
onPausedChange?.(null);
updateHeader();renderSide();renderMainHead();renderDebugger();showStage('empty');
if(root.open&&info&&!info.notAnApp&&!deferStatic)ensureStaticClasses();
},
setLoaded(images){
S.loaded=images;
updateHeader();
if(root.open&&S.sideMode==='images')renderSide();
},
setRunning(v,{deferStatic=false}={}){
S.running=!!v;
S.deferStatic=!S.running&&!!deferStatic;
if(!S.running){S.paused=null;S.runtimeClasses=null;onPausedChange?.(null);if(root.open&&!S.staticClasses&&S.info&&!S.info.notAnApp&&!deferStatic)ensureStaticClasses();}
else if(root.open)loadRuntimeClasses().then(()=>{renderSide();if(S.doc?.kind==='class'&&S.doc.staticOnly)openClass(S.doc.className,{push:false});});
updateHeader();
renderDebugger();
},
setPaused(snap){
S.paused=snap;
updateHeader();
onPausedChange?.(snap?{
where:shortSwiftNamesIn(snap.where||snap.pc||''),
reason:snap.reason||'paused',
thread:snap.main?'main thread':`thread ${snap.tid}`,
resume:()=>sendCmd('continue'),
}:null);
renderDebugger();
refreshPausedDetails();
if(snap?.pc)openAddress(snap.pc,snap.where);
},
setResumed(){
S.paused=null;S.locals=null;
onPausedChange?.(null);
updateHeader();renderDebugger();renderCodeLines();
},
setResolvedBreakpoints(list){
if(!Array.isArray(list))return;
const existingById=new Map(S.breakpoints.map((b)=>[b.id,b]));
for(const item of list){
const cur=existingById.get(item.id);
if(cur){
cur.resolvedAddr=item.resolvedAddr??null;
}else{
S.breakpoints.push({
id:item.id,
className:item.className,
method:item.method,
symbol:item.symbol,
imagePath:item.imagePath,
vmaddr:item.vmaddr,
offset:item.offset,
addr:item.addr,
label:item.label||(item.className&&item.method?`${item.className.split('.').pop()}.${item.method}`:(item.symbol||item.resolvedAddr||String(item.id))),
enabled:item.enabled!==false,
resolvedAddr:item.resolvedAddr??null,
});
}
}
updateHeader();renderDebugger();renderCodeLines();
},
getBreakpoints(){return cleanSpecs();},
openClass(name,opts){return openClass(name,opts);},
openDebugger(){root.open=true;renderDebugger();},
};
}

}, new URL("../code-browser.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3", __base).href],
"ios/objc-classes.mjs": [(__e, __r, __m) => {
__def(__e, { objcClassDisplayName: () => objcClassDisplayName, readClassMetadata: () => readClassMetadata, classRows: () => classRows });

const KIND={0:'module',1:'extension',2:'anonymous',3:'protocol',4:'opaque type',16:'class',17:'struct',18:'enum'};
const SECTIONS_CLASSES=['__objc_classlist'],SECTIONS_CATEGORIES=['__objc_catlist','__objc_catlist2'];
function objcClassDisplayName(raw){
const m=/^_TtG?([CVOP]+)(s?)(.*)$/.exec(raw??'');
if(!m)return raw??'';
let rest=m[3];const parts=m[2]?['Swift']:[];
while(rest.length){
const priv=/^P(\d+)/.exec(rest);
if(priv){rest=rest.slice(priv[0].length+Number(priv[1]));continue;}
const d=/^(\d+)/.exec(rest);if(!d)break;
const len=Number(d[1]);rest=rest.slice(d[1].length);
if(!len||len>rest.length)break;
parts.push(rest.slice(0,len));rest=rest.slice(len);
}
return parts.length>=2?parts.join('.'):raw;
}
function readClassMetadata(bytes,image){
const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
const problems=[];
const segs=image.segments.map((s)=>({name:s.name,vm:Number(s.vmaddr),vmsize:Number(s.vmsize),off:s.fileoff,filesize:s.filesize}));
const base=Number(image.textVmaddr??0n);
const segIndexOf=(vm)=>segs.findIndex((s)=>vm>=s.vm&&vm<s.vm+Math.max(s.vmsize,s.filesize));
const fileOff=(vm)=>{const s=segs[segIndexOf(vm)];if(!s||vm-s.vm>=s.filesize)return-1;return s.off+(vm-s.vm);};
const u32=(vm)=>{const o=fileOff(vm);return o>=0&&o+4<=bytes.length?view.getUint32(o,true):null;};
const i32=(vm)=>{const o=fileOff(vm);return o>=0&&o+4<=bytes.length?view.getInt32(o,true):null;};
const u64=(vm)=>{const o=fileOff(vm);return o>=0&&o+8<=bytes.length?view.getBigUint64(o,true):null;};
const cstr=(vm,max=512)=>{
const o=fileOff(vm);if(o<0)return null;
let e=o;while(e<bytes.length&&e-o<max&&bytes[e]!==0)e++;
return new TextDecoder().decode(bytes.subarray(o,e));
};
const formats=new Map(),imports=[];
if(image.chainedFixups?.size){
try{
const h=image.chainedFixups.offset;
const startsOff=view.getUint32(h+4,true),importsOff=view.getUint32(h+8,true),symbolsOff=view.getUint32(h+12,true);
const importsCount=view.getUint32(h+16,true),importsFormat=view.getUint32(h+20,true);
const segCount=view.getUint32(h+startsOff,true);
for(let i=0;i<segCount;i++){
const info=view.getUint32(h+startsOff+4+i*4,true);
if(info)formats.set(i,view.getUint16(h+startsOff+info+6,true));
}
const stride=importsFormat===3?16:importsFormat===2?8:4;
const nameAt=(n)=>{let e=h+symbolsOff+n;const s=e;while(e<bytes.length&&bytes[e]!==0)e++;return new TextDecoder().decode(bytes.subarray(s,e));};
for(let i=0;i<importsCount;i++){
const q=h+importsOff+i*stride;
imports.push(importsFormat===3?nameAt(view.getUint32(q+4,true)):nameAt(view.getUint32(q,true)>>>9));
}
}catch(error){problems.push(`chained fixups header unreadable (${error.message}): pointers read as plain addresses`);formats.clear();}
}
const binds=formats.size?new Map():readBindOpcodes(bytes,view,segs,problems);
const unsupportedFormats=new Set();
function pointerAt(vm){
const v=u64(vm);
if(!formats.size&&binds.has(vm))return{bind:binds.get(vm)};
if(v===null||v===0n)return null;
if(!formats.size)return{target:Number(v&0x00ffffffffffffffn)};
const fmt=formats.get(segIndexOf(vm));
if(fmt===2||fmt===6){
if(v>>63n)return{bind:imports[Number(v&0xffffffn)]??null};
const t=Number(v&0xfffffffffn);
return{target:fmt===6?base+t:t};
}
if(fmt===1||fmt===9||fmt===12){
const auth=(v>>63n)&1n,bind=(v>>62n)&1n;
if(bind)return{bind:imports[Number(v&(fmt===12?0xffffffn:0xffffn))]??null};
if(auth)return{target:base+Number(v&0xffffffffn)};
const t=Number(v&0x7ffffffffffn);
return{target:fmt===1?t:base+t};
}
if(fmt!==undefined)unsupportedFormats.add(fmt);
return null;
}
const sections=(names)=>image.sections.filter((s)=>names.includes(s.name));
const pointerList=(sec)=>{const out=[],a=Number(sec.addr),n=Math.floor(Number(sec.size)/8);for(let i=0;i<n;i++)out.push(a+i*8);return out;};
const className=new Map();
function readClassName(cls){
if(className.has(cls))return className.get(cls);
let name=null;
const data=pointerAt(cls+32);
if(data?.target){const ro=data.target-(data.target%8);const np=pointerAt(ro+24);if(np?.target)name=cstr(np.target);}
className.set(cls,name);
return name;
}
const refName=(p)=>(!p?null:p.bind?p.bind.replace(/^_OBJC_CLASS_\$_/,''):p.target?readClassName(p.target):null);
const classes=[];
for(const sec of sections(SECTIONS_CLASSES)){
let unreadable=0;
for(const slot of pointerList(sec)){
const p=pointerAt(slot);const cls=p?.target;
const raw=cls?readClassName(cls):null;
if(!raw){unreadable++;continue;}
const sup=pointerAt(cls+8),data=pointerAt(cls+32);
classes.push({name:objcClassDisplayName(raw),rawName:raw,superclass:sup?refName(sup):null,swift:(data?.target??0)%4!==0||raw.startsWith('_Tt'),address:cls});
}
if(unreadable)problems.push(`${sec.segment},${sec.name}: ${unreadable} of ${Math.floor(Number(sec.size)/8)} entries could not be followed to a class name`);
}
const categories=[];
for(const sec of sections(SECTIONS_CATEGORIES)){
let unreadable=0;
for(const slot of pointerList(sec)){
const cat=pointerAt(slot)?.target;const np=cat?pointerAt(cat):null;const name=np?.target?cstr(np.target):null;
if(!name){unreadable++;continue;}
const cls=refName(pointerAt(cat+8));
categories.push({name,extends:cls?objcClassDisplayName(cls):null});
}
if(unreadable)problems.push(`${sec.segment},${sec.name}: ${unreadable} entries could not be followed to a category name`);
}
const swiftTypes=[];
const relTarget=(vm)=>{const r=i32(vm);return r===null?null:vm+r;};
const descriptorAt=(vm)=>{
const r=i32(vm);if(r===null||r===0)return null;
if(r&1){const p=pointerAt(vm+(r&~1));return p?.target??null;}
return vm+r;
};
const contextName=(desc)=>{
const parts=[];let cur=desc;
for(let guard=0;cur&&guard<12;guard++){
const flags=u32(cur);if(flags===null)break;
const kind=flags&0x1f;
if(kind===0||kind>=16){const np=relTarget(cur+8);const n=np?cstr(np,256):null;if(n)parts.unshift(n);if(kind===0)break;}
else if(kind===1){parts.unshift('(extension)');break;}
else if(kind===2){parts.unshift('(private)');}
else break;
cur=descriptorAt(cur+4);
}
return parts.join('.');
};
for(const sec of image.sections.filter((s)=>s.name==='__swift5_types')){
let unreadable=0,other=0;
const a=Number(sec.addr),n=Math.floor(Number(sec.size)/4);
for(let i=0;i<n;i++){
const slot=a+i*4,r=i32(slot);
if(r===null){unreadable++;continue;}
if((r&3)>=2){other++;continue;}
let desc=slot+(r&~3);
if((r&3)===1){desc=pointerAt(desc)?.target??null;if(!desc){other++;continue;}}
const flags=desc?u32(desc):null;
if(flags===null){unreadable++;continue;}
const kind=flags&0x1f;
if(kind<16||kind>18){other++;continue;}
const name=contextName(desc);
if(!name){unreadable++;continue;}
swiftTypes.push({name,kind:KIND[kind],generic:(flags&0x80)!==0});
}
if(unreadable)problems.push(`${sec.segment},${sec.name}: ${unreadable} of ${n} records could not be read as a class, struct or enum descriptor`);
}
for(const f of unsupportedFormats)problems.push(`chained fixup pointer format ${f} is not read here: pointers in those segments were not followed`);
return{classes,categories,swiftTypes,problems,pointerFormats:[...new Set(formats.values())].sort((x,y)=>x-y)};
}
function readBindOpcodes(bytes,view,segs,problems){
const out=new Map();
let p=32;const ncmds=view.getUint32(16,true);
let info=null;
for(let i=0;i<ncmds&&p+8<=bytes.length;i++){const cmd=view.getUint32(p,true),size=view.getUint32(p+4,true);if(cmd===0x22||cmd===0x80000022)info={bind:[view.getUint32(p+16,true),view.getUint32(p+20,true)],weak:[view.getUint32(p+24,true),view.getUint32(p+28,true)]};p+=size;}
if(!info)return out;
for(const[off,size]of[info.bind,info.weak]){
let q=off;const end=off+size;
let seg=0,addr=0,name='';
const uleb=()=>{let r=0n,sh=0n,b;do{b=bytes[q++];r|=BigInt(b&0x7f)<<sh;sh+=7n;}while(b&0x80&&q<end);return Number(BigInt.asIntN(64,r));};
const bind=()=>{const s=segs[seg];if(s)out.set(s.vm+addr,name);addr+=8;};
while(q<end){
const b=bytes[q++],op=b&0xf0,imm=b&0x0f;
if(op===0x00){if(off===info.bind[0]){}continue;}
else if(op===0x10||op===0x30||op===0x50){}
else if(op===0x20)uleb();
else if(op===0x40){const s=q;while(q<end&&bytes[q]!==0)q++;name=new TextDecoder().decode(bytes.subarray(s,q));q++;}
else if(op===0x60)uleb();
else if(op===0x70){seg=imm;addr=uleb();}
else if(op===0x80)addr+=uleb();
else if(op===0x90)bind();
else if(op===0xa0){bind();addr+=uleb();}
else if(op===0xb0){bind();addr+=imm*8;}
else if(op===0xc0){const count=uleb(),skip=uleb();for(let k=0;k<count;k++){bind();addr+=skip;}}
else{problems.push(`bind opcode 0x${b.toString(16)} is not read here: the binds after it are not named`);break;}
}
}
return out;
}
function classRows(meta){
const rows=[],byName=new Map();
for(const c of meta.classes){const row={name:c.name,kind:c.swift?'Swift class':'ObjC class',superclass:c.superclass?objcClassDisplayName(c.superclass):null,detail:c.rawName!==c.name?c.rawName:''};rows.push(row);byName.set(c.name,row);}
for(const t of meta.swiftTypes){
if(t.kind==='class'&&byName.has(t.name))continue;
rows.push({name:t.name,kind:`Swift ${t.kind}`,superclass:null,detail:t.generic?'generic':''});
}
for(const c of meta.categories)rows.push({name:`${c.extends??'?'} (${c.name})`,kind:'category',superclass:null,detail:c.extends?'':'class not resolved'});
return rows;
}

}, new URL("../ios/objc-classes.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3", __base).href],
"plist-viewer.mjs": [(__e, __r, __m) => {
__def(__e, { XCODE_KEY_LABELS: () => XCODE_KEY_LABELS, PLIST_TYPES: () => PLIST_TYPES, friendlyPlistKey: () => friendlyPlistKey, plistTypeOf: () => plistTypeOf, plistToXml: () => plistToXml, createPlistViewer: () => createPlistViewer });

const XCODE_KEY_LABELS=Object.freeze({
CFBundleDevelopmentRegion:'Localization native development region',
CFBundleDisplayName:'Bundle display name',
CFBundleDocumentTypes:'Document types',
CFBundleExecutable:'Executable file',
CFBundleIconFile:'Icon file',
CFBundleIconName:'Icon Name',
CFBundleIcons:'Icon files (iOS 5)',
'CFBundleIcons~ipad':'Icon files (iPad)',
CFBundleIdentifier:'Bundle identifier',
CFBundleInfoDictionaryVersion:'InfoDictionary version',
CFBundleLocalizations:'Localizations',
CFBundleName:'Bundle name',
CFBundlePackageType:'Bundle OS Type code',
CFBundlePrimaryIcon:'Primary Icon',
CFBundleShortVersionString:'Bundle version string (short)',
CFBundleSignature:'Bundle creator OS Type code',
CFBundleSupportedPlatforms:'Supported platforms',
CFBundleURLIconFile:'URL Icon File',
CFBundleURLName:'URL identifier',
CFBundleURLSchemes:'URL Schemes',
CFBundleURLTypes:'URL types',
CFBundleVersion:'Bundle version',
DTCompiler:'Compiler',
DTPlatformBuild:'Platform Build',
DTPlatformName:'Platform Name',
DTPlatformVersion:'Platform Version',
DTSDKBuild:'SDK Build',
DTSDKName:'SDK Name',
DTXcode:'Xcode Version',
DTXcodeBuild:'Xcode Build',
GADApplicationIdentifier:'Google Ads Application ID',
GADIsAdManagerApp:'Google Ad Manager App',
ITSAppUsesNonExemptEncryption:'App Uses Non-Exempt Encryption',
LSApplicationCategoryType:'Application Category',
LSApplicationQueriesSchemes:'Queried URL Schemes',
LSRequiresIPhoneOS:'Application requires iPhone environment',
LSSupportsOpeningDocumentsInPlace:'Supports opening documents in place',
MinimumOSVersion:'MinimumOSVersion',
NSAllowsArbitraryLoads:'Allow Arbitrary Loads',
NSAllowsArbitraryLoadsInWebContent:'Allow Arbitrary Loads in Web Content',
NSAllowsLocalNetworking:'Allow Local Networking',
NSAppTransportSecurity:'App Transport Security Settings',
NSBluetoothAlwaysUsageDescription:'Privacy - Bluetooth Always Usage Description',
NSBluetoothPeripheralUsageDescription:'Privacy - Bluetooth Peripheral Usage Description',
NSCalendarsUsageDescription:'Privacy - Calendars Usage Description',
NSCameraUsageDescription:'Privacy - Camera Usage Description',
NSContactsUsageDescription:'Privacy - Contacts Usage Description',
NSExceptionAllowsInsecureHTTPLoads:'Allows Insecure HTTP Loads',
NSExceptionDomains:'Exception Domains',
NSFaceIDUsageDescription:'Privacy - Face ID Usage Description',
NSHealthShareUsageDescription:'Privacy - Health Share Usage Description',
NSHealthUpdateUsageDescription:'Privacy - Health Update Usage Description',
NSIncludesSubdomains:'Includes Subdomains',
NSLocalNetworkUsageDescription:'Privacy - Local Network Usage Description',
NSLocationAlwaysAndWhenInUseUsageDescription:'Privacy - Location Always and When In Use Usage Description',
NSLocationAlwaysUsageDescription:'Privacy - Location Always Usage Description',
NSLocationWhenInUseUsageDescription:'Privacy - Location When In Use Usage Description',
NSMicrophoneUsageDescription:'Privacy - Microphone Usage Description',
NSMotionUsageDescription:'Privacy - Motion Usage Description',
NSPhotoLibraryAddUsageDescription:'Privacy - Photo Library Additions Usage Description',
NSPhotoLibraryUsageDescription:'Privacy - Photo Library Usage Description',
NSRemindersUsageDescription:'Privacy - Reminders Usage Description',
NSSpeechRecognitionUsageDescription:'Privacy - Speech Recognition Usage Description',
NSUserTrackingUsageDescription:'Privacy - Tracking Usage Description',
SKAdNetworkIdentifier:'SKAdNetwork Identifier',
SKAdNetworkItems:'SKAdNetwork Items',
UIAppFonts:'Fonts provided by application',
UIApplicationSceneManifest:'Application Scene Manifest',
UIApplicationSupportsIndirectInputEvents:'Application supports indirect input events',
UIApplicationSupportsMultipleScenes:'Enable Multiple Windows',
UIBackgroundModes:'Required background modes',
UIDeviceFamily:'Targeted Device Family',
UIFileSharingEnabled:'Application supports iTunes file sharing',
UILaunchScreen:'Launch Screen',
UILaunchStoryboardName:'Launch screen interface file base name',
UIMainStoryboardFile:'Main storyboard file base name',
UIRequiredDeviceCapabilities:'Required device capabilities',
UIRequiresFullScreen:'Requires full screen',
UISceneClassName:'Class Name',
UISceneConfigurationName:'Configuration Name',
UISceneConfigurations:'Scene Configuration',
UISceneDelegateClassName:'Delegate Class Name',
UISceneStoryboardFile:'Storyboard Name',
UIStatusBarHidden:'Status bar is initially hidden',
UIStatusBarStyle:'Status bar style',
UISupportedInterfaceOrientations:'Supported interface orientations (iPhone)',
'UISupportedInterfaceOrientations~ipad':'Supported interface orientations (iPad)',
UIUserInterfaceStyle:'Appearance',
UIViewControllerBasedStatusBarAppearance:'View controller-based status bar appearance',
UIWindowSceneSessionRoleApplication:'Application Session Role',
});
const PLIST_TYPES=['String','Number','Boolean','Date','Data','Dictionary','Array'];
function friendlyPlistKey(key){
if(!key)return'';
if(XCODE_KEY_LABELS[key])return XCODE_KEY_LABELS[key];
const m=/^NS([A-Za-z0-9]+)UsageDescription$/.exec(key);
if(m){
const words=m[1].replace(/([a-z])([A-Z])/g,'$1 $2');
return`Privacy - ${words} Usage Description`;
}
return key;
}
function plistTypeOf(v){
if(v===null||v===undefined)return'String';
if(typeof v==='boolean')return'Boolean';
if(typeof v==='number'||typeof v==='bigint')return'Number';
if(v instanceof Date)return'Date';
if(v instanceof Uint8Array)return'Data';
if(Array.isArray(v))return'Array';
if(typeof v==='object'){
if(typeof v.__plistFloat==='number')return'Number';
if(typeof v.uid==='number')return'Number';
return'Dictionary';
}
return'String';
}
function bytesToHex(bytes,maxLen=bytes.length){
const n=Math.min(bytes.length,maxLen);
let out='';
for(let i=0;i<n;i++)out+=bytes[i].toString(16).padStart(2,'0');
return out;
}
function hexToBytes(hex){
const clean=String(hex??'').replace(/[^0-9a-f]/gi,'');
if(clean.length%2!==0)throw new Error('Hex data must have an even number of hex characters');
const out=new Uint8Array(clean.length/2);
for(let i=0;i<out.length;i++)out[i]=parseInt(clean.slice(i*2,i*2+2),16);
return out;
}
function bytesToBase64(bytes){
let bin='';
for(let i=0;i<bytes.length;i+=0x8000){
bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
}
return globalThis.btoa(bin);
}
function xmlEscape(str){
return String(str)
.replaceAll('&','&amp;')
.replaceAll('<','&lt;')
.replaceAll('>','&gt;');
}
function plistToXml(value){
const render=(v,depth)=>{
const pad='\t'.repeat(depth);
if(v===null||v===undefined)return`${pad}<string></string>`;
if(typeof v==='boolean')return`${pad}<${v?'true':'false'}/>`;
if(typeof v==='bigint')return`${pad}<integer>${v.toString()}</integer>`;
if(typeof v==='number'){
if(Number.isInteger(v))return`${pad}<integer>${v}</integer>`;
return`${pad}<real>${Number.isFinite(v)?String(v):'0.0'}</real>`;
}
if(v instanceof Date){
const iso=Number.isFinite(v.getTime())?v.toISOString().replace(/\.\d{3}Z$/,'Z'):'1970-01-01T00:00:00Z';
return`${pad}<date>${iso}</date>`;
}
if(v instanceof Uint8Array)return`${pad}<data>${bytesToBase64(v)}</data>`;
if(Array.isArray(v)){
if(!v.length)return`${pad}<array/>`;
return`${pad}<array>\n${v.map((item)=>render(item,depth+1)).join('\n')}\n${pad}</array>`;
}
if(typeof v==='object'){
if(typeof v.__plistFloat==='number')return`${pad}<real>${v.__plistFloat}</real>`;
if(typeof v.uid==='number')return`${pad}<integer>${v.uid}</integer>`;
const entries=Object.entries(v);
if(!entries.length)return`${pad}<dict/>`;
const body=entries.map(([k,val])=>`${pad}\t<key>${xmlEscape(k)}</key>\n${render(val,depth+1)}`).join('\n');
return`${pad}<dict>\n${body}\n${pad}</dict>`;
}
return`${pad}<string>${xmlEscape(v)}</string>`;
};
return`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${render(value,0)}\n</plist>\n`;
}
function clonePlistValue(v){
if(v===null||v===undefined||typeof v!=='object')return v;
if(v instanceof Date)return new Date(v.getTime());
if(v instanceof Uint8Array)return v.slice();
if(Array.isArray(v))return v.map(clonePlistValue);
if(typeof v.__plistFloat==='number')return{__plistFloat:v.__plistFloat};
if(typeof v.uid==='number')return{uid:v.uid};
const out={};
for(const[k,val]of Object.entries(v))out[k]=clonePlistValue(val);
return out;
}
function defaultForType(type){
switch(type){
case'Dictionary':return{};
case'Array':return[];
case'Boolean':return false;
case'Number':return 0;
case'Date':return new Date();
case'Data':return new Uint8Array(0);
default:return'';
}
}
function formatLeafDisplay(type,v){
if(type==='Boolean')return v?'YES':'NO';
if(type==='Date')return v instanceof Date&&Number.isFinite(v.getTime())?v.toISOString().replace(/\.\d{3}Z$/,'Z'):String(v??'');
if(type==='Data'){
const bytes=v instanceof Uint8Array?v:new Uint8Array(0);
if(!bytes.length)return'<0 bytes>';
const hex=bytesToHex(bytes,32);
return`<${bytes.length} B: ${hex}${bytes.length>32?'…':''}>`;
}
if(type==='Number'){
if(v&&typeof v==='object'&&typeof v.__plistFloat==='number')return String(v.__plistFloat);
if(v&&typeof v==='object'&&typeof v.uid==='number')return`UID(${v.uid})`;
return String(v);
}
return String(v??'');
}
function parseScalarFromText(type,text){
if(type==='Boolean')return text==='true'||text==='YES';
if(type==='Number'){
const t=String(text).trim();
if(!t)return 0;
if(/^-?\d+$/.test(t)){
const n=Number(t);
return Number.isSafeInteger(n)?n:BigInt(t);
}
const f=Number(t);
return Number.isFinite(f)?{__plistFloat:f}:0;
}
if(type==='Date'){
const d=new Date(String(text).trim());
return Number.isFinite(d.getTime())?d:new Date();
}
if(type==='Data'){
try{return hexToBytes(text);}catch{return new Uint8Array(0);}
}
return String(text??'');
}
function createPlistViewer({
value,
rootLabel='Information Property List',
editable=false,
rawKeysDefault=false,
doc=globalThis.document,
onChange=null,
}){
let rootVal=clonePlistValue(value);
let rawKeys=!!rawKeysDefault;
const collapsed=new Set();
function initCollapse(val,path,depth){
const type=plistTypeOf(val);
if(type!=='Dictionary'&&type!=='Array')return;
const entries=type==='Array'?val.map((x,i)=>[String(i),x]):Object.entries(val);
if(depth>=2&&entries.length>4)collapsed.add(path);
for(const[k,child]of entries)initCollapse(child,`${path}/${k}`,depth+1);
}
initCollapse(rootVal,'$',0);
const el=(tag,props={},...children)=>{
const node=doc.createElement(tag);
for(const[k,v]of Object.entries(props)){
if(k==='class'){if(v)node.className=v;}
else if(k==='text')node.textContent=v;
else if(k.startsWith('on'))node.addEventListener(k.slice(2),v);
else if(v!==null&&v!==undefined&&v!==false)node.setAttribute(k,v===true?'':String(v));
}
node.append(...children.filter((c)=>c!==null&&c!==undefined&&c!==false));
return node;
};
const searchInput=el('input',{
type:'search',
class:'plist-search',
placeholder:'Filter keys or values…',
'aria-label':'Filter property list',
spellcheck:'false',
});
const expandAllBtn=el('button',{type:'button',class:'cp-button',text:'Expand all'});
const collapseAllBtn=el('button',{type:'button',class:'cp-button',text:'Collapse all'});
const rawCheck=el('input',{type:'checkbox'});
rawCheck.checked=rawKeys;
const rawLabel=el('label',{class:'plist-raw-toggle',title:'Show raw plist keys (e.g. CFBundleIdentifier) instead of Xcode names'},rawCheck,' Raw keys');
const toolbar=el('div',{class:'plist-toolbar'},searchInput,expandAllBtn,collapseAllBtn,rawLabel);
const tbody=el('tbody');
const table=el(
'table',
{class:'plist-table',role:'treegrid','aria-label':rootLabel},
el(
'thead',
{},
el(
'tr',
{},
el('th',{class:'plist-col-key',text:'Key'}),
el('th',{class:'plist-col-type',text:'Type'}),
el('th',{class:'plist-col-val',text:'Value'}),
editable?el('th',{class:'plist-col-act',text:''}):null,
),
),
tbody,
);
const tableWrap=el('div',{class:'plist-wrap'},table);
const container=el('div',{class:'plist-viewer'},toolbar,tableWrap);
const notify=()=>onChange?.(rootVal);
function matchesSubtree(key,val,needle){
if(!needle)return true;
const raw=String(key??'').toLowerCase();
const friendly=friendlyPlistKey(String(key??'')).toLowerCase();
if(raw.includes(needle)||friendly.includes(needle))return true;
const type=plistTypeOf(val);
if(type==='Dictionary'){
return Object.entries(val).some(([k,c])=>matchesSubtree(k,c,needle));
}
if(type==='Array'){
return val.some((c,i)=>matchesSubtree(`Item ${i}`,c,needle));
}
return formatLeafDisplay(type,val).toLowerCase().includes(needle);
}
function addEntryTo(parentVal,parentType,path){
collapsed.delete(path);
if(parentType==='Array'){
parentVal.push('');
}else if(parentType==='Dictionary'){
let name='New Item';
let n=2;
while(Object.prototype.hasOwnProperty.call(parentVal,name))name=`New Item ${n++}`;
parentVal[name]='';
}
notify();
render();
}
function render(){
const savedTop=tableWrap.scrollTop;
const needle=searchInput.value.trim().toLowerCase();
const rows=[];
function pushRow({keyLabel,rawKey,val,depth,path,parent,parentType,entryKey,isRoot}){
const type=plistTypeOf(val);
const isContainer=type==='Dictionary'||type==='Array';
const children=type==='Array'
?val.map((item,idx)=>({rawKey:`Item ${idx}`,entryKey:idx,val:item,path:`${path}/${idx}`}))
:type==='Dictionary'
?Object.entries(val).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>({rawKey:k,entryKey:k,val:v,path:`${path}/${k}`}))
:[];
if(needle&&!isRoot&&!matchesSubtree(rawKey,val,needle))return;
const isCollapsed=!needle&&collapsed.has(path);
const keyCell=el('td',{class:'plist-key-cell'});
const keyInner=el('div',{class:'plist-key-inner'});
keyInner.style.paddingLeft=`${depth*18}px`;
if(isContainer){
const twist=el('button',{
type:'button',
class:'plist-twist',
'aria-label':isCollapsed?'Expand':'Collapse',
text:isCollapsed?'▸':'▾',
onclick:(e)=>{
e.stopPropagation();
if(collapsed.has(path))collapsed.delete(path);
else collapsed.add(path);
render();
},
});
keyInner.append(twist);
}else{
keyInner.append(el('span',{class:'plist-twist-spacer'}));
}
if(editable&&!isRoot&&parentType==='Dictionary'){
const keyInput=Object.assign(el('input',{
type:'text',
class:'plist-key-input',
spellcheck:'false',
title:rawKey,
'aria-label':'Property key',
}),{value:rawKey});
keyInput.addEventListener('change',()=>{
const nextKey=keyInput.value.trim();
if(!nextKey||nextKey===rawKey||Object.prototype.hasOwnProperty.call(parent,nextKey)){
keyInput.value=rawKey;
return;
}
parent[nextKey]=parent[rawKey];
delete parent[rawKey];
notify();
render();
});
keyInner.append(keyInput);
}else{
const displayKey=isRoot
?rootLabel
:(parentType==='Array'?rawKey:(rawKeys?rawKey:friendlyPlistKey(rawKey)));
const keySpan=el('span',{
class:`plist-key-name${isRoot?' is-root':''}${isContainer?' is-container':''}`,
text:displayKey,
title:rawKey&&rawKey!==displayKey?`${displayKey} (${rawKey})`:displayKey,
});
keyInner.append(keySpan);
if(!isRoot&&!rawKeys&&rawKey&&displayKey!==rawKey){
keyInner.append(el('span',{class:'plist-raw-hint',text:rawKey}));
}
}
keyCell.append(keyInner);
const typeCell=el('td',{class:'plist-type-cell'});
if(editable&&!isRoot){
const sel=el(
'select',
{class:`plist-type-select is-${type.toLowerCase()}`,'aria-label':'Property type'},
...PLIST_TYPES.map((t)=>el('option',{value:t,text:t,selected:t===type})),
);
sel.addEventListener('change',()=>{
const next=defaultForType(sel.value);
parent[entryKey]=next;
notify();
render();
});
typeCell.append(sel);
}else{
typeCell.append(el('span',{class:`plist-type-pill is-${type.toLowerCase()}`,text:type}));
}
const valCell=el('td',{class:'plist-val-cell'});
if(isContainer){
const count=children.length;
valCell.append(el('span',{class:'plist-count',text:`(${count} ${count===1?'item':'items'})`}));
}else if(editable){
if(type==='Boolean'){
const bSel=el(
'select',
{class:'plist-val-input','aria-label':`Value of ${rawKey}`},
el('option',{value:'YES',text:'YES',selected:val===true}),
el('option',{value:'NO',text:'NO',selected:val!==true}),
);
bSel.addEventListener('change',()=>{parent[entryKey]=bSel.value==='YES';notify();});
valCell.append(bSel);
}else{
const initStr=type==='Data'?bytesToHex(val instanceof Uint8Array?val:new Uint8Array(0)):formatLeafDisplay(type,val);
const inp=Object.assign(el('input',{
type:'text',
class:'plist-val-input',
spellcheck:'false',
'aria-label':`Value of ${rawKey}`,
placeholder:type==='Date'?'YYYY-MM-DDTHH:MM:SSZ':type==='Data'?'hex bytes':'',
}),{value:initStr});
inp.addEventListener('change',()=>{
parent[entryKey]=parseScalarFromText(type,inp.value);
notify();
});
valCell.append(inp);
}
}else{
const text=formatLeafDisplay(type,val);
valCell.append(el('span',{
class:`plist-val-text is-${type.toLowerCase()}${type==='Boolean'?(val?' is-true':' is-false'):''}`,
text,
title:text,
}));
}
let actCell=null;
if(editable){
const btns=[];
if(isContainer){
btns.push(el('button',{
type:'button',
class:'cp-button plist-row-btn',
text:'+',
title:type==='Array'?'Add array item':'Add dictionary key',
onclick:()=>addEntryTo(val,type,path),
}));
}
if(!isRoot){
btns.push(el('button',{
type:'button',
class:'cp-button danger plist-row-btn',
text:'×',
title:`Remove ${rawKey}`,
onclick:()=>{
if(parentType==='Array')parent.splice(entryKey,1);
else delete parent[entryKey];
notify();
render();
},
}));
}
actCell=el('td',{class:'plist-act-cell'},...btns);
}
const tr=el('tr',{class:`plist-row${isRoot?' is-root':''}${isContainer?' is-container':''}`},keyCell,typeCell,valCell,actCell);
if(isContainer){
tr.addEventListener('dblclick',(e)=>{
if(e.target.tagName==='INPUT'||e.target.tagName==='SELECT'||e.target.tagName==='BUTTON')return;
if(collapsed.has(path))collapsed.delete(path);
else collapsed.add(path);
render();
});
}
rows.push(tr);
if(isContainer&&!isCollapsed){
for(const child of children){
pushRow({
keyLabel:child.rawKey,
rawKey:child.rawKey,
val:child.val,
depth:depth+1,
path:child.path,
parent:val,
parentType:type,
entryKey:child.entryKey,
isRoot:false,
});
}
}
}
pushRow({
keyLabel:rootLabel,
rawKey:rootLabel,
val:rootVal,
depth:0,
path:'$',
parent:null,
parentType:null,
entryKey:null,
isRoot:true,
});
tbody.replaceChildren(...rows);
tableWrap.scrollTop=savedTop;
}
function collectContainers(val,path,out){
const type=plistTypeOf(val);
if(type!=='Dictionary'&&type!=='Array')return;
out.push(path);
const entries=type==='Array'?val.map((x,i)=>[String(i),x]):Object.entries(val);
for(const[k,c]of entries)collectContainers(c,`${path}/${k}`,out);
}
searchInput.addEventListener('input',render);
rawCheck.addEventListener('change',()=>{rawKeys=rawCheck.checked;render();});
expandAllBtn.addEventListener('click',()=>{collapsed.clear();render();});
collapseAllBtn.addEventListener('click',()=>{
const all=[];
collectContainers(rootVal,'$',all);
for(const p of all)if(p!=='$')collapsed.add(p);
render();
});
render();
return{
element:container,
getValue:()=>rootVal,
toXml:()=>plistToXml(rootVal),
expandAll:()=>{collapsed.clear();render();},
collapseAll:()=>{
const all=[];
collectContainers(rootVal,'$',all);
for(const p of all)if(p!=='$')collapsed.add(p);
render();
},
render,
};
}

}, new URL("../plist-viewer.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3", __base).href],
});
