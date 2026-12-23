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
"app-data-panel.mjs": [(__e, __r, __m) => {
__def(__e, { PREF_TYPES: () => PREF_TYPES, formatBytes: () => formatBytes, cellText: () => cellText, cellValue: () => cellValue, createAppDataPanel: () => createAppDataPanel });

const { PREF_TYPES, runOfflineAppStorage } = __r("app-data-offline.mjs");
const { parsePlist } = __r("ios/plist.mjs");
const { createPlistViewer, plistToXml } = __r("plist-viewer.mjs");

const PAGE=100;
function formatBytes(n){
if(n===null||n===undefined||!Number.isFinite(n))return'0 B';
if(n<1024)return`${n} B`;
if(n<1048576)return`${(n/1024).toFixed(1)} KB`;
return`${(n/1048576).toFixed(1)} MB`;
}
function cellText(value){
if(value===null||value===undefined)return'NULL';
if(typeof value==='object'&&value.long!==undefined)return String(value.long);
if(typeof value==='object'&&value.blob!==undefined){
return`BLOB ${value.blob} B${value.hex?` · ${value.hex}${value.blob>64?'…':''}`:''}`;
}
return String(value);
}
function cellValue(textValue,columnType=''){
if(textValue==='NULL')return null;
if(/INT|REAL|FLOA|DOUB|NUM|DEC/i.test(columnType)&&/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(textValue.trim())){
const n=Number(textValue);
return Number.isSafeInteger(n)||!Number.isInteger(n)?n:{long:textValue.trim()};
}
return textValue;
}
function formatHexDump(hexStr,totalBytes=0){
if(!hexStr)return'(empty file)';
const lines=[];
const bytes=[];
for(let i=0;i+1<hexStr.length;i+=2)bytes.push(parseInt(hexStr.slice(i,i+2),16));
for(let off=0;off<bytes.length;off+=16){
const slice=bytes.slice(off,off+16);
const hexPart=slice.map((b,i)=>`${b.toString(16).padStart(2,'0')}${i===7?' ':''}`).join(' ').padEnd(49,' ');
const asciiPart=slice.map((b)=>(b>=0x20&&b<=0x7e?String.fromCharCode(b):'.')).join('');
lines.push(`${off.toString(16).padStart(6,'0')}  ${hexPart}  |${asciiPart}|`);
}
if(totalBytes>bytes.length)lines.push(`… (${formatBytes(totalBytes)} total; showing first ${formatBytes(bytes.length)})`);
return lines.join('\n');
}
function arrayBufferToBase64(buf){
const bytes=new Uint8Array(buf);
let bin='';
for(let i=0;i<bytes.length;i+=0x8000)bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
return globalThis.btoa(bin);
}
function createAppDataPanel({
$,
doc=globalThis.document,
modals,
getApp=()=>null,
getBundle=()=>null,
getEngine=()=>null,
isRunning=()=>false,
isExtraDevice=()=>false,
onTrace=()=>{},
}={}){
const askUser=(message)=>(modals?.ask
?modals.ask({title:'Delete?',message,confirmLabel:'Delete',danger:true})
:Promise.resolve(globalThis.confirm?.(message)??false));
const note=$('appdata-note');
const summary=$('appdata-summary');
const openButton=$('appdata-open');
const usageEl=$('app-data-usage');
let overview=null;
let loading=null;
let view=null;
let lastTab='prefs';
const el=(tag,props={},...children)=>{
const node=doc.createElement(tag);
for(const[key,value]of Object.entries(props)){
if(key==='class'){if(value)node.className=value;}
else if(key==='text')node.textContent=value;
else if(key.startsWith('on'))node.addEventListener(key.slice(2),value);
else if(value!==null&&value!==undefined&&value!==false)node.setAttribute(key,value===true?'':value);
}
node.append(...children.filter((c)=>c!==null&&c!==undefined&&c!==false));
return node;
};
const countText=(n,one,many)=>`${n} ${n===1?one:many}`;
const setNote=(text)=>{if(note)note.textContent=text;};
const currentBundleId=()=>{
const info=getApp?.();
if(!info||info.notAnApp)return null;
return info.bundleId??null;
};
async function ask(payload){
const bundleId=currentBundleId();
if(!bundleId)throw new Error('Open an app first.');
const engine=getEngine?.();
if(isRunning?.()&&engine?.appStorage){
const res=await engine.appStorage({...payload,bundleId});
if(res&&res.appData!==undefined)return res.appData;
}
if(isExtraDevice?.()){
throw new Error('Start the app on this extra device to inspect its runtime container (extra devices do not persist data in IndexedDB).');
}
const off=await runOfflineAppStorage(bundleId,payload);
return off.appData;
}
function updateSummaryChrome(ov){
if(!ov){
if(summary)summary.textContent='—';
setNote('Open an app to inspect and edit its UserDefaults, SQLite databases, Keychain and files.');
if(openButton)openButton.disabled=true;
return;
}
const prefCount=ov.prefs?.length??0;
const prefKeys=(ov.prefs??[]).reduce((a,p)=>a+(p.entries?.length??0),0);
const dbCount=ov.databases?.length??0;
const kcCount=ov.keychain?.length??0;
const fileCount=ov.files?.length??0;
const parts=[];
if(prefKeys||prefCount)parts.push(`${prefKeys} pref${prefKeys===1?'':'s'}`);
if(dbCount)parts.push(`${dbCount} db${dbCount===1?'':'s'}`);
if(kcCount)parts.push(`${kcCount} keychain`);
if(fileCount)parts.push(`${fileCount} file${fileCount===1?'':'s'}`);
if(summary)summary.textContent=parts.length?parts.slice(0,2).join(' · '):'empty';
setNote(
prefKeys||dbCount||kcCount||fileCount
?`${countText(prefCount,'preference domain','preference domains')} (${countText(prefKeys,'key','keys')}), ${countText(dbCount,'SQLite database','SQLite databases')}, ${countText(kcCount,'Keychain item','Keychain items')} and ${countText(fileCount,'file','files')}.`
:'The app has not stored any Preferences, SQLite databases, Keychain items or files yet.',
);
if(usageEl){
const totalBytes=(ov.files??[]).reduce((a,f)=>a+(f.size??0),0);
usageEl.textContent=fileCount||prefKeys||kcCount
?`App data: ${countText(fileCount,'file','files')} (${formatBytes(totalBytes)}), ${countText(prefKeys,'pref key','pref keys')}, ${countText(kcCount,'Keychain item','Keychain items')}${ov.live?' · live':''}.`
:'App data: empty.';
}
}
async function refresh(){
const bundleId=currentBundleId();
if(!bundleId){
overview=null;
updateSummaryChrome(null);
return null;
}
if(openButton)openButton.disabled=false;
return loading??=(async()=>{
try{
overview=await ask({op:'overview'});
updateSummaryChrome(overview);
view?.update(overview);
return overview;
}catch(error){
setNote(String(error?.message??error));
return null;
}finally{
loading=null;
}
})();
}
openButton?.addEventListener('click',()=>open());
const TABS=[
{
id:'prefs',
label:'Preferences',
count:(o)=>(o.prefs??[]).length,
items:(o)=>o.prefs??[],
describe:(item)=>item.error??`${countText(item.entries.length,'key','keys')}${item.isAppStorage?' · SwiftUI':''}`,
hasItemChips:true,
render:(name,pane)=>renderPrefs(name,pane),
},
{
id:'sqlite',
label:'SQLite',
count:(o)=>(o.databases??[]).length,
items:(o)=>o.databases??[],
describe:(item)=>item.error??(item.offline
?`${formatBytes(item.size)} · start app to query`
:`${countText(item.tables.filter((t)=>t.type==='table').length,'table','tables')}${item.size!==null&&item.size!==undefined?` · ${formatBytes(item.size)}`:''}`),
hasItemChips:true,
render:(name,pane)=>renderDatabase(name,pane),
},
{
id:'keychain',
label:'Keychain',
count:(o)=>(o.keychain??[]).length,
items:(o)=>o.keychain??[],
hasItemChips:false,
render:(_name,pane)=>renderKeychain(pane),
},
{
id:'files',
label:'Files',
count:(o)=>(o.files??[]).length,
items:(o)=>o.files??[],
hasItemChips:false,
render:(name,pane)=>renderFiles(name,pane),
},
];
async function open({tab=lastTab,name=null}={}){
if(!currentBundleId())return null;
if(view){view.select(tab,name);return view.modal;}
const serial=Math.random().toString(36).slice(2,8);
const tablist=el('div',{class:'appdata-tabs',role:'tablist','aria-label':'App data'});
const modePill=el('span',{class:'cp-badge appdata-mode-pill',text:isRunning?.()?'live runtime':'persisted'});
const refreshAll=el('button',{type:'button',class:'cp-button appdata-refresh',text:'Refresh',onclick:()=>refresh()});
const panels={};
const buttons={};
const chosen={};
for(const t of TABS){
buttons[t.id]=el('button',{
type:'button',
role:'tab',
id:`appdata-tab-${t.id}-${serial}`,
'aria-controls':`appdata-panel-${t.id}-${serial}`,
class:'appdata-tab',
onclick:()=>select(t.id),
});
const filesBar=t.hasItemChips
?el('div',{class:'appdata-files',role:'group','aria-label':t.id==='prefs'?'Preference domains':'SQLite databases'})
:null;
const pane=el('div',{class:'appdata-pane'});
panels[t.id]={
root:el('section',{
role:'tabpanel',
id:`appdata-panel-${t.id}-${serial}`,
'aria-labelledby':`appdata-tab-${t.id}-${serial}`,
class:'appdata-panel',
tabindex:'0',
},filesBar,pane),
files:filesBar,
pane,
};
tablist.append(buttons[t.id]);
}
tablist.addEventListener('keydown',(event)=>{
const ids=TABS.map((t)=>t.id);
const at=ids.indexOf(lastTab);
const next=event.key==='ArrowRight'?ids[(at+1)%ids.length]
:event.key==='ArrowLeft'?ids[(at+ids.length-1)%ids.length]
:event.key==='Home'?ids[0]
:event.key==='End'?ids.at(-1)
:null;
if(!next)return;
event.preventDefault();
select(next);
buttons[next].focus();
});
const body=el(
'div',
{class:'appdata-modal appdata-browser'},
el('div',{class:'appdata-tabbar'},tablist,modePill,refreshAll),
...TABS.map((t)=>panels[t.id].root),
);
const modal=modals.open({
title:`App data — ${currentBundleId()??''}`,
size:'full',
content:body,
label:'App data',
onClose:()=>{view=null;},
});
function paintTabBar(){
modePill.textContent=overview?(overview.live?'live runtime':'persisted (stopped)'):(isRunning?.()?'live runtime':'persisted');
modePill.dataset.live=overview?.live?'true':'false';
for(const t of TABS){
buttons[t.id].textContent=`${t.label} (${overview?t.count(overview):'…'})`;
}
}
function paintChips(t){
const items=overview?t.items(overview):[];
const panel=panels[t.id];
if(!t.hasItemChips||!panel.files)return items;
const chips=items.map((item)=>el(
'button',
{
type:'button',
class:'appdata-file',
'aria-pressed':String(chosen[t.id]===item.name),
onclick:()=>show(t,item.name),
},
el('strong',{text:item.name}),
el('small',{text:t.describe(item)}),
));
if(t.id==='prefs'){
const addSuiteBtn=el('button',{
type:'button',
class:'cp-button appdata-suite-add',
text:'+ New suite',
onclick:()=>{
const existingForm=panel.files.querySelector('.appdata-inline-prompt');
if(existingForm){existingForm.remove();return;}
const inp=el('input',{type:'text',placeholder:'group.example.suite',spellcheck:'false','aria-label':'Suite name'});
const okBtn=el('button',{
type:'button',
class:'cp-button primary',
text:'Open',
onclick:()=>{
const s=inp.value.trim();
if(!s||/[/\0]/.test(s))return;
if(overview&&!overview.prefs.some((p)=>p.name===s)){
overview.prefs.push({name:s,entries:[],isAppStorage:false});
}
form.remove();
paintTabBar();
paintChips(t);
show(t,s);
},
});
const form=el('span',{class:'appdata-inline-prompt'},inp,okBtn);
inp.addEventListener('keydown',(ev)=>{if(ev.key==='Enter'){ev.preventDefault();okBtn.click();}else if(ev.key==='Escape'){ev.stopPropagation();form.remove();}});
panel.files.append(form);
inp.focus();
},
});
chips.push(addSuiteBtn);
}
panel.files.replaceChildren(...chips);
if(!items.length){
panel.pane.replaceChildren(el('p',{
class:'cp-note',
text:overview
?(t.id==='prefs'
?'No preference domains found yet.'
:'The app has not created any SQLite databases yet (CoreData, SwiftData, .sqlite, .db files appear automatically).')
:'Loading…',
}));
}
return items;
}
function show(t,itemName){
chosen[t.id]=itemName;
if(panels[t.id].files){
for(const button of panels[t.id].files.querySelectorAll('.appdata-file')){
button.setAttribute('aria-pressed',String(button.querySelector('strong')?.textContent===itemName));
}
}
t.render(itemName,panels[t.id].pane);
}
function select(id,itemName=null){
lastTab=id;
paintTabBar();
for(const t of TABS){
const on=t.id===id;
buttons[t.id].setAttribute('aria-selected',String(on));
buttons[t.id].tabIndex=on?0:-1;
panels[t.id].root.hidden=!on;
}
const t=TABS.find((item)=>item.id===id)??TABS[0];
const items=paintChips(t);
if(!t.hasItemChips){
if(itemName||!panels[id].pane.childElementCount||overview)show(t,itemName??chosen[id]??null);
return;
}
const wanted=itemName??chosen[id]??items[0]?.name??null;
if(wanted&&items.some((item)=>item.name===wanted)&&(itemName||chosen[id]!==wanted||!panels[id].pane.childElementCount)){
show(t,wanted);
}
}
view={
modal,
select,
update(){
paintTabBar();
for(const t of TABS){
const items=paintChips(t);
if(t.hasItemChips&&chosen[t.id]&&!items.some((item)=>item.name===chosen[t.id]))chosen[t.id]=null;
}
select(lastTab);
},
};
select(tab,name);
await refresh();
return modal;
}
async function renderPrefs(name,container){
const status=el('p',{class:'appdata-status',role:'status','aria-live':'polite'});
const body=el('div',{class:'appdata-modal'});
const table=el('table',{class:'appdata-table appdata-prefs-table'});
const isAppStorage=name==='@AppStorage';
container.replaceChildren(body);
const allowedTypes=isAppStorage?['string']:PREF_TYPES;
const typeSelect=(value)=>el(
'select',
{'aria-label':'Type',disabled:isAppStorage},
...allowedTypes.map((type)=>el('option',{value:type,text:type,selected:type===value})),
);
const valueInput=(type,value)=>{
if(type==='boolean'){
return el(
'select',
{'aria-label':'Value'},
el('option',{value:'true',text:'true',selected:value===true}),
el('option',{value:'false',text:'false',selected:value===false}),
);
}
if(type==='json'){
return el('textarea',{rows:4,'aria-label':'JSON value',spellcheck:'false',placeholder:'["a", "b"] or {"k": 1}'},value===null||value===undefined?'':String(value));
}
const placeholder=type==='date'?'2026-01-01T00:00:00Z':type==='data'?'hex bytes (e.g. deadbeef)':'';
return Object.assign(el('input',{type:'text','aria-label':'Value',spellcheck:'false',placeholder}),{
value:value===null||value===undefined?'':String(value),
});
};
const readValue=(type,input)=>(type==='boolean'?input.value==='true':input.value);
const apply=async(changes,doneMsg)=>{
status.textContent='Saving…';
try{
const result=await ask({op:'edit-prefs',name,changes});
paint(result.entries);
status.textContent=result.committed?doneMsg:'synchronize() returned false; check values.';
onTrace(`app data: ${name} — ${doneMsg}`);
await refresh();
}catch(error){
status.textContent=String(error?.message??error);
}
};
const paint=(entries)=>{
const rows=entries.map((entry)=>{
let type=allowedTypes.includes(entry.type)?entry.type:'string';
const typeBox=typeSelect(type);
const valueCell=el('td');
let input=valueInput(type,entry.value);
valueCell.append(input);
typeBox.addEventListener('change',()=>{
type=typeBox.value;
const next=valueInput(type,type==='boolean'?false:'');
input.replaceWith(next);
input=next;
});
const saveBtn=el('button',{
type:'button',
class:'cp-button',
text:'Save',
onclick:()=>apply([{key:entry.key,type,value:readValue(type,input)}],`${entry.key} saved.`),
});
const delBtn=el('button',{
type:'button',
class:'cp-button danger',
text:'Delete',
onclick:async()=>{
if(await askUser(`Delete preference key "${entry.key}" from ${name}?`)){
apply([{key:entry.key,remove:true}],`${entry.key} deleted.`);
}
},
});
input.addEventListener('keydown',(ev)=>{
if(ev.key==='Enter'&&input.tagName!=='TEXTAREA'){ev.preventDefault();saveBtn.click();}
});
return el('tr',{},el('th',{scope:'row',text:entry.key}),el('td',{},typeBox),valueCell,el('td',{class:'appdata-actions'},saveBtn,delBtn));
});
const newKey=el('input',{type:'text',placeholder:'new key','aria-label':'New key',spellcheck:'false'});
let newType='string';
const newTypeBox=typeSelect(newType);
const newValueCell=el('td');
let newInput=valueInput(newType,'');
newValueCell.append(newInput);
newTypeBox.addEventListener('change',()=>{
newType=newTypeBox.value;
const next=valueInput(newType,newType==='boolean'?false:'');
newInput.replaceWith(next);
newInput=next;
});
const addBtn=el('button',{
type:'button',
class:'cp-button primary',
text:'Add',
onclick:()=>{
const k=newKey.value.trim();
if(!k){status.textContent='Enter a key name.';newKey.focus();return;}
apply([{key:k,type:newType,value:readValue(newType,newInput)}],`${k} added.`);
},
});
newKey.addEventListener('keydown',(ev)=>{if(ev.key==='Enter'){ev.preventDefault();addBtn.click();}});
newInput.addEventListener('keydown',(ev)=>{if(ev.key==='Enter'&&newInput.tagName!=='TEXTAREA'){ev.preventDefault();addBtn.click();}});
table.replaceChildren(
el('thead',{},el('tr',{},el('th',{text:'Key'}),el('th',{text:'Type'}),el('th',{text:'Value'}),el('th',{text:''}))),
el('tbody',{},...rows,el('tr',{class:'appdata-new'},el('td',{},newKey),el('td',{},newTypeBox),newValueCell,el('td',{class:'appdata-actions'},addBtn))),
);
};
const helperText=isAppStorage
?'SwiftUI @AppStorage host key-value store. Edits apply immediately and persist across reloads.'
:overview?.live
?'Edits run directly through NSUserDefaults (setObject:forKey: / removeObjectForKey: + synchronize): KVO observers and NSUserDefaultsDidChangeNotification fire live in the running app.'
:'App is stopped: edits write directly to Library/Preferences/'+name+'.plist and load automatically on next launch.';
body.append(el('p',{class:'cp-note',text:helperText}),el('div',{class:'appdata-grid'},table),status);
try{
paint((await ask({op:'prefs',name})).entries);
}catch(error){
status.textContent=String(error?.message??error);
}
return body;
}
async function renderDatabase(name,container){
const body=el('div',{class:'appdata-modal appdata-db'});
const dbMeta=overview?.databases?.find((d)=>d.name===name);
container.replaceChildren(body);
if(dbMeta?.offline||!overview?.live){
const dlBtn=el('button',{
type:'button',
class:'cp-button',
text:'Download .sqlite',
onclick:()=>downloadContainerFile(name),
});
body.append(
el('p',{class:'cp-note',text:`${name} (${formatBytes(dbMeta?.size??0)}) — Start the app to inspect tables, edit cells in place, and run SQL queries live through libsqlite3.`}),
el('div',{class:'appdata-pager'},dlBtn),
);
return body;
}
const tables=el('ul',{class:'appdata-tables','aria-label':'Tables'});
const grid=el('div',{class:'appdata-grid'});
const status=el('p',{class:'appdata-status',role:'status','aria-live':'polite'});
const pager=el('div',{class:'appdata-pager'});
const addRowHost=el('div',{class:'appdata-add-row-host',hidden:true});
const sqlBox=el('textarea',{
rows:4,
spellcheck:'false',
'aria-label':'SQL command',
placeholder:'SELECT * FROM table WHERE …   (Cmd/Ctrl+Enter to run)',
});
const sqlOut=el('div',{class:'appdata-grid'});
let current=null;
let offset=0;
let info=[];
const resultTable=(result,editable)=>{
const columns=result.columns;
const head=el('tr',{},...columns.map((c)=>el('th',{text:c})),editable?el('th',{text:''}):null);
const rows=result.rows.map((row)=>{
const tr=el('tr');
row.forEach((value,i)=>{
const td=el('td',{
text:cellText(value),
class:value===null?'null':null,
title:typeof value==='string'&&value.length>80?value:null,
});
const column=columns[i];
const meta=current?.columns.find((c)=>c.name===column);
if(editable&&column!=='rowid'&&!(value&&typeof value==='object'&&value.blob!==undefined)){
td.addEventListener('dblclick',()=>editCell(td,row,column,value,meta));
}
tr.append(td);
});
if(editable){
tr.append(el('td',{class:'appdata-actions'},el('button',{type:'button',class:'cp-button danger',text:'Delete',onclick:()=>removeRow(row)})));
}
return tr;
});
return el('table',{class:'appdata-table'},el('thead',{},head),el('tbody',{},...rows));
};
const rowKey=(row)=>(current.rowid
?{rowid:row[0]}
:{key:Object.fromEntries(current.columns.filter((c)=>c.primaryKey).map((c)=>[c.name,row[(current.rowid?1:0)+current.columns.indexOf(c)]]))});
function editCell(td,row,column,value,meta){
const origText=value===null?'NULL':cellText(value);
const input=Object.assign(el('input',{type:'text','aria-label':`New value of ${column}`,spellcheck:'false'}),{value:origText});
td.replaceChildren(input);
input.focus();
input.select();
let done=false;
const finish=async(save)=>{
if(done)return;
done=true;
input.remove();
td.textContent=cellText(value);
if(!save||input.value===origText)return;
status.textContent='Saving…';
try{
const result=await ask({
op:'edit-row',
db:name,
table:current.name,
change:{...rowKey(row),set:{[column]:cellValue(input.value,meta?.type??'')}},
});
status.textContent=`${result.changes} ${result.changes===1?'row':'rows'} changed.`;
await showTable(current.name);
}catch(error){
status.textContent=String(error?.message??error);
}
};
input.addEventListener('keydown',(event)=>{
if(event.key==='Enter'){event.preventDefault();finish(true);}
else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finish(false);}
});
input.addEventListener('blur',()=>finish(false),{once:true});
}
async function removeRow(row){
if(!await askUser(`Delete this row from ${current.name}?`))return;
try{
const result=await ask({op:'edit-row',db:name,table:current.name,change:{...rowKey(row),remove:true}});
status.textContent=`${result.changes} ${result.changes===1?'row':'rows'} deleted.`;
await load();
await showTable(current.name);
}catch(error){
status.textContent=String(error?.message??error);
}
}
function toggleAddRowForm(){
if(!addRowHost.hidden){addRowHost.hidden=true;addRowHost.replaceChildren();return;}
if(!current)return;
const inputs=[];
const formGrid=el('div',{class:'appdata-add-row-grid'});
for(const col of current.columns){
const autoPk=col.primaryKey&&/INT/i.test(col.type);
const inp=el('input',{
type:'text',
spellcheck:'false',
placeholder:autoPk?'auto':(col.notNull?`${col.type||'value'} (required)`:`${col.type||'value'} (empty = default, NULL = null)`),
});
inputs.push({col,inp});
formGrid.append(el('label',{class:'appdata-add-row-field'},el('span',{text:`${col.name}${col.type?` (${col.type})`:''}`}),inp));
}
const insertBtn=el('button',{
type:'button',
class:'cp-button primary',
text:'Insert row',
onclick:async()=>{
const values={};
for(const{col,inp}of inputs){
if(inp.value!=='')values[col.name]=cellValue(inp.value,col.type);
}
try{
const result=await ask({op:'edit-row',db:name,table:current.name,change:{insert:values}});
status.textContent=`Row added${result.rowid!==undefined?` (rowid ${result.rowid})`:''}.`;
addRowHost.hidden=true;
addRowHost.replaceChildren();
await load();
offset=Math.max(0,(current.rows??1)-PAGE);
await showTable(current.name);
}catch(error){
status.textContent=String(error?.message??error);
}
},
});
const cancelBtn=el('button',{type:'button',class:'cp-button',text:'Cancel',onclick:()=>{addRowHost.hidden=true;addRowHost.replaceChildren();}});
addRowHost.replaceChildren(formGrid,el('div',{class:'appdata-pager'},insertBtn,cancelBtn));
addRowHost.hidden=false;
inputs[0]?.inp.focus();
}
async function showTable(table){
addRowHost.hidden=true;
addRowHost.replaceChildren();
try{
const page=await ask({op:'rows',db:name,table,offset,limit:PAGE});
current=page.table;
for(const item of tables.querySelectorAll('button')){
item.setAttribute('aria-current',item.dataset.table===table?'true':'false');
}
grid.replaceChildren(resultTable(page,current.type==='table'));
const total=current.rows??0;
pager.replaceChildren(
el('span',{text:`${total?offset+1:0}–${offset+page.rows.length} of ${total}`}),
el('button',{type:'button',class:'cp-button',text:'Previous',disabled:offset===0,onclick:()=>{offset=Math.max(0,offset-PAGE);showTable(table);}}),
el('button',{type:'button',class:'cp-button',text:'Next',disabled:!page.more&&offset+page.rows.length>=total,onclick:()=>{offset+=PAGE;showTable(table);}}),
current.type==='table'?el('button',{type:'button',class:'cp-button',text:'+ New row',onclick:toggleAddRowForm}):null,
el('button',{type:'button',class:'cp-button',text:'Download',onclick:()=>downloadContainerFile(name)}),
el('small',{text:current.type==='table'?'Double-click a cell to edit (Enter saves, Esc cancels; NULL is null).':'View: read-only.'}),
);
}catch(error){
status.textContent=String(error?.message??error);
}
}
async function load(){
const ov=await ask({op:'overview'});
overview=ov;
info=ov.databases.find((db)=>db.name===name)?.tables??[];
tables.replaceChildren(...info.map((t)=>el(
'li',
{},
el(
'button',
{type:'button','data-table':t.name,onclick:()=>{offset=0;showTable(t.name);}},
el('strong',{text:t.name}),
el('small',{text:`${t.type==='view'?'view · ':''}${t.rows??'?'} rows`}),
),
)));
}
const runSql=async()=>{
status.textContent='Running…';
try{
const result=await ask({op:'sql',db:name,sql:sqlBox.value,limit:200});
sqlOut.replaceChildren(result.kind==='rows'
?resultTable(result,false)
:el('p',{class:'cp-note',text:result.changes===null?'Command executed.':`${result.changes} row(s) changed.`}));
status.textContent=result.kind==='rows'?`${result.rows.length}${result.more?'+':''} row(s).`:'Done.';
if(result.kind!=='rows'){
await load();
if(current)await showTable(current.name);
}
}catch(error){
status.textContent=String(error?.message??error);
}
};
sqlBox.addEventListener('keydown',(ev)=>{
if((ev.metaKey||ev.ctrlKey)&&ev.key==='Enter'){ev.preventDefault();runSql();}
});
const runBtn=el('button',{type:'button',class:'cp-button primary',text:'Run SQL',onclick:runSql});
body.append(
el('div',{class:'appdata-db-main'},
el('nav',{class:'appdata-side'},el('h3',{text:'Tables'}),tables),
el('div',{class:'appdata-content'},pager,addRowHost,grid)),
el('div',{class:'appdata-sql'},el('h3',{text:'SQL'}),sqlBox,el('div',{class:'em-actions'},runBtn),sqlOut),
status,
el('p',{class:'cp-note',text:'Opened as a second connection through /usr/lib/libsqlite3.dylib over the live app container: the app sees changes on its next query (CoreData / SwiftData managed object caches may need a reload to refresh already-faulted objects).'}),
);
try{
await load();
const first=info.find((t)=>t.type==='table'&&!/^Z_METADATA$|^Z_PRIMARYKEY$|^Z_MODELCACHE$/i.test(t.name))??info[0];
if(first)await showTable(first.name);
else status.textContent='Database has no user tables yet.';
}catch(error){
status.textContent=String(error?.message??error);
}
return body;
}
async function renderKeychain(container){
const body=el('div',{class:'appdata-modal'});
const table=el('table',{class:'appdata-table appdata-kc-table'});
const status=el('p',{class:'appdata-status',role:'status','aria-live':'polite'});
container.replaceChildren(body);
const apply=async(change,doneMsg)=>{
status.textContent='Saving…';
try{
const res=await ask({op:'edit-keychain',change});
paint(res.items??[]);
status.textContent=doneMsg;
onTrace(`app data: Keychain — ${doneMsg}`);
await refresh();
}catch(error){
status.textContent=String(error?.message??error);
}
};
const paint=(items)=>{
const rows=items.map((item)=>{
const primary=item.secClass==='inet'
?`${item.server||'—'}${item.port?`:${item.port}`:''}${item.path||''}`
:(item.service||'—');
const labelInput=Object.assign(el('input',{type:'text','aria-label':'Label',spellcheck:'false',disabled:!item.editable}),{value:item.label||''});
const valInput=Object.assign(el('input',{
type:'text',
'aria-label':'Secret value',
spellcheck:'false',
disabled:!item.editable,
placeholder:item.isBinary?'hex bytes':'',
}),{value:item.isBinary?item.valueHex:item.value});
const saveBtn=item.editable
?el('button',{
type:'button',
class:'cp-button',
text:'Save',
onclick:()=>apply({
action:'update',
index:item.index,
id:item.id,
secClass:item.secClass,
service:item.service,
server:item.server,
port:item.port,
path:item.path,
account:item.account,
accessGroup:item.accessGroup,
label:labelInput.value,
value:valInput.value,
isBinary:item.isBinary,
},`Keychain item "${item.account||primary}" saved.`),
})
:null;
const delBtn=el('button',{
type:'button',
class:'cp-button danger',
text:'Delete',
onclick:async()=>{
if(await askUser(`Delete Keychain ${item.classLabel} "${item.account||primary}"?`)){
apply({
action:'delete',
index:item.index,
id:item.id,
secClass:item.secClass,
service:item.service,
server:item.server,
account:item.account,
accessGroup:item.accessGroup,
},`Keychain item deleted.`);
}
},
});
return el(
'tr',
{},
el('td',{},el('span',{class:`appdata-kind ${item.secClass==='inet'?'db':''}`,text:item.secClass})),
el('td',{text:primary,title:primary}),
el('td',{text:item.account||'—',title:item.account||''}),
el('td',{},labelInput),
el('td',{},valInput),
el('td',{class:'appdata-actions'},saveBtn,delBtn),
);
});
const clsSel=el(
'select',
{'aria-label':'Keychain class'},
el('option',{value:'genp',text:'genp (Generic)'}),
el('option',{value:'inet',text:'inet (Internet)'}),
);
const svcInput=el('input',{type:'text',placeholder:'service (or server)',spellcheck:'false','aria-label':'Service or server'});
const acctInput=el('input',{type:'text',placeholder:'account',spellcheck:'false','aria-label':'Account'});
const lblInput=el('input',{type:'text',placeholder:'label (optional)',spellcheck:'false','aria-label':'Label'});
const secInput=el('input',{type:'text',placeholder:'secret value',spellcheck:'false','aria-label':'Secret value'});
const addBtn=el('button',{
type:'button',
class:'cp-button primary',
text:'Add',
onclick:()=>{
const secClass=clsSel.value;
const p=svcInput.value.trim();
const acct=acctInput.value.trim();
if(!p&&!acct){status.textContent='Enter a service/server or account name.';svcInput.focus();return;}
apply({
action:'add',
secClass,
...(secClass==='genp'?{service:p}:{server:p}),
account:acct,
label:lblInput.value.trim(),
value:secInput.value,
},`Keychain item "${acct||p}" added.`);
},
});
secInput.addEventListener('keydown',(ev)=>{if(ev.key==='Enter'){ev.preventDefault();addBtn.click();}});
table.replaceChildren(
el('thead',{},el('tr',{},el('th',{text:'Class'}),el('th',{text:'Service / Server'}),el('th',{text:'Account'}),el('th',{text:'Label'}),el('th',{text:'Value'}),el('th',{text:''}))),
el('tbody',{},...rows,el('tr',{class:'appdata-new'},el('td',{},clsSel),el('td',{},svcInput),el('td',{},acctInput),el('td',{},lblInput),el('td',{},secInput),el('td',{class:'appdata-actions'},addBtn))),
);
};
body.append(
el('p',{
class:'cp-note',
text:overview?.live
?'Security.framework Keychain items stored for this bundle ID. Adding, saving, or deleting calls SecItemAdd / SecItemUpdate / SecItemDelete live in the running app.'
:'Persisted Keychain items for this bundle ID (stored alongside the container in IndexedDB). Edits apply on next launch.',
}),
el('div',{class:'appdata-grid'},table),
status,
);
try{
const res=await ask({op:'keychain'});
paint(res.items??[]);
}catch(error){
status.textContent=String(error?.message??error);
}
return body;
}
async function downloadContainerFile(relPath){
const res=await ask({op:'download-file',path:relPath});
if(!res?.bytes)return;
const url=URL.createObjectURL(new Blob([res.bytes]));
const a=doc.createElement('a');
a.href=url;
a.download=res.name||relPath.split('/').pop()||'file';
doc.body.append(a);
a.click();
a.remove();
setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function renderFiles(initialPath,container){
const body=el('div',{class:'appdata-modal appdata-db'});
const search=el('input',{type:'search',class:'appdata-search',placeholder:'Filter files (Documents, Library, .json, .plist…)','aria-label':'Filter container files',spellcheck:'false'});
const newBtn=el('button',{type:'button',class:'cp-button',text:'+ New file'});
const uploadInput=el('input',{type:'file',hidden:true});
const uploadBtn=el('button',{type:'button',class:'cp-button',text:'Upload file…',onclick:()=>uploadInput.click()});
const toolbar=el('div',{class:'appdata-pager'},search,newBtn,uploadBtn,uploadInput);
const newFormHost=el('div',{class:'appdata-add-row-host',hidden:true});
const listEl=el('ul',{class:'appdata-tables appdata-file-list','aria-label':'Sandbox files'});
const viewer=el('div',{class:'appdata-content appdata-file-viewer'});
const status=el('p',{class:'appdata-status',role:'status','aria-live':'polite'});
container.replaceChildren(body);
body.append(
toolbar,
newFormHost,
el('div',{class:'appdata-db-main appdata-files-main'},
el('nav',{class:'appdata-side appdata-files-side'},el('h3',{text:'Sandbox files'}),listEl),
viewer),
status,
);
let allFiles=[];
let selectedPath=initialPath;
const renderList=()=>{
const q=search.value.trim().toLowerCase();
const filtered=q?allFiles.filter((f)=>f.path.toLowerCase().includes(q)):allFiles;
if(!filtered.length){
listEl.replaceChildren(el('li',{},el('p',{class:'cp-note',text:allFiles.length?'No matching files.':'No files in container yet.'})));
return;
}
listEl.replaceChildren(...filtered.map((f)=>el(
'li',
{},
el(
'button',
{
type:'button',
'data-path':f.path,
'aria-current':selectedPath===f.path?'true':'false',
onclick:()=>openFile(f.path),
},
el('div',{class:'appdata-file-row-head'},el('strong',{text:f.name,title:f.path}),el('span',{class:`appdata-kind ${f.kind==='sqlite'?'db':''}`,text:f.kind.toUpperCase()})),
el('small',{text:`${f.folder?`${f.folder}/ · `:''}${formatBytes(f.size)}`}),
),
)));
};
async function openFile(relPath){
selectedPath=relPath;
for(const b of listEl.querySelectorAll('button[data-path]')){
b.setAttribute('aria-current',b.dataset.path===relPath?'true':'false');
}
viewer.replaceChildren(el('p',{class:'cp-note',text:'Reading…'}));
try{
const entryMeta=allFiles.find((f)=>f.path===relPath);
let file;
let bundleBytes=null;
if(entryMeta?.bundlePath){
const bundle=getBundle?.();
if(!bundle)throw new Error('App bundle is not loaded.');
bundleBytes=await bundle.read(entryMeta.bundlePath);
const isBin=bundleBytes.length>=6&&String.fromCharCode(...bundleBytes.subarray(0,6))==='bplist';
let plistXml=null,plistError=null,text=null;
try{
const parsed=parsePlist(bundleBytes);
plistXml=plistToXml(parsed);
if(!isBin)text=new TextDecoder().decode(bundleBytes);
}catch(e){
plistError=e.message;
if(!isBin)text=new TextDecoder().decode(bundleBytes);
}
const hexParts=[];
for(let i=0;i<Math.min(bundleBytes.length,4096);i++)hexParts.push(bundleBytes[i].toString(16).padStart(2,'0'));
file={
path:entryMeta.path,
name:entryMeta.name,
size:bundleBytes.length,
kind:'plist',
isBinaryPlist:isBin,
readOnly:true,
editable:false,
truncated:false,
text,
plistXml,
plistError,
hex:hexParts.join(''),
};
}else{
file=await ask({op:'read-file',path:relPath});
}
const headActions=[];
const prefMatch=!file.readOnly?/^Library\/Preferences\/(.+)\.plist$/i.exec(file.path):null;
if(file.kind==='sqlite'){
headActions.push(el('button',{type:'button',class:'cp-button primary',text:'Open in SQLite',onclick:()=>view?.select('sqlite',file.path)}));
}else if(prefMatch){
headActions.push(el('button',{type:'button',class:'cp-button primary',text:'Open in Preferences',onclick:()=>view?.select('prefs',prefMatch[1])}));
}
let parsedPlist=undefined;
const plistSourceXml=file.plistXml??(file.kind==='plist'?file.text:null);
if(file.kind==='plist'&&typeof plistSourceXml==='string'&&plistSourceXml.trim()){
try{parsedPlist=parsePlist(new TextEncoder().encode(plistSourceXml));}catch{parsedPlist=undefined;}
}
let editorEl=null;
let plistWidget=null;
let plistMode=parsedPlist!==undefined?'plist':'raw';
let plistHost=null;
if(file.editable||(parsedPlist!==undefined&&plistSourceXml)){
editorEl=el('textarea',{
class:'appdata-file-editor',
spellcheck:'false',
readonly:!file.editable,
'aria-label':`Contents of ${file.path}`,
},plistSourceXml??file.text??'');
if(file.kind==='json'&&file.editable){
headActions.push(el('button',{
type:'button',
class:'cp-button',
text:'Format JSON',
onclick:()=>{
try{editorEl.value=`${JSON.stringify(JSON.parse(editorEl.value),null,2)}\n`;status.textContent='Formatted JSON.';}
catch(e){status.textContent=`Invalid JSON: ${e.message}`;}
},
}));
}
}
if(parsedPlist!==undefined){
const rootLabel=/(?:^|\/)Info\.plist$/i.test(file.path)?'Information Property List':file.name;
plistWidget=createPlistViewer({
value:parsedPlist,
rootLabel,
editable:!!file.editable,
doc,
onChange:()=>{if(editorEl)editorEl.value=plistWidget.toXml();},
});
plistHost=el('div',{class:'appdata-plist-host'},plistWidget.element);
const hexEl=file.hex?el('pre',{class:'appdata-file-pre',text:formatHexDump(file.hex,file.size)}):null;
const modeButtons=[];
const setMode=(next)=>{
if(next==='raw'&&plistMode==='plist'&&plistWidget&&editorEl){
editorEl.value=plistWidget.toXml();
}else if(next==='plist'&&plistMode==='raw'&&editorEl){
try{
const reparsed=parsePlist(new TextEncoder().encode(editorEl.value));
plistWidget=createPlistViewer({
value:reparsed,
rootLabel,
editable:!!file.editable,
doc,
onChange:()=>{if(editorEl)editorEl.value=plistWidget.toXml();},
});
}catch(e){
status.textContent=`Invalid XML plist: ${e.message}`;
return;
}
}
plistMode=next;
for(const b of modeButtons)b.setAttribute('aria-pressed',String(b.dataset.mode===next));
if(next==='plist')plistHost.replaceChildren(plistWidget.element);
else if(next==='raw'&&editorEl)plistHost.replaceChildren(editorEl);
else if(next==='hex'&&hexEl)plistHost.replaceChildren(hexEl);
};
const modes=[['plist','Property List'],['raw','Raw XML'],...(hexEl&&file.isBinaryPlist?[['hex','Hex']]:[])];
const seg=el('span',{class:'appdata-seg',role:'group','aria-label':'Property list view mode'});
for(const[id,lbl]of modes){
const b=el('button',{type:'button',class:'cp-button appdata-seg-btn','data-mode':id,'aria-pressed':String(id===plistMode),text:lbl,onclick:()=>setMode(id)});
modeButtons.push(b);
seg.append(b);
}
headActions.push(seg);
}
if(file.editable&&editorEl){
const saveBtn=el('button',{
type:'button',
class:'cp-button primary',
text:'Save',
onclick:async()=>{
status.textContent='Saving…';
try{
const payloadText=plistMode==='plist'&&plistWidget?plistWidget.toXml():editorEl.value;
const res=await ask({op:'write-file',path:file.path,text:payloadText});
status.textContent=`Saved ${res.path} (${formatBytes(res.size)}).`;
onTrace(`app data: wrote ${res.path} (${res.size} B)`);
await loadFiles(file.path);
}catch(e){status.textContent=String(e?.message??e);}
},
});
editorEl.addEventListener('keydown',(ev)=>{
if((ev.metaKey||ev.ctrlKey)&&ev.key.toLowerCase()==='s'){ev.preventDefault();saveBtn.click();}
});
headActions.push(saveBtn);
}
if(!file.readOnly){
const replaceInput=el('input',{type:'file',hidden:true});
replaceInput.addEventListener('change',async()=>{
const picked=replaceInput.files?.[0];
replaceInput.value='';
if(!picked)return;
try{
const b64=arrayBufferToBase64(await picked.arrayBuffer());
const res=await ask({op:'write-file',path:file.path,base64:b64});
status.textContent=`Replaced ${res.path} (${formatBytes(res.size)}).`;
await loadFiles(file.path);
}catch(e){status.textContent=String(e?.message??e);}
});
headActions.push(
el('button',{type:'button',class:'cp-button',text:'Replace…',onclick:()=>replaceInput.click()}),
replaceInput,
);
}
headActions.push(
el('button',{
type:'button',
class:'cp-button',
text:'Download',
onclick:()=>{
if(bundleBytes){
const url=URL.createObjectURL(new Blob([bundleBytes]));
const a=doc.createElement('a');
a.href=url;a.download=file.name||'Info.plist';
doc.body.append(a);a.click();a.remove();
setTimeout(()=>URL.revokeObjectURL(url),1000);
}else{
downloadContainerFile(file.path);
}
},
}),
);
if(!file.readOnly){
headActions.push(
el('button',{
type:'button',
class:'cp-button danger',
text:'Delete',
onclick:async()=>{
if(!await askUser(`Delete file "${file.path}" from the app container?`))return;
try{
await ask({op:'delete-file',path:file.path});
status.textContent=`Deleted ${file.path}.`;
onTrace(`app data: deleted ${file.path}`);
selectedPath=null;
await loadFiles(null);
}catch(e){status.textContent=String(e?.message??e);}
},
}),
);
}
const formatTag=file.kind==='plist'
?(file.isBinaryPlist?'Binary Property List (bplist00)':'XML Property List')
:file.kind;
const header=el(
'div',
{class:'appdata-file-head'},
el('div',{class:'appdata-file-title'},el('strong',{text:file.path}),el('small',{text:`${formatBytes(file.size)} · ${formatTag}${file.readOnly?' · read-only bundle':''}${file.truncated?' (truncated preview)':''}`})),
el('div',{class:'appdata-file-actions'},...headActions),
);
const contentNodes=[header];
if(plistHost){
contentNodes.push(plistHost);
}else if(editorEl){
contentNodes.push(editorEl);
}else if(file.plistJson!==undefined){
contentNodes.push(
el('p',{class:'cp-note',text:'Binary property list (bplist00) decoded as JSON:'}),
el('pre',{class:'appdata-file-pre',text:file.plistJson}),
);
}else{
contentNodes.push(
el('pre',{class:'appdata-file-pre',text:formatHexDump(file.hex,file.size)}),
);
}
viewer.replaceChildren(...contentNodes);
}catch(error){
viewer.replaceChildren(el('p',{class:'cp-note',text:String(error?.message??error)}));
}
}
async function loadFiles(keepPath){
const res=await ask({op:'files'});
const containerFiles=res.files??[];
const bundle=getBundle?.();
const bundleEntries=[];
if(bundle?.has?.('Info.plist')){
bundleEntries.push({
path:'Bundle/Info.plist',
name:'Info.plist',
folder:'App Bundle',
size:bundle.size?.('Info.plist')??0,
kind:'plist',
bundlePath:'Info.plist',
readOnly:true,
});
}
allFiles=[...bundleEntries,...containerFiles];
if(overview)overview.files=containerFiles;
renderList();
const target=keepPath&&allFiles.some((f)=>f.path===keepPath)?keepPath:allFiles[0]?.path??null;
if(target)await openFile(target);
else viewer.replaceChildren(el('p',{class:'cp-note',text:'Select a file on the left, or use "+ New file" / "Upload file…" to add one to the app sandbox.'}));
}
newBtn.addEventListener('click',()=>{
if(!newFormHost.hidden){newFormHost.hidden=true;newFormHost.replaceChildren();return;}
const pathInp=el('input',{type:'text',value:'Documents/new-file.txt',spellcheck:'false','aria-label':'Relative path inside container'});
const contentInp=el('textarea',{rows:6,placeholder:'Initial file contents (UTF-8 text)',spellcheck:'false','aria-label':'File contents'});
const createBtn=el('button',{
type:'button',
class:'cp-button primary',
text:'Create file',
onclick:async()=>{
const p=pathInp.value.trim();
if(!p)return;
try{
const res=await ask({op:'write-file',path:p,text:contentInp.value});
status.textContent=`Created ${res.path} (${formatBytes(res.size)}).`;
newFormHost.hidden=true;
newFormHost.replaceChildren();
await refresh();
await loadFiles(res.path);
}catch(e){status.textContent=String(e?.message??e);}
},
});
const cancelBtn=el('button',{type:'button',class:'cp-button',text:'Cancel',onclick:()=>{newFormHost.hidden=true;newFormHost.replaceChildren();}});
newFormHost.replaceChildren(
el('div',{class:'appdata-add-row-grid'},
el('label',{class:'appdata-add-row-field'},el('span',{text:'Path (relative to app container)'}),pathInp),
el('label',{class:'appdata-add-row-field'},el('span',{text:'Contents'}),contentInp)),
el('div',{class:'appdata-pager'},createBtn,cancelBtn),
);
newFormHost.hidden=false;
pathInp.focus();
pathInp.select();
});
uploadInput.addEventListener('change',async()=>{
const picked=uploadInput.files?.[0];
uploadInput.value='';
if(!picked)return;
try{
const b64=arrayBufferToBase64(await picked.arrayBuffer());
const targetPath=`Documents/${picked.name}`;
const res=await ask({op:'write-file',path:targetPath,base64:b64});
status.textContent=`Uploaded ${res.path} (${formatBytes(res.size)}).`;
await refresh();
await loadFiles(res.path);
}catch(e){status.textContent=String(e?.message??e);}
});
search.addEventListener('input',renderList);
try{
await loadFiles(initialPath);
}catch(error){
status.textContent=String(error?.message??error);
}
return body;
}
return{
refresh,
open,
openPrefs:(name)=>open({tab:'prefs',name}),
openDatabase:(name)=>open({tab:'sqlite',name}),
openKeychain:()=>open({tab:'keychain'}),
openFiles:(path)=>open({tab:'files',name:path}),
get overview(){return overview;},
reset(){
overview=null;
view?.modal?.close?.('reset');
view=null;
updateSummaryChrome(null);
},
};
}

}, new URL("../app-data-panel.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3", __base).href],
"app-data-offline.mjs": [(__e, __r, __m) => {
__def(__e, { PREF_TYPES: () => PREF_TYPES, serializeXmlPlist: () => serializeXmlPlist, runOfflineAppStorage: () => runOfflineAppStorage });

const { loadContainerChecked, saveContainer, loadKV, saveKV, loadSystemChecked, saveSystem, persistable } = __r("engines/binary/container-store.mjs");
const { parsePlist } = __r("ios/plist.mjs");
const PREF_TYPES=['string','int','float','boolean','date','data','json'];
const HOME='/private/var/mobile/Containers/Data/Application/00000000-0000-4000-8000-000000000001';
const SQLITE_MAGIC=[0x53,0x51,0x4c,0x69,0x74,0x65,0x20,0x66,0x6f,0x72,0x6d,0x61,0x74,0x20,0x33,0x00];
const DB_SIDECAR_SUFFIXES=['-wal','-shm','-journal','-mj'];
const MAX_TEXT_EDIT_BYTES=512*1024;
const MAX_HEX_PREVIEW_BYTES=4096;
const KEYCHAIN_CLASS_LABELS={
genp:'Generic Password',
inet:'Internet Password',
keys:'Key',
cert:'Certificate',
idnt:'Identity',
};
const rawUtf8Dec=new TextDecoder('utf-8',{fatal:false});
const rawUtf8DecStrict=new TextDecoder('utf-8',{fatal:true});
const needsCopy=(b)=>b?.buffer?.resizable===true||(typeof SharedArrayBuffer!=='undefined'&&b?.buffer instanceof SharedArrayBuffer);
const utf8Dec={decode:(b)=>rawUtf8Dec.decode(needsCopy(b)?b.slice():b)};
const utf8DecStrict={decode:(b)=>rawUtf8DecStrict.decode(needsCopy(b)?b.slice():b)};
const utf8Enc=new TextEncoder();
function fail(message){
throw Object.assign(new Error(String(message)),{kind:'app-data'});
}
function bytesToHex(bytes,maxLen=bytes.length){
const n=Math.min(bytes.length,maxLen);
let out='';
for(let i=0;i<n;i++)out+=bytes[i].toString(16).padStart(2,'0');
return out;
}
function hexToBytes(hexStr){
const clean=String(hexStr??'').replace(/\s+/g,'');
if(!/^([0-9a-f]{2})*$/i.test(clean))fail('Binary data must be valid hexadecimal bytes');
const out=new Uint8Array(clean.length/2);
for(let i=0;i<out.length;i++)out[i]=parseInt(clean.slice(i*2,i*2+2),16);
return out;
}
function bytesToBase64(bytes){
let bin='';
for(let i=0;i<bytes.length;i+=0x8000)bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000));
return globalThis.btoa(bin);
}
function base64ToBytes(b64){
const clean=String(b64??'').replace(/\s+/g,'');
if(!/^[A-Za-z0-9+/]*={0,2}$/.test(clean))fail('Invalid base64 data');
const bin=globalThis.atob(clean);
const out=new Uint8Array(bin.length);
for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);
return out;
}
function isSqliteBytes(bytes){
if(!bytes||bytes.length<16)return false;
for(let i=0;i<16;i++)if(bytes[i]!==SQLITE_MAGIC[i])return false;
return true;
}
function isBinaryPlistBytes(bytes){
return!!(bytes&&bytes.length>=8
&&bytes[0]===0x62&&bytes[1]===0x70&&bytes[2]===0x6c&&bytes[3]===0x69
&&bytes[4]===0x73&&bytes[5]===0x74&&bytes[6]===0x30&&bytes[7]===0x30);
}
function looksUtf8Text(bytes){
if(!bytes||!bytes.length)return true;
const sample=bytes.length>8192?bytes.subarray(0,8192):bytes;
let ctrl=0;
for(let i=0;i<sample.length;i++){
const b=sample[i];
if(b===0)return false;
if(b<0x09||(b>0x0d&&b<0x20))ctrl++;
}
if(ctrl/sample.length>0.05)return false;
try{utf8DecStrict.decode(sample);return true;}catch{return false;}
}
function escapeXml(s){
return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function serializeXmlPlist(value){
const render=(v,indent)=>{
const pad='  '.repeat(indent);
if(v===true)return`${pad}<true/>`;
if(v===false)return`${pad}<false/>`;
if(typeof v==='bigint')return`${pad}<integer>${v.toString()}</integer>`;
if(v&&typeof v==='object'&&typeof v.__plistFloat==='number'){
const n=v.__plistFloat;
return`${pad}<real>${Number.isInteger(n)?`${n}.0`:String(n)}</real>`;
}
if(typeof v==='number'){
return Number.isInteger(v)&&Number.isSafeInteger(v)
?`${pad}<integer>${v}</integer>`
:`${pad}<real>${Number.isFinite(v)?v:0}</real>`;
}
if(v instanceof Date){
const iso=Number.isNaN(v.getTime())?new Date(0).toISOString():v.toISOString();
return`${pad}<date>${iso.replace(/\.\d{3}Z$/,'Z')}</date>`;
}
if(v instanceof Uint8Array)return`${pad}<data>${bytesToBase64(v)}</data>`;
if(typeof v==='string')return`${pad}<string>${escapeXml(v)}</string>`;
if(Array.isArray(v)){
if(!v.length)return`${pad}<array/>`;
return`${pad}<array>\n${v.map((item)=>render(item,indent+1)).join('\n')}\n${pad}</array>`;
}
if(v&&typeof v==='object'){
const entries=Object.entries(v).filter(([,val])=>val!==undefined&&val!==null);
if(!entries.length)return`${pad}<dict/>`;
return`${pad}<dict>\n${entries.map(([k,val])=>`${pad}  <key>${escapeXml(k)}</key>\n${render(val,indent+1)}`).join('\n')}\n${pad}</dict>`;
}
return`${pad}<string>${escapeXml(String(v??''))}</string>`;
};
return utf8Enc.encode(`<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${render(value,0)}\n</plist>\n`);
}
function normalizeRelPath(relPath){
const parts=String(relPath??'').replace(/^\/+/,'').split('/').filter((p)=>p&&p!=='.');
if(!parts.length||parts.some((p)=>p==='..'||p.includes('\0')))fail('Invalid container path');
return parts.join('/');
}
function fileKind(relPath,bytes){
if(isSqliteBytes(bytes))return'sqlite';
if(/\.plist$/i.test(relPath)||isBinaryPlistBytes(bytes))return'plist';
if(/\.json$/i.test(relPath))return'json';
if(looksUtf8Text(bytes))return'text';
return'binary';
}
function plistValToPrefEntry(key,val){
if(typeof val==='boolean')return{key,type:'boolean',value:val};
if(typeof val==='bigint')return{key,type:'int',value:val.toString()};
if(typeof val==='number')return Number.isInteger(val)?{key,type:'int',value:val}:{key,type:'float',value:val};
if(val instanceof Date)return{key,type:'date',value:Number.isNaN(val.getTime())?'':val.toISOString()};
if(val instanceof Uint8Array)return{key,type:'data',value:bytesToHex(val)};
if(typeof val==='string')return{key,type:'string',value:val};
if(val&&typeof val==='object'){
const plain=JSON.stringify(val,(_k,x)=>(x instanceof Uint8Array?`<${x.length} bytes>`:x instanceof Date?x.toISOString():typeof x==='bigint'?x.toString():x));
return{key,type:'json',value:plain};
}
return{key,type:'string',value:String(val??'')};
}
function coercePrefValue(type,value){
if(type==='string')return String(value??'');
if(type==='boolean'){
if(value===true||value==='true'||value==='YES'||value==='1')return true;
if(value===false||value==='false'||value==='NO'||value==='0')return false;
fail('A boolean must be true or false');
}
if(type==='int'){
const s=String(value??'').trim();
if(!/^-?\d+$/.test(s))fail('An int must be an integer');
const big=BigInt(s);
if(big<-(2n**63n)||big>=2n**63n)fail('An int must fit in 64-bit signed integer range');
return(big>=BigInt(Number.MIN_SAFE_INTEGER)&&big<=BigInt(Number.MAX_SAFE_INTEGER))?Number(big):big;
}
if(type==='float'){
const n=Number(String(value??'').trim());
if(!Number.isFinite(n))fail('A float must be a finite number');
return{__plistFloat:n};
}
if(type==='date'){
const d=new Date(String(value??'').trim());
if(Number.isNaN(d.getTime()))fail('A date must be valid ISO-8601 (e.g. 2026-01-01T00:00:00Z)');
return d;
}
if(type==='data')return hexToBytes(String(value??''));
if(type==='json'){
try{
const parsed=JSON.parse(String(value??''));
if(parsed===null||typeof parsed!=='object')fail('JSON preference value must be an array or object');
return parsed;
}catch(e){fail(`Invalid JSON: ${e.message}`);}
}
fail(`Unknown preference type: ${type}`);
}
function dictToEntries(dict){
if(!dict||typeof dict!=='object')return[];
return Object.entries(dict).map(([k,v])=>plistValToPrefEntry(k,v)).sort((a,b)=>a.key.localeCompare(b.key));
}
function parseKeychainItems(bytes){
if(!bytes||!bytes.length)return[];
let raw;
try{raw=parsePlist(bytes);}catch{return[];}
if(!Array.isArray(raw))return[];
return raw.map((item,idx)=>{
const secClass=String(item?.class??'genp');
const data=item?.v_Data instanceof Uint8Array?item.v_Data:null;
const isText=data?looksUtf8Text(data):true;
const strOf=(k)=>{
const v=item?.[k];
if(v===undefined||v===null)return'';
if(v instanceof Uint8Array)return looksUtf8Text(v)?utf8Dec.decode(v):bytesToHex(v,32);
return String(v);
};
return{
id:item?.persistref instanceof Uint8Array?bytesToHex(item.persistref):String(idx),
index:idx,
secClass,
classLabel:KEYCHAIN_CLASS_LABELS[secClass]??secClass,
service:strOf('svce'),
account:strOf('acct'),
server:strOf('srvr'),
port:typeof item?.port==='number'?item.port:null,
path:strOf('path'),
label:strOf('labl'),
description:strOf('desc'),
accessGroup:strOf('agrp'),
accessible:strOf('pdmn'),
valueSize:data?.length??0,
isBinary:!!(data&&!isText),
value:data&&isText?utf8Dec.decode(data):'',
valueHex:data?bytesToHex(data,4096):'',
editable:(secClass==='genp'||secClass==='inet')&&(isText||(data?.length??0)<=4096),
};
});
}
async function runOfflineAppStorage(bundleId,payload={}){
if(!bundleId)fail('No app is open.');
const op=String(payload?.op??'overview');
const[snapLoaded,kvObj,sysLoaded]=await Promise.all([
loadContainerChecked(bundleId),
loadKV(bundleId),
loadSystemChecked(bundleId),
]);
const snap=snapLoaded.snapshot?{...snapLoaded.snapshot}:{};
const kv={...kvObj};
const sys=sysLoaded.system;
const prefix=`${HOME}/`;
const entries=()=>Object.entries(snap)
.filter(([p])=>p.startsWith(prefix))
.map(([absPath,e])=>({
absPath,
path:absPath.slice(prefix.length),
dir:!!e.dir,
link:e.link,
size:e.dir?0:(e.data?.length??0),
mtime:e.mtime??0,
data:e.dir?null:(e.data instanceof Uint8Array?e.data:new Uint8Array(e.data??[])),
}))
.filter((e)=>e.path)
.sort((a,b)=>a.path.localeCompare(b.path));
const readBytes=(rel)=>{
const clean=normalizeRelPath(rel);
const e=snap[`${HOME}/${clean}`];
if(!e||e.dir)return null;
return e.data instanceof Uint8Array?e.data:new Uint8Array(e.data??[]);
};
const writeBytes=async(rel,bytes)=>{
const clean=normalizeRelPath(rel);
const absPath=`${HOME}/${clean}`;
const nowSec=Math.floor(Date.now()/1000);
const parts=clean.split('/');
parts.pop();
let cur=HOME;
if(!snap[HOME])snap[HOME]={dir:true,mode:0o40755,mtime:nowSec};
for(const p of parts){cur=`${cur}/${p}`;if(!snap[cur])snap[cur]={dir:true,mode:0o40755,mtime:nowSec};}
snap[absPath]={dir:false,mode:0o100644,mtime:nowSec,data:new Uint8Array(bytes)};
await saveContainer(bundleId,persistable(snap,HOME)??{});
return{path:clean,absPath,size:bytes.length};
};
const readPrefs=(name)=>{
if(name==='@AppStorage'){
return Object.entries(kv).map(([key,value])=>({key,type:'string',value:String(value)})).sort((a,b)=>a.key.localeCompare(b.key));
}
const bytes=readBytes(`Library/Preferences/${name}.plist`);
if(!bytes?.length)return[];
return dictToEntries(parsePlist(bytes));
};
const prefDomains=()=>{
const names=new Set([bundleId]);
for(const e of entries()){
const m=/^Library\/Preferences\/(.+)\.plist$/i.exec(e.path);
if(m&&!e.dir)names.add(m[1]);
}
if(Object.keys(kv).length>0)names.add('@AppStorage');
return[...names].sort((a,b)=>(a===bundleId?-1:b===bundleId?1:a==='@AppStorage'?-1:b==='@AppStorage'?1:a.localeCompare(b)));
};
const listDbs=()=>entries()
.filter((e)=>!e.dir&&e.link===undefined&&!DB_SIDECAR_SUFFIXES.some((s)=>e.path.endsWith(s))&&isSqliteBytes(e.data))
.map((e)=>({name:e.path,size:e.size,tables:[],offline:true}));
const listFiles=()=>entries()
.filter((e)=>!e.dir&&e.link===undefined)
.map((e)=>({
path:e.path,
name:e.path.slice(e.path.lastIndexOf('/')+1),
folder:e.path.includes('/')?e.path.slice(0,e.path.lastIndexOf('/')):'',
size:e.size,
mtime:e.mtime,
kind:fileKind(e.path,e.data),
}));
switch(op){
case'overview':
return{
appData:{
bundleId,
live:false,
prefs:prefDomains().map((name)=>{
try{return{name,entries:readPrefs(name),isAppStorage:name==='@AppStorage'};}
catch(e){return{name,error:String(e?.message??e),entries:[],isAppStorage:name==='@AppStorage'};}
}),
databases:listDbs(),
keychain:parseKeychainItems(sys.keychain),
files:listFiles(),
},
};
case'prefs':{
const name=String(payload.name??bundleId);
return{appData:{name,entries:readPrefs(name),isAppStorage:name==='@AppStorage'}};
}
case'edit-prefs':{
const name=String(payload.name??bundleId);
const list=Array.isArray(payload.changes)?payload.changes:[payload.changes];
if(name==='@AppStorage'){
for(const ch of list){
if(ch.clear){for(const k of Object.keys(kv))delete kv[k];continue;}
const key=String(ch.key??'');
if(!key)fail('The key cannot be empty');
if(ch.remove)delete kv[key];
else kv[key]=String(ch.value??'');
}
await saveKV(bundleId,kv);
return{appData:{committed:true,name,entries:readPrefs(name)}};
}
const rel=`Library/Preferences/${name}.plist`;
const existing=readBytes(rel);
const dict=existing?.length?{...parsePlist(existing)}:{};
for(const ch of list){
if(ch.clear){for(const k of Object.keys(dict))delete dict[k];continue;}
const key=String(ch.key??'');
if(!key)fail('The key cannot be empty');
if(ch.remove)delete dict[key];
else dict[key]=coercePrefValue(ch.type,ch.value);
}
await writeBytes(rel,serializeXmlPlist(dict));
return{appData:{committed:true,name,entries:readPrefs(name)}};
}
case'rows':
case'sql':
case'edit-row':
fail('Start the app to query or edit SQLite databases in runtime.');
break;
case'keychain':
return{appData:{items:parseKeychainItems(sys.keychain)}};
case'edit-keychain':{
const change=payload.change??{};
const action=String(change.action??'');
const secClass=['genp','inet','keys','cert'].includes(change.secClass)?change.secClass:'genp';
let items=[];
if(sys.keychain?.length){
try{const p=parsePlist(sys.keychain);if(Array.isArray(p))items=p;}catch{items=[];}
}
const encodeSecret=(ch)=>(ch.isBinary?hexToBytes(ch.value??''):utf8Enc.encode(String(ch.value??'')));
const match=(it,ch)=>{
if(String(it?.class??'genp')!==secClass)return false;
if(secClass==='genp')return String(it?.svce??'')===String(ch.service??'')&&String(it?.acct??'')===String(ch.account??'');
if(secClass==='inet')return String(it?.srvr??'')===String(ch.server??'')&&String(it?.acct??'')===String(ch.account??'');
return false;
};
if(action==='add'){
if(items.some((it)=>match(it,change)))fail('Duplicate Keychain item already exists');
const now=new Date();
items.push({
class:secClass,
acct:String(change.account??''),
...(secClass==='genp'?{svce:String(change.service??'')}:{srvr:String(change.server??''),port:Number(change.port||0),path:String(change.path??'')}),
...(change.label?{labl:String(change.label)}:{}),
agrp:String(change.accessGroup||bundleId),
pdmn:'ak',
sync:0,
cdat:now,
mdat:now,
v_Data:encodeSecret(change),
});
}else if(action==='update'){
const idx=Number.isInteger(change.index)&&items[change.index]?change.index:items.findIndex((it)=>match(it,change));
if(idx<0)fail('Keychain item not found');
items[idx]={...items[idx],v_Data:encodeSecret(change),mdat:new Date(),...(change.label!==undefined?{labl:String(change.label)}:{})};
}else if(action==='delete'){
const idx=Number.isInteger(change.index)&&items[change.index]?change.index:items.findIndex((it)=>match(it,change));
if(idx<0)fail('Keychain item not found');
items.splice(idx,1);
}else{
fail(`Unknown keychain action: ${action}`);
}
sys.keychain=serializeXmlPlist(items);
await saveSystem(bundleId,sys);
return{appData:{ok:true,items:parseKeychainItems(sys.keychain)}};
}
case'files':
return{appData:{files:listFiles()}};
case'read-file':{
const clean=normalizeRelPath(payload.path);
const bytes=readBytes(clean);
if(bytes===null)fail(`File not found: ${clean}`);
const kind=fileKind(clean,bytes);
const res={path:clean,name:clean.slice(clean.lastIndexOf('/')+1),size:bytes.length,kind,editable:false,truncated:false};
if(kind==='plist'&&isBinaryPlistBytes(bytes)){
res.isBinaryPlist=true;
try{
const parsed=parsePlist(bytes);
res.plistXml=utf8Dec.decode(serializeXmlPlist(parsed));
res.plistJson=JSON.stringify(parsed,(_k,v)=>(v instanceof Uint8Array?`<${v.length} bytes: ${bytesToHex(v,32)}>`:v instanceof Date?v.toISOString():typeof v==='bigint'?v.toString():v),2);
res.editable=true;
}catch(e){res.plistError=e.message;}
res.hex=bytesToHex(bytes,MAX_HEX_PREVIEW_BYTES);
return{appData:res};
}
if(kind==='text'||kind==='json'||kind==='plist'){
res.truncated=bytes.length>MAX_TEXT_EDIT_BYTES;
res.text=utf8Dec.decode(res.truncated?bytes.subarray(0,MAX_TEXT_EDIT_BYTES):bytes);
res.editable=!res.truncated;
return{appData:res};
}
res.hex=bytesToHex(bytes,MAX_HEX_PREVIEW_BYTES);
res.truncated=bytes.length>MAX_HEX_PREVIEW_BYTES;
return{appData:res};
}
case'write-file':{
const bytes=typeof payload.base64==='string'?base64ToBytes(payload.base64):utf8Enc.encode(String(payload.text??''));
return{appData:await writeBytes(payload.path,bytes)};
}
case'delete-file':{
const clean=normalizeRelPath(payload.path);
const absPath=`${HOME}/${clean}`;
if(!snap[absPath])fail(`File not found: ${clean}`);
delete snap[absPath];
await saveContainer(bundleId,persistable(snap,HOME)??{});
return{appData:{deleted:true,path:clean}};
}
case'download-file':{
const clean=normalizeRelPath(payload.path);
const bytes=readBytes(clean);
if(bytes===null)fail(`File not found: ${clean}`);
return{appData:{path:clean,name:clean.slice(clean.lastIndexOf('/')+1),bytes:new Uint8Array(bytes)}};
}
default:
fail(`Unknown appStorage op: ${op}`);
}
}

}, new URL("../app-data-offline.mjs?b=0f63120adffa14b501b7c3ffd31acd2e36c701e3", __base).href],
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
