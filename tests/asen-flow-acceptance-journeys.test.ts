import assert from "node:assert/strict";
import test from "node:test";
import {execFileSync} from "node:child_process";
import {mkdir,mkdtemp,realpath,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createPiExtension} from "../extensions/asen.js";
import {isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";
import {writeProfilesFile} from "../src/runtime/lifecycle/profile-store.js";
import {ASEN_PROFILES_SCHEMA} from "../src/runtime/lifecycle/profiles.js";
import {SessionTodoStore} from "../src/runtime/lifecycle/todo-store.js";

test("Aceptación E1: el control directo queda en el padre sin Todo ni agentes, incluso al reabrir",async t=>{
 const scratch=process.platform==="win32"?(process.env.RUNNER_TEMP??tmpdir()):tmpdir();
 const root=await realpath(await mkdtemp(join(scratch,"asen-aceptacion-directa-")));
 const home=join(root,"home"),repo=join(root,"repo");
 await mkdir(home);await mkdir(repo);
 const file="README.md",original="Horario de prueba: 08:00–16:00.\n";
 await writeFile(join(repo,file),original);
 await writeFile(join(repo,".gitignore"),".asen/\n");
 const git=(...args:string[])=>execFileSync("git",["-C",repo,...args],{
  env:isolatedGitEnvironment(),encoding:"utf8",stdio:["ignore","pipe","pipe"]
 }).trim();
 git("init","-q");git("add",file,".gitignore");
 git("-c","user.name=ASEN CI","-c","user.email=asen@example.invalid","commit","-qm","Base de prueba");
 const project=await realpath(git("rev-parse","--show-toplevel"));
 const identity={sessionId:"control-directo",projectId:project},head=git("rev-parse","HEAD");
 const profileFile=join(home,"profiles.json"),todoStoreFile=join(home,"todos.json"),agentStoreFile=join(home,"agents.json");
 await writeProfilesFile(profileFile,{schema:ASEN_PROFILES_SCHEMA,active:"normal",
  profiles:[{name:"normal",mode:"organic",routes:{}}]});
 let launches=0,confirmations=0;
 const closed:Array<()=>Promise<void>>=[];
 t.after(async()=>{
  try{for(const shutdown of closed.reverse())await shutdown();}
  finally{await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });
 async function open(reason:"new"|"resume"){
  const tools=new Map<string,any>(),hooks=new Map<string,Array<(event:any,ctx:any)=>unknown>>();
  const pi={
   registerTool(tool:any){tools.set(tool.name,tool);},
   registerCommand(){},getCommands(){return [];},getAllTools(){return [];},
   on(name:string,handler:(event:any,ctx:any)=>unknown){hooks.set(name,[...(hooks.get(name)??[]),handler]);}
  };
  const ctx={cwd:project,mode:"rpc",hasUI:true,
   sessionManager:{getSessionId:()=>identity.sessionId,getEntries:()=>[]},
   ui:{notify(){},setStatus(){},setWidget(){},confirm:async()=>{confirmations++;return false;}}};
  createPiExtension({homeDir:()=>home,profilesFile:profileFile,todoStoreFile,agentStoreFile,
   enableMemoryRuntime:false,enableWorkspaceRuntime:false,autoAdvancePlans:false,
   agentRunner:{run:async request=>{launches++;return {id:request.id,ok:false,output:"No se esperaba delegación"};}}
  })(pi as any);
  let live=true;
  const shutdown=async()=>{if(!live)return;live=false;for(const h of hooks.get("session_shutdown")??[])await h({},ctx);};
  closed.push(shutdown);
  for(const h of hooks.get("session_start")??[])await h({reason},ctx);
  const execute=(name:string,params:unknown)=>{
   const tool=tools.get(name);assert.ok(tool,name);
   return tool.execute(name,params,new AbortController().signal,()=>{},ctx);
  };
  return {execute,shutdown};
 }
 const first=await open("new");
 const instruction="Lee README.md y devuelve el horario; no edites nada.";
 const plan=await first.execute("asen_plan_request",{instruction,intent:"analysis",
  scope:{kind:"known",expectedPaths:[file]},writes:[],riskOperations:[],
  session:{estimatedMinutes:3,continuation:false},testing:{kind:"n_a",reason:"Solo lectura"},
  review:{kind:"none",estimatedMinutes:0},unresolvedDecisions:[]});
 assert.equal(plan.details.route,"direct");
 assert.equal(plan.details.inlineContinuation,true);
 assert.deepEqual(plan.details.requiredAgentRoles,[]);
 assert.equal(plan.details.execution.started,false);
 assert.equal(plan.details.execution.authorized,false);
 assert.equal(launches,0);
 assert.equal(confirmations,0);
 const store=await SessionTodoStore.open(todoStoreFile);
 assert.deepEqual(await store.list(identity),[]);
 await first.shutdown();
 const reopened=await open("resume");
 const repeat=await reopened.execute("asen_plan_dispatch_next",{});
 assert.equal(repeat.details.status,"blocked");
 assert.deepEqual(await (await SessionTodoStore.open(todoStoreFile)).list(identity),[]);
 assert.equal(launches,0);
 assert.equal(confirmations,0);
 assert.equal(await readFile(join(project,file),"utf8"),original);
 assert.equal(git("rev-parse","HEAD"),head);
 assert.equal(git("status","--porcelain","--untracked-files=all"),"");
 await reopened.shutdown();
});
