/** Banco local: node --import tsx scripts/bench-memory-read-index.mts. Sin modelos. */
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {performance} from "node:perf_hooks";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {readActiveMemoryRelations,readOlderMemoryPage} from "../src/memory/read-index.js";

const dir=mkdtempSync(join(tmpdir(),"asen-medicion-indice-"));
const cutoff="2026-01-01T00:00:00.000Z";
const p95=(xs:number[])=>xs.sort((a,b)=>a-b)[Math.ceil(xs.length*.95)-1]!.toFixed(3);
try{
 for(const count of [500,5000]){
  const file=join(dir,`mem-${count}.db`),store=new SqliteMemoryStore(file);
  store.registerSession("A","sa");store.registerSession("B","sb");
  for(const [projectId,sessionId] of [["A","sa"],["B","sb"]] as const){
   store.importProject({version:1,projectId,relations:[],summaries:[],observations:Array.from({length:count},(_,i)=>({
    id:projectId+i,sessionId,projectId,createdAt:new Date(Date.UTC(2025,0,1,0,0,i)).toISOString(),
    kind:"decision",title:`Nota ${i}`,content:`Ejemplo ${i}: `+"texto de un proyecto ficticio. ".repeat(110),
   }))});
  }
  for(let i=1;i<=200;i++)store.addRelation({id:"r"+i,expectedProject:"A",sourceId:"A0",targetId:"A"+i,relation:"conflicts_with"});
  const db=new DatabaseSync(file);
  try{
   const candidate=readOlderMemoryPage(db,"A",cutoff);
   const exported=store.exportProject("A");
   const sorted=[...exported.observations].reverse();assert.deepEqual(candidate.entries.map(e=>e.id),sorted.slice(0,10).map(e=>e.id));
   const one=readActiveMemoryRelations(db,"A","A0");
   assert.deepEqual(one.map(v=>v.otherId),store.listRelations("A","A0").reverse().slice(0,8).map(r=>r.targetId));
   const alternative=db.prepare(`SELECT id,created_at,CASE WHEN length(title)<=120 THEN title ELSE NULL END AS title,kind,pinned
    FROM memory WHERE project_id=? AND scope='project' AND deleted_at IS NULL
    AND kind IN ('decision','observation','summary') AND created_at<?
    ORDER BY created_at DESC,id DESC LIMIT ?`);
   assert.deepEqual(alternative.all("A",cutoff,11).slice(0,10).map(x=>x.id),candidate.entries.map(e=>e.id));
   const samples:number[][]=[[],[],[],[],[]];
   const funcs=[
    ()=>store.exportProject("A").observations.filter(r=>r.createdAt<cutoff).reverse().slice(0,10).map(r=>r.id),
    ()=>readOlderMemoryPage(db,"A",cutoff),
    ()=>store.listRelations("A","A0").reverse().flatMap(r=>store.get(r.targetId)?.id??[]).slice(0,8),
    ()=>readActiveMemoryRelations(db,"A","A0"),
    ()=>alternative.all("A",cutoff,11),
   ];
   for(let i=0;i<34;i++)for(let j=0;j<5;j++){
    const k=(i+j)%5,then=performance.now();
    funcs[k]!();if(i>=4)samples[k]!.push(performance.now()-then);
   }
   const indexBuild=performance.now();
   db.exec("CREATE INDEX bench_memory_history ON memory(project_id,created_at DESC,id DESC) WHERE scope='project' AND deleted_at IS NULL AND kind IN ('decision','observation','summary')");
   const indexBuildMs=performance.now()-indexBuild;
   const indexed=[];
   for(let i=0;i<34;i++){const then=performance.now();readOlderMemoryPage(db,"A",cutoff);if(i>=4)indexed.push(performance.now()-then);}
   console.log(JSON.stringify({perProject:count,historyPayloadBytes:[Buffer.byteLength(JSON.stringify(exported)),Buffer.byteLength(JSON.stringify(candidate))],relationEdges:200,p95Ms:{historyExport:p95(samples[0]!),historyBounded:p95(samples[1]!),relationMaterialized:p95(samples[2]!),relationBounded:p95(samples[3]!),historyDirectProjection:p95(samples[4]!),historyWithOptionalIndex:p95(indexed)},optionalIndexBuildMs:indexBuildMs.toFixed(3)}));
  }finally{db.close();store.close();}
 }
}finally{rmSync(dir,{recursive:true,force:true});}
