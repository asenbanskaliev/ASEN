/** Banco SQLite: node --import tsx scripts/bench-memory-review-queue.mts */
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {performance} from "node:perf_hooks";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import type {MemoryItem} from "../src/memory/types.js";
import {readMemoryReviewCandidates} from "../src/memory/review-queue.js";

const dir=mkdtempSync(join(tmpdir(),"asen-review-bench-"));
const now=new Date("2026-07-01T10:00:00.000Z"),day=86_400_000;
try{
 for(const n of [1000,10000]){
  const path=join(dir,`mem-${n}.db`),store=new SqliteMemoryStore(path),ro=new DatabaseSync(path,{readOnly:true});
  try{
   for(const projectId of ["proyecto","ajeno"]){
    const sessionId=projectId+"-sesión";store.registerSession(projectId,sessionId);
    store.importProject({version:1,projectId,relations:[],summaries:[],observations:Array.from({length:n},(_,i):MemoryItem=>({
     id:`${projectId}-${i}`,projectId,sessionId,scope:i%10?"project":"personal",kind:i%2?"decision":"observation",
     title:`Regla sintética ${i}`,content:"Texto de prueba ajeno a la consulta. ".repeat(35),
     createdAt:new Date(now.getTime()-(i%271)*day-(i%193)*1000).toISOString(),
    }))});
   }
   const timing:{base:number[];bounded:number[]}={base:[],bounded:[]};
   let bytes=[0,0];
   for(let i=0;i<32;i++){
    const runBase=()=>{
     const start=performance.now(),exported=store.exportProject("proyecto");
     const ids=exported.observations.filter(x=>x.scope==="project").map(x=>({id:x.id,due:Date.parse(x.createdAt)+(x.kind==="decision"?180:90)*day}))
      .filter(x=>x.due<=now.getTime()).sort((a,b)=>a.due-b.due||(a.id<b.id?-1:a.id>b.id?1:0)).slice(0,10).map(x=>x.id);
     return {ids,elapsed:performance.now()-start,transported:i===0?Buffer.byteLength(JSON.stringify(exported)):0};
    };
    const runBounded=()=>{
     const start=performance.now(),candidates=readMemoryReviewCandidates(ro,"proyecto",{now});
     return {ids:candidates.map(x=>x.id),elapsed:performance.now()-start,transported:i===0?Buffer.byteLength(JSON.stringify(candidates)):0};
    };
    let a:ReturnType<typeof runBase>,b:ReturnType<typeof runBounded>;
    if(i%2){b=runBounded();a=runBase();}else{a=runBase();b=runBounded();}
    assert.deepEqual(b.ids,a.ids);
    if(i>=2){timing.base.push(a.elapsed);timing.bounded.push(b.elapsed);}
    else if(i===0)bytes=[a.transported,b.transported];
   }
   const p95=(xs:number[])=>Number(xs.sort((a,b)=>a-b)[Math.ceil(.95*xs.length)-1]!.toFixed(3));
   console.log(JSON.stringify({nPerProject:n,iterations:30,results:10,bytes,p95Ms:{exportAndFilter:p95(timing.base),sqlProjection:p95(timing.bounded)}}));
  }finally{ro.close();store.close();}
 }
}finally{rmSync(dir,{recursive:true,force:true});}
