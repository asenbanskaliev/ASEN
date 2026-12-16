import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {performance} from "node:perf_hooks";
import {buildEvidenceIndex,loadEvidenceCorpus,retrieveEvidence} from "./evidence-search.mjs";
const start=performance.now();
const corpus=loadEvidenceCorpus(process.cwd(),process.argv[2]);
const index=buildEvidenceIndex(corpus.files,{partial:corpus.skipped>0}),prepareMs=performance.now()-start;
const fixture=JSON.parse(readFileSync(new URL("../tests/fixtures/evidence-search-cases.json",import.meta.url),"utf8"));
const paths={a:"src/runtime/agents",l:"src/runtime/lifecycle",s:"src/skills",e:"src/evidence",r:"src/review"};
function belongs(result,[p,anchor]){
 return result.some(row=>row.path===paths[p[0]]+p.slice(1)&&row.text.includes(anchor));
}
const summaries={};
for(const [kind,cases] of Object.entries(fixture)){
 let literalFull=0,expandedFull=0,totalPositive=0,gained=0,priorAnchors=0,expandedAnchors=0;
 let expansionsInNegative=0,addedBytes=0,literalBytes=0;
 const families={};
 for(const [id,type,query,oracles] of cases){
  const before=retrieveEvidence(index,query),after=retrieveEvidence(index,query,{aliases:true});
  assert.deepEqual(after.literal,before.literal,"Se desplazó evidencia literal: "+id);
  if(!oracles.length||type==="ambigua")expansionsInNegative+=after.suggestions.length>0?1:0;
  addedBytes+=after.resultBytes-before.resultBytes;literalBytes+=before.resultBytes;
  if(oracles.length){
   totalPositive++;
   const prior=oracles.filter(anchor=>belongs(before.literal,anchor)).length,next=oracles.filter(anchor=>belongs([...after.literal,...after.suggestions],anchor)).length;
   const byType=families[type]??{total:0,before:0,after:0};byType.total++;
   priorAnchors+=prior;expandedAnchors+=next;
   if(prior===oracles.length){literalFull++;byType.before++;}
   if(next===oracles.length){expandedFull++;byType.after++;if(prior<next)gained++;}
   families[type]=byType;
  }
 }
 summaries[kind]={inputs:cases.length,sha256:createHash("sha256").update(JSON.stringify(cases)).digest("hex"),
  literalFull,expandedFull,totalPositive,gained,priorAnchors,expandedAnchors,expansionsInNegative,literalBytes,addedBytes,families};
}
const p95=times=>+times.sort((a,b)=>a-b)[Math.ceil(.95*times.length)-1].toFixed(3);
const time=[[],[]],all=Object.values(fixture).flat();
for(let round=0;round<45;round++){
 for(const mode of [round%2,(round+1)%2]){
  for(const [,,query] of all){
   const t=performance.now();retrieveEvidence(index,query,{aliases:mode===1});
   if(round>=5)time[mode].push(performance.now()-t);
  }
 }
}
console.log(JSON.stringify({sha:corpus.sha,files:corpus.files.length,blocks:index.blocks.length,prepareMs:+prepareMs.toFixed(2),
 p95LiteralMs:p95(time[0]),p95AliasesMs:p95(time[1]),samplesPerMode:time[0].length,...summaries},null,2));
