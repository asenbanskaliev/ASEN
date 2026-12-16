/** Comparación SQLite local: node --import tsx scripts/bench-memory-curation.mts */
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {createPiMemoryBinding,registerPiMemoryTools} from "../src/memory/pi-integration.js";

for(const size of [1000,10000]){
 const db=new SqliteMemoryStore(":memory:");
 const owner=createPiMemoryBinding(db,"proyecto","banco");
 const {projectId,memorySessionId:sessionId}=owner;
 const tools=new Map<string,(...args:any[])=>Promise<any>>();
 registerPiMemoryTools({registerTool(tool){tools.set(tool.name,tool.execute as (...args:any[])=>Promise<any>);}},async()=>owner);
 const call=(name:string,params:unknown)=>tools.get("asen_memory_"+name)!("bench",params,undefined,undefined,{});
 db.importProject({version:1,projectId,relations:[],summaries:[],observations:Array.from({length:size},(_,i)=>({
  id:"ruido-"+i,projectId,sessionId,kind:"observation",title:"Nota de fondo "+i,scope:"project",content:"Texto sintético ajeno a las decisiones de prueba.",createdAt:"2026-01-08T00:00:00.000Z",
 }))});
 const input={kind:"decision",title:"Horario de guardia",sections:{what:"Entrada a las 08:15.",purpose:"Evitar arrastrar horarios provisionales.",where:"Calendario de guardias.",verification:"Ensayo del cambio de turno."}} as const;
 let baselineOverwrites=0,prevented=0,preserved=0,noops=0;
 const timings={legacy:[] as number[],guarded:[] as number[]};
 for(let i=0;i<32;i++){
  const topic="guardia-"+i;
  const legacy={projectId,sessionId,kind:"decision" as const,title:input.title,topic:"antiguo-"+topic,scope:"project",toolName:"asen_memory_save"};
  const old=db.addObservation({...legacy,content:"Entrada a las 08:15. Evitar arrastrar horarios provisionales. Calendario de guardias. Ensayo del cambio de turno."});
  const added=await call("save",{...input,topic: "nuevo-"+topic}),id=added.details.id;
  const startLegacy=performance.now();
  db.addObservation({...legacy,content:"Entrada a las 09:00."});
  if(i>=2)timings.legacy.push(performance.now()-startLegacy);
  if(!db.get(old)?.content.includes("Calendario de guardias."))baselineOverwrites++;
  try{await call("save",{...input,topic:"nuevo-"+topic,sections:{...input.sections,what:"Entrada a las 09:00."}});}catch(error){assert.match(String(error),/El tema ya existe/u);prevented++;}
  const unchanged=await call("save",{...input,topic:"nuevo-"+topic});if(!unchanged.details.created)noops++;
  const start=performance.now();
  const read=await call("read",{id});
  await call("save",{id,revision:read.details.revision,sections:{what:"Entrada a las 09:00."}});
  if(i>=2)timings.guarded.push(performance.now()-start);
  const updated=db.get(id)!.content;
  if(updated.includes("09:00.")&&updated.includes("horarios provisionales.")&&updated.includes("Calendario de guardias.")&&updated.includes("cambio de turno."))preserved++;
 }
 const p95=(xs:number[])=>Number(xs.sort((a,b)=>a-b)[Math.ceil(.95*xs.length)-1]!.toFixed(3));
 console.log(JSON.stringify({size,scenarios:32,baselineOverwrites,prevented,preserved,noops,p95Ms:{legacy:p95(timings.legacy),readThenRevise:p95(timings.guarded)}}));
 db.close();
}
