import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawn,spawnSync,execFileSync} from "node:child_process";
import {existsSync,readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync,writeSync} from "node:fs";
import {tmpdir} from "node:os";
import {setTimeout as delay} from "node:timers/promises";
import {join,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {prepareLockedPiMatrixHost} from "./pi-matrix-install-lock.mjs";
import {prepareDarwinPtyHelper} from "./pi-matrix-pty-helper.mjs";
import {PI_VERSION,PROVIDER,LOCAL_MODEL,MODEL,PROMPT,EXPECTED,MODES,SYSTEMS,sha256,startRelay,simulatedResponse} from "./r6-provider-relay.mjs";

const manifest=()=>JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8"));
const readJson=path=>JSON.parse(readFileSync(path,"utf8"));
const candidate=()=>process.env.ASEN_EXPECTED_SHA;
const MAX_CELL_MS=120_000;
const MAX_LOG_CHARS=1_000_000;
const noCredential=()=>Object.keys(process.env).every(k=>!/^NVIDIA_API_KEY$/iu.test(k));
function verifyCandidate(){
 assert.match(candidate()??"",/^[a-f0-9]{40}$/u);
 assert.equal(execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),candidate());
 execFileSync("git",["diff","--exit-code","HEAD"],{stdio:"pipe"});
}

export function buildProbe(paths){
 return `import {writeFileSync,existsSync} from "node:fs";
 import {createHash} from "node:crypto";
 export default function(pi){
 let observation={mode:null,registered:false,modelConfirmed:false,agentStarts:0,agentEnds:0,toolStarts:0,textSha256:null,shutdownObserved:false};
 const save=()=>writeFileSync(${JSON.stringify(paths.observation)},JSON.stringify(observation));
 pi.on("session_start",(_event,ctx)=>{
  observation.mode=ctx.mode;
  observation.registered=pi.getCommands().some(c=>c.name==="asen");
  pi.setActiveTools([]);
  save();
  writeFileSync(${JSON.stringify(paths.ready)},"ready");
  if(ctx.mode==="tui"){
   const timer=setInterval(()=>{if(existsSync(${JSON.stringify(paths.ack)})){clearInterval(timer);ctx.shutdown();}},80);
  }
 });
 pi.on("before_agent_start",(_event,ctx)=>{
  observation.agentStarts++;
  observation.modelConfirmed=ctx.model?.provider===${JSON.stringify(PROVIDER)}&&ctx.model?.id===${JSON.stringify(LOCAL_MODEL)};
  if(observation.agentStarts!==1||!observation.modelConfirmed)throw Error("Modelo fuera del ensayo R6");
  save();
 });
 pi.on("tool_execution_start",()=>{observation.toolStarts++;save();});
 pi.on("agent_end",event=>{
  observation.agentEnds++;
  const messages=event.messages?.filter(m=>m.role==="assistant")??[];
  const last=messages.at(-1),text=last?.content?.filter?.(c=>c.type==="text").map(c=>c.text).join("").trim();
  observation.textSha256=typeof text==="string"?createHash("sha256").update(text).digest("hex"):null;
  save();
  writeFileSync(${JSON.stringify(paths.done)},"done");
 });
 pi.on("session_shutdown",()=>{observation.shutdownObserved=true;save();});
 }`;
}
export function admitCell(r){
 const x=r.observation,p=r.relay;
 return r.piVersion===PI_VERSION&&SYSTEMS.includes(r.platform)&&MODES.includes(r.mode)&&
  /^[a-f0-9]{40}$/u.test(r.candidateSha)&&x?.mode===r.mode&&x.registered===true&&x.modelConfirmed===true&&
  x.agentStarts===1&&x.agentEnds===1&&x.toolStarts===0&&x.shutdownObserved===true&&x.textSha256===sha256(EXPECTED)&&
  r.exitCode===0&&r.signal===null&&r.timedOut===false&&r.treeUnchanged===true&&r.modeObserved===true&&
  p?.phase==="complete"&&p.attempts===1&&p.rejected===0&&p.http===200&&
  [MODEL,LOCAL_MODEL].includes(p.upstreamModel)&&Number.isSafeInteger(p.totalTokens)&&p.totalTokens>0&&p.responseSha256===sha256(EXPECTED);
}
function assistantText(record){
 const messages=record?.messages?.filter?.(m=>m.role==="assistant")??[];
 const content=messages.at(-1)?.content;
 return Array.isArray(content)?content.filter(c=>c.type==="text").map(c=>c.text).join("").trim():null;
}
function readSafe(path){try{return readJson(path);}catch{return null;}}
function observeJson(records){
 return records.filter(r=>r?.type==="agent_end"&&assistantText(r)===EXPECTED).length===1;
}
const fileTree=(cwd,env)=>execFileSync("git",["status","--porcelain=v1","--untracked-files=all"],{cwd,env,encoding:"utf8"});

export async function runCell({mode,host,base,tarballSha,hostTransport}){
 assert.ok(MODES.includes(mode)&&(!hostTransport||typeof hostTransport==="function"));
 const root=join(base,mode),work=join(root,"work"),home=join(root,"home"),agent=join(root,"agent");
 for(const dir of [root,work,home,agent])mkdirSync(dir);
 const observation=join(root,"observation.json"),ready=join(root,"ready"),done=join(root,"done"),ack=join(root,"ack");
 const probe=join(root,"probe.ts");
 const peer=join(host,"node_modules","@earendil-works","pi-coding-agent");
 const metadata=readJson(join(peer,"package.json"));
 assert.equal(metadata.version,PI_VERSION);
 const cli=join(peer,typeof metadata.bin==="string"?metadata.bin:metadata.bin.pi);
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,
  TMPDIR:root,TEMP:root,TMP:root,PI_CODING_AGENT_DIR:agent,ASEN_NO_SKILL_REGISTRY:"1",TERM:"xterm-256color"};
 const args=[cli,"--no-extensions","--extension",join(host,"node_modules","asen","extensions","asen.ts"),"--extension",probe,
  "--no-skills","--no-context-files","--no-prompt-templates","--no-builtin-tools","--no-tools","--provider",PROVIDER,"--model",LOCAL_MODEL,"--thinking","off"];
 const relay=await startRelay(hostTransport??simulatedResponse);
 const record={schema:"asen.r6-pi-cell/v1",candidateSha:candidate(),platform:process.platform,mode,piVersion:PI_VERSION,artifactSha256:tarballSha,
  simulated:hostTransport?null:true,realProviderRequests:hostTransport?null:0,globalFull:false,modeObserved:false,timedOut:false,signal:null,exitCode:null,treeUnchanged:false};
 try{
  writeFileSync(join(agent,"models.json"),JSON.stringify(relay.models),{mode:0o600,flag:"wx"});
  writeFileSync(probe,buildProbe({observation,ready,done,ack}));
  execFileSync("git",["init","-q"],{cwd:work,env,stdio:"ignore"});
  writeFileSync(join(work,"fixture.txt"),"R6 lectura\n");
  execFileSync("git",["add","fixture.txt"],{cwd:work,env,stdio:"ignore"});
  execFileSync("git",["-c","user.name=ASEN R6","-c","user.email=r6@example.invalid","commit","-qm","Crear caso de lectura"],{cwd:work,env,stdio:"ignore"});
  const before=execFileSync("git",["rev-parse","HEAD"],{cwd:work,env,encoding:"utf8"});
  assert.equal(fileTree(work,env),"");
  let output="",records=[],malformed=false,rpcAck=0,rpcIdle=0;
  let keyboardSubmitted=false,acknowledged=false;
  if(mode==="tui"){
   prepareDarwinPtyHelper();
   const pty=await import("node-pty");
   const child=pty.spawn(process.execPath,args,{cwd:work,env,cols:100,rows:30,name:"xterm-256color"});
   await new Promise((resolve,reject)=>{
    const deadline=setTimeout(()=>{record.timedOut=true;child.kill();},MAX_CELL_MS-5000);
    const hard=setTimeout(()=>{child.kill();reject(Error("pty-timeout"));},MAX_CELL_MS);
    const started=Date.now();
    const poll=setInterval(()=>{
     if(!keyboardSubmitted&&existsSync(ready)&&Date.now()-started>1500){
      keyboardSubmitted=true;child.write(PROMPT+"\r");
     }
     if(!acknowledged&&keyboardSubmitted&&existsSync(done)&&output.includes(EXPECTED)){
      acknowledged=true;writeFileSync(ack,"ack");
     }
    },100);
    child.onData(data=>{output=(output+data).slice(-MAX_LOG_CHARS);});
    child.onExit(({exitCode,signal})=>{clearTimeout(deadline);clearTimeout(hard);clearInterval(poll);
     record.exitCode=exitCode;record.signal=signal?String(signal):null;resolve();});
   });
   record.modeObserved=keyboardSubmitted&&acknowledged;
  }else{
   if(mode==="print")args.push("--print",PROMPT);
   else if(mode==="json")args.push("--mode","json",PROMPT);
   else args.push("--mode","rpc");
   const child=spawn(process.execPath,args,{cwd:work,env,stdio:["pipe","pipe","pipe"]});
   await new Promise((resolve,reject)=>{
    const deadline=setTimeout(()=>{record.timedOut=true;child.kill();},MAX_CELL_MS-5000);
    const hard=setTimeout(()=>{child.kill("SIGKILL");reject(Error("process-timeout"));},MAX_CELL_MS);
    let tail="",requestedIdle=false,inputClosed=false;
    const write=object=>child.stdin.write(JSON.stringify(object)+"\n");
    const fail=()=>{malformed=true;child.kill();};
    child.stdout.setEncoding("utf8");
    child.stdout.on("data",data=>{
     output=(output+data).slice(-MAX_LOG_CHARS);
     if(mode==="print")return;
     tail+=data;
     let end;
     while((end=tail.indexOf("\n"))>=0){
      const line=tail.slice(0,end);tail=tail.slice(end+1);
      if(!line.trim())continue;
      let r;try{r=JSON.parse(line);}catch{fail();return;}
      if(records.length>=200||line.length>MAX_LOG_CHARS){fail();return;}records.push(r);
      if(mode==="rpc"&&r.type==="response"&&r.id==="r6-prompt"){
       if(r.command!=="prompt"||r.success!==true){fail();return;}rpcAck++;
      }
      if(mode==="rpc"&&!requestedIdle&&rpcAck===1&&observeJson(records)){requestedIdle=true;setTimeout(()=>{if(!inputClosed&&!child.killed)write({id:"r6-idle",type:"get_state"});},500);}
      if(mode==="rpc"&&r.type==="response"&&r.id==="r6-idle"){
       if(r.command!=="get_state"||r.success!==true||r.data?.isStreaming!==false||r.data?.pendingMessageCount!==0){fail();return;}
       rpcIdle++;if(!inputClosed){inputClosed=true;child.stdin.end();}
      }
     }
     if(tail.length>MAX_LOG_CHARS)fail();
    });
    child.stderr.resume();child.stdin.on("error",fail);
    child.once("error",error=>{clearTimeout(deadline);clearTimeout(hard);reject(error);});
    child.once("close",(code,signal)=>{clearTimeout(deadline);clearTimeout(hard);if(tail.trim())malformed=true;
     record.exitCode=code;record.signal=signal;resolve();});
    if(mode==="rpc")write({id:"r6-prompt",type:"prompt",message:PROMPT});
    else child.stdin.end();
   });
   record.modeObserved=mode==="print"?output.trim()===EXPECTED:!malformed&&observeJson(records)&&(mode!=="rpc"||(rpcAck===1&&rpcIdle===1));
  }
  record.treeUnchanged=fileTree(work,env)===""&&execFileSync("git",["rev-parse","HEAD"],{cwd:work,env,encoding:"utf8"})===before;
 }catch{record.failure="process-or-fixture";}
 finally{
  record.observation=readSafe(observation);record.relay=relay.receipt();
  record.result=admitCell(record)?"PASS":"FAIL";
  await relay.close();
 }
 return record;
}

function hostResources(){
 const resources=Object.create(null);
 for(const kind of process.getActiveResourcesInfo()){
  const name=/^[A-Za-z0-9_]{1,48}$/u.test(kind)?kind:"unknown";
  resources[name]=(resources[name]??0)+1;
 }
 return resources;
}

function reportWindowsHostResources(stage,mode=null){
 writeSync(2,JSON.stringify({kind:"r6-host-resources",stage,mode,resources:hostResources()})+"\n");
}

// Sólo diagnóstico: no se cambia el backend de la celda TUI.
const WINDOWS_EXIT_PROBE = `import { spawn } from "node:child_process";
import { writeSync } from "node:fs";
const variant=process.argv[1];
const token="r6-probe-ok";
const args=["-e",'setTimeout(()=>console.log("r6-probe-ok"),750)'];
const report=(exitCode,outputSeen)=>writeSync(1,JSON.stringify({exitCode,outputSeen})+"\\n");
let output="";
const observe=data=>{output=(output+data).slice(-4096);};
if(variant==="pipe"){
 const child=spawn(process.execPath,args,{stdio:["ignore","pipe","ignore"]});
 child.stdout.on("data",observe);
 child.once("close",code=>report(code,output.includes(token)));
}else{
 const pty=await import("node-pty");
 const child=pty.spawn(process.execPath,args,{cols:100,rows:30,name:"xterm-256color",
  ...(variant==="dll"?{useConpty:true,useConptyDll:true}:{})});
 child.onData(observe);
 child.onExit(({exitCode})=>report(exitCode,output.includes(token)));
}
`;

function runWindowsExitProbes(){
 for(const variant of ["pipe","default","dll"]){
  const child=spawnSync(process.execPath,["--input-type=module","-e",WINDOWS_EXIT_PROBE,variant],{
   env:createPiVerifierEnvironment(process.env),encoding:"utf8",timeout:8_000,maxBuffer:16_384,windowsHide:true,
  });
  let observation=null;
  try{observation=JSON.parse(child.stdout);}catch{}
  const result={kind:"r6-windows-exit-probe",variant,fixtureExitCode:Number.isInteger(observation?.exitCode)?observation.exitCode:null,
   outputObserved:observation?.outputSeen===true,hostExitCode:child.status,timedOut:child.error?.code==="ETIMEDOUT",
   launchFailed:!!child.error&&child.error.code!=="ETIMEDOUT"};
  writeSync(2,JSON.stringify(result)+"\n");
 }
}

async function main(){
 assert.ok(noCredential(),"Este carril no admite credenciales NVIDIA");
 verifyCandidate();
 const [operation,first,second]=process.argv.slice(2);
 if(operation==="--prepare"){
  assert.ok(first&&second);
  mkdirSync(resolve(second),{recursive:false});
  assert.equal(prepareLockedPiMatrixHost(resolve(second),resolve(first),manifest(),PI_VERSION),true);
  return;
 }
 assert.equal(operation,"--simulated");assert.ok(first&&second);
 const host=resolve(first),out=resolve(second),base=mkdtempSync(join(tmpdir(),"asen-r6-"));
 const tarballSha=createHash("sha256").update(readFileSync(join(host,"asen-candidate.tgz"))).digest("hex");
 const results=[];
 let failed=false;
 try{
  const windows=process.platform==="win32";
  // Aísla la única celda que abre ConPTY: primero se observan los tres
  // modos sin terminal y después TUI. El contrato de los recibos no cambia.
  const order=windows?[...MODES.filter(mode=>mode!=="tui"),"tui"]:MODES;
  if(windows){
   runWindowsExitProbes();
   reportWindowsHostResources("baseline");
  }
  for(const mode of order){
   if(failed)break;
   const cell=await runCell({mode,host,base,tarballSha});results.push(cell);
   console.log(JSON.stringify(cell));
   failed=cell.result!=="PASS";
   if(windows){
    // runCell ya cerró el relé. Deja drenar los cierres diferidos antes
    // de observar recursos; la alarma final sigue exigiendo salida natural.
    await delay(1_500);
    reportWindowsHostResources("after-cell",mode);
   }
  }
  results.sort((a,b)=>MODES.indexOf(a.mode)-MODES.indexOf(b.mode));
  verifyCandidate();
 }finally{
  writeFileSync(out,JSON.stringify({schema:"asen.r6-pi-platform/v1",candidateSha:candidate(),platform:process.platform,piVersion:PI_VERSION,
   syntheticOnly:true,realProviderRequests:0,globalFull:false,results},null,2)+"\n");
  rmSync(base,{recursive:true,force:true,maxRetries:5});
 }
 assert.equal(results.length,4);assert.ok(results.every(row=>row.result==="PASS"));
}
// El resultado de las celdas no acredita el cierre del proceso anfitrión.
export function armWindowsHostDrain({platform=process.platform,deadlineMs=10_000}={}){
 if(platform!=="win32")return;
 // Si sólo queda esta alarma, Node termina normalmente. Si quedan recursos
 // activos, conservamos los recibos y hacemos fallar el trabajo, nunca PASS.
 const watchdog=setTimeout(()=>{
  writeSync(2,JSON.stringify({kind:"r6-host-drain-timeout",deadlineMs,resources:hostResources()})+"\n");
  process.exit(1);
 },deadlineMs);
 watchdog.unref();
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 main().catch(()=>{console.error("R6: ensayo incompleto o bloqueado; consultar recibos.");process.exitCode=1;}).finally(()=>{
  if(process.argv[2]==="--simulated")armWindowsHostDrain();
 });
}
