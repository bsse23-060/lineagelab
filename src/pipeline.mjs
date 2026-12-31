export const CONTRACTS = Object.freeze({
 orders: {order_id:'string',customer_id:'string',order_date:'date',quantity:'positiveInteger',unit_price:'nonnegativeNumber',status:'status'},
 customers: {customer_id:'string',customer_name:'string',region:'string'}
});
const VALID_STATUSES = new Set(['paid','pending','cancelled']);
export function parseCSV(text){
  const records=[]; let row=[], field='', quote=false, afterQuote=false;
  text=String(text).replace(/^\uFEFF/,'');
  const pushField=()=>{if(row.length>=64)throw Error('At most 64 columns supported');row.push(field);field='';afterQuote=false};
  const pushRow=()=>{const hasRecord=row.length>0||field.length>0||afterQuote;pushField();if(hasRecord){if(row.length>64)throw Error('At most 64 columns supported');if(records.length>=10001)throw Error('At most 10,000 records supported');records.push(row);}row=[]};
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quote){if(c==='"'){if(text[i+1]==='"'){field+='"';i++}else{quote=false;afterQuote=true}}else field+=c;continue}
    if(afterQuote && ![',','\n','\r'].includes(c))throw Error('Unexpected character after quoted field at character '+(i+1));
    if(c==='"'){if(field!=='')throw Error('Quote inside unquoted field');quote=true;continue}
    if(c===','){pushField();continue}
    if(c==='\r'||c==='\n'){if(c==='\r'&&text[i+1]==='\n')i++;pushRow();continue}
    field+=c;
  }
  if(quote)throw Error('Unclosed quoted field');
  if(row.length||field||afterQuote)pushRow();
  if(!records.length)throw Error('CSV is empty');
  const columns=records.shift().map(x=>x.trim());
  if(columns.some(x=>!x)||new Set(columns).size!==columns.length)throw Error('Header fields must be nonempty and unique');
  if(columns.some(x=>['__proto__','prototype','constructor'].includes(x)))throw Error('Unsafe column name');
  if(columns.length>64)throw Error('At most 64 columns supported');
  const rows=records.map((r,i)=>{if(r.length!==columns.length)throw Error('Record '+(i+2)+' has '+r.length+' fields; expected '+columns.length); return Object.fromEntries(columns.map((c,j)=>[c,r[j]]))});
  if(rows.length>10000)throw Error('At most 10,000 records supported');
  return {columns,rows};
}
const isBlank=x=>x===null||x===undefined||String(x).trim()==='';
const number=x=>!isBlank(x)&&/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(String(x))&&Number.isFinite(Number(x));
// Parse the decimal lexeme to distinguish actual integral values from numbers
// that merely rounded to integers in IEEE-754.
function decimalParts(value){
 const [mantissa,exp='0']=String(value).toLowerCase().split('e');
 const unsigned=mantissa.replace(/^[+-]/,''),[whole,fraction='']=unsigned.split('.');
 const digits=(whole+fraction).replace(/^0+/,'')||'0';
 const trailing=digits.length-digits.replace(/0+$/,'').length;
 return {negative:mantissa.startsWith('-')&&digits!=='0',digits,shift:Number(exp)-fraction.length,trailing};
}
function exactInteger(value){
 const p=decimalParts(value);
 return p.digits==='0'||p.shift>=-p.trailing;
}
export function decimalLineTotal(quantity,price){
 if(!validValue(quantity,'positiveInteger')||!validValue(price,'nonnegativeNumber'))return null;
 const p=decimalParts(price);
 if(p.digits==='0')return 0;
 // The normalized significant digits are bounded before creating a BigInt.
 const digits=p.digits.replace(/0+$/,''),shift=p.shift+p.trailing+2;
 if(digits.length>128)return null;
 let cents=BigInt(digits)*BigInt(Number(quantity));
 if(shift>=0){
  if(!Number.isFinite(shift)||String(cents).length+shift>16)return null;
  cents*=10n**BigInt(shift);
 }else{
  const places=-shift;
  if(places>String(cents).length)return 0;
  const divisor=10n**BigInt(places);
  cents=(cents+divisor/2n)/divisor; // nonnegative, round half up
 }
 if(cents>BigInt(Number.MAX_SAFE_INTEGER))return null;
 // A safe integer in cents is not necessarily a safe decimal display number.
 // At large magnitudes, neighboring cent values can serialize identically.
 const whole=cents/100n,fraction=String(cents%100n).padStart(2,'0').replace(/0+$/,'');
 const exact=String(whole)+(fraction?'.'+fraction:'');
 const amount=Number(exact);
 return String(amount)===exact?amount:null;
}
function validDate(x){if(!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;const d=new Date(x+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===x}
export function validValue(v,t){
 if(isBlank(v))return false;
 if(t==='string')return true;
 if(t==='date')return validDate(String(v));
 if(t==='status')return VALID_STATUSES.has(v);
 if(t==='positiveInteger')return number(v)&&Number(v)>0&&Number.isSafeInteger(Number(v))&&exactInteger(v);
 if(t==='nonnegativeNumber')return number(v)&&!decimalParts(v).negative;
 return true;
}
export function profile(dataset,contract={},key){
 const {columns,rows}=dataset,n=rows.length;
 const fields=columns.map(name=>{
   const values=rows.map(r=>r[name]), nonempty=values.filter(v=>!isBlank(v)), numeric=nonempty.filter(number).map(Number), unique=new Set(nonempty);
   return {name,type:!nonempty.length?'empty':nonempty.every(number)?(numeric.every(Number.isInteger)?'integer':'number'):nonempty.every(v=>validDate(String(v)))?'date':'text',nulls:n-nonempty.length,distinct:unique.size,invalid:contract[name]?values.filter(v=>!validValue(v,contract[name])).length:0,min:numeric.length===nonempty.length&&numeric.length?Math.min(...numeric):null,max:numeric.length===nonempty.length&&numeric.length?Math.max(...numeric):null};
 });
 const seen=new Set(),dupeKeys=[],duplicateRows=rows.filter(r=>{const id=JSON.stringify(columns.map(c=>r[c]));if(seen.has(id))return true;seen.add(id);return false}).length;
 let blankKeys=0;
 if(key){const count=new Map();for(const r of rows){if(isBlank(r[key]))blankKeys++;else count.set(r[key],(count.get(r[key])||0)+1)} for(const [value,countOf] of count) if(countOf>1)dupeKeys.push({value,count:countOf})}
 const missingColumns=Object.keys(contract).filter(c=>!columns.includes(c));
 return {rows:n,columns:columns.length,fields,duplicateRows,duplicateKeys:dupeKeys,blankKeys,missingColumns,invalidCells:fields.reduce((s,f)=>s+f.invalid,0),nullCells:fields.reduce((s,f)=>s+f.nulls,0)};
}
export const DEFAULT_OPTIONS = {trim:true,normalizeStatus:true,dropInvalid:true,dedupe:true,strictJoin:true};
function clone(ds){return {columns:[...ds.columns],rows:ds.rows.map(r=>({...r}))}}
function clean(source,contract,key,options,stage){
 const data=clone(source),rejections=[],changes=[];
 const records=new Map(data.rows.map((r,i)=>[r,i+1]));
 if(options.trim){let count=0;for(const r of data.rows)for(const c of data.columns){const v=r[c];if(typeof v==='string'&&v!==v.trim()){r[c]=v.trim();count++}}changes.push({label:'Trimmed cells',count})}
 if(options.normalizeStatus&&data.columns.includes('status')){let count=0;for(const r of data.rows){const n=String(r.status).toLowerCase();if(r.status!==n){r.status=n;count++}}changes.push({label:'Normalized status',count})}
 if(options.dropInvalid){data.rows=data.rows.filter((r,i)=>{const bad=Object.keys(contract).filter(c=>!validValue(r[c],contract[c]));if(bad.length){rejections.push({stage,record:records.get(r),key:r[key]??'',reason:'Invalid: '+bad.join(', ')});return false}return true});changes.push({label:'Quarantined invalid records',count:rejections.length})}
 if(options.dedupe){const keys=new Map(),before=data.rows.length;data.rows=data.rows.filter(r=>{if(isBlank(r[key]))return true;if(keys.has(r[key])){rejections.push({stage,record:records.get(r),retainedRecord:keys.get(r[key]),key:r[key],reason:'Duplicate key (first retained)'});return false}keys.set(r[key],records.get(r));return true});changes.push({label:'Removed duplicate keys',count:before-data.rows.length})}
 return {data,rejections,changes,records};
}
export function runPipeline(orders,customers,opts={}){
 const options={...DEFAULT_OPTIONS,...opts},nodes=[],rejects=[];
 const add=(id,label,dataset,contract,key,parents,changes=[],error=null)=>{const node={id,label,dataset,profile:profile(dataset,contract,key),parents,changes,error};nodes.push(node);return node};
 const o=add('orders','Orders',clone(orders),CONTRACTS.orders,'order_id',[]);
 const c=add('customers','Customers',clone(customers),CONTRACTS.customers,'customer_id',[]);
 if(o.profile.missingColumns.length||c.profile.missingColumns.length)throw Error('Required columns missing: '+[...o.profile.missingColumns,...c.profile.missingColumns].join(', '));
 const oc=clean(orders,CONTRACTS.orders,'order_id',options,'Orders clean'),cc=clean(customers,CONTRACTS.customers,'customer_id',options,'Customers clean');
 rejects.push(...oc.rejections,...cc.rejections);
 add('orders_clean','Validate orders',oc.data,CONTRACTS.orders,'order_id',['orders'],oc.changes);
 add('customers_clean','Validate customers',cc.data,CONTRACTS.customers,'customer_id',['customers'],cc.changes);
 const groups=new Map();for(const r of cc.data.rows){if(isBlank(r.customer_id))continue;const list=groups.get(r.customer_id)||[];list.push(r);groups.set(r.customer_id,list)}
 const collisions=[...groups].filter(([,v])=>v.length>1).map(([key,v])=>({key,matches:v.length}));
 const col=['order_id','customer_id','order_date','quantity','unit_price','status','customer_name','region','line_total','join_status'];
 const joined={columns:col,rows:[]}, rowLineage=[];
 const fanout=oc.data.rows.reduce((s,r)=>s+Math.max(1,groups.get(r.customer_id)?.length||0),0);
 let unmatched=0,error=null;
 if(collisions.length&&options.strictJoin)error='Join blocked: customer key is not unique. Enable deduplication or disable the guard to inspect fanout.';
 else if(fanout>50000)error='Join blocked: projected output exceeds 50,000 rows.';
 else for(const r of oc.data.rows){const matches=groups.get(r.customer_id)||[];if(!matches.length)unmatched++;for(const m of matches.length?matches:[null]){
 const total=decimalLineTotal(r.quantity,r.unit_price);
 rowLineage.push({martRecord:joined.rows.length+1,orderRecord:oc.records.get(r),customerRecord:m?cc.records.get(m):null,orderId:r.order_id??'',customerId:r.customer_id??'',joinStatus:m?'matched':'unmatched'});
 joined.rows.push(Object.fromEntries(col.map(k=>[k,k==='customer_name'||k==='region'?m?.[k]??null:k==='line_total'?total:k==='join_status'?m?'matched':'unmatched':r[k]])));
 }}
 const final=add('mart','Order mart',joined,CONTRACTS.orders,'order_id',['orders_clean','customers_clean'],[{label:'Projected output rows',count:fanout},{label:'Unmatched order rows',count:unmatched}],error);
 const lineage=Object.fromEntries(col.map(k=>[k,k==='customer_name'||k==='region'?['customers.'+k]:k==='line_total'?['orders.quantity','orders.unit_price']:k==='join_status'?['orders.customer_id','customers.customer_id']:['orders.'+k]]));
 return {version:2,options,nodes,rejects,rowLineage,join:{collisions,projectedRows:fanout,leftRows:oc.data.rows.length,outputRows:final.profile.rows,unmatched,inputExpansion:oc.data.rows.length?fanout/oc.data.rows.length:0,error},lineage};
}
export function report(p){return {version:p.version,options:p.options,stages:p.nodes.map(({id,label,parents,profile,changes,error})=>({id,label,parents,profile,changes,error})),rejections:p.rejects,join:p.join,lineage:p.lineage,rowLineage:p.rowLineage}}
export function toCSV(ds){const escape=v=>{const s=v==null?'':String(v);return /[",\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s};return [ds.columns.map(escape).join(','),...ds.rows.map(r=>ds.columns.map(c=>escape(r[c])).join(','))].join('\r\n')+'\r\n'}

// Prevent spreadsheet formula evaluation for text in exported mart files.
export function toSpreadsheetCSV(ds){
 const neutralize=v=>typeof v==='string'&&!number(v)&&(/^[\s]*[=+@-]/.test(v.normalize('NFKC'))||/^[\s]*[\t\r\n]/.test(v))?"'"+v:v;
 const escape=v=>{const s=v==null?'':String(neutralize(v));return /[",\r\n]/.test(s)?'"'+s.replaceAll('"','""')+'"':s};
 return [ds.columns.map(escape).join(','),...ds.rows.map(r=>ds.columns.map(c=>escape(r[c])).join(','))].join('\r\n')+'\r\n';
}

// Quarantine analysis is independent of the 100-row browser preview limit.
export function filterQuarantine(rejections,query='',stage='all'){
 const q=String(query).trim().toLowerCase();
 return rejections.filter(r=>(stage==='all'||r.stage===stage)&&[r.stage,r.record,r.retainedRecord,r.key,r.reason].some(v=>String(v??'').toLowerCase().includes(q)));
}
export function quarantineCSV(rejections){
 return toSpreadsheetCSV({columns:['stage','record','retainedRecord','key','reason'],rows:rejections});
}
