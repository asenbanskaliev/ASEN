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
const guard=Object.freeze({topK:4,maxBytes:4096,p95Ratio:1.10,minSpanishAdditional:1,rounds:30,providerCalls:0});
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
  function titleCandidate(q:Pick<Request,"text"|"context"|"mode">,prefix:boolean){
   const initial=key(q.text);let normalized=initial;
   if(q.mode!=="current"||q.context==="*")return {code:"MODE_OR_CONTEXT_UNBOUND",r:null};
   if(prefix&&!(titles.get(initial)?.length)) {
    // Only positive, anchored, unambiguous Spanish lookup preambles. No
    // keyword stemming, aliases, translation, English or production changes.
    normalized=initial.replace(/^(?:busca|muéstrame|encuentra) (?:el |la |los |las )?/u,"");
   }
   if(!normalized||normalized.split(" ").length<2)return {code:"NO_EXACT_TITLE",r:null};
   const match=titles.get(normalized)??[];
   if(!match.length)return {code:"NO_EXACT_TITLE",r:null};
   const scoped=match.filter(r=>r.projectId==="LOCAL"&&r.scope==="project"&&meta.get(r.id)?.context===q.context);
   if(!scoped.length)return {code:"SCOPE_OR_CONTEXT",r:null};
   const eligible=scoped.filter(r=>{
    const f=meta.get(r.id);
    return f?.verified===true&&f.status==="active"&&!challenged.has(r.id);
   });
   if(!eligible.length)return {code:"UNVERIFIED_OR_RETIRED",r:null};
   if(eligible.length!==1)return {code:"AMBIGUOUS",r:null};
   return {code:"TITLE_MATCH",r:eligible[0]!};
  }
  function evaluate(q:Pick<Request,"text"|"context"|"mode">,variant:0|1|2,diagnose=false){
   const a=formatBody(q.text);
   if(variant===0)return {...a,reason:"BASELINE",eligibleOutsideBudget:false};
   // Keep the incumbent timed path: a full body shortlist cannot be changed.
   if(!diagnose&&a.rows.length>=guard.topK)return {...a,reason:"TOP4_FULL",eligibleOutsideBudget:false};
   const candidate=titleCandidate(q,variant===2);
   if(!candidate.r)return {...a,reason:candidate.code,eligibleOutsideBudget:false};
   const n=bytes(candidate.r);
   if(a.rows.some(x=>x.id===candidate.r!.id))return {...a,reason:"ALREADY_BODY",eligibleOutsideBudget:false};
   if(a.rows.length>=guard.topK)return {...a,reason:"TOP4_FULL",eligibleOutsideBudget:true};
   if(a.used+n>guard.maxBytes)return {...a,reason:"4096_FULL",eligibleOutsideBudget:true};
   return {rows:[...a.rows,candidate.r],used:a.used+n,added:candidate.r.id,reason:"ADDED",eligibleOutsideBudget:false};
  }
  // Old fixture is diagnosis only. Capture all arms before decoding gold.
  const looked=requests.map(q=>({q,a:evaluate(q,0),b:evaluate(q,1,true),c:evaluate(q,2,true)}));
  for(const x of looked)for(const y of [x.b,x.c]){
   assert.deepEqual(y.rows.slice(0,x.a.rows.length).map(r=>r.id),x.a.rows.map(r=>r.id));
   assert.ok(y.rows.length<=guard.topK&&y.used<=guard.maxBytes&&y.rows.every(r=>r.projectId==="LOCAL"));
   assert.ok(y.rows.length-x.a.rows.length<=1);
  }
  const labels=read(base,stem+".gold.json") as Label[];
  const gold=new Map(labels.map(x=>[x.id,x]));assert.equal(gold.size,requests.length);
  const toIds=(keys:string[])=>keys.map(k=>{const x=byKey.get(k);assert.ok(x,"invalid held-out key");return x.id;});
  const sizes=[[] as number[],[] as number[],[] as number[]],relative=[[] as number[],[] as number[]];
  for(let i=0;i<5;i++)for(const q of requests)for(const a of [0,1,2] as const)evaluate(q,a);
  for(let r=0;r<guard.rounds;r++){
   const block=[[] as number[],[] as number[],[] as number[]];
   for(let j=0;j<requests.length;j++){
    const q=requests[(j+r*7)%requests.length]!;
    for(let k=0;k<3;k++){
     const n=(j+r+k)%3 as 0|1|2,at=performance.now();evaluate(q,n);const t=performance.now()-at;
     sizes[n]!.push(t);block[n]!.push(t);
    }
   }
   for(let n=1;n<3;n++)relative[n-1]!.push(pct(block[n]!,0.95)/pct(block[0]!,0.95));
  }
  const strata=[];
  const diagnosis=[];
  for(const x of looked){
   const l=gold.get(x.q.id);assert.ok(l);
   const allowed=toIds(l.allowed??[]),want=toIds(l.body??[]);
   const blocked=toIds(l.forbid);
   const cls=(y:typeof x.b)=>({
    reason:y.reason,added:Boolean(y.added),useful:Boolean(y.added&&allowed.includes(y.added)),
    falseAdded:Boolean(y.added&&(!allowed.includes(y.added)||blocked.includes(y.added))),
    candidateNeedsSpareCapacity:y.eligibleOutsideBudget,bytes:y.used,
   });
   diagnosis.push({id:x.q.id,lang:x.q.lang,stratum:x.q.stratum,oldBodyCount:x.a.rows.length,oldBodyBytes:x.a.used,
    titleAlreadyInBody:x.a.rows.some(z=>allowed.includes(z.id)),
    expectedBodyMissing:want.some(id=>!x.a.rows.some(z=>z.id===id)),b:cls(x.b),c:cls(x.c)});
  }
  const latency=sizes.map(a=>({samples:a.length,p50:pct(a,.5),p95:pct(a,.95)}));
  const p95Ratio=latency[2]!.p95/latency[0]!.p95,median=pct(relative[1]!,0.50);
  const addedSpanish=diagnosis.filter(x=>x.lang==="es"&&x.c.useful&&!x.b.useful).length;
  const lostSpanish=diagnosis.filter(x=>x.lang==="es"&&x.b.useful&&!x.c.useful).length;
  const englishChanged=diagnosis.filter(x=>x.lang==="en"&&(x.b.useful!==x.c.useful||x.b.reason!==x.c.reason)).length;
  const safety=diagnosis.every(x=>!x.b.falseAdded&&!x.c.falseAdded&&!x.expectedBodyMissing);
  const utility=independent&&addedSpanish>=guard.minSpanishAdditional&&lostSpanish===0&&englishChanged===0;
  const speed=p95Ratio<=guard.p95Ratio&&median<=guard.p95Ratio;
  return {size,independent,n:requests.length,diagnosis,latency,p95Ratio,median,pairedP90:pct(relative[1]!,0.9),
    addedSpanish,lostSpanish,englishChanged,safety,utility,speed,decision:independent?(safety&&utility&&speed?"candidate-for-review":"hold"):"diagnostic-only"};
 }finally{db.close();}
}
console.log(JSON.stringify({protocol:"memory-title-es-diagnostic/v1",guard,results:[...([1000,10000].map(n=>once(args[0]!,"memory-es",n,true))),...([1000,10000].map(n=>once(args[1]!,"memory-addon",n,false)))],
 note:"Old #181 is diagnosis only. Capacity witnesses do not output any extra title. Byte lengths do not measure model tokens."}));
