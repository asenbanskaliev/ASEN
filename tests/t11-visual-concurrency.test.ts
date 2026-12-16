import test from "node:test";
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdtempSync,mkdirSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {setTimeout as delay} from "node:timers/promises";
import {createAsenExtension} from "../extensions/asen.js";
import {withExclusiveFileLock} from "../src/io/exclusive-file-lock.js";
import {readT11Chrome} from "../src/runtime/ui/t11-chrome-settings.js";
import {readT11Layout} from "../src/runtime/ui/t11-layout-settings.js";

function fixture(){
 const home=mkdtempSync(join(tmpdir(),"asen-visual-concurrente-"));
 const runFromNewHost=()=>{
  const commands=new Map<string,{handler:(...args:any[])=>Promise<any>}>();
  createAsenExtension({homeDir:()=>home,packageRoot:home,enableAgentRuntime:false,enableTodoRuntime:false,
   enableMemoryRuntime:false,enableWorkspaceRuntime:false})({
    registerCommand:(name:string,cmd:any)=>commands.set(name,cmd),on:()=>{},
   });
  return commands.get("asen-customize")!.handler;
 };
 const rpc={cwd:home,mode:"rpc",hasUI:false,ui:{notify(){}}};
 return {home,runFromNewHost,rpc};
}

test("Los cambios de otro anfitrión se conservan al cerrar el selector visual",async t=>{
 const f=fixture();t.after(()=>rmSync(f.home,{force:true,recursive:true}));
 const a=f.runFromNewHost(),b=f.runFromNewHost();
 const staged=async(command:string,other:string,decision:string)=>{
  let waiting!:()=>void,choose!:(choice:string)=>void;
  const ready=new Promise<void>(resolve=>{waiting=resolve;});
  const result=a(command,{cwd:f.home,mode:"tui",hasUI:true,sessionManager:{getSessionId:()=>"prueba"},
   ui:{notify(){},select:()=>new Promise<string>(resolve=>{choose=resolve;waiting();})}});
  await ready;
  await b(other,f.rpc);
  choose(decision);return result;
 };
 await staged("header","surface tinted","split");
 assert.deepEqual(readT11Chrome(f.home),{header:"split",surface:"tinted",source:"saved"});
 await b("footer panel",f.rpc);
 await staged("footer","surface transparent","auto");
 assert.deepEqual(readT11Chrome(f.home),{header:"split",surface:"transparent",source:"saved"});
 await staged("position","density minimal","bottom");
 assert.deepEqual(readT11Layout(f.home),{position:"bottom",density:"minimal",source:"saved"});
});

test("El comando espera al dueño del fichero y cancela sin guardar ni perder ajustes ajenos",async t=>{
 const f=fixture();t.after(()=>rmSync(f.home,{force:true,recursive:true}));
 const a=f.runFromNewHost(),b=f.runFromNewHost();
 mkdirSync(join(f.home,".asen"),{recursive:true});
 const file=join(f.home,".asen","t11-layout.json");
 let acquired!:()=>void,release!:()=>void;
 const started=new Promise<void>(resolve=>{acquired=resolve;});
 const held=withExclusiveFileLock(file,async()=>{
  acquired();await new Promise<void>(resolve=>{release=resolve;});
 });
 await started;
 const controller=new AbortController();
 try{
  let settled=false;
  const stopped=a("density minimal",{...f.rpc,signal:controller.signal}).finally(()=>{settled=true;});
  // Observe rejection immediately to avoid an unhandled promise while the lock owner is still live.
  void stopped.catch(()=>{});
  await delay(55);
  assert.equal(settled,false,"el comando no puede publicar mientras otro dueño retiene el candado");
  assert.equal(readT11Layout(f.home).source,"default");
  controller.abort();
  const outcome=await stopped.catch(error=>({error:String(error)}));
  assert.match(JSON.stringify(outcome),/cancel|AbortError/iu);
  assert.equal(readT11Layout(f.home).source,"default");
 }finally{release();await held;}
 await Promise.all([a("position bottom",f.rpc),b("density compact",f.rpc)]);
 assert.deepEqual(readT11Layout(f.home),{position:"bottom",density:"compact",source:"saved"});
});

test("Dos procesos con el comando real no pierden campos al compartir preferencias",async t=>{
 const f=fixture();t.after(()=>rmSync(f.home,{force:true,recursive:true}));
 const exec=promisify(execFile);
 const extension=new URL("../extensions/asen.ts",import.meta.url).href;
 const processCommand=(commands:readonly string[])=>exec(process.execPath,[
  "--import","tsx","--input-type=module","--eval",`
   import {createAsenExtension} from ${JSON.stringify(extension)};
   const home=process.env.ASEN_TEST_VISUAL_HOME,registered=new Map();
   createAsenExtension({homeDir:()=>home,packageRoot:home,enableAgentRuntime:false,enableTodoRuntime:false,
    enableMemoryRuntime:false,enableWorkspaceRuntime:false})({
    registerCommand:(name,command)=>registered.set(name,command),on:()=>{},
   });
   const {handler}=registered.get("asen-customize");
   for(const command of ${JSON.stringify(commands)}){
    const value=await handler(command,{cwd:home,mode:"rpc",hasUI:false,ui:{notify(){}}});
    if(value.source!=="saved")throw Error("La preferencia no se guardó");
   }
  `
 ],{timeout:35_000,env:{...process.env,ASEN_TEST_VISUAL_HOME:f.home,ASEN_NO_SKILL_REGISTRY:"1"}});
 // Ambos anfitriones sólo conocen su propia selección, no una copia del archivo.
 const results=await Promise.allSettled([
  processCommand(["header split","position bottom"]),
  processCommand(["surface tinted","density minimal"]),
 ]);
 for(const result of results)if(result.status==="rejected")throw result.reason;
 assert.deepEqual(readT11Chrome(f.home),{header:"split",surface:"tinted",source:"saved"});
 assert.deepEqual(readT11Layout(f.home),{position:"bottom",density:"minimal",source:"saved"});
});
