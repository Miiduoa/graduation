import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

function audit(rows,metadata){
  if(!rows.length||rows.length!==metadata.length)throw Error("row alignment");
  const groups=new Map(),ids=new Set();
  for(const [i,row] of rows.entries()){
    const m=metadata[i],last=row.messages.at(-1),calls=last.tool_calls??[];
    if(last.role!=="assistant"||calls.length>1)throw Error("not a single decision");
    const gold=calls[0]?.function?.name??null,names=row.tools.map(t=>t.function.name);
    if(!m.family||!m.id||ids.has(m.id)||gold!==m.targetTool||new Set(names).size!==names.length||names.some(n=>typeof n!=="string"||!n)||(gold&&!names.includes(gold)))throw Error("metadata/declaration mismatch");
    ids.add(m.id);
    const group=groups.get(m.family)??[];
    group.push({gold,names,key:JSON.stringify([...names].sort())});
    groups.set(m.family,group);
  }
  const families=[];
  for(const family of [...groups.keys()].sort()){
    const rs=groups.get(family),positives=[...new Set(rs.map(r=>r.gold).filter(Boolean))].sort();
    if(new Set(rs.map(r=>r.gold)).size<2)continue;
    const yes=rs.filter(r=>r.gold!==null),no=rs.filter(r=>r.gold===null);
    families.push({family,positiveTools:positives,rows:rs.length,distinctToolSets:new Set(rs.map(r=>r.key)).size,toolRows:yes.length,toolRowsMissingAlternative:yes.filter(r=>positives.some(t=>!r.names.includes(t))).length,noToolRows:no.length,noToolRowsMissingAnyPositive:no.filter(r=>positives.some(t=>!r.names.includes(t))).length,noToolRowsMissingAllPositive:no.filter(r=>positives.every(t=>!r.names.includes(t))).length,sharedToolNoToolSets:[...new Set(yes.map(r=>r.key))].filter(k=>no.some(r=>r.key===k)).length});
  }
  const totals={};for(const k of ["rows","toolRows","toolRowsMissingAlternative","noToolRows","noToolRowsMissingAnyPositive","noToolRowsMissingAllPositive"])totals[k]=families.reduce((a,f)=>a+f[k],0);
  return {totalRows:rows.length,totalFamilies:groups.size,contrastingFamilies:families.length,totals,families};
}

function stable(v){if(Array.isArray(v))return "["+v.map(stable).join(",")+"]";if(v!==null&&typeof v==="object")return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+stable(v[k])).join(",")+"}";return JSON.stringify(v);}

function checkMatchedPair(a,b){
  if(!a.family||a.family!==b.family||!a.split||a.split!==b.split)throw Error("family or split changed");
  if(!a.row.tools.length||stable(a.row.tools)!==stable(b.row.tools))throw Error("declarations changed");
  const names=a.row.tools.map(t=>t.function.name);
  if(new Set(names).size!==names.length||names.some(n=>typeof n!=="string"||!n))throw Error("invalid declarations");
  const decision=r=>{const last=r.messages.at(-1),calls=last.tool_calls??[];if(last.role!=="assistant"||calls.length>1)throw Error("invalid decision");if(!calls.length){if(typeof last.content!=="string"||!last.content.trim())throw Error("missing text");return null;}const f=calls[0].function;if(!names.includes(f.name)||!f.arguments||typeof f.arguments!=="object"||Array.isArray(f.arguments))throw Error("invalid call");return {name:f.name,arguments:f.arguments};};
  if(stable(decision(a.row))===stable(decision(b.row)))throw Error("same decision");
  if(stable(a.row.messages.slice(0,-1))===stable(b.row.messages.slice(0,-1)))throw Error("same prompt");
  return true;
}

function tests(){
  const row=(gold,ns,p="p",args={})=>({messages:[{role:"user",content:p},gold?{role:"assistant",tool_calls:[{function:{name:gold,arguments:args}}]}:{role:"assistant",content:"stop"}],tools:ns.map(name=>({function:{name}}))});
  const m=(id,targetTool)=>({id,family:"f",targetTool});
  const pair=(row,family="f",split="dev")=>({row,family,split});
  const eq=(a,b)=>{if(stable(a)!==stable(b))throw Error("assertion failed");};
  const reject=f=>{let threw=false;try{f();}catch{threw=true;}if(!threw)throw Error("expected rejection");};
  const cases=[
    ()=>eq(audit([row("a",["a","x"]),row("b",["b","x"]),row(null,["x"])],[m("1","a"),m("2","b"),m("3",null)]).totals,{rows:3,toolRows:2,toolRowsMissingAlternative:2,noToolRows:1,noToolRowsMissingAnyPositive:1,noToolRowsMissingAllPositive:1}),
    ()=>eq(audit([row("a",["a","b"]),row(null,["b","a"])],[m("1","a"),m("2",null)]).families[0].sharedToolNoToolSets,1),
    ()=>reject(()=>audit([row("a",["b"])],[m("1","a")])),
    ()=>reject(()=>audit([row("a",["a"])],[m("1","b")])),
    ()=>reject(()=>audit([row(null,["a","a"])],[m("1",null)])),
    ()=>reject(()=>audit([row(null,["a"]),row(null,["a"])],[m("1",null),m("1",null)])),
    ()=>reject(()=>audit([row(null,["a"])],[])),
    ()=>eq(checkMatchedPair(pair(row("a",["a","b"],"read")),pair(row(null,["a","b"],"stop"))),true),
    ()=>eq(checkMatchedPair(pair(row("a",["a","b"],"one",{limit:1})),pair(row("a",["a","b"],"two",{limit:2}))),true),
    ()=>reject(()=>checkMatchedPair(pair(row("a",["a","b"],"read")),pair(row(null,["b","a"],"stop")))),
    ()=>reject(()=>checkMatchedPair(pair(row("a",["a","b"],"read")),pair(row(null,["a","b"],"stop"),"g"))),
    ()=>reject(()=>checkMatchedPair(pair(row("a",["a","b"],"read")),pair(row(null,["a","b"],"stop"),"f","train"))),
    ()=>reject(()=>checkMatchedPair(pair(row("a",["a","b"],"same")),pair(row(null,["a","b"],"same")))),
    ()=>reject(()=>checkMatchedPair(pair(row("a",["a","b"],"one")),pair(row("a",["a","b"],"two")))),
    ()=>reject(()=>checkMatchedPair(pair(row("a",["a","b"],"read")),pair(row("c",["a","b"],"other")))),
  ];for(const f of cases)f();return cases.length;
}

export { audit, checkMatchedPair, tests };
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, trainPath, metadataPath] = process.argv.slice(2);
  if (mode === "--test") console.log(JSON.stringify({passed:tests()}));
  else if (mode === "--audit" && trainPath && metadataPath) {
    const train=readFileSync(trainPath),metadata=readFileSync(metadataPath),sha=b=>createHash("sha256").update(b).digest("hex");
    if(sha(train)!=="90d8d3eda84c1befd467013bf8e39cba8e0176960260fc9ec8b6105498a05e54"||sha(metadata)!=="0fe3d00b3e0d80f886c4a49a12dfdb9979ada070539cf66adaca975ccd6bb9b9")throw Error("frozen source hash mismatch");
    console.log(JSON.stringify(audit(train.toString("utf8").trimEnd().split("\n").map(JSON.parse),JSON.parse(metadata.toString("utf8")).train),null,2));
  }else throw Error("usage: --test or --audit TRAIN_JSONL METADATA_JSON");
}
