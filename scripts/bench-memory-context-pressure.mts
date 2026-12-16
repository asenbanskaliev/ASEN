/** Comparar la misma batería en dos árboles: node --import tsx scripts/bench-memory-context-pressure.mts */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {performance} from "node:perf_hooks";
import {createPiMemoryBinding,projectMemoryContext,saveProjectMemory} from "../src/memory/pi-integration.js";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";

const store=new SqliteMemoryStore(":memory:");
const rows=[];
try{
 for(const unicode of [false,true]){
  for(const size of [0,30,120,240,480]){
   const project=`proyecto-${unicode}-${size}`;
   const old=createPiMemoryBinding(store,project,"anterior");
   const summary=size?((unicode?"día🛰️🧭 ":"detalle repetido ").repeat(size)+" [RESUMEN]"):undefined;
   store.endSession(project,old.memorySessionId,summary);
   const binding=createPiMemoryBinding(store,project,"actual");
   const foreign=createPiMemoryBinding(store,project+"-ajeno","ajena");
   for(const [owner,title,content,pinned] of [
    [binding,"Regla de entrega","No confirmar la entrega sin comprobar el registro [FIJADA]",true],
    [binding,"Horario alondra","Alondra abre al comienzo del turno [BUSCADA]",false],
    [foreign,"Horario alondra","Alondra figura en otro proyecto [AJENA]",true],
   ] as const){
    const {id}=saveProjectMemory(owner,{kind:"decision",title,content});
    if(pinned)store.setPinned(id,true);
   }
   for(const first of [true,false]){
    // 4096 es la ventana de inyección que usa la extensión de Pi.
    const timings:number[]=[];
    const expected=projectMemoryContext(binding,"alondra",first);
    for(let i=0;i<60;i++){
     const start=performance.now();
     const result=projectMemoryContext(binding,"alondra",first);
     const elapsed=performance.now()-start;
     assert.equal(result,expected);
     if(i>=10)timings.push(elapsed);
    }
    const bytes=Buffer.byteLength(expected);
    assert.ok(bytes<=4096);
    assert.doesNotMatch(expected,/\[AJENA\]/u);
    rows.push({unicode,size,first,bytes,pinned:expected.includes("[FIJADA]"),query:expected.includes("[BUSCADA]"),
     summaryEnd:expected.includes("[RESUMEN]"),utf8:!expected.includes("\uFFFD"),
     outputHash:createHash("sha256").update(expected).digest("hex"),
     medianMs:timings.sort((a,b)=>a-b)[24]});
   }
  }
 }
}finally{store.close();}
console.log(JSON.stringify({node:process.version,platform:process.platform,iterationsPerCase:50,rows,
 totals:{cases:rows.length,pinned:rows.filter(r=>r.pinned).length,query:rows.filter(r=>r.query).length,
 summaryEnd:rows.filter(r=>r.summaryEnd).length,utf8:rows.filter(r=>r.utf8).length,bytes:rows.reduce((n,r)=>n+r.bytes,0)}},null,2));
