import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,realpath,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createAsenExtension} from "../extensions/asen.js";
import {SessionTodoStore} from "../src/runtime/lifecycle/todo-store.js";
import {implementedCommands} from "../src/runtime/ui/command-catalog.js";

test("la matriz Nocturno cubre el catálogo sin duplicados, incluida la autoridad opcional",async()=>{
 const markdown=await readFile(new URL("../docs/nocturno-cobertura-comandos.md",import.meta.url),"utf8");
 const names=[...markdown.matchAll(/^\| [^|]+\/(asen(?:-[a-z]+)+|asen) \|/gmu)].map(row=>row[1]!);
 assert.deepEqual(names.sort(),implementedCommands().sort());
});

test("Cada comando señala una prueba de partida que existe en el repositorio",async()=>{
 const markdown=await readFile(new URL("../docs/nocturno-cobertura-comandos.md",import.meta.url),"utf8");
 const commandRows=markdown.split("\n").filter(line=>/^\| [^|]+\/(?:asen(?:-[a-z]+)+|asen) \|/u.test(line));
 assert.equal(commandRows.length,implementedCommands().length);
 const citedFiles=new Set<string>();
 for(const row of commandRows){
  const files=[...row.matchAll(/([\w.-]+\.test\.(?:ts|mjs))\b/gu)].map(match=>match[1]!);
  assert.ok(files.length>0,"Sin prueba de partida: "+row.split("|")[1]?.trim());
  for(const name of files)citedFiles.add(name);
 }
 for(const name of citedFiles)await readFile(new URL(name,import.meta.url),"utf8");
});

test("banner, telemetría y continuar informan sin empezar trabajo, guardar ni pedir permiso",async t=>{
 const home=await mkdtemp(join(tmpdir(),"asen-comandos-"));
 t.after(()=>rm(home,{recursive:true,force:true,maxRetries:5}));
 let effects=0;
 const commands=new Map<string,(...args:any[])=>unknown>();
 createAsenExtension({homeDir:()=>home,enableAgentRuntime:false,enableTodoRuntime:false,enableWorkspaceRuntime:false,enableMemoryRuntime:false})({
  registerCommand(name,command){commands.set(name,command.handler);},sendUserMessage(){effects++;}
 });
 const ctx={cwd:home,mode:"rpc",hasUI:false,ui:{notify(){},confirm(){effects++;return false;}}};
 const run=async(name:string,args="")=>{const handler=commands.get(name);assert.ok(handler,name);return handler(args,ctx);};
 assert.match(String(await run("asen-banner")),/no separate persisted preference/u);
 assert.match(String(await run("asen-continue")),/no local task store/u);
 const telemetry=await run("asen-telemetry") as {related_commands:string[]};
 assert.ok(telemetry.related_commands.includes("asen-usage"));
 assert.equal(effects,0);
 const file=join(home,".asen","presentation.json");
 await assert.rejects(readFile(file),{code:"ENOENT"});
 assert.deepEqual(await run("asen-presentation","complete extra"),{error:"Use /asen-presentation status|compact|complete"});
 assert.deepEqual(await run("asen-presentation","desconocido"),{error:"Use /asen-presentation status|compact|complete"});
 await assert.rejects(readFile(file),{code:"ENOENT"});
 assert.deepEqual(await run("asen-presentation","complete"),{mode:"complete"});
 assert.deepEqual(JSON.parse(await readFile(file,"utf8")),{mode:"complete"});
 assert.equal((await run("asen-presentation","status") as {mode:string}).mode,"complete");
 assert.equal(effects,0);
});


test("Continuar resume sólo trabajo pendiente de la sesión sin cambiar el diario",async t=>{
 const home=await realpath(await mkdtemp(join(tmpdir(),"asen-continuar-")));
 t.after(()=>rm(home,{recursive:true,force:true,maxRetries:5}));
 const todoStoreFile=join(home,"todos.json"),store=await SessionTodoStore.open(todoStoreFile);
 const scope={sessionId:"sesion-propia",projectId:home};
 const cancelled=await store.add("No repetir la tarea cancelada",scope);
 await store.update(cancelled.taskId,scope,1,"cancelled");
 const complete=await store.add("No repetir la tarea terminada",scope);
 await store.update(complete.taskId,scope,1,"running");
 await store.update(complete.taskId,scope,2,"done");
 await store.add("Otra sesión queda fuera",{...scope,sessionId:"sesion-ajena"});
 const commands=new Map<string,(...args:any[])=>unknown>();
 let effects=0;
 createAsenExtension({homeDir:()=>home,todoStoreFile,enableTodoRuntime:true,enableAgentRuntime:false,enableWorkspaceRuntime:false,enableMemoryRuntime:false})({
  registerCommand(name,command){commands.set(name,command.handler);},sendUserMessage(){effects++;}
 });
 const ctx={cwd:home,mode:"rpc",hasUI:false,sessionManager:{getSessionId:()=>scope.sessionId},
  ui:{notify(){},confirm(){effects++;return false;}}};
 const run=commands.get("asen-continue");assert.ok(run);
 let before=await readFile(todoStoreFile);
 assert.match(String(await run("",ctx)),/no active tasks/u);
 assert.deepEqual(await readFile(todoStoreFile),before);
 await store.add("Leer el horario pendiente",scope);
 before=await readFile(todoStoreFile);
 const pending=String(await run("",ctx));
 assert.match(pending,/unfinished tasks: 1/u);
 assert.match(pending,/Leer el horario pendiente/u);
 assert.doesNotMatch(pending,/No repetir|Otra sesión/u);
 assert.deepEqual(await readFile(todoStoreFile),before);
 assert.equal(effects,0);
});
