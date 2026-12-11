import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp,realpath,rm,lstat} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {createAsenExtension} from "../extensions/asen.js";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {createPiMemoryBinding,finishPiMemorySession,preparePrivateMemoryDirectory,projectMemoryContext,saveProjectMemory} from "../src/memory/pi-integration.js";

function host(){
 const events=new Map<string,Function[]>(),commands=new Map<string,any>(),tools=new Map<string,any>();
 return {events,commands,tools,pi:{on(name:string,handler:Function){events.set(name,[...(events.get(name)??[]),handler]);},registerCommand(name:string,value:any){commands.set(name,value);},registerTool(value:any){tools.set(value.name,value);},getCommands(){return[];},getAllTools(){return[];} }};
}
const invoke=(tool:any,params:unknown,context:unknown)=>tool.execute("test-call",params,new AbortController().signal,()=>{},context);

test("ASEN memory persists curated notes and a short session summary, then keeps projects isolated",async t=>{
 const root=await mkdtemp(path.join(tmpdir(),"asen-pi-memory-store-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const file=path.join(root,"memory.db"),projectA=path.join(root,"project-a"),projectB=path.join(root,"project-b");
 const store=new SqliteMemoryStore(file);const binding=createPiMemoryBinding(store,projectA,"pi-session-a");
 const saved=saveProjectMemory(binding,{kind:"decision",title:"Permission recovery rule",content:"A recovered plan requires fresh approval before any writer starts.",topic:"plan-permission-recovery"});
 assert.ok(saved.id);finishPiMemorySession(binding);store.close();
 const reopened=new SqliteMemoryStore(file);
 assert.match(reopened.formatContext(projectA,{observations:4,maxBytes:4096}),/A recovered plan requires fresh approval/);
 assert.match(reopened.formatContext(projectA,{observations:4,maxBytes:4096}),/Latest Session Summary/);
 assert.equal(reopened.searchWithOptions(projectB,"permission recovery",{matchMode:"any"}).length,0);
 reopened.close();
});

test("ASEN memory rejects likely credentials and redacts explicitly private spans",async t=>{
 const root=await mkdtemp(path.join(tmpdir(),"asen-pi-memory-private-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const store=new SqliteMemoryStore(path.join(root,"memory.db")),binding=createPiMemoryBinding(store,"project","session");
 assert.throws(()=>saveProjectMemory(binding,{kind:"observation",title:"Credential test",content:"Do not retain api_key=abcdefghijklmnopqr in project memory."}),/appears to contain a credential/);
 saveProjectMemory(binding,{kind:"observation",title:"Private span handling",content:"The delivery rule remains valid while <private>local secret material</private> is removed."});
 const rows=store.searchWithOptions("project","delivery rule",{matchMode:"any"});
 assert.equal(rows.length,1);assert.doesNotMatch(rows[0]!.content,/local secret material/);assert.match(rows[0]!.content,/\[REDACTED\]/);
 finishPiMemorySession(binding);store.close();
});

test("ASEN memory provisions a private database directory and file",async t=>{
 const root=await mkdtemp(path.join(tmpdir(),"asen-pi-memory-mode-"));t.after(()=>rm(root,{recursive:true,force:true}));const file=path.join(root,".asen","memory.db");
 await preparePrivateMemoryDirectory(file);const directory=await lstat(path.dirname(file)),database=await lstat(file);
 assert.equal(directory.isDirectory(),true);assert.equal(database.isFile(),true);
 if(process.platform!=="win32"){assert.equal(directory.mode&0o777,0o700);assert.equal(database.mode&0o777,0o600);}
});

test("Pi startup retrieves project memory and exposes bounded save/search tools",async t=>{
 const root=await mkdtemp(path.join(tmpdir(),"asen-pi-memory-runtime-"));t.after(()=>rm(root,{recursive:true,force:true}));
 const project=await realpath(root),home=path.join(root,"home"),file=path.join(home,".asen","memory.db"),state=host(),previous=process.env.ASEN_NO_SKILL_REGISTRY;
 process.env.ASEN_NO_SKILL_REGISTRY="1";t.after(()=>{if(previous===undefined)delete process.env.ASEN_NO_SKILL_REGISTRY;else process.env.ASEN_NO_SKILL_REGISTRY=previous;});
 createAsenExtension({homeDir:()=>home,enableMemoryRuntime:true,memoryStoreFile:file,enableAgentRuntime:false,enableTodoRuntime:false,enableWorkspaceRuntime:false})(state.pi);
 const context=(sessionId:string,cwd=project)=>({cwd,sessionManager:{getSessionId:()=>sessionId},hasUI:true,ui:{notify:()=>{},confirm:async()=>true}});
 await state.events.get("session_start")![0]!({},context("session-a"));
 assert.ok(state.tools.has("asen_memory_save"));assert.ok(state.tools.has("asen_memory_search"));
 await invoke(state.tools.get("asen_memory_save"),{kind:"decision",title:"Deployment checklist rule",content:"ASEN verifies the deployed candidate before accepting completion.",topic:"deployment-verification"},context("session-a"));
 const memoryCommand=state.commands.get("asen-memory")!;
 assert.match((await memoryCommand.handler("status",context("session-a")) as string[]).join("\n"),/1 recuerdos/);
 const searchRows=await memoryCommand.handler("search deployment candidate",context("session-a")) as string[];
 assert.equal(searchRows.length,1);const memoryId=searchRows[0]!.split(" | ")[0]!;
 assert.deepEqual(await memoryCommand.handler(`forget ${memoryId}`,{...context("session-a"),ui:{notify:()=>{},confirm:async()=>false}}),["No se ha borrado ningún recuerdo."]);
 assert.equal((await memoryCommand.handler("search deployment candidate",context("session-a")) as string[]).length,1);
 const sections:{[key:string]:string}={};await state.events.get("before_agent_start")![0]!({prompt:"What is the deployment verification rule?",systemPromptOptions:{sections}},context("session-a"));
 assert.match(sections.asen_project_memory!,/project-scoped and bounded/);assert.match(sections.asen_project_memory_context!,/ASEN verifies the deployed candidate/);
 await state.events.get("before_agent_start")![0]!({prompt:"deployment verification",systemPromptOptions:{sections}},context("foreign-session"));
 assert.equal(sections.asen_project_memory_context,undefined,"a reused Pi prompt object must not retain another session's memory context");
 await assert.rejects(()=>invoke(state.tools.get("asen_memory_search"),{query:"deployment"},context("foreign-session")),/unavailable for this Pi session and project/);
 await state.events.get("session_start")![0]!({},context("session-b"));
 const resumed:{[key:string]:string}={};await state.events.get("before_agent_start")![0]!({prompt:"How is the deployment candidate verified?",systemPromptOptions:{sections:resumed}},context("session-b"));
 assert.match(resumed.asen_project_memory_context!,/Latest Session Summary/);assert.match(resumed.asen_project_memory_context!,/deployed candidate/);
 const resumedSearch=await state.commands.get("asen-memory")!.handler("search deployment candidate",context("session-b")) as string[],savedId=resumedSearch[0]!.split(" | ")[0]!;
 assert.deepEqual(await state.commands.get("asen-memory")!.handler(`forget ${savedId}`,context("session-b")),["Recuerdo borrado de la memoria activa del proyecto."]);
 const note=await invoke(state.tools.get("asen_memory_save"),{kind:"decision",title:"Nota revisable",content:"La nota de laboratorio sigue vigente.",topic:"nota-revisable"},context("session-b"));
 assert.deepEqual(await memoryCommand.handler(`review mark ${note.details.id}`,{...context("session-b"),ui:{notify:()=>{},confirm:async()=>false}}),["No se registró la revisión."]);
 assert.deepEqual(await memoryCommand.handler(`review mark ${note.details.id}`,context("session-b")),["Comprobación registrada. No se modificó el contenido."]);
 const changedDuringConfirmation={...context("session-b"),ui:{notify:()=>{},confirm:async()=>{
  const competing=new SqliteMemoryStore(file);
  try{competing.updateObservation({id:note.details.id,expectedProject:project,content:"Revisión válida durante la confirmación."});}
  finally{competing.close();}
  return true;
 }}};
 const stale=await memoryCommand.handler(`forget ${note.details.id}`,changedDuringConfirmation);
 assert.deepEqual(stale,["El recuerdo cambió o ya no está disponible. No se ha borrado."]);
 assert.deepEqual(await memoryCommand.handler(`forget ${note.details.id}`,context("session-b")),["Recuerdo borrado de la memoria activa del proyecto."]);
 const afterForget=await state.commands.get("asen-memory")!.handler("search deployment candidate",context("session-b")) as string[];assert.deepEqual(afterForget,["No hay recuerdos relacionados en este proyecto."]);
 const late=await invoke(state.tools.get("asen_memory_save"),{kind:"decision",title:"Horario de guardia",content:"Parte anterior sin coincidencias. ".repeat(20)+"Granate: horario de guardia a las 08:15 [DATO-TARDIO]."},context("session-b"));
 assert.equal(late.details.saved,true);
 const cliRows=await memoryCommand.handler("search granate",context("session-b")) as string[];
 assert.match(cliRows[0]!,/\| ….*Granate: horario de guardia a las 08:15 \[DATO-TARDIO\]/u);
 const searched=await invoke(state.tools.get("asen_memory_search"),{query:"granate"},context("session-b"));
 assert.equal(searched.details.matches[0]!.matchCentered,true);
 assert.match(searched.details.matches[0]!.preview,/DATO-TARDIO/u);
 const id=searched.details.matches[0]!.id;
 const details=await memoryCommand.handler(`read ${id}`,context("session-b")) as string[];
 assert.match(details.join("\n"),/DATO-TARDIO/u);
 const opened=await invoke(state.tools.get("asen_memory_read"),{id},context("session-b"));
 assert.equal(opened.details.found,true);
 const titles=await memoryCommand.handler("history 2090-01-01",context("session-b")) as string[];
 assert.match(titles.join("\n"),/Horario de guardia/u);
 assert.doesNotMatch(titles.join("\n"),/DATO-TARDIO/u);
 assert.match(opened.details.memory.content,/DATO-TARDIO/u);
 await assert.rejects(()=>invoke(state.tools.get("asen_memory_read"),{id},context("foreign-session")),/unavailable for this Pi session and project/u);
 assert.deepEqual(await memoryCommand.handler(`forget ${searched.details.matches[0]!.id}`,context("session-b")),["Recuerdo borrado de la memoria activa del proyecto."]);
 assert.deepEqual(await memoryCommand.handler("search granate",context("session-b")),["No hay recuerdos relacionados en este proyecto."]);
 const otherProject=await mkdtemp(path.join(root,"foreign-")),foreignContext=context("session-c",await realpath(otherProject));
 await state.events.get("session_start")![0]!({},foreignContext);
 const foreign:{[key:string]:string}={};await state.events.get("before_agent_start")![0]!({prompt:"deployment verification candidate",systemPromptOptions:{sections:foreign}},foreignContext);
 assert.doesNotMatch(foreign.asen_project_memory_context??"",/ASEN verifies the deployed candidate/);
 await state.events.get("session_shutdown")![0]!({},foreignContext);
 const reopened=new SqliteMemoryStore(file);assert.equal(reopened.searchWithOptions(project,"deployment candidate",{matchMode:"any"}).length,0);assert.doesNotMatch(reopened.formatContext(project,{observations:4,maxBytes:4096}),/Latest Session Summary/);reopened.close();
});

test("CTX-3: elimina una repetición exacta de memoria breve y mide los bytes sin perder información",async t=>{
 const root=await mkdtemp(path.join(tmpdir(),"asen-ctx3-memory-"));
 const store=new SqliteMemoryStore(path.join(root,"memory.db"));
 t.after(async()=>{store.close();await rm(root,{recursive:true,force:true});});
 const project=path.join(root,"proyecto"),old=createPiMemoryBinding(store,project,"anterior");
 const content="Protocolo alondra: conservar la autorización exacta y el contexto del proyecto.";
 const title="Protocolo alondra";
 const saved=saveProjectMemory(old,{kind:"decision",title,content,topic:"alondra"});
 store.setPinned(saved.id,true);
 finishPiMemorySession(old);
 const binding=createPiMemoryBinding(store,project,"actual");
 const base=store.formatContext(project,{pinned:3,pinnedFirst:true,observations:3,maxBytes:2048});
 const repeated="- [decision] **"+title+"**: "+content;
 assert.ok(base.split("\n").includes(repeated));
 assert.equal(store.searchWithOptions(project,"alondra",{matchMode:"any",limit:4}).length,1);
 const baseline=base+"\n\n### Relevant project memories\n"+repeated;
 const actual=projectMemoryContext(binding,"alondra",true);
 assert.equal(actual,base);
 assert.equal(Buffer.byteLength(baseline)-Buffer.byteLength(actual),Buffer.byteLength("\n\n### Relevant project memories\n"+repeated));
 assert.ok(Buffer.byteLength(actual)<=4096);
 assert.equal(projectMemoryContext(binding,"alondra",false),store.formatContext(project,{pinned:3,pinnedFirst:true,observations:-1,maxBytes:2048}));
 const foreign=createPiMemoryBinding(store,path.join(root,"otro"),"otra");
 assert.equal(projectMemoryContext(foreign,"alondra",true),"");
});

test("CTX-3: conserva contenido adicional y recuerdos distintos con el mismo título",async t=>{
 const root=await mkdtemp(path.join(tmpdir(),"asen-ctx3-distinct-"));
 const store=new SqliteMemoryStore(path.join(root,"memory.db"));
 t.after(async()=>{store.close();await rm(root,{recursive:true,force:true});});
 const project=path.join(root,"proyecto"),binding=createPiMemoryBinding(store,project,"actual");
 const title="Protocolo codorniz";
 const short=saveProjectMemory(binding,{kind:"decision",title,content:"Codorniz: mantener la primera decisión independiente.",topic:"codorniz-uno"});
 store.setPinned(short.id,true);
 const longContent="Codorniz: "+"a".repeat(310)+" FINAL-ADICIONAL";
 const long=saveProjectMemory(binding,{kind:"observation",title,content:longContent,topic:"codorniz-dos"});
 store.setPinned(long.id,true);
 const other=saveProjectMemory(binding,{kind:"observation",title,content:"Codorniz: segunda decisión distinta que debe seguir visible.",topic:"codorniz-tres"});
 assert.equal(new Set([short.id,long.id,other.id]).size,3);
 const output=projectMemoryContext(binding,"codorniz",false);
 assert.match(output,/primera decisión independiente/);
 assert.match(output,/segunda decisión distinta/);
 assert.match(output,/FINAL-ADICIONAL/);
 assert.equal(output.split("primera decisión independiente").length-1,1);
 assert.ok(Buffer.byteLength(output)<=4096);
 // Sin consulta, la base no debe cambiar.
 assert.equal(projectMemoryContext(binding,"",false),store.formatContext(project,{pinned:3,pinnedFirst:true,observations:-1,maxBytes:2048}));
});

test("Pi conserva lo fijado cuando un resumen previo agota el presupuesto",()=>{
 const store=new SqliteMemoryStore(":memory:");
 try{
  const prior=createPiMemoryBinding(store,"proyecto","anterior");
  store.endSession(prior.projectId,prior.memorySessionId,"Resumen anterior. "+"día🛰️ ".repeat(270));
  const now=createPiMemoryBinding(store,"proyecto","actual");
  const rule=saveProjectMemory(now,{kind:"decision",title:"Regla de entrega",content:"No confirmar una entrega sin comprobar el registro [REGLA-FIJADA]."});
  store.setPinned(rule.id,true);
  saveProjectMemory(now,{kind:"observation",title:"Resultado de alondra",content:"Alondra abrió en horario de verano [COINCIDENCIA]."});
  const other=createPiMemoryBinding(store,"proyecto-ajeno","ajena");
  const foreign=saveProjectMemory(other,{kind:"decision",title:"Alondra ajena",content:"Nota alondra de otro proyecto [AJENO]."});
  store.setPinned(foreign.id,true);
  const legacy=store.formatContext(now.projectId,{pinned:3,observations:-1,maxBytes:2048});
  assert.doesNotMatch(legacy,/REGLA-FIJADA/,"control: la presentación por defecto no altera su orden anterior");
  for(const first of [true,false]){
   const context=projectMemoryContext(now,"alondra",first);
   assert.match(context,/REGLA-FIJADA/);
   assert.match(context,/COINCIDENCIA/);
   assert.doesNotMatch(context,/AJENO|\uFFFD/u);
   assert.ok(context.indexOf("### Pinned")<context.indexOf("### Latest Session Summary"));
   assert.ok(Buffer.byteLength(context)<=4096);
  }
  assert.match(projectMemoryContext(now,"",false,256),/REGLA-FIJADA/);
 }finally{store.close();}
});

test("Al finalizar, Pi no vuelve a resumir recuerdos borrados o transferidos por otra conexión",async t=>{
 const root=await mkdtemp(path.join(tmpdir(),"asen-memory-finish-"));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const file=path.join(root,"memory.db"),project="propio";
 const writer=new SqliteMemoryStore(file),other=new SqliteMemoryStore(file);
 try{
  const a=createPiMemoryBinding(writer,project,"a"),b=createPiMemoryBinding(other,project,"b");
  const save=(topic:string,marker:string,binding=a)=>saveProjectMemory(binding,{kind:"decision",title:`Regla ${topic}`,topic,content:`Texto de laboratorio ${marker}`}).id;
  const kept=save("roble","CONTENIDO-OBSOLETO");
  const changed=save("haya","CONTENIDO-AUTORIZADO");
  other.updateObservation({id:changed,expectedProject:project,content:"Texto ficticio api_key=synthetic-fixture-123456"});
  const soft=save("pino","SOFT-BORRADO");
  const hard=save("olmo","HARD-BORRADO");
  const moved=save("sauce","VERSION-ANTIGUA");
  const personal=save("aliso","CONVERTIDO-EN-PERSONAL");
  other.updateObservation({id:personal,expectedProject:project,scope:"personal"});
  // Ni la importación ni el tag del guardado sustituyen la procedencia de la apertura actual.
  other.addObservation({projectId:project,sessionId:a.memorySessionId,kind:"decision",title:"Nota de otro origen",topic:"ajena",content:"FUERA-DEL-GUARDADO-PI",toolName:"asen_memory_save"});
  other.updateObservation({id:kept,expectedProject:project,content:"Texto de laboratorio CONTENIDO-VIGENTE"});
  other.deleteObservation(soft,project);
  other.deleteObservation(hard,project,true);
  // Un productor legado puede transferir el tema: el cierre de Pi
  // sigue validando el origen en SQLite, sin confiar en memoria RAM.
  assert.equal(other.addObservation({projectId:project,sessionId:b.memorySessionId,kind:"decision",
   title:"Regla sauce",topic:"sauce",content:"Texto de laboratorio VERSION-NUEVA",scope:"project",toolName:"asen_memory_save"}),moved);
  finishPiMemorySession(a);
  const summary=other.getSessionSummary(project,a.memorySessionId);
  assert.ok(summary);
  assert.match(summary.content,/CONTENIDO-VIGENTE/u);
  assert.doesNotMatch(summary.content,/CONTENIDO-OBSOLETO|SOFT-BORRADO|HARD-BORRADO|VERSION-ANTIGUA|VERSION-NUEVA|FUERA-DEL-GUARDADO-PI|synthetic-fixture-123456|CONVERTIDO-EN-PERSONAL/u);
  assert.doesNotMatch(other.formatContext(project),/SOFT-BORRADO|HARD-BORRADO|VERSION-ANTIGUA/u);
  finishPiMemorySession(a);
  assert.deepEqual(other.getSessionSummary(project,a.memorySessionId),summary);
  assert.equal(other.exportProject(project).sessions?.find(s=>s.sessionId===a.memorySessionId)?.status,"ended");
  assert.equal(other.exportProject(project).sessions?.find(s=>s.sessionId===b.memorySessionId)?.status,"live");
 }finally{writer.close();other.close();}
});

test("Al finalizar sin notas vigentes, Pi cierra la sesión sin publicar un resumen vacío",()=>{
 const store=new SqliteMemoryStore(":memory:");
 try{
  const a=createPiMemoryBinding(store,"proyecto","a"),foreign=createPiMemoryBinding(store,"ajeno","extranjera");
  const save=(binding:typeof a)=>saveProjectMemory(binding,{kind:"decision",title:"Regla de prueba",content:"Texto sintético que no debe imprimirse."}).id;
  const removed=save(a),foreignId=save(foreign);
  store.deleteObservation(removed,a.projectId,true);
  // Incluso un ID vigente de otro proyecto no autoriza copiarlo al resumen.
  a.saved.push({id:foreignId});
  assert.throws(()=>store.endSessionFromObservations(foreign.projectId,a.memorySessionId,[foreignId]),/identity conflict/u);
  finishPiMemorySession(a);
  assert.equal(store.getSessionSummary(a.projectId,a.memorySessionId),undefined);
  assert.equal(store.exportProject(a.projectId).sessions?.[0]?.status,"ended");
  assert.doesNotThrow(()=>store.endSessionFromObservations(a.projectId,a.memorySessionId,[foreignId]));
  assert.equal(store.getSessionSummary(a.projectId,a.memorySessionId),undefined);
  assert.equal(store.exportProject(foreign.projectId).sessions?.[0]?.status,"live");
 }finally{store.close();}
});

test("Pi rechaza el duplicado de otra sesión con tema distinto sin perder procedencia",()=>{
 const store=new SqliteMemoryStore(":memory:");
 try{
  const owner=createPiMemoryBinding(store,"proyecto-prueba","pi-propietaria");
  const other=createPiMemoryBinding(store,"proyecto-prueba","pi-secundaria");
  const note={kind:"decision" as const,title:"Nota de prueba",content:"Texto sintético que comprueba la deduplicación del proyecto.",topic:"tema-uno"};
  const first=saveProjectMemory(owner,note);
  assert.equal(first.created,true);
  assert.throws(()=>saveProjectMemory(other,{...note,topic:"tema-dos"}),/nota equivalente/);
  assert.deepEqual(saveProjectMemory(other,note),{id:first.id,created:false,title:note.title});
  assert.equal(other.saved.length,0);
  const own=saveProjectMemory(other,{kind:"decision",title:"Regla independiente",topic:"tema-tres",content:"MARCA-SECUNDARIA: decisión nueva guardada por esta sesión."});
  assert.equal(own.created,true);
  assert.notEqual(own.id,first.id);
  finishPiMemorySession(other);finishPiMemorySession(owner);
  const ownerSummary=store.getSessionSummary(owner.projectId,owner.memorySessionId);
  const otherSummary=store.getSessionSummary(other.projectId,other.memorySessionId);
  assert.ok(ownerSummary);
  assert.ok(otherSummary);
  assert.match(ownerSummary.content,/Nota de prueba/u);
  assert.doesNotMatch(ownerSummary.content,/Regla independiente/u);
  assert.match(otherSummary.content,/Regla independiente/u);
  assert.doesNotMatch(otherSummary.content,/Nota de prueba/u);
  assert.equal(store.get(first.id)?.sessionId,owner.memorySessionId);
  assert.equal(store.get(own.id)?.sessionId,other.memorySessionId);
 }finally{store.close();}
});
