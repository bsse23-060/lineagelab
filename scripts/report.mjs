import fs from 'node:fs';
import {parseCSV,runPipeline,report,toSpreadsheetCSV} from '../src/pipeline.mjs';
const [ordersPath='data/orders.csv', customersPath='data/customers.csv', out='docs/sample-report.json', mart='docs/sample-mart.csv']=process.argv.slice(2);
try{const p=runPipeline(parseCSV(fs.readFileSync(ordersPath,'utf8')),parseCSV(fs.readFileSync(customersPath,'utf8')));fs.writeFileSync(out,JSON.stringify(report(p),null,2)+'\n');if(!p.join.error)fs.writeFileSync(mart,toSpreadsheetCSV(p.nodes.at(-1).dataset));console.log(JSON.stringify(p.join,null,2));if(p.join.error)process.exitCode=1;}catch(e){console.error(e.message);process.exitCode=1;}
