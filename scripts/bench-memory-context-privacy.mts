/** Banco local sin modelos. node --import tsx scripts/bench-memory-context-privacy.mts */
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {createPiMemoryBinding,projectMemoryContext} from "../src/memory/pi-integration.js";
import type {MemoryItem} from "../src/memory/types.js";

for(const size of [1000,10000]){
 const db=new SqliteMemoryStore(":memory:");
 const owner=createPiMemoryBinding(db,"P","turno");
 const common={projectId:"P",sessionId:owner.memorySessionId,kind:"decision",title:"Regla local",scope:"project",createdAt:"2026-01-03T00:00:00.000Z"} as const;
 const notes:MemoryItem[]=Array.from({length:size},(_,i)=>({...common,id:`fondo-${i}`,content:`Registro local sin la consulta de prueba ${i}.`}));
 for(let i=0;i<12;i++){
  const term=`alondra${i}`;
  notes.push(
   {...common,id:`buena-${i}`,content:`${term} Regla verificada [VIGENTE-${i}].`,createdAt:"2026-01-04T00:00:00.000Z"},
   {...common,id:`privada-${i}`,scope:"personal",content:`${term} [FUERA-DEL-AMBITO-${i}].`,createdAt:"2026-01-05T00:00:00.000Z"},
   {...common,id:`riesgo-${i}`,content:`${term} [NOTA-RESERVADA-${i}] `+"material neutro ".repeat(45)+' {"password":"ficticio-731"}',createdAt:"2026-01-06T00:00:00.000Z"},
  );
 }
 db.importProject({version:1,projectId:"P",observations:notes,relations:[],summaries:[]});
 const times=[[] as number[],[] as number[]],outcomes=[{clean:0,forbidden:0},{clean:0,forbidden:0}];
 for(let i=0;i<12;i++){
  const term=`alondra${i}`;
  const baseline=()=>db.formatContext("P",{pinned:3,pinnedFirst:true,observations:3,maxBytes:2048})+"\n"+
   db.searchWithOptions("P",term,{matchMode:"any",limit:4}).map(x=>Array.from(x.content).slice(0,500).join("")).join("\n");
  for(let turn=-3;turn<30;turn++)for(const order of turn%2?[1,0]:[0,1]){
   const start=performance.now();
   const out=order?projectMemoryContext(owner,term,true):baseline(),elapsed=performance.now()-start;
   if(turn>=0)times[order]!.push(elapsed);
   if(turn===0){
    const row=outcomes[order]!;
    if(out.includes(`[VIGENTE-${i}]`))row.clean++;
    if(/FUERA-DEL-AMBITO|NOTA-RESERVADA|ficticio-731/u.test(out))row.forbidden++;
   }
  }
 }
 assert.equal(outcomes[1]!.clean,12);assert.equal(outcomes[1]!.forbidden,0);
 const p95=(xs:number[])=>Number(xs.sort((a,b)=>a-b)[Math.ceil(.95*xs.length)-1]!.toFixed(3));
 console.log(JSON.stringify({size,scenarios:12,outcomes,p95Ms:times.map(p95)}));
 db.close();
}
