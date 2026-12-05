import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const esbuild = require('esbuild');
const here=path.dirname(fileURLToPath(import.meta.url));
const root=path.resolve(here,'../../..');
if (process.argv.length !== 4) throw Error('Usage: node validate_web.mjs DATA_DIR NEW_REPORT_DIR');
const data=path.resolve(process.argv[2]);
const out=path.resolve(process.argv[3]);
await mkdir(out, { recursive: false });
const sha = x => createHash('sha256').update(x).digest('hex');
const canonical = x => Array.isArray(x)?'['+x.map(canonical).join(',')+']':x&&typeof x==='object'?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}':JSON.stringify(x);
const sources={};
await esbuild.build({absWorkingDir:root,stdin:{contents:'export {schemas,validateTool,createTools,calendar,compactTransitResult} from "./apps/web/src/lib/nuni/assistantV2/tools.ts"; export {fixtureAdapter,fixtureBinding,FIXTURE_NOW,FIXTURE_SECRET} from "./apps/web/src/lib/nuni/assistantV2/fixtures.ts";',resolveDir:root,loader:'ts'},outfile:path.join(out,'web-bundle.mjs'),bundle:true,format:'esm',platform:'node',target:'node22',logLevel:'silent',alias:{'@campus/shared':path.join(root,'packages/shared')},plugins:[{name:'record-repo-source',setup(b){b.onLoad({filter:/\.(ts|tsx|js|mjs|json)$/},async args=>{const rel=path.relative(root,args.path);if(rel.startsWith('..')||rel.includes('node_modules'))throw Error('external source');const bytes=await readFile(args.path);sources[rel]=sha(bytes);const ext=path.extname(args.path).slice(1);return {contents:bytes,loader:ext==='mjs'?'js':ext};});}}]});
const api=await import(pathToFileURL(path.join(out,'web-bundle.mjs')));
const native=JSON.parse(await readFile(path.join(root,'backend/ai-server/training/native_read_tools.json'),'utf8'));
if(canonical(native)!==canonical(api.schemas(native.map(x=>x.function.name))))throw Error('native schema differs');
const dataSha={}, failures=[],counts={train:0,valid:0,historyCalls:0,targetCalls:0,declaredSchemas:0};
for(const split of ['train','valid']){
 const p=path.join(data,split+'.jsonl'), raw=await readFile(p);dataSha[split]=sha(raw);
 const rows=raw.toString().split('\n').filter(Boolean).map(JSON.parse);
 for(let index=0;index<rows.length;index++){
  const row=rows[index];counts[split]++;
  const names=row.tools.map(x=>x.function.name);counts.declaredSchemas+=names.length;
  if(canonical(row.tools)!==canonical(api.schemas(names)))failures.push({split,index,reason:'declared schemas mismatch'});
  for(let mi=0;mi<row.messages.length;mi++)for(const c of row.messages[mi].tool_calls||[]){
   try{api.validateTool(c.function.name,c.function.arguments); if(!names.includes(c.function.name))throw Error('not declared');}
   catch(e){failures.push({split,index,messageIndex:mi,name:c.function.name,arguments:c.function.arguments,error:e.code||e.message});}
   counts[mi===row.messages.length-1?'targetCalls':'historyCalls']++;
  }
 }
}
const fixture=api.fixtureAdapter();
fixture.adapter.realms=async()=>[];
let emptyRealmResult;
try {await api.createTools(fixture.adapter,api.fixtureBinding,api.FIXTURE_SECRET,api.FIXTURE_NOW,false).call('list_food_orders',{});emptyRealmResult='unexpected-success';}
catch(e){emptyRealmResult=e.code||e.message;}
const fixture2=api.fixtureAdapter();
const dueResult=(await api.createTools(fixture2.adapter,api.fixtureBinding,api.FIXTURE_SECRET,api.FIXTURE_NOW,false).call('get_due_work',{})).value;
const evidence={emptyRealmOrders:emptyRealmResult,calendarResult:api.calendar({records:[{kind:'events',title:'研習',date:'2027-07-12',allDay:true,location:'管理學院'}]},'2027-07-12','2027-07-12'),transitWithStopId:api.compactTransitResult({stops:[{city:'Taichung',stopId:'TXG-1',name:'校門站'}]}),transitWithId:api.compactTransitResult({stops:[{city:'Taichung',id:'TXG-1',name:'校門站'}]}),transitWithError:api.compactTransitResult({error:'upstream_unavailable'}),transitWithReason:api.compactTransitResult({status:'unavailable',reason:'upstream'}),duePendingKeys:Object.keys(dueResult.pending[0]).sort(),dueDefaultRange:{from:dueResult.from,to:dueResult.to}};
for(const [relative,digest]of Object.entries(sources))if(sha(await readFile(path.join(root,relative)))!==digest)throw Error('sources changed');
const report={format:'nuni-native-v5-independent-web-data-review-v1',dataSha,counts,failures,runtimeFixtureEvidence:evidence,sources,liveToolsExecuted:false,modelInferenceExecuted:false,heldoutRead:false};
await writeFile(path.join(out,'web-report.json'),JSON.stringify(report,null,2)+'\n', { flag: 'wx' });
console.log(JSON.stringify({dataSha,counts,failures,runtimeFixtureEvidence:evidence,sourceCount:Object.keys(sources).length},null,2));
if(failures.length)process.exitCode=1;
