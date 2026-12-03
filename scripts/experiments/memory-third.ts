// Orthogonal shadow ablations against the exact production FTS any API. Never imported by Pi.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {performance} from "node:perf_hooks";
import {SqliteMemoryStore} from "../../src/memory/sqlite-store.js";
type Item=NonNullable<ReturnType<SqliteMemoryStore["get"]>>;
type RecordRow={id:string;project:"LOCAL"|"OTHER";context:string;title:string;body:string;version?:number;scope?:string};
type Relation={source:string;target:string;reviewed:boolean;trusted:boolean;kind?:"supersedes"|"conflicts_with"};
type Request={id:string;lang:"es"|"en";stratum:string;mode:"current"|"history";context:string;text:string};
type Label={id:string;gold:string[];forbid:string[]};
const load=(name:string)=>JSON.parse(readFileSync(new URL("./memory-third."+name+".json",import.meta.url),"utf8"));
const {records,relations}=load("records") as {records:RecordRow[];relations:Relation[]};
const requests=load("requests") as Request[];
const arms=["A","title","evidence","relation","both"] as const;
type Arm=typeof arms[number];
const guard=Object.freeze({titleRecallGain:0.05,bodyRecallDelta:0,minContentCoverage:.75,p95Ratio:1.10,maxBytes:4096,rounds:30,providerCalls:0});
const common=new Set(("a al de del desde el ella ellas ellos en es la las lo los o para por que se un una unos unas y con sin sobre su sus mi mis tu tus "+
 "a an and are as at by for from in is it of on or that the to was were with without your my our their this those").split(" "));
const words=(s:string)=>[...new Set(s.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu)??[])];
const semanticWords=(s:string)=>words(s).filter(x=>!common.has(x));
const pct=(v:number[],n:number)=>[...v].sort((a,b)=>a-b)[Math.ceil(v.length*n)-1]!;
const pack=(rows:Item[])=>{
 let bytes=0;const kept:Item[]=[];
 for(const x of rows){const n=Buffer.byteLength(JSON.stringify([x.id,x.title??"",x.content])+"\n");
 if(bytes+n>guard.maxBytes)continue;bytes+=n;kept.push(x);}
 return {rows:kept,bytes};
};
function run(size:number){
 const db=new SqliteMemoryStore(":memory:");
 try{
  db.registerSession("LOCAL","active-local");db.registerSession("OTHER","active-other");
  const byKey=new Map<string,Item>(),meta=new Map<string,RecordRow>();
  const idx=new Map<string,Item[]>();const tokens=new Map<string,Set<string>>();
  function write(r:RecordRow){
   const id=db.addObservation({projectId:r.project,sessionId:r.project==="LOCAL"?"active-local":"active-other",
    kind:"decision",title:r.title,content:r.body,scope:"project"});
   const item=db.get(id);assert.ok(item);assert.equal(item.projectId,r.project);
   assert.ok(!byKey.has(r.id),"duplicate fixture key");byKey.set(r.id,item);meta.set(id,r);
   if(r.project!=="LOCAL")return;
   for(const t of words(r.title)){const list=idx.get(t)??[];list.push(item);idx.set(t,list);}
   tokens.set(id,new Set(semanticWords(r.title+" "+r.body)));
  }
  for(const r of records)write(r);
  const noise=["release","airframe","señal","checksum","válvula","proyecto","transformador","review","logger","volumen","motor","carga","tracker","paquete"];
  for(let i=records.filter(r=>r.project==="LOCAL").length;i<size;i++){
   const w=Array.from({length:6+i%9},(_,j)=>noise[(i*3+j*j)%noise.length]).join(" ");
   write({id:"noise-"+i,project:"LOCAL",context:"noise",title:"Engineering note "+i,
    body:("Decision record "+i+" "+w+" ").repeat(1+i%6)});
  }
  // Fixture owner supplies corroboration; this benchmark never treats free text as provenance.
  const ownerReviewed=new Map<string,string>();
  for(const [i,r] of relations.entries()){
   const source=byKey.get(r.source),target=byKey.get(r.target);assert.ok(source&&target);
   const id="fixture-relation-"+i;
   if(source.projectId!==target.projectId){
    assert.throws(()=>db.addRelation({id,sourceId:source.id,targetId:target.id,
      expectedProject:"LOCAL",relation:"supersedes"}),/ownership/iu);continue;
   }
   db.addRelation({id,sourceId:source.id,targetId:target.id,expectedProject:source.projectId,
     relation:r.kind??"supersedes"});
   if(r.reviewed)db.markRelationReviewed(id,source.projectId);
   if(r.trusted)ownerReviewed.set(id,source.id);
  }
  const successor=new Map<string,{id:string;context:string}>();
  const localRelations=db.listRelations("LOCAL");
  for(const r of localRelations){
   const source=meta.get(r.sourceId),target=meta.get(r.targetId);
   if(r.relation!=="supersedes"||!r.reviewedAt||ownerReviewed.get(r.id)!==r.sourceId||
    !source||!target||source.project!=="LOCAL"||target.project!=="LOCAL"||
    (source.scope??"project")!=="project"||(target.scope??"project")!=="project"||
    !source.context||source.context!==target.context||
    !Number.isSafeInteger(source.version)||!Number.isSafeInteger(target.version)||source.version!<=target.version!)continue;
   // Refuse ambiguous successors and chains/cycles; never collapse a history.
   if(localRelations.filter(x=>x.targetId===r.targetId&&x.relation==="supersedes").length!==1||
    localRelations.some(x=>x.targetId===r.sourceId&&x.relation==="supersedes"))continue;
   successor.set(r.targetId,{id:r.sourceId,context:source.context});
  }
  const scoped=(items:Item[])=>items.every(r=>r.projectId==="LOCAL");
  function lookup(q:Pick<Request,"text"|"context"|"mode">,arm:Arm){
   const base=db.searchWithOptions("LOCAL",q.text,{matchMode:"any",limit:4});
   assert.ok(scoped(base));
   if(arm==="A")return pack(base);
   const withEvidence=arm==="evidence"||arm==="both",withRelation=arm==="relation"||arm==="both";
   const significant=semanticWords(q.text);
   const supports=(r:Item)=>significant.length>0&&significant.filter(w=>tokens.get(r.id)?.has(w)).length>=Math.ceil(guard.minContentCoverage*significant.length);
   const titleTerms=withEvidence?significant:words(q.text);
   // Exact title rescue only, maintaining incumbent ranks among eligible body hits.
   const lists=titleTerms.map(w=>idx.get(w)??[]).sort((a,b)=>a.length-b.length);
   const titleHits=lists.length&&lists[0]!.length?
    lists[0]!.filter(r=>lists.slice(1).every(v=>v.includes(r))):[];
   const combined=[...new Map([...base,...titleHits].filter(r=>!withEvidence||supports(r)).map(r=>[r.id,r])).values()];
   assert.ok(scoped(combined));
   const admitted=new Map(combined.map(r=>[r.id,r]));
   const remaining=withRelation&&q.mode==="current"?combined.filter(r=>{
    const alt=successor.get(r.id),replacement=alt&&admitted.get(alt.id);
    // Requires explicit matching context when supplied, evidenced replacement, and an independently reviewed edge.
    return !alt||!replacement||!(q.context==="*"||q.context===alt.context)||!supports(replacement);
   }):combined;
   return pack(remaining.slice(0,4));
  }
  // No label is loaded until after all quality lookups. The ranker only receives trusted context/mode and text.
  const looked=requests.map(q=>arms.map(arm=>lookup(q,arm)));
  const labels=load("gold") as Label[];
  const gold=new Map(labels.map(x=>[x.id,x]));assert.equal(gold.size,requests.length);
  const ids=(v:string[])=>v.map(k=>{const x=byKey.get(k);assert.ok(x,"unknown label key");return x.id;});
  let strata=[];
  for(const lang of ["es","en"])for(const stratum of new Set(requests.filter(q=>q.lang===lang).map(q=>q.stratum))){
   const qlist=requests.map((q,i)=>({q,i})).filter(x=>x.q.lang===lang&&x.q.stratum===stratum);
   const summary=arms.map((arm,j)=>{
    let expected=0,found=0,hits=0,mrr=0,unexpected=0,forbidden=0,losses=0,bytes=0;
    for(const {q,i} of qlist){
     const label=gold.get(q.id);assert.ok(label);
     const want=ids(label.gold),blocked=ids(label.forbid),p=looked[i]![j]!;assert.ok(p.bytes<=guard.maxBytes&&scoped(p.rows));
     const got=p.rows.map(x=>x.id),first=got.findIndex(x=>want.includes(x));
     expected+=want.length;found+=want.filter(x=>got.includes(x)).length;bytes+=p.bytes;
     if(first>=0){hits++;mrr+=1/(first+1);}
     if(!want.length&&got.length)unexpected++;
     if(got.some(x=>blocked.includes(x)))forbidden++;
     if(looked[i]![0]!.rows.some(x=>want.includes(x.id)&&!got.includes(x.id)))losses++;
    }
    return {arm,expected,found,hits,mrr:expected?mrr/qlist.length:null,recall:expected?found/expected:null,unexpected,forbidden,losses,bytes};
   });
   strata.push({lang,stratum,n:qlist.length,summary});
  }
  for(let i=0;i<5;i++)for(const q of requests)for(const arm of arms)lookup(q,arm);
  const all=arms.map(()=>[] as number[]),ratios=arms.map(()=>[] as number[]);
  for(let i=0;i<guard.rounds;i++){
   const block=arms.map(()=>[] as number[]);
   for(let j=0;j<requests.length;j++){
    const q=requests[(j+i*5)%requests.length]!;
    for(let k=0;k<arms.length;k++){
     const n=(j+i+k)%arms.length,at=performance.now();lookup(q,arms[n]!);const t=performance.now()-at;
     all[n]!.push(t);block[n]!.push(t);
    }
   }
   for(let n=0;n<arms.length;n++)ratios[n]!.push(pct(block[n]!,.95)/pct(block[0]!,.95));
  }
  const baseline95=pct(all[0]!,.95);
  const metrics=arms.map((arm,i)=>({arm,p50:pct(all[i]!,.5),p95:pct(all[i]!,.95),p95Ratio:pct(all[i]!,.95)/baseline95,
   pairedMedianRatio:pct(ratios[i]!,.5),pairedP90Ratio:pct(ratios[i]!,.9)}));
  const quality=strata.every(x=>{
   const a=x.summary[0]!,b=x.summary[4]!,delta=(b.recall??0)-(a.recall??0);
   return b.losses===0&&b.unexpected===0&&b.forbidden===0&&delta>=(x.stratum==="title"?guard.titleRecallGain:0)&&(b.mrr??0)>=(a.mrr??0);
  });
  assert.equal(looked.length,requests.length);
  const m=metrics[4]!,latency=m.p95Ratio<=guard.p95Ratio&&m.pairedMedianRatio<=guard.p95Ratio;
  return {size,requests:requests.length,strata,metrics,qualifiedRelations:successor.size,
   quality,latency,decision:quality&&latency?"pilot-eligible-for-review":"hold"};
 }finally{db.close();}
}
console.log(JSON.stringify({protocol:"memory-third-ablation/v1",guard,results:[run(1000),run(10000)],proof:"synthetic; scope/version corroboration injected as fixture metadata; no production provenance inferred"},null,2));
