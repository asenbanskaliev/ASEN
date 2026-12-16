import assert from "node:assert/strict";
import test from "node:test";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {createPiMemoryBinding,projectMemoryContext,registerPiMemoryTools} from "../src/memory/pi-integration.js";

test("el contexto automático comprueba el recuerdo completo y no muestra otros ámbitos",async()=>{
 const store=new SqliteMemoryStore(":memory:");
 try{
  const owner=createPiMemoryBinding(store,"proyecto","a"),prior=createPiMemoryBinding(store,"proyecto","anterior");
  store.endSession(prior.projectId,prior.memorySessionId,'Resumen alondra anterior. {"password":"ficticio-resumen-731"}');
  const common={projectId:owner.projectId,sessionId:owner.memorySessionId,kind:"decision",title:"Regla normal",scope:"project",createdAt:"2026-01-03T00:00:00.000Z"} as const;
  store.importProject({version:1,projectId:owner.projectId,relations:[],summaries:[],observations:[
   {...common,id:"limpia",pinned:true,content:"Alondra: regla limpia y verificable [VIGENTE-731]."},
   {...common,id:"privada",scope:"personal",pinned:true,content:"Alondra dato exclusivo [PRIVADA-731]."},
   {...common,id:"global",scope:"global",content:"Alondra fuera del ámbito [GLOBAL-731]."},
   {...common,id:"reservada",pinned:true,content:'[OMITIR-ENTERA-731] alondra '+ "referencia común ".repeat(70)+' {"password":"ficticio-nota-731"}'},
  ]});
  const before=store.exportProject(owner.projectId);
  for(const first of [true,false]){
   const out=projectMemoryContext(owner,"alondra",first);
   assert.match(out,/VIGENTE-731/u);
   assert.doesNotMatch(out,/PRIVADA-731|GLOBAL-731|OMITIR-ENTERA-731|ficticio-(?:resumen|nota)-731/u);
   assert.ok(Buffer.byteLength(out)<=4096);
  }
  const tools=new Map<string,(...args:any[])=>Promise<any>>();
  registerPiMemoryTools({registerTool(tool){tools.set(tool.name,tool.execute as (...args:any[])=>Promise<any>);}},async()=>owner);
  const search=await tools.get("asen_memory_search")!("req",{query:"alondra"},undefined,undefined,{});
  assert.deepEqual(new Set(search.details.matches.map((item:{id:string})=>item.id)),new Set(["limpia","reservada"]));
  assert.doesNotMatch(JSON.stringify(search.details),/PRIVADA-731|GLOBAL-731|ficticio-/u);
  assert.deepEqual(store.exportProject(owner.projectId),before);
 }finally{store.close();}
});
