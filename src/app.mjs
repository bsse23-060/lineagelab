import {parseCSV,runPipeline,report,toSpreadsheetCSV,DEFAULT_OPTIONS,filterQuarantine,quarantineCSV} from './pipeline.mjs';
const $=s=>document.querySelector(s);
let sources={}, pipeline, selected='mart',tab='preview', filter='', dirty=true, busy=false;
const element=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=String(text);if(cls)e.className=cls;return e};
const opts=()=>Object.fromEntries([...document.querySelectorAll('[data-option]')].map(e=>[e.dataset.option,e.checked]));
function syncControls(){
 for(const id of ['reset','orders-file','customers-file','run'])$('#'+id).disabled=busy
 for(const e of document.querySelectorAll('[data-option]'))e.disabled=busy
 $('#export-report').disabled=busy||dirty||!pipeline
 $('#export-mart').disabled=busy||dirty||!pipeline||Boolean(pipeline?.join.error)
 const quarantineExport=$('#export-quarantine');if(quarantineExport)quarantineExport.disabled=busy||dirty||!pipeline||quarantineExport.dataset.empty==='true';
}
function markDirty(){
 dirty=true;$('#run-state').textContent='Settings changed. Run the pipeline to refresh the displayed results and unlock exports.';syncControls()
}
async function reset(){
 const [o,c]=await Promise.all(['orders','customers'].map(n=>fetch('./data/'+n+'.csv').then(r=>{if(!r.ok)throw Error('Sample unavailable');return r.text()})));
 sources={orders:parseCSV(o),customers:parseCSV(c)};
 for(const n of ['orders','customers']){$('#'+n+'-name').textContent=n+'.csv · sample';$('#'+n+'-file').value=''}
 for(const e of document.querySelectorAll('[data-option]'))e.checked=DEFAULT_OPTIONS[e.dataset.option]; selected='mart';tab='preview';filter='';run();
}
function publish(result){pipeline=result;dirty=false;$('#run-state').textContent='Results reflect the current inputs and settings.';$('#error').textContent='';render()}
function run(){try{publish(runPipeline(sources.orders,sources.customers,opts()))}catch(e){dirty=true;$('#run-state').textContent='No current result. Correct the input and rerun.';$('#error').textContent=e.message;pipeline=null;$('#metrics').replaceChildren();$('#graph-nodes').replaceChildren();$('#alerts').replaceChildren();$('#inspector').replaceChildren(element('p','Fix the CSV or contract, then run again.','hint'));$('#export-report').disabled=true;$('#export-mart').disabled=true;}}
function render(){
 const p=pipeline,final=p.nodes.at(-1),original=p.nodes[0].profile;
 const values=[['Input orders',original.rows,'Source records'],['Clean order records',p.join.leftRows,'After transforms'],['Quarantined',p.rejects.length,'Across both sources'],['Mart rows',p.join.error?'Blocked':p.join.outputRows,p.join.error?'Cardinality guard':p.join.unmatched+' unmatched']];
 $('#metrics').replaceChildren(...values.map(([a,b,c])=>{const d=element('div',undefined,'metric');d.append(element('small',a),element('strong',b),element('span',c));return d}));
 $('#graph-nodes').replaceChildren(...p.nodes.map(n=>{const b=element('button',undefined,'node '+(selected===n.id?'active ':'')+(n.id==='mart'?'mart ':'')+(n.error?'bad':''));b.setAttribute('aria-pressed',String(selected===n.id));b.dataset.node=n.id;b.append(element('small',n.parents.length?(n.id==='mart'?'LEFT JOIN':'CLEAN'):'SOURCE'),element('strong',n.label),element('span',n.error?'Blocked':n.profile.rows+' rows','rows'));b.onclick=()=>{selected=n.id;filter='';render()};return b}));
 const node=p.nodes.find(n=>n.id===selected)||final;
 $('#inspect-title').textContent='Inspect: '+node.label;$('#stage-label').textContent=node.id.replace('_',' ').toUpperCase();
 const missingTotals=node.id==='mart'?node.profile.fields.find(f=>f.name==='line_total')?.nulls??0:0;
 const alert=node.error?node.error:node.id==='mart'?'Projected expansion: '+p.join.inputExpansion.toFixed(2)+'× · '+p.join.unmatched+' unmatched order record(s) · '+p.join.collisions.length+' colliding customer key(s).'+(missingTotals?' · '+missingTotals+' line total(s) unavailable (invalid or outside exact cent precision).':''):node.profile.invalidCells+' invalid contract cells · '+node.profile.duplicateKeys.length+' duplicate key group(s) · '+node.profile.nullCells+' empty cells.';
 $('#alerts').replaceChildren(element('div',alert,'alert '+(!node.error&&!node.profile.invalidCells&&!node.profile.duplicateKeys.length&&!p.join.collisions.length&&!missingTotals?'ok':'')));
 for(const b of document.querySelectorAll('[data-tab]')){b.classList.toggle('active',b.dataset.tab===tab);b.setAttribute('aria-pressed',String(b.dataset.tab===tab))}
 inspect(node);syncControls();
}
function table(columns,rows){
 const div=element('div',undefined,'table-scroll');const t=element('table');const thead=element('thead'),tr=element('tr');for(const c of columns)tr.append(element('th',c));thead.append(tr);const tbody=element('tbody');for(const r of rows){const row=element('tr');for(const v of r){const missing=v==null||v==='';row.append(element('td',missing?'∅':v,missing?'missing':''))}tbody.append(row)}t.append(thead,tbody);div.append(t);return div;
}
function inspect(n){
 const box=$('#inspector');box.replaceChildren(); const p=pipeline;
 if(tab==='preview'){const cap=element('div',undefined,'table-caption'),count=element('span'),search=element('input',undefined,'search');search.type='search';search.placeholder='Filter rows';search.value=filter;search.setAttribute('aria-label','Filter preview');cap.append(count,search);box.append(cap);
 const out=element('div');box.append(out);
 const draw=()=>{filter=search.value;const rows=n.dataset.rows.filter(r=>n.dataset.columns.some(c=>String(r[c]??'').toLowerCase().includes(filter.toLowerCase()))); count.textContent=rows.length+' matching · first '+Math.min(rows.length,100)+' shown';out.replaceChildren(table(n.dataset.columns,rows.slice(0,100).map(r=>n.dataset.columns.map(c=>r[c]))))};search.oninput=draw;draw();
 }else if(tab==='profile'){box.append(table(['Column','Inferred type','Nulls','Distinct','Contract violations','Min','Max'],n.profile.fields.map(r=>[r.name,r.type,r.nulls,r.distinct,r.invalid,r.min,r.max])))}
 else if(tab==='changes'){box.append(element('p','Upstream: '+(n.parents.join(', ')||'Original CSV'),'hint'),table(['Operation','Affected records / cells'],n.changes.map(r=>[r.label,r.count])))}
 else if(tab==='lineage'){box.append(element('p','Output columns trace to explicit source fields. Derived values use named dependencies.','hint'),table(['Mart field','Source lineage'],Object.entries(p.lineage).map(([k,v])=>[k,v.join(' + ')])))}
 else if(tab==='rows'){
 const cap=element('div',undefined,'table-caption'),count=element('span'),search=element('input',undefined,'search');
 search.type='search';search.placeholder='Filter order or customer ID';search.setAttribute('aria-label','Filter row lineage');cap.append(count,search);
 const out=element('div');box.append(element('p','Trace each mart row to its original source record, excluding the CSV header. A blank customer record means the left join found no match.','hint'),cap,out);
 const draw=()=>{const q=search.value.toLowerCase();const rows=p.rowLineage.filter(r=>[r.orderId,r.customerId].some(v=>String(v).toLowerCase().includes(q)));count.textContent=rows.length+' matching / first '+Math.min(100,rows.length)+' shown';out.replaceChildren(table(['Mart record','Order record','Customer record','Order ID','Customer ID','Join status'],rows.slice(0,100).map(r=>[r.martRecord,r.orderRecord,r.customerRecord,r.orderId,r.customerId,r.joinStatus])))};
 search.oninput=draw;draw();
 }else{
 const cap=element('div',undefined,'table-caption'),count=element('span'),search=element('input',undefined,'search'),stage=element('select'),exportButton=element('button','Matching quarantine CSV ↓');
 search.type='search';search.placeholder='Filter key, reason or record';search.setAttribute('aria-label','Filter quarantine');
 stage.setAttribute('aria-label','Quarantine stage');for(const [value,label] of [['all','All stages'],['Orders clean','Orders'],['Customers clean','Customers']]){const option=element('option',label);option.value=value;stage.append(option)}
 exportButton.id='export-quarantine';exportButton.type='button';
 const out=element('div');cap.append(count,search,stage,exportButton);box.append(element('p','Dropped records from both clean stages. Source record numbers exclude the header; duplicate rows point to the retained source record. Export includes all matching records, not just the first 100 shown.','hint'),cap,out);
 let matching=[];
 const draw=()=>{matching=filterQuarantine(p.rejects,search.value,stage.value);count.textContent=matching.length+' matching / '+p.rejects.length+' total · first '+Math.min(100,matching.length)+' shown';out.replaceChildren(table(['Stage','Source record','Retained record','Key','Reason'],matching.slice(0,100).map(r=>[r.stage,r.record,r.retainedRecord??null,r.key,r.reason])));exportButton.dataset.empty=String(!matching.length);syncControls()};
 search.oninput=draw;stage.onchange=draw;exportButton.onclick=()=>{if(!exportButton.disabled)download(quarantineCSV(matching),'lineagelab-quarantine.csv','text/csv')};draw();
 }
}
function download(text,name,mime){const a=element('a');const url=URL.createObjectURL(new Blob([text],{type:mime}));a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function load(task){
 if(busy)return
 busy=true;syncControls()
 try{await task()}catch(err){$('#error').textContent=err.message+' Previous data was retained.'}
 finally{busy=false;syncControls()}
}
for(const n of ['orders','customers'])$('#'+n+'-file').onchange=e=>{
 const f=e.target.files[0];if(!f)return
 load(async()=>{try{
  if(f.size>2*1024*1024)throw Error('CSV must be at most 2 MB')
  const parsed=parseCSV(await f.text())
  // Validate the proposed pair before replacing any active input.
  const candidate={...sources,[n]:parsed}
  const result=runPipeline(candidate.orders,candidate.customers,opts())
  sources=candidate;$('#'+n+'-name').textContent=f.name;publish(result)
 }finally{e.target.value=''}})
}
for(const e of document.querySelectorAll('[data-option]'))e.onchange=markDirty
$('#reset').onclick=()=>load(reset);
$('#run').onclick=run;
for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>{tab=b.dataset.tab;if(pipeline)render()};
$('#export-report').onclick=()=>download(JSON.stringify(report(pipeline),null,2),'lineagelab-report.json','application/json');
$('#export-mart').onclick=()=>download(toSpreadsheetCSV(pipeline.nodes.at(-1).dataset),'lineagelab-mart.csv','text/csv');
load(reset);
