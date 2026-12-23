import fs from 'node:fs';
import path from 'node:path';
import {parseCSV,runPipeline,report,toSpreadsheetCSV} from '../src/pipeline.mjs';
const [ordersPath='data/orders.csv', customersPath='data/customers.csv', out='docs/sample-report.json', mart='docs/sample-mart.csv']=process.argv.slice(2);
function identity(name){
 const resolved=path.resolve(name)
 try{const real=fs.realpathSync.native(resolved),st=fs.statSync(real);return {real,dev:st.dev,ino:st.ino}}catch(e){if(e.code!=='ENOENT')throw e}
 try{if(fs.lstatSync(resolved).isSymbolicLink())throw Error('Output symlink requires an existing target')}catch(e){if(e.code!=='ENOENT')throw e}
 return {real:path.join(fs.realpathSync.native(path.dirname(resolved)),path.basename(resolved))}
}
function alias(a,b){const normalize=s=>process.platform==='win32'?s.toLowerCase():s;return normalize(a.real)===normalize(b.real)||(a.ino!==undefined&&a.ino!==0&&a.ino===b.ino&&a.dev===b.dev)}
function read(name){const st=fs.statSync(name);if(!st.isFile()||st.size>2*1024*1024)throw Error('CSV input must be a regular file at most 2 MiB');return fs.readFileSync(name,'utf8')}
try{
 const paths=[ordersPath,customersPath,out,mart].map(identity);
 if(alias(paths[2],paths[3])||paths.slice(0,2).some(x=>paths.slice(2).some(y=>alias(x,y))))throw Error('Output paths must be distinct from input paths and from each other.')
 const p=runPipeline(parseCSV(read(ordersPath)),parseCSV(read(customersPath)));
 fs.writeFileSync(out,JSON.stringify(report(p),null,2)+'\n');
 if(!p.join.error)fs.writeFileSync(mart,toSpreadsheetCSV(p.nodes.at(-1).dataset));
 else{console.error('No new mart written. Any existing file at the mart output path is unchanged.');process.exitCode=1}
 console.log(JSON.stringify(p.join,null,2));
}catch(e){console.error(e.message);process.exitCode=1;}
