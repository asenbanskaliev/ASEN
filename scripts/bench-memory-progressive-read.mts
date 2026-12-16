/** A/B local: node --import tsx scripts/bench-memory-progressive-read.mts */
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {MemoryLibrary} from "../src/memory/library.js";
import {readLocalMemoryPage} from "../src/memory/read-page.js";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";

for(const size of [1000,10000]){
 const db=new SqliteMemoryStore(":memory:"),projectId="proyecto-demo",sessionId="banco";
 const library=new MemoryLibrary(db,projectId);
 db.registerSession(projectId,sessionId);
 const common={projectId,sessionId,kind:"decision",scope:"project",createdAt:"2026-01-03T00:00:00.000Z"} as const;
 const cases=Array.from({length:12},(_,i)=>({query:`nicho${i}`,fact:`[HECHO-${i}]`}));
 db.importProject({version:1,projectId,relations:[],summaries:[],observations:[
  ...cases.flatMap(({query,fact},i)=>Array.from({length:5},(_,j)=>({...common,id:`${query}-${j}`,title:j?"Otro detalle":"Ficha objetivo",
   content:`${query} `+"detalle neutro 🧭 ".repeat(18+i*19)+(j?" Anexo sin hecho.":` Evidencia ${fact}.`),
  }))),
  ...Array.from({length:size},(_,i)=>({...common,id:`ruido-${i}`,title:"Ruido documental",content:`Registro no pertinente número ${i}.`})),
 ]});
 const measure=(mode:number,query:string)=>{
  if(mode===0)return db.searchPreviews(projectId,query,{matchMode:"any",limit:5,preferMatch:true}).map(x=>x.preview);
  if(mode===1){
   const rows=db.searchPreviews(projectId,query,{matchMode:"any",limit:5,preferMatch:true});
   const target=rows.find(x=>x.title==="Ficha objetivo")!;
   const prefix=rows.map(x=>x.preview);let cursor:string|undefined;
   do {
    const page=readLocalMemoryPage(library,target.id,cursor);
    assert.ok(page);
    prefix.push(page.content);cursor=page.nextCursor;
   }while(cursor);
   return prefix;
  }
  return db.searchWithOptions(projectId,query,{matchMode:"any",limit:5}).map(x=>x.content);
 };
 const totals=Array.from({length:3},()=>({hits:0,bytes:0,ms:[] as number[]}));
 for(const {query,fact} of cases)for(let turn=-3;turn<35;turn++)for(let m=0;m<3;m++){
  const mode=(m+turn+3)%3,start=performance.now(),results=measure(mode,query),elapsed=performance.now()-start;
  if(turn>=0)totals[mode]!.ms.push(elapsed);
  if(turn===0){
   const t=totals[mode]!;
   t.hits+=Number(results.join("").includes(fact));
   t.bytes+=results.reduce((n,x)=>n+Buffer.byteLength(x),0);
  }
 }
 console.log(JSON.stringify({size,scenarios:cases.length,results:totals.map(({hits,bytes,ms},i)=>({
  strategy:["actual:sólo extractos","lectura selectiva tras extractos","referencia:cinco cuerpos completos"][i],
  hits,bytes,p95Ms:Math.round(ms.sort((a,b)=>a-b)[Math.ceil(.95*ms.length)-1]!*1000)/1000,
 }))}));
 db.close();
}
