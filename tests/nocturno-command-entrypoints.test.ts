import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createAsenExtension} from "../extensions/asen.js";
import {implementedCommands} from "../src/runtime/ui/command-catalog.js";

test("la matriz Nocturno cubre el catálogo sin duplicados, incluida la autoridad opcional",async()=>{
 const markdown=await readFile(new URL("../docs/nocturno-cobertura-comandos.md",import.meta.url),"utf8");
 const names=[...markdown.matchAll(/^\| [^|]+\/(asen(?:-[a-z]+)+|asen) \|/gmu)].map(row=>row[1]!);
 assert.deepEqual(names.sort(),implementedCommands().sort());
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
