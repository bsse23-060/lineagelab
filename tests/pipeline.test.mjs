import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {spawnSync} from 'node:child_process';import {tmpdir} from 'node:os';import path from 'node:path';
import {parseCSV,profile,validValue,decimalLineTotal,runPipeline,report,toCSV,toSpreadsheetCSV,filterQuarantine,quarantineCSV,CONTRACTS} from '../src/pipeline.mjs';
const orders=parseCSV(fs.readFileSync(new URL('../data/orders.csv',import.meta.url),'utf8'));
const customers=parseCSV(fs.readFileSync(new URL('../data/customers.csv',import.meta.url),'utf8'));
test('quoted commas, escaped quotes, CRLF, newlines and BOM parse',()=>{const d=parseCSV('\uFEFFa,b\r\n1,"hello, ""world""\nnext"\r\n');assert.deepEqual(d.rows,[{a:'1',b:'hello, "world"\nnext'}]);assert.deepEqual(parseCSV(toCSV(d)),d)});
test('malformed CSV rejected',()=>{for(const s of ['a,a\n1,2','a,b\n1','a,b\n"x,2','a,b\n"x"extra,2','__proto__,b\n1,2'])assert.throws(()=>parseCSV(s))});
test('contract types reject impossible dates, blanks and invalid numerics',()=>{assert.equal(validValue('2024-02-29','date'),true);assert.equal(validValue('2026-02-30','date'),false);for(const v of ['','0','1.1','-1','Infinity','0xFF'])assert.equal(validValue(v,'positiveInteger'),false);assert.equal(validValue('0','nonnegativeNumber'),true)});
test('profiling counts empty values, duplicates and ranges',()=>{const d=parseCSV('id,x\n1,2\n1,2\n2,\n3,4');const p=profile(d,{x:'positiveInteger'},'id');assert.equal(p.duplicateRows,1);assert.deepEqual(p.duplicateKeys,[{value:'1',count:2}]);assert.equal(p.fields[1].nulls,1);assert.equal(p.fields[1].min,2);assert.equal(p.fields[1].max,4);assert.equal(p.invalidCells,1)});
test('default pipeline produces deterministic expected mart',()=>{const p=runPipeline(orders,customers);assert.equal(p.nodes.length,5);assert.equal(p.join.outputRows,11);assert.equal(p.join.unmatched,1);assert.equal(p.rejects.length,7);assert.equal(p.nodes.at(-1).dataset.rows[0].line_total,25);assert.equal(p.nodes.at(-1).profile.invalidCells,0);assert.deepEqual(p.lineage.line_total,['orders.quantity','orders.unit_price']);assert.deepEqual(report(runPipeline(orders,customers)),report(p))});
test('sources immutable',()=>{const snapshot=JSON.stringify({orders,customers});runPipeline(orders,customers);assert.equal(JSON.stringify({orders,customers}),snapshot)});
test('guard blocks nonunique right keys, disabling exposes expansion',()=>{const p=runPipeline(orders,customers,{dedupe:false});assert.match(p.join.error,/not unique/);assert.equal(p.join.outputRows,0);assert.equal(p.join.collisions[0].key,'C-002');const unsafe=runPipeline(orders,customers,{dedupe:false,strictJoin:false});assert.equal(unsafe.join.error,null);assert.ok(unsafe.join.outputRows>unsafe.join.leftRows)});
test('missing required headers fail early',()=>{assert.throws(()=>runPipeline(parseCSV('foo\nx'),customers),/Missing|required/i)});
test('unmatched left rows preserved and marked',()=>{const row=runPipeline(orders,customers).nodes.at(-1).dataset.rows.find(r=>r.customer_id==='C-999');assert.equal(row.join_status,'unmatched');assert.equal(row.customer_name,null)});
test('normalization precedes validation, not after',()=>{const p=runPipeline(orders,customers,{normalizeStatus:false});assert.ok(p.rejects.some(r=>r.key==='O-101'));assert.ok(p.join.outputRows<11)});
test('no-drop invalid mode intentionally keeps invalid facts',()=>{const p=runPipeline(orders,customers,{dropInvalid:false});assert.ok(p.nodes.at(-1).profile.invalidCells>0);assert.equal(p.nodes.at(-1).dataset.rows.find(r=>r.order_id==='O-104').line_total,null)});

test('spreadsheet safe export neutralizes formula-like strings',()=>{const ds=parseCSV('id,text\n1,=2+2\n2,-45');const rows=parseCSV(toSpreadsheetCSV(ds)).rows;assert.equal(rows[0].text,"'=2+2");assert.equal(rows[1].text,'-45')});

test('explicit all-empty records are retained, while empty lines are ignored',()=>{
 const parsed=parseCSV('a,b\n,\n\n"",""\n');
 assert.deepEqual(parsed.rows,[{a:'',b:''},{a:'',b:''}]);
 const sample=parseCSV('order_id,customer_id,order_date,quantity,unit_price,status\n,,,,,\n');
 assert.equal(runPipeline(sample,customers).rejects[0].record,1);
});
test('row lineage traces cleaned source positions and unmatched left joins',()=>{
 const p=runPipeline(orders,customers);
 const out=p.nodes.at(-1).dataset.rows;
 assert.equal(p.rowLineage.length,out.length);
 for(const [i,l] of p.rowLineage.entries()){
   assert.equal(l.martRecord,i+1);
   assert.equal(orders.rows[l.orderRecord-1].order_id.trim(),out[i].order_id);
   if(l.customerRecord!==null)assert.equal(customers.rows[l.customerRecord-1].customer_id.trim(),out[i].customer_id);
   else assert.equal(out[i].join_status,'unmatched');
 }
 assert.deepEqual(report(p).rowLineage,p.rowLineage);
});
test('lineage distinguishes join fanout and strict join blocks without fabricated rows',()=>{
 const blocked=runPipeline(orders,customers,{dedupe:false});
 assert.deepEqual(blocked.rowLineage,[]);
 const p=runPipeline(orders,customers,{dedupe:false,strictJoin:false});
 const repeated=p.rowLineage.filter(l=>l.customerId==='C-002');
 assert.ok(repeated.length>=2);
 assert.ok(repeated.some(l=>repeated.some(m=>m.orderRecord===l.orderRecord&&m.customerRecord!==l.customerRecord)));
});
test('duplicate quarantine identifies original rejected and retained records',()=>{
 const p=runPipeline(orders,customers);
 for(const reject of p.rejects.filter(r=>r.reason.includes('Duplicate'))){
   const ds=reject.stage.startsWith('Orders')?orders:customers;
   const key=reject.stage.startsWith('Orders')?'order_id':'customer_id';
   assert.ok(reject.record>reject.retainedRecord);
   assert.equal(ds.rows[reject.record-1][key].trim(),reject.key);
   assert.equal(ds.rows[reject.retainedRecord-1][key].trim(),reject.key);
 }
});
test('CSV-safe header neutralization preserves values even when escaped names collide',()=>{
 const csv=toSpreadsheetCSV({columns:['=x',"'=x"],rows:[{'=x':'first',"'=x":'second'}]});
 assert.equal(csv,"'=x,'=x\r\nfirst,second\r\n");
});

test('spreadsheet mitigation covers leading controls and compatibility-width formula prefixes',()=>{
 const values=['\ttext','\rplain','\nplain','\uFF1D1+1',' \uFF0Btext','+12','-4.5','word'];
 const csv=toSpreadsheetCSV({columns:['value'],rows:values.map(value=>({value}))});
 const got=parseCSV(csv).rows.map(x=>x.value);
 assert.deepEqual(got,[...values.slice(0,5).map(v=>"'"+v),...values.slice(5)]);
})
test('CLI cannot overwrite input or clobber one output with the other',()=>{
 const dir=fs.mkdtempSync(path.join(tmpdir(),'lineagelab-cli-'))
 try{
  const a=path.join(dir,'orders.csv'),b=path.join(dir,'customers.csv'),o=path.join(dir,'out.json')
  fs.writeFileSync(a,toCSV(orders));fs.writeFileSync(b,toCSV(customers));
  const before=fs.readFileSync(a,'utf8'),cli=(...args)=>spawnSync(process.execPath,['scripts/report.mjs',...args],{encoding:'utf8'})
  for(const args of [[a,b,a,o],[a,b,o,o]]){const x=cli(...args);assert.equal(x.status,1);assert.match(x.stderr,/distinct/);assert.equal(fs.readFileSync(a,'utf8'),before);assert.equal(fs.existsSync(o),false)}
  assert.equal(cli(a,b,o,path.join(dir,'mart.csv')).status,0)
  fs.writeFileSync(a,'x'.repeat(2*1024*1024+1));
  assert.match(cli(a,b,o,path.join(dir,'mart.csv')).stderr,/2 MiB/);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
})

test('currency totals use decimal half-up rounding, not binary floating point',()=>{
 assert.equal(decimalLineTotal('1','1.005'),1.01);
 assert.equal(decimalLineTotal('3','0.335'),1.01);
 assert.equal(decimalLineTotal('7','1.25e-1'),0.88);
 assert.equal(decimalLineTotal('100e-2','12.3400'),12.34);
 assert.equal(decimalLineTotal('2','3e-400'),0);
 assert.equal(decimalLineTotal('2','1e20'),null);
 assert.equal(decimalLineTotal('0.99999999999999999','5'),null);
 assert.equal(validValue('-1e-400','nonnegativeNumber'),false);
 assert.equal(validValue('9007199254740990.9','positiveInteger'),false);
 const p=runPipeline(parseCSV('order_id,customer_id,order_date,quantity,unit_price,status\nI,C,2026-12-01,3,0.335,paid'),parseCSV('customer_id,customer_name,region\nC,Customer,West'));
 assert.equal(p.nodes.at(-1).dataset.rows[0].line_total,1.01);
});
test('CSV parser rejects oversized record and column counts during parsing',()=>{
 assert.throws(()=>parseCSV('x\n'+'v\n'.repeat(10001)),/10,000 records/);
 assert.throws(()=>parseCSV(Array.from({length:65},(_,i)=>'f'+i).join(',')),/64 columns/);
});

test('quarantine filters by stage and reason and exports beyond preview limit',()=>{
 const p=runPipeline(orders,customers);
 const match=filterQuarantine(p.rejects,' DUPLICATE ','Customers clean');
 assert.equal(match.length,1);assert.equal(match[0].key,'C-002');
 const records=Array.from({length:237},(_,i)=>({stage:'Orders clean',record:i+1,key:i===0?'=2+2':'K-'+i,reason:'Invalid: quantity'}));
 const result=parseCSV(quarantineCSV(filterQuarantine(records,'invalid','Orders clean')));
 assert.equal(result.rows.length,237);assert.equal(result.rows[0].key,"'=2+2");assert.equal(result.rows.at(-1).record,'237');
 assert.deepEqual(filterQuarantine(records,'invalid','Customers clean'),[]);
});

test('large safe-cent totals never serialize to a different cent',()=>{
 // Independent exact decimal display oracle around the highest safe cent.
 for(let cents=9007199254740800n;cents<=9007199254740991n;cents++){
  const exact=(cents/100n)+'.'+String(cents%100n).padStart(2,'0');
  const canonical=exact.replace(/0+$/,'').replace(/\.$/,'');
  const actual=decimalLineTotal('1',exact);
  if(String(Number(exact))===canonical)assert.equal(String(actual),canonical,exact);
  else assert.equal(actual,null,exact);
 }
 assert.equal(decimalLineTotal('1','90071992547409.82'),null);
 assert.equal(decimalLineTotal('1','90071992547409.90'),90071992547409.9);
 assert.equal(decimalLineTotal('2','45035996273704.91'),null);
 const ds=parseCSV('order_id,customer_id,order_date,quantity,unit_price,status\nI,C-999,2026-12-01,1,90071992547409.82,paid\nJ,C-999,2026-12-01,1,90071992547409.90,paid');
 const mart=runPipeline(ds,customers).nodes.at(-1);
 assert.equal(mart.profile.fields.find(f=>f.name==='line_total').nulls,1);
 assert.deepEqual(parseCSV(toSpreadsheetCSV(mart.dataset)).rows.map(r=>r.line_total),['','90071992547409.9']);
});
