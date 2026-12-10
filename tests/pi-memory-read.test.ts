import assert from "node:assert/strict";
import test from "node:test";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {createPiMemoryBinding,registerPiMemoryTools} from "../src/memory/pi-integration.js";

test("Pi lee un recuerdo por ID en páginas, sin escrituras ni recuperar datos ajenos o borrados",async()=>{
 const store=new SqliteMemoryStore(":memory:");
 try{
  const a=createPiMemoryBinding(store,"proyecto","a"),b=createPiMemoryBinding(store,"ajeno","b");
  const add=(binding:typeof a,id:string,content:string,scope="project")=>{
   store.importProject({version:1,projectId:binding.projectId,relations:[],summaries:[],observations:[{
    id,projectId:binding.projectId,sessionId:binding.memorySessionId,kind:"decision",title:"Regla local",scope,content,createdAt:"2026-01-08T00:00:00.000Z",
   }]});
  };
  const full="Introducción 😀. ".repeat(280)+" [DETALLE-FINAL]";
  add(a,"propio",full);add(b,"ajeno","Un dato de otro proyecto");
  add(a,"personal","Una nota personal que no se muestra","personal");
  add(a,"sensible","Regla confidencial api_key=synthetic-fixture-123456");
  const installed=new Map<string,(...args:any[])=>Promise<any>>();
  registerPiMemoryTools({registerTool(tool){installed.set(tool.name,tool.execute as (...args:any[])=>Promise<any>);}},async()=>a);
  const read=(parameters:unknown,signal=undefined as AbortSignal|undefined)=>installed.get("asen_memory_read")!("request",parameters,signal,undefined,{});
  store.addRelation({id:"conflicto",sourceId:"propio",targetId:"sensible",relation:"conflicts_with",expectedProject:"proyecto"});
  store.markRelationReviewed("conflicto","proyecto");
  const snapshot=JSON.stringify(store.exportProject("proyecto"));
  const head=await read({id:"propio"});
  assert.ok(head.details.memory.nextCursor);
  assert.deepEqual(head.details.memory.relations?.map((row:{otherId:string;reviewed:boolean})=>[row.otherId,row.reviewed]),[["sensible",true]]);
  assert.doesNotMatch(JSON.stringify(head.details.memory.relations),/synthetic-fixture/u);
  assert.ok(Buffer.byteLength(head.details.memory.content)<=2048);
  assert.doesNotMatch(head.details.memory.content,/\uFFFD/u);
  let aggregate=head.details.memory.content,cursor=head.details.memory.nextCursor;
  while(cursor){
   const {details:{memory}}=await read({id:"propio",cursor});
   aggregate+=memory.content;cursor=memory.nextCursor;
  }
  assert.equal(aggregate,full);
  assert.equal(JSON.stringify(store.exportProject("proyecto")),snapshot);
  for(const id of ["ajeno","personal","sensible","no-existe"]){
   assert.deepEqual((await read({id})).details,{found:false});
  }
  await assert.rejects(read({id:"propio",project:"ajeno"}),/Invalid ASEN memory request/u);
  await assert.rejects(read({id:"propio",cursor:"2048"}),/cursor/u);
  await assert.rejects(read({id:"propio"},AbortSignal.abort()),/cancelled/u);
  store.updateObservation({id:"propio",expectedProject:"proyecto",content:"Revisión diferente de la nota."});
  await assert.rejects(read({id:"propio",cursor:head.details.memory.nextCursor}),/cursor/u);
  store.deleteObservation("propio","proyecto",true);
  assert.deepEqual((await read({id:"propio"})).details,{found:false});
 }finally{store.close();}
});
