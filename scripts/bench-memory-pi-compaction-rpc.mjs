#!/usr/bin/env node
// Ensayo sin proveedores: comprueba el checkpoint nativo de Pi sin copiarlo a ASEN.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {randomUUID} from "node:crypto";
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {createInterface} from "node:readline";
import {pathToFileURL} from "node:url";

const sdk=resolve(process.argv[2]??"node_modules/@earendil-works/pi-coding-agent");
const cli=join(sdk,"dist/bundle/cli.js");
assert.equal(JSON.parse(readFileSync(join(sdk,"package.json"),"utf8")).version,"1.8.0");
const {SessionManager}=await import(pathToFileURL(join(sdk,"dist/index.js")).href);
const lab=mkdtempSync(join(tmpdir(),"asen-compact-rpc-"));
const children=new Set();
let providerRequests=0,processesStarted=0;
const server=createServer((_req,res)=>{providerRequests++;res.writeHead(500).end();});
await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
const providerURL=`http://127.0.0.1:${server.address().port}/v1`;
function seed(name){
 const cwd=join(lab,name),sessions=join(cwd,"sessions");
 mkdirSync(sessions,{recursive:true});
 // Ramas reales escritas por el gestor Pi, no JSONL construidos a mano.
 const sm=SessionManager.create(cwd,sessions);
 const now=Date.now();
 for(let i=0;i<5;i++){
  sm.appendMessage({role:"user",content:`Pregunta sintética ${i}.`,timestamp:now+i*2});
  sm.appendMessage({role:"assistant",content:[{type:"text",text:`Respuesta sintética ${i}. `+"dato ".repeat(120)}],
   api:"openai-completions",provider:"fixture-local",model:"fixture",usage:{input:400,output:120,cacheRead:0,cacheWrite:0,totalTokens:520,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:"stop",timestamp:now+i*2+1});
 }
 return {cwd,sessions,id:sm.getSessionId(),file:sm.getSessionFile(),tag:`CONTROL-${name}`,receipt:join(cwd,"events.jsonl")};
}
const extension=join(lab,"fixture.mjs");
writeFileSync(extension,`import {appendFileSync} from "node:fs";
export default pi=>{
 pi.on("session_before_compact",(_event,ctx)=>{const entries=ctx.sessionManager.getBranch();return {compaction:{summary:process.env.ASEN_FIXTURE_TAG,firstKeptEntryId:entries.at(-2).id,tokensBefore:1000}};});
 pi.on("session_compact",(event,ctx)=>{
  const e=event.compactionEntry, native=ctx.sessionManager.getEntry(e.id);
  appendFileSync(process.env.ASEN_FIXTURE_RECEIPT,JSON.stringify({id:e.id,owner:ctx.sessionManager.getSessionId(),same:native?.summary===e.summary,exact:e.summary===process.env.ASEN_FIXTURE_TAG,reason:event.reason,fromExtension:event.fromExtension})+"\\n");
 });
};`);
function open(f){
 const home=join(f.cwd,"home"),agent=join(home,"agent");
 mkdirSync(agent,{recursive:true});
 // Catálogo ficticio; la configuración niega credenciales y no tiene proveedor real.
 writeFileSync(join(agent,"models.json"),JSON.stringify({providers:{"fixture-local":{baseUrl:providerURL,api:"openai-completions",apiKey:"offline-fixture",models:[{id:"fixture",name:"Fixture",reasoning:false,input:["text"],contextWindow:32000,maxTokens:4000,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}}]}}}));
 writeFileSync(join(agent,"settings.json"),JSON.stringify({compaction:{enabled:true,keepRecentTokens:256,reserveTokens:1024},cacheWarming:"off"}));
 const env={PATH:process.env.PATH??"",...(process.platform==="win32"?{SYSTEMROOT:process.env.SYSTEMROOT,WINDIR:process.env.WINDIR}:{}),
  HOME:home,USERPROFILE:home,PI_CODING_AGENT_DIR:agent,PI_OFFLINE:"1",ASEN_FIXTURE_TAG:f.tag,ASEN_FIXTURE_RECEIPT:f.receipt};
 const p=spawn(process.execPath,[cli,"--offline","--mode","rpc","--no-extensions","--no-skills","--no-context-files","--no-prompt-templates","--no-themes","--no-tools","--session",f.file,"--provider","fixture-local","--model","fixture","-e",extension],{cwd:f.cwd,env,stdio:["pipe","pipe","pipe"]});
 children.add(p);processesStarted++;
 const waiting=new Map(),unobserved=new Set();
 let stderr="",unexpected=0;
 p.stderr.on("data",chunk=>{stderr=(stderr+chunk).slice(-2000);});
 const rl=createInterface({input:p.stdout});
 rl.on("line",line=>{
  let msg;try{msg=JSON.parse(line);}catch{unexpected++;return;}
  if(unobserved.has(msg.id))return; // El caller simula no haber observado el ACK.
  if(msg.type==="response"&&waiting.has(msg.id))waiting.get(msg.id)(msg);
 });
 const stopped=new Promise((yes,no)=>{p.once("error",no);p.once("exit",(code,signal)=>{children.delete(p);yes({code,signal});});});
 const send=(type,noAck=false)=>{
  const id=randomUUID();
  if(noAck){unobserved.add(id);p.stdin.write(JSON.stringify({id,type})+"\n");return;}
  return new Promise((ok,fail)=>{
   const timer=setTimeout(()=>{waiting.delete(id);fail(new Error(`RPC ${type}: ${stderr}`));},12000);
   waiting.set(id,result=>{clearTimeout(timer);waiting.delete(id);if(result.success!==true)fail(new Error(JSON.stringify(result)));else ok(result.data);});
   p.stdin.write(JSON.stringify({id,type})+"\n");
  });
 };
 return {send,async close(crash=false){if(crash)assert.equal(p.kill("SIGKILL"),true);else p.stdin.end();const timer=setTimeout(()=>p.kill("SIGKILL"),8000);try{const result=await stopped;if(crash)assert.notEqual(result.code,0);else assert.deepEqual(result,{code:0,signal:null});assert.equal(unexpected,0);}finally{clearTimeout(timer);rl.close();}}};
}
try{
 const a=seed("A"),b=seed("B");
 const A=open(a),B=open(b);
 const before=await Promise.all([A.send("get_entries"),B.send("get_entries")]);
 assert.ok(before.every(s=>s.entries.every(e=>e.type!=="compaction")));
 A.send("compact",true);
 await B.send("compact");
 // get_entries puede llegar antes de finalizar un compact concurrente.
 let persisted;
 for(let i=0;i<20;i++){
  persisted=(await A.send("get_entries")).entries.find(e=>e.type==="compaction");
  if(persisted)break;
  await new Promise(r=>setTimeout(r,25));
 }
 assert.ok(persisted);
 // A representa una pérdida del proceso después de confirmar el checkpoint en disco.
 const disk=readFileSync(a.file,"utf8").trim().split("\n").map(line=>JSON.parse(line));
 assert.equal(disk.filter(e=>e.type==="compaction"&&e.id===persisted.id).length,1);
 await Promise.all([A.close(true),B.close()]);
 for(const f of [a,b]){
  const event=readFileSync(f.receipt,"utf8").trim().split("\n").map(line=>JSON.parse(line));
  assert.equal(event.length,1);assert.equal(event[0].owner,f.id);
  assert.equal(event[0].same,true);assert.equal(event[0].exact,true);
  assert.equal(event[0].reason,"manual");assert.equal(event[0].fromExtension,true);
  const reopened=open(f),state=await reopened.send("get_entries");
  const compact=state.entries.filter(e=>e.type==="compaction");
  assert.equal(compact.length,1);assert.equal(compact[0].id,event[0].id);assert.equal(compact[0].summary,f.tag);
  assert.doesNotMatch(JSON.stringify(state),new RegExp(f===a?b.tag:a.tag));
  const messages=await reopened.send("get_messages");
  assert.match(JSON.stringify(messages),new RegExp(f.tag));
  assert.doesNotMatch(JSON.stringify(messages),new RegExp(f===a?b.tag:a.tag));
  await reopened.close();
  const afterDisk=readFileSync(f.file,"utf8").trim().split("\n").map(line=>JSON.parse(line)).filter(e=>e.type==="compaction");
  assert.deepEqual(afterDisk.map(e=>e.id),[event[0].id]);

  assert.equal(readFileSync(f.receipt,"utf8").trim().split("\n").length,1);
 }
 assert.equal(providerRequests,0);
 console.log(JSON.stringify({node:process.version,platform:process.platform,pi:"1.8.0",proyectos:[a,b].length,procesos:processesStarted,entradaNativaPorSesion:1,ackIgnorado:1,caidaTrasPersistir:1,reaperturaSinDuplicar:true,otroProyectoVisible:false,modelos:providerRequests}));
}finally{
 for(const child of children){child.stdin.destroy();child.kill("SIGKILL");}
 server.closeAllConnections();server.close();
 rmSync(lab,{recursive:true,force:true});
}
