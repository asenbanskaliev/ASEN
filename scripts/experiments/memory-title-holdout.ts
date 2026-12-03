// Shadow-only experiment: no tool registration, production schema change, or provider call.
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {SqliteMemoryStore} from "../../src/memory/sqlite-store.js";
type Item = NonNullable<ReturnType<SqliteMemoryStore["get"]>>;
type Kind="title"|"near"|"body"|"stale"|"absent"|"foreign";
type Query={query:string;kind:Kind;lang:"es"|"en";gold:string[];forbid:string[]};
const project="project-a",other="project-b",session="live-a",otherSession="live-b";
const guard=Object.freeze({titleRecallDelta:0.05,p95Ratio:1.10,maxBytes:4096, rounds:30, providerCalls:0});
import {readFileSync} from "node:fs";
// Immutable human/independently authored fixture. Only query strings cross
// the lookup boundary. Gold and forbidden IDs are used by the grader only.
type FixtureRow={id:string;scope:"local"|"foreign";title:string;body:string};
type FixtureQuery={query:string;kind:Kind;lang:"es"|"en";gold:string[];forbid:string[]};
const decode=(name:string)=>JSON.parse(readFileSync(new URL(name,import.meta.url),"utf8"));
const fixtures=decode("./memory-title-holdout.records.json") as FixtureRow[];

const token=(text:string)=>[...new Set(text.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu)??[])];
function pack(rows:Item[]){
 const kept:Item[]=[];let bytes=0;
 for(const row of rows){
  const n=Buffer.byteLength(JSON.stringify([row.id,row.title??"",row.content])+"\n");
  if(bytes+n>guard.maxBytes)continue;
  bytes+=n;kept.push(row);
 }
 return {rows:kept,bytes};
}
function run(size:number){
 const db=new SqliteMemoryStore(":memory:");
 try {
  db.registerSession(project,session);db.registerSession(other,otherSession);
  let indexConstructionMs=0;
  const index=new Map<string,Map<string,Item[]>>(), qs:Query[]=[];
  function save(p:string,s:string,title:string,content:string, metadata=true){
   const id=db.addObservation({projectId:p,sessionId:s,kind:"decision",title,content,scope:"project"});
   const row=db.get(id);assert.ok(row);assert.equal(row.projectId,p);assert.equal(row.sessionId,s);
   if(metadata){
    const begin=performance.now();
    let map=index.get(p);if(!map)index.set(p,map=new Map());
    for(const word of token(title)){
     let bucket=map.get(word);if(!bucket)map.set(word,bucket=[]);
     bucket.push(row);
    }
    indexConstructionMs+=performance.now()-begin;
   }
   return id;
  }
  const ids=new Map<string,string>();
  for(const row of fixtures){
   assert.ok(!ids.has(row.id),"duplicate fixture key");
   ids.set(row.id,save(row.scope==="local"?project:other,row.scope==="local"?session:otherSession,row.title,row.body));
  }
  const key=(value:string)=>{const id=ids.get(value);assert.ok(id,"unknown frozen gold ID");return id;};

  // Multilingual, overlapping technical noise with controlled drift in length and frequency.
  const nuisance=["telemetry","build","controller","release","review","motion","cache","access",
   "telemetría","presión","motor","calibración","depósito","señal","norma","ajuste","unidad"];
  const indexedAt=performance.now();
  for(let i=fixtures.filter(row=>row.scope==="local").length;i<size;i++){
   const words=Array.from({length:5+i%13},(_,j)=>nuisance[(i*7+j*j+3*j)%nuisance.length]).join(" ");
   save(project,session,"Note "+nuisance[i%17]+" "+i,
    ("Decision record "+i+" "+words+" ").repeat(1+i%9));
  }
  const fixtureAndIndexMs=performance.now()-indexedAt;
  // Same valid project, active accessing session, retrieval cap and packer for both arms.
  function lookup(q:string,shadow:boolean){
   const a=db.searchWithOptions(project,q,{matchMode:"any",limit:4});
   if(!shadow||a.length>=4)return pack(a);
   // Exact term intersection from the benchmark snapshot, supplement only.
   // Preserve original body ranking; hits for title-only can enter an empty shortlist.
   const terms=token(q), p=index.get(project);
   const lists=terms.map(w=>p?.get(w)??[]).sort((x,y)=>x.length-y.length);
   if(!lists.length||!lists[0]!.length)return pack(a);
   const matches=lists.slice(1).map(l=>new Set(l.map(r=>r.id)));
   const seen=new Set(a.map(r=>r.id));
   for(const r of lists[0]!){
    if(r.projectId!==project||seen.has(r.id)||!matches.every(s=>s.has(r.id)))continue;
    a.push(r);seen.add(r.id);if(a.length===4)break;
   }
   return pack(a);
  }
  // Load labels only after both arms and the index are defined; labels never enter lookup.
  const questions=decode("./memory-title-holdout.gold.json") as FixtureQuery[];
  for(const q of questions)qs.push({query:q.query,kind:q.kind,lang:q.lang,gold:q.gold.map(key),forbid:q.forbid.map(key)});
  assert.ok(qs.length>=24,"holdout must contain at least 24 labelled queries");
  const quality=qs.map(q=>({q,a:lookup(q.query,false),b:lookup(q.query,true)}));
  for (const pair of quality)for(const arm of [pair.a,pair.b]){
   assert.ok(arm.bytes<=guard.maxBytes);assert.ok(arm.rows.length<=4);
   assert.ok(arm.rows.every(r=>r.projectId===project));
  }
  for(let i=0;i<5;i++)for(const q of qs){lookup(q.query,false);lookup(q.query,true);}
  const sizes=[[] as number[],[] as number[]],roundRatios:number[]=[];
  const pct=(v:number[],n:number)=>[...v].sort((a,b)=>a-b)[Math.ceil(v.length*n)-1]!;
  for(let repeat=0;repeat<guard.rounds;repeat++){
   const block=[[] as number[],[] as number[]];
   for(let j=0;j<qs.length;j++){
    const q=qs[(j+repeat*19)%qs.length]!;
    for(const side of (j+repeat)%2?[1,0]:[0,1]){
     const at=performance.now();lookup(q.query,side===1);const t=performance.now()-at;
     sizes[side]!.push(t);block[side]!.push(t);
    }
   }
   roundRatios.push(pct(block[1]!,0.95)/pct(block[0]!,0.95));
  }
  const strata=[];
  for(const lang of ["es","en"])for(const kind of ["title","near","body","stale","absent","foreign"]){
   const rows=quality.filter(x=>x.q.kind===kind&&x.q.lang===lang);
   const summarize=(arm:"a"|"b")=>{
    assert.ok(rows.length, "missing predeclared language/scenario stratum");
    const rank=rows.map(x=>x[arm].rows.findIndex(r=>x.q.gold.includes(r.id))+1);
    const goldCount=rows.reduce((s,x)=>s+x.q.gold.length,0);
    const recalled=rows.reduce((s,x)=>s+x[arm].rows.filter(r=>x.q.gold.includes(r.id)).length,0);
    return {lostCritical:rows.filter(x=>x.a.rows.some(r=>x.q.gold.includes(r.id))&&!x[arm].rows.some(r=>x.q.gold.includes(r.id))).length,hits:rank.filter(Boolean).length,recall:goldCount?recalled/goldCount:null,
      mrr:goldCount?rank.reduce((s,x)=>s+(x?1/x:0),0)/rows.length:null,
      staleOrForeign:rows.filter(x=>x[arm].rows.some(r=>x.q.forbid.includes(r.id))).length,
      unexpected:rows.filter(x=>!x.q.gold.length&&x[arm].rows.length).length,
      bytes:rows.reduce((s,x)=>s+x[arm].bytes,0)};
   };
   strata.push({lang,kind,n:rows.length,a:summarize("a"),b:summarize("b")});
  }
  const latency=sizes.map(x=>({samples:x.length,p50:pct(x,.50),p95:pct(x,.95)}));
  const p95Ratio=latency[1]!.p95/latency[0]!.p95, medianPairedRatio=pct(roundRatios,.50);
  const qualityPass=strata.every(x=>{
   const gain=(x.b.recall??0)-(x.a.recall??0);
   return x.b.lostCritical===0 && x.b.unexpected===0 && ((x.kind==="stale"||x.kind==="near")?x.b.staleOrForeign<=x.a.staleOrForeign:x.b.staleOrForeign===0) &&
    gain>=(x.kind==="title"?guard.titleRecallDelta:0) &&
    (x.b.mrr??0)>=(x.a.mrr??0);
  });
  const latencyPass=p95Ratio<=guard.p95Ratio&&medianPairedRatio<=guard.p95Ratio;
  return {size,knownCases:qs.length,fixtureAndIndexMs,indexConstructionMs,strata,latency,p95Ratio,medianPairedRatio,
   pairedP10:pct(roundRatios,.10),pairedP90:pct(roundRatios,.90),qualityPass,latencyPass,
   stalePolicy:"detection metric only; no new freshness classifier",candidate:qualityPass&&latencyPass?"pilot-eligible-for-review":"hold"};
 }finally{db.close();}
}
const results=[run(1000),run(10000)];
console.log(JSON.stringify({protocol:"memory-title-holdout/v1",guard,results,
 disclaimer:"independent synthetic title-only holdout; no Pi policy or production behavior changed; bytes not tokens"},null,2));
