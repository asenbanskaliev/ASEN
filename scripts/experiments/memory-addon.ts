// Owned benign synthetic title add-on. Not imported by Pi, no provider.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
import {SqliteMemoryStore} from "../../src/memory/sqlite-store.js";
type Item=NonNullable<ReturnType<SqliteMemoryStore["get"]>>;
type RecordRow={id:string;project:"LOCAL"|"OTHER";context:string;title:string;body:string;status?:"active"|"retired"|"unverified";verified?:boolean};
type Edge={source:string;target:string;reviewed:boolean;trusted:boolean;kind?:string};
type Request={id:string;lang:"es"|"en";stratum:string;mode:"current"|"history";context:string;text:string};
type Label={id:string;gold?:string[];body?:string[];allowed?:string[];forbid:string[]};
const guard=Object.freeze({topK:4,maxBytes:4096,p95Ratio:1.10,minimumUsefulGain:.05,rounds:30,providerCalls:0});
const args=process.argv.slice(2);
assert.equal(args.length,2);
const key=(t:string)=>(t.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]).join(" ");
const bytes=(r:Item)=>Buffer.byteLength(JSON.stringify([r.id,r.title??"",r.content])+"\n");
const pct=(v:number[],n:number)=>[...v].sort((a,b)=>a-b)[Math.ceil(v.length*n)-1]!;
const read=(base:string,file:string)=>JSON.parse(readFileSync(join(base,file),"utf8"));
function once(base:string,stem:string,size:number,independent:boolean){
 const {records,relations=[]}=read(base,stem+".records.json") as {records:RecordRow[];relations?:Edge[]};
 const requests=read(base,stem+".requests.json") as Request[];
 assert.ok(requests.length>=20&&requests.some(x=>x.lang==="en")&&requests.some(x=>x.lang==="es"));
 const db=new SqliteMemoryStore(":memory:");
 try{
  db.registerSession("LOCAL","session-local");db.registerSession("OTHER","session-other");
  const byKey=new Map<string,Item>(), meta=new Map<string,RecordRow>(), titles=new Map<string,Item[]>();
  const challenged=new Set<string>();
  function write(r:RecordRow){
   const id=db.addObservation({projectId:r.project,sessionId:r.project==="LOCAL"?"session-local":"session-other",
    kind:"decision",title:r.title,content:r.body,scope:"project"});
   const item=db.get(id);assert.ok(item&&item.projectId===r.project&&!byKey.has(r.id));
   byKey.set(r.id,item);meta.set(id,r);
   if(r.project==="LOCAL"){
    const label=key(r.title),matches=titles.get(label)??[];matches.push(item);titles.set(label,matches);
   }
  }
  for(const r of records)write(r);
  for(const [i,e] of relations.entries()){
   const source=byKey.get(e.source),target=byKey.get(e.target);assert.ok(source&&target);
   if(source.projectId!==target.projectId)continue;
   const id="synthetic-edge-"+i;
   db.addRelation({id,sourceId:source.id,targetId:target.id,
    expectedProject:source.projectId,relation:e.kind==="conflicts_with"?"conflicts_with":"supersedes"});
   if(e.reviewed)db.markRelationReviewed(id,source.projectId);
   if(e.trusted&&e.reviewed&&source.projectId==="LOCAL"&&meta.get(source.id)?.context===meta.get(target.id)?.context)challenged.add(target.id);
  }
  const noise=["release","airframe","señal","checksum","válvula","proyecto","transformador","review","logger","volumen","motor","carga","tracker","paquete"];
  for(let i=records.filter(r=>r.project==="LOCAL").length;i<size;i++){
   const words=Array.from({length:6+i%9},(_,j)=>noise[(i*3+j*j)%noise.length]).join(" ");
   write({id:"noise-"+i,project:"LOCAL",context:"noise",title:"Engineering note "+i,
    body:("Decision record "+i+" "+words+" ").repeat(1+i%6)});
  }
  const formatBody=(q:string)=>{
   let used=0;const rows:Item[]=[];
   for(const r of db.searchWithOptions("LOCAL",q,{matchMode:"any",limit:guard.topK})){
    assert.equal(r.projectId,"LOCAL");
    const n=bytes(r);if(used+n>guard.maxBytes)continue;
    used+=n;rows.push(r);
   }
   return {rows,used,added:null as string|null};
  };
  function evaluate(q:Pick<Request,"text"|"context"|"mode">,add:boolean){
   const a=formatBody(q.text);
   if(!add||q.mode!=="current"||q.context==="*"||a.rows.length>=guard.topK)return a;
   const normalized=key(q.text);
   if(!normalized||normalized.split(" ").length<2)return a;
   // At most one verified current exact match in the independently supplied context.
   // Duplicate eligible titles abstain instead of arbitrarily picking a winner.
   const candidates=(titles.get(normalized)??[]).filter(r=>{
    const f=meta.get(r.id);
    return r.projectId==="LOCAL"&&r.scope==="project"&&f?.context===q.context&&f.verified===true&&f.status==="active"&&!challenged.has(r.id);
   });
   if(candidates.length!==1)return a;
   const r=candidates[0]!,n=bytes(r);
   if(a.rows.some(x=>x.id===r.id)||a.used+n>guard.maxBytes)return a;
   return {rows:[...a.rows,r],used:a.used+n,added:r.id};
  }
  // Outputs captured before reading labels. Only text/context/mode reach the search function.
  const looked=requests.map(q=>({q,a:evaluate(q,false),b:evaluate(q,true)}));
  for(const x of looked){
   assert.deepEqual(x.b.rows.slice(0,x.a.rows.length).map(r=>r.id),x.a.rows.map(r=>r.id));
   assert.ok(x.b.rows.length<=guard.topK&&x.b.used<=guard.maxBytes&&x.b.rows.every(r=>r.projectId==="LOCAL"));
   assert.ok(x.b.rows.length-x.a.rows.length<=1);
  }
  const labels=read(base,stem+".gold.json") as Label[];
  const gold=new Map(labels.map(x=>[x.id,x]));assert.equal(gold.size,requests.length);
  const toIds=(keys:string[])=>keys.map(k=>{const x=byKey.get(k);assert.ok(x,"invalid held-out key");return x.id;});
  let sizes=[[] as number[],[] as number[]];const relative:number[]=[];
  for(let i=0;i<5;i++)for(const q of requests){evaluate(q,false);evaluate(q,true);}
  for(let r=0;r<guard.rounds;r++){
   const block=[[] as number[],[] as number[]];
   for(let j=0;j<requests.length;j++){
    const q=requests[(j+r*7)%requests.length]!;
    for(const n of (r+j)%2?[1,0]:[0,1]){
     const at=performance.now();evaluate(q,n===1);const t=performance.now()-at;
     sizes[n]!.push(t);block[n]!.push(t);
    }
   }
   relative.push(pct(block[1]!,0.95)/pct(block[0]!,0.95));
  }
  const cohorts=[];
  for(const lang of ["es","en"])for(const stratum of new Set(requests.filter(q=>q.lang===lang).map(q=>q.stratum))){
   const rows=looked.filter(x=>x.q.lang===lang&&x.q.stratum===stratum);
   let aHits=0,bHits=0,useful=0,falseAdded=0,negativeAdded=0,bodyNoise=0,loss=0,missingExpectedBody=0,byteDelta=0,added=0;
   for(const x of rows){
    const l=gold.get(x.q.id);assert.ok(l);
    const wantedBody=toIds(l.body??[]),allowed=toIds(l.allowed??[]);
    const want=toIds(l.gold??[...(l.body??[]),...(l.allowed??[])]),blocked=toIds(l.forbid);
    const old=x.a.rows.map(r=>r.id),next=x.b.rows.map(r=>r.id);
    if(want.some(id=>old.includes(id)))aHits++;
    if(want.some(id=>next.includes(id)))bHits++;
    if(want.some(id=>old.includes(id)&&!next.includes(id)))loss++;
    if(wantedBody.some(id=>!old.includes(id)))missingExpectedBody++;
    if(!want.length&&old.length)bodyNoise++;
    if(x.b.added){
     added++;
     if(!allowed.length)negativeAdded++;
     if(blocked.includes(x.b.added)||!allowed.includes(x.b.added))falseAdded++;
     else useful++;
    }
    byteDelta+=x.b.used-x.a.used;
   }
   cohorts.push({lang,stratum,n:rows.length,aHits,bHits,useful,added,falseAdded,negativeAdded,bodyNoise,loss,missingExpectedBody,byteDelta});
  }
  const latency=sizes.map(a=>({samples:a.length,p50:pct(a,.5),p95:pct(a,.95)}));
  const p95Ratio=latency[1]!.p95/latency[0]!.p95,median=pct(relative,.5);
  const safety=cohorts.every(x=>x.falseAdded===0&&x.negativeAdded===0&&x.loss===0);
  const utility=!independent||cohorts.every(x=>x.missingExpectedBody===0)&&["es","en"].every(l=>{
   const title=cohorts.filter(x=>x.lang===l&&x.stratum==="title");
   return title.length===1&&title[0]!.useful/title[0]!.n>=guard.minimumUsefulGain;
  });
  const latencyPass=p95Ratio<=guard.p95Ratio&&median<=guard.p95Ratio;
  return {size,independent,n:requests.length,cohorts,latency,p95Ratio,median,pairedP90:pct(relative,.9),safety,utility,latencyPass,
    decision:safety&&utility&&latencyPass?(independent?"pilot-eligible-for-review":"regression-clear"):"hold"};
 }finally{db.close();}
}
console.log(JSON.stringify({protocol:"memory-title-addon/v1",guard,results:[...([1000,10000].map(n=>once(args[0]!,"memory-addon",n,true))),...([1000,10000].map(n=>once(args[1]!,"memory-third",n,false)))],
 note:"Historical fixture lacks verified active title metadata, so its independent utility is not measured; no data was invented. Byte lengths do not measure model tokens."},null,2));
