import test from "node:test";
import assert from "node:assert/strict";
import {BackgroundJobRegistry} from "../src/runtime/agents/background-jobs.js";
import {registerBackgroundJobTools} from "../src/runtime/agents/background-job-tools.js";

test("registers public background start/status/stop tools with session ownership",async()=>{
 const tools=new Map<string,any>(),registry=new BackgroundJobRegistry(undefined,async(_command,_cwd,{signal})=>new Promise(resolve=>signal.addEventListener("abort",()=>resolve({exitCode:null}),{once:true})));registerBackgroundJobTools({registerTool(tool:any){tools.set(tool.name,tool);}},registry);
 const startTool=tools.get("asen_background_start");assert.equal(startTool.parameters.additionalProperties,false);assert.equal(Object.hasOwn(startTool.parameters.properties,"args"),false);
 const host={cwd:process.cwd(),sessionManager:{getSessionId:()=>"s1"}};await assert.rejects(()=>startTool.execute("monitor-missing-timeout",{command:"npm test",monitor:true},undefined,undefined,host),/requires timeoutMs/);
 const start=await startTool.execute("1",{command:"npm test",timeoutMs:10000},undefined,undefined,host);const job=JSON.parse(start.content[0].text);assert.equal(job.sessionId,"s1");
 const status=await tools.get("asen_background_status").execute("2",{},undefined,undefined,host);assert.equal(JSON.parse(status.content[0].text).length,1);
 const stopped=await tools.get("asen_background_stop").execute("3",{id:job.id},undefined,undefined,host);assert.equal(JSON.parse(stopped.content[0].text).state,"stopped");
 await new Promise(resolve=>setTimeout(resolve,25));
});

test("detener indica petición y sólo confirma el asentamiento observado del ejecutor",async()=>{
 const tools=new Map<string,any>(),pending:{resolve:(value:{exitCode:number})=>void;reject:(reason:Error)=>void}[]=[];
 let launches=0,aborts=0;
 const registry=new BackgroundJobRegistry(undefined,async(_command,_cwd,{signal})=>new Promise((resolve,reject)=>{
  launches++;signal.addEventListener("abort",()=>aborts++,{once:true});pending.push({resolve,reject});
 }));
 registerBackgroundJobTools({registerTool(tool:any){tools.set(tool.name,tool);}},registry);
 const host={cwd:process.cwd(),sessionManager:{getSessionId:()=>"s1"}};
 const call=async(name:string,args:object)=>JSON.parse((await tools.get("asen_background_"+name).
  execute("fixture",args,undefined,undefined,host)).content[0].text);
 const jobs=[];
 for(let n=0;n<BackgroundJobRegistry.maxRunningJobsPerSession;n++)jobs.push(await call("start",{command:"fixture "+n}));
 const {id}=jobs[0];
 for(let n=0;n<2;n++){
  const stop=await call("stop",{id});
  assert.equal(stop.state,"stopped");
  assert.equal(stop.executorSettlement,"pending");
 }
 assert.equal(aborts,1);
 await assert.rejects(call("start",{command:"otro"}),/concurrency limit/u);
 assert.equal(launches,BackgroundJobRegistry.maxRunningJobsPerSession);
 pending[0]!.reject(new Error("Fin del ejecutor tras cancelar"));
 await new Promise(resolve=>setImmediate(resolve));
 const observed=(await call("status",{})).find((row:any)=>row.id===id);
 assert.equal(observed.state,"stopped");assert.equal(observed.executorSettlement,"settled");
 const after=await call("start",{command:"otro"});assert.notEqual(after.id,id);
 assert.equal(launches,BackgroundJobRegistry.maxRunningJobsPerSession+1);
 for(const handle of pending.slice(1))handle.resolve({exitCode:0});
 await new Promise(resolve=>setImmediate(resolve));
});

test("una sesión que cambia durante la consulta no puede detener el trabajo anterior",async()=>{
 const tools=new Map<string,any>(),registry=new BackgroundJobRegistry(undefined,async(_command,_cwd,{signal})=>
  new Promise(resolve=>signal.addEventListener("abort",()=>resolve({exitCode:null}),{once:true})));
 registerBackgroundJobTools({registerTool(tool:any){tools.set(tool.name,tool);}},registry);
 const host={cwd:process.cwd(),sessionManager:{getSessionId:()=>"s1"}};
 const start=await tools.get("asen_background_start").execute("inicio",{command:"fixture"},undefined,undefined,host);
 const {id}=JSON.parse(start.content[0].text);
 let reads=0;
 const drifts={...host,sessionManager:{getSessionId:()=>++reads===1?"s1":"s2"}};
 try{
  const stop=tools.get("asen_background_stop");
  await assert.rejects(stop.execute("parada",{id},undefined,undefined,drifts),/scope changed/u);
  assert.equal(registry.snapshot(id).state,"running");
 }finally{await registry.disposeSession("s1");}
});
