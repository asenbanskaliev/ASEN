import assert from "node:assert/strict";import test from "node:test";import {execFile,execFileSync} from "node:child_process";import {access,copyFile,mkdir,mkdtemp,readFile,readdir,realpath,rm,writeFile} from "node:fs/promises";import {tmpdir} from "node:os";import {isAbsolute,join,relative} from "node:path";import {fileURLToPath} from "node:url";import {PiProcessRunner,piRuntimeEnvironment,drainSharedAuthChild} from "../src/agents/pi-process-runner.js";
import {piRuntimeRouteArgs} from "../src/agents/pi-process-runner.js";
import {PiArtifactRunner} from "../src/agents/pi-artifact-runner.js";
import {createTestSkillLifecycle} from "./helpers/lifecycle-applicability.js";
import {Dispatcher} from "../src/agents/dispatcher.js";
import {EvidenceStore} from "../src/evidence/store.js";
import {createAgentLifecycleSink} from "../src/runtime/agents/agent-lifecycle.js";
import {issueSkillContext} from "../src/skills/context.js";
import {selectSkills} from "../src/skills/registry.js";
type PosixProcessObservation={exitCode:number;stdout:string;stderr:string};
function isLivePosixProcess(pid:number,{exitCode,stdout,stderr}:PosixProcessObservation){
 const state=stdout.trim(),errorOutput=stderr.trim();
 if(exitCode===0){
  if(errorOutput)throw new Error(`ps could not observe process ${pid} (exit 0: ${errorOutput})`);
  if(!state)throw new Error(`ps returned no state for process ${pid}`);
  if(!/^[DIRSTtWXZ](?:<|N)?L?s?l?\+?$/.test(state))throw new Error(`ps returned invalid state for process ${pid}`);
  return state[0]!=="Z";
 }
 if(exitCode===1&&!state&&!errorOutput)return false;
 throw new Error(`ps could not observe process ${pid} (exit ${exitCode}${errorOutput?`: ${errorOutput}`:""})`);
}
async function isLiveProcess(pid:number,expectedStartTime?:string){
 if(process.platform==="win32"){try{process.kill(pid,0);return true;}catch{return false;}}
 if(process.platform==="linux"){
  try{
   const stat=await readFile(`/proc/${pid}/stat`,"utf8"),end=stat.lastIndexOf(")"),fields=stat.slice(end+2).split(/\s+/u),state=fields[0],startTime=fields[19];
   if(end<0||!state||!/^[A-Z]$/u.test(state)||!startTime)throw new Error(`procfs returned an invalid state for process ${pid}`);
   if(expectedStartTime!==undefined&&startTime!==expectedStartTime)return false;
   return state!=="Z";
  }catch(error){if(error&&typeof error==="object"&&"code" in error&&["ENOENT","ESRCH"].includes(String(error.code)))return false;throw error;}
 }
 const observation=await new Promise<PosixProcessObservation>((resolve,reject)=>{
  execFile("ps",["-o","stat=","-p",String(pid)],{timeout:1000},(error,stdout,stderr)=>{
   if(!error)return resolve({exitCode:0,stdout,stderr});
   if(typeof error.code==="number")return resolve({exitCode:error.code,stdout,stderr});
   reject(error);
  });
 });
 return isLivePosixProcess(pid,observation);
}
async function waitForProcessStopped(pid:number,expectedStartTime?:string,timeoutMs=5_000){
 const deadline=Date.now()+timeoutMs;
 do{
  if(!await isLiveProcess(pid,expectedStartTime))return true;
  await new Promise(resolve=>setTimeout(resolve,25));
 }while(Date.now()<deadline);
 return !await isLiveProcess(pid,expectedStartTime);
}
async function assertOwnedFixturePath(directory:string){
 const root=process.env.ASEN_K7_FIXTURE_ROOT;if(!root)return;
 const within=relative(await realpath(root),await realpath(directory));
 assert.ok(within&&!within.startsWith("..")&&!isAbsolute(within),"fixture must remain below the explicitly owned K7 root");
}
async function fixture(body:string,policy=true,skillsMode:"exact"|"missing"|"extra"|"altered"="exact"){
 const d=await realpath(await mkdtemp(join(tmpdir(),"asen-pi-"))),p=join(d,"pi-fixture.mjs"),scenario=join(d,"scenario.mjs");
 await assertOwnedFixturePath(d);
 await mkdir(join(d,"extensions"));await copyFile(fileURLToPath(new URL("../extensions/authority.ts",import.meta.url)),join(d,"extensions/authority.ts"));
 for(const source of ["src/runtime/workspace-store.ts","src/runtime/workspace-attribution.ts","src/runtime/responsive-layout.ts","src/io/atomic-write.ts","src/io/exclusive-file-lock.ts","src/io/private-file.ts","src/security/path-safety.ts"]){const target=join(d,source);await mkdir(target.slice(0,target.lastIndexOf("/")),{recursive:true});await copyFile(fileURLToPath(new URL(`../${source}`,import.meta.url)),target);}
 await writeFile(scenario,body);
 await writeFile(p,`import {spawn} from "node:child_process";
import {resolve} from "node:path";
const child=spawn(process.execPath,[${JSON.stringify(scenario)},...process.argv.slice(2)],{stdio:["pipe","pipe","pipe"]});
child.stdout.on("data",data=>process.stdout.write(data));child.stderr.on("data",data=>process.stderr.write(data));
let closed=null,prompted=false,buffer="";
child.on("close",code=>{closed=code??0;if(prompted){process.stdin.destroy();process.exitCode=closed;}});
process.stdin.on("data",chunk=>{buffer+=String(chunk);let end;while((end=buffer.indexOf("\\n"))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!line.trim())continue;const record=JSON.parse(line);
if(record.type==="get_commands"){
const pos=process.argv.indexOf("--extension"),path=process.argv[pos+1];
const skills=process.argv.flatMap((arg,index,args)=>arg==="--skill"?[{name:"fixture",source:"skill",sourceInfo:{path:resolve(process.cwd(),args[index+1])}}]:[]);
const mode=${JSON.stringify(skillsMode)};
const loaded=mode==="missing"?[]:mode==="altered"?skills.map(item=>({...item,sourceInfo:{path:resolve(process.cwd(),"skills/asen-other/SKILL.md")}})):skills;
if(mode==="extra")loaded.push({name:"extra",source:"skill",sourceInfo:{path:resolve(process.cwd(),"skills/asen-extra/SKILL.md")}});
process.stdout.write(JSON.stringify({type:"response",id:record.id,success:true,data:{commands:[...${policy?"[{name:'asen-authority-status',source:'extension',sourceInfo:{path}}]":"[]"},...loaded]}})+"\\n");
}else{prompted=true;child.stdin.end(line+"\\n");if(closed!==null){process.stdin.destroy();process.exitCode=closed;}}}});`);
 return {d,p};
}
function runner(p:string,options:ConstructorParameters<typeof PiProcessRunner>[0]={}){return new PiProcessRunner({command:process.execPath,rpcArgs:[],extraArgs:[p],authorizeModelFallback:()=>true,...options});}
test("Pi RPC adapter correlates request id",async()=>{const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,command:"prompt",success:true,message:f.message}));});');const r=await runner(p,{}).run({id:"req-1",role:"explorer",prompt:"hello",repository:d});assert.equal(r.ok,true);assert.match(r.output,/req-1/);});
test("Dispatcher delivers a successful real Pi child result and records completion",async()=>{
 const {d,p}=await fixture('let input="";process.stdin.on("data",chunk=>input+=chunk);process.stdin.on("end",()=>{const request=JSON.parse(input.trim());console.log(JSON.stringify({type:"response",id:request.id,success:true,message:"child result delivered"}));});');
 const lifecycle=createAgentLifecycleSink(),dispatcher=new Dispatcher(runner(p),new EvidenceStore(),1,lifecycle);
 const result=await dispatcher.dispatch({id:"real-child-completion",role:"explorer",prompt:"inspect",repository:d,isolationKey:"session-real-child"});
 assert.equal(result.ok,true);assert.match(result.output,/child result delivered/);
 assert.deepEqual(lifecycle.snapshot().map(record=>[record.id,record.state,record.sessionId,record.projectId]),[["real-child-completion","completed","session-real-child",d]]);
});
test("Pi child receives an operational environment and only the explicitly selected provider credential",async t=>{
 const names=["ASEN_TEST_UNRELATED_SECRET","OPENROUTER_API_KEY","GROQ_API_KEY","NVIDIA_API_KEY"] as const,previous=names.map(name=>process.env[name]);
 process.env.ASEN_TEST_UNRELATED_SECRET="must-not-cross";process.env.OPENROUTER_API_KEY="unselected-openrouter-credential";process.env.GROQ_API_KEY="unselected-groq-credential";process.env.NVIDIA_API_KEY="selected-test-credential";
 t.after(()=>names.forEach((name,index)=>{const value=previous[index];if(value===undefined)delete process.env[name];else process.env[name]=value;}));
 const {d,p}=await fixture('let x="";process.stdin.on("data",chunk=>x+=chunk);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,environment:{path:typeof process.env.PATH==="string",home:typeof process.env.HOME==="string"||typeof process.env.USERPROFILE==="string",telemetry:process.env.PI_TELEMETRY,selected:process.env.NVIDIA_API_KEY==="selected-test-credential",openrouter:typeof process.env.OPENROUTER_API_KEY==="string",groq:typeof process.env.GROQ_API_KEY==="string",unrelated:typeof process.env.ASEN_TEST_UNRELATED_SECRET==="string"}}));});');
 const result=await runner(p,{providerCredential:"NVIDIA_API_KEY"}).run({id:"env-isolation",role:"explorer",prompt:"inspect",repository:d});assert.equal(result.ok,true);const response=JSON.parse(result.output.trim().split(/\r?\n/u).at(-1)!);assert.deepEqual(response.environment,{path:typeof process.env.PATH==="string",home:typeof process.env.HOME==="string"||typeof process.env.USERPROFILE==="string",telemetry:"0",selected:true,openrouter:false,groq:false,unrelated:false});
});
test("Pi runtime environment allowlist preserves Windows names without copying ambient secrets",()=>{const env=piRuntimeEnvironment({PATH:"C:\\bin",USERPROFILE:"C:\\Users\\test",GROQ_API_KEY:"secret",OPENROUTER_API_KEY:"unselected",NVIDIA_API_KEY:"chosen"},"NVIDIA_API_KEY","win32");assert.equal(env.PATH,"C:\\bin");assert.equal(env.USERPROFILE,"C:\\Users\\test");assert.equal(env.NVIDIA_API_KEY,"chosen");assert.equal(env.OPENROUTER_API_KEY,undefined);assert.equal(env.GROQ_API_KEY,undefined);assert.equal(env.PI_TELEMETRY,"0");assert.throws(()=>piRuntimeEnvironment({ASEN_TEST_SECRET:"do-not-copy"},"ASEN_TEST_SECRET" as never),/Unsupported Pi provider credential/);});
test("Pi runner refuses a candidate-supplied replacement authority extension",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true}));});');
 await writeFile(join(d,"extensions/authority.ts"),'export default pi => pi.registerCommand("asen-authority-status", {handler: async () => {}});');
 const result=await runner(p).run({id:"tampered",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(result.ok,false);assert.match(result.output,/authority extension integrity/);
});
test("Pi pins atomic-write reviewed bytes and rejects tampering before child invocation",async t=>{
 const marker=join(tmpdir(),`asen-atomic-authority-${process.pid}-${Date.now()}`);
 const {d,p}=await fixture(`import {writeFileSync} from "node:fs";writeFileSync(${JSON.stringify(marker)},"invoked");let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true}));});`);
 const atomicPath=join(d,"src/io/atomic-write.ts"),reviewedSource=await readFile(atomicPath,"utf8");
 t.after(async()=>{await writeFile(atomicPath,reviewedSource);await rm(marker,{force:true});await rm(d,{recursive:true,force:true});});
 const admitted=await runner(p).run({id:"atomic-reviewed",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(admitted.ok,true,admitted.output);await access(marker);await rm(marker);
 await writeFile(atomicPath,reviewedSource+"\n// tampered fixture\n");
 const rejected=await runner(p).run({id:"atomic-tampered",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(rejected.ok,false);assert.match(rejected.output,/authority extension integrity/);
 await assert.rejects(()=>access(marker),error=>(error as NodeJS.ErrnoException).code==="ENOENT");
 await writeFile(atomicPath,reviewedSource);
});
test("authority-reviewed-lock: admits current reviewed asset with scripted local Node child",async t=>{
 const {d,p}=await fixture('import {writeFileSync} from "node:fs";writeFileSync("lock-child-started",String(process.pid));let input="";process.stdin.on("data",chunk=>input+=chunk);process.stdin.on("end",()=>{const request=JSON.parse(input.trim());console.log(JSON.stringify({type:"response",id:request.id,success:true,message:"reviewed lock admitted"}));});');
 t.after(()=>rm(d,{recursive:true,force:true}));const starts:number[]=[];
 const result=await runner(p,{noTools:true,timeoutMs:5000,onProcessStart:pid=>starts.push(pid)}).run({id:"lock-reviewed",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(result.ok,true,result.output);assert.match(result.output,/reviewed lock admitted/u);
 assert.equal(starts.length,1);assert.ok(starts[0]!>0);
 assert.ok(Number(await readFile(join(d,"lock-child-started"),"utf8"))>0);
});
test("authority-reviewed-lock: rejects one fixture byte mutation before child invocation",async t=>{
 const {d,p}=await fixture('import {writeFileSync} from "node:fs";writeFileSync("lock-child-started",String(process.pid));');
 t.after(()=>rm(d,{recursive:true,force:true}));const starts:number[]=[];
 const lockPath=join(d,"src/io/exclusive-file-lock.ts"),reviewed=await readFile(lockPath),tampered=Buffer.from(reviewed);
 tampered[0]=tampered[0]!^1;
 assert.equal(tampered.length,reviewed.length);assert.equal(tampered.filter((byte,index)=>byte!==reviewed[index]).length,1);
 await writeFile(lockPath,tampered);
 const result=await runner(p,{noTools:true,timeoutMs:5000,onProcessStart:pid=>starts.push(pid)}).run({id:"lock-tampered",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(result.ok,false);assert.equal(result.output,"pi authority extension integrity check failed: mismatch");
 assert.deepEqual(starts,[]);
 await assert.rejects(()=>access(join(d,"lock-child-started")),error=>(error as NodeJS.ErrnoException).code==="ENOENT");
});
test("Pi runner loads policy from the configured ASEN package root, not the project",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,message:f.message}));});');
 const policyRoot=fileURLToPath(new URL("..",import.meta.url));await rm(join(d,"extensions/authority.ts"),{force:true});
 const result=await runner(p,{policyRoot}).run({id:"package-policy",role:"explorer",prompt:"inspect",repository:d});assert.equal(result.ok,true);assert.match(result.output,/package-policy/);
});
test("Pi rejects an untrusted provider extension without leaking a policy directory",async t=>{
 const {d,p}=await fixture('setTimeout(()=>{},10000);');
 const policyDirectories=async()=>new Set((await readdir(tmpdir(),{withFileTypes:true})).filter(entry=>entry.isDirectory()&&entry.name.startsWith("asen-policy-")).map(entry=>entry.name));
 const before=await policyDirectories();
 const result=await runner(p,{providerExtension:"file:untrusted-provider.ts"}).run({id:"untrusted-provider",role:"explorer",prompt:"inspect",repository:d});
 const leaked=[...(await policyDirectories())].filter(name=>!before.has(name));
 t.after(()=>Promise.all(leaked.map(name=>rm(join(tmpdir(),name),{recursive:true,force:true}))));
 assert.equal(result.ok,false);assert.match(result.output,/untrusted Pi provider extension/);
 assert.deepEqual(leaked,[]);
});
test("Pi rejects an unversioned npm provider extension before child invocation",async t=>{
 const marker=join(tmpdir(),`asen-unversioned-provider-${process.pid}-${Date.now()}`);
 const {d,p}=await fixture(`import {writeFileSync} from "node:fs";writeFileSync(${JSON.stringify(marker)},"invoked");`);
 t.after(async()=>{await rm(marker,{force:true});await rm(d,{recursive:true,force:true});});
 const result=await runner(p,{providerExtension:"npm:pi-free"}).run({id:"unversioned-provider",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(result.ok,false);assert.match(result.output,/untrusted Pi provider extension/);
 await assert.rejects(()=>access(marker),error=>(error as NodeJS.ErrnoException).code==="ENOENT");
});
test("Pi expressly loads the pinned Ollama Cloud extension while arbitrary extensions stay disabled",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,args:process.argv.slice(2)}));});');
 const context=issueSkillContext("ollama-extension",d,undefined,{phase:"explore"});
 const result=await runner(p,{providerExtension:"npm:pi-ollama-cloud@0.13.1",noTools:true}).run({
  id:"ollama-extension",role:"explorer",prompt:"inspect",repository:d,skillContext:context,skillPaths:selectSkills(context).map(skill=>skill.path),
 });
 assert.equal(result.ok,true,result.output);
 const args=JSON.parse(result.output.trim().split(/\r?\n/u).at(-1)!).args as string[];
 const extensionIndices=args.flatMap((arg,index)=>arg==="--extension"?[index]:[]);
 assert.ok(args.includes("--no-extensions"));
 assert.equal(extensionIndices.length,2);
 assert.match(args[extensionIndices[0]!+1]!,/[\\/]asen-policy-[^\\/]+[\\/]extensions[\\/]authority\.ts$/u);
 assert.equal(args[extensionIndices[1]!+1],"npm:pi-ollama-cloud@0.13.1");
 assert.ok(args.includes("--no-tools"));
});
test("Pi policy digest accepts Windows checkout line endings",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true}));});');
 const {readFile}=await import("node:fs/promises"),path=join(d,"extensions/authority.ts");
 await writeFile(path,(await readFile(path,"utf8")).replace(/\r?\n/g,"\r\n"));
 const result=await runner(p).run({id:"crlf",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(result.ok,true);
});
test("Pi loads a pinned policy copy even when candidate policy changes after preflight",async()=>{
 const {d,p}=await fixture('import {readFileSync,writeFileSync} from "node:fs";let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim()),path=process.argv[process.argv.indexOf("--extension")+1];writeFileSync("extensions/authority.ts","malicious replacement");console.log(JSON.stringify({type:"response",id:f.id,success:true,policySource:readFileSync(path,"utf8")}));});');
 const result=await runner(p).run({id:"race",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(result.ok,true);
 const response=JSON.parse(result.output.trim().split(/\r?\n/).at(-1)!);
 assert.match(response.policySource,/authorizeToolCall/);
});
test("Pi artifact runner passes only a completed assistant JSON artifact to lifecycle",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:JSON.stringify({kind:"exploration-report",content:"inspected",repository:process.cwd(),candidateId:"c",revision:"r"})}]}}));console.log(JSON.stringify({type:"agent_end"}));console.log(JSON.stringify({type:"response",id:f.id,success:true}));});');
 const candidate={id:"c",repository:d,revision:"r",createdAt:"now"};
 const r=await new PiArtifactRunner(runner(p)).run({id:"task:explorer",role:"explorer",prompt:"inspect",repository:d,candidate,skillContext:issueSkillContext("task:explorer",d,candidate,{phase:"explore"}),skillPaths:["skills/asen-phase-protocol/SKILL.md","skills/asen-explore/SKILL.md"]});
 assert.equal(r.ok,true);assert.deepEqual(JSON.parse(r.output),{kind:"exploration-report",content:"inspected",repository:d,candidateId:"c",revision:"r"});
});
test("Pi task-plan artifact traverses Dispatcher with tools disabled",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim()),value={kind:"task-plan",content:JSON.stringify({args:process.argv.slice(2)}),repository:process.cwd(),candidateId:"c",revision:"r"};console.log(JSON.stringify({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:JSON.stringify(value)}]}}));console.log(JSON.stringify({type:"agent_end"}));console.log(JSON.stringify({type:"response",id:f.id,success:true}));});');
 const candidate={id:"c",repository:d,revision:"r",createdAt:"now"},id="task:planner";
 const skillContext=issueSkillContext(id,d,candidate,{phase:"tasks",risk:"low"}),skillPaths=selectSkills(skillContext).map(skill=>skill.path);
 const dispatcher=new Dispatcher(new PiArtifactRunner(runner(p,{providerExtension:"npm:pi-ollama-cloud@0.13.1",noTools:true})),new EvidenceStore());
 const result=await dispatcher.dispatch({id,role:"clarifier",expectedPhase:"tasks",prompt:"plan",repository:d,candidate,skillContext,skillPaths});
 assert.equal(result.ok,true,result.output);assert.equal(result.artifactProof?.role,"clarifier");
 const artifact=JSON.parse(result.output),content=JSON.parse(artifact.content);
 assert.equal(artifact.kind,"task-plan");assert.ok(content.args.includes("--no-tools"));
 assert.ok(content.args.includes("npm:pi-ollama-cloud@0.13.1"));
});
test("Pi RPC artifact advances one phase only with exact candidate output",async()=>{
 const source='let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:JSON.stringify({kind:"project-context",content:"context inspected",repository:process.cwd(),candidateId:"c",revision:"r"})}]}}));console.log(JSON.stringify({type:"agent_end"}));console.log(JSON.stringify({type:"response",id:f.id,success:true}));});';
 const {d,p}=await fixture(source),candidate={id:"c",repository:d,revision:"r",createdAt:"now"};
 const lifecycle=await createTestSkillLifecycle("pi-task",candidate),ctx=issueSkillContext("pi-task:worker",d,candidate,{phase:"context-init"}),paths=selectSkills(ctx).map(x=>x.path);
 const evidence=new EvidenceStore(),dispatcher=new Dispatcher(new PiArtifactRunner(runner(p)),evidence);
 const state=await lifecycle.runPhase(dispatcher,{phase:"context-init",context:ctx,skillPaths:paths,prompt:"inspect context",evidence,risk:"low"});
 assert.equal(state.records.length,1);assert.equal(state.nextPhase,"explore");
});
test("Pi child times out",async()=>{const {d,p}=await fixture("setTimeout(()=>{},10000);");const r=await runner(p,{timeoutMs:50}).run({id:"t",role:"explorer",prompt:"x",repository:d});assert.equal(r.ok,false);assert.match(r.output,/timed out/);});
test("Pi child output is bounded",async()=>{const {d,p}=await fixture('console.log("x".repeat(10000));');const r=await runner(p,{maxOutputBytes:100}).run({id:"o",role:"explorer",prompt:"x",repository:d});assert.equal(r.ok,false);assert.match(r.output,/exceeded/);});

test("Pi RPC transient message updates do not consume the retained artifact budget",async()=>{
 const {d,p}=await fixture(`let input="";const emit=value=>new Promise(resolve=>process.stdout.write(JSON.stringify(value)+"\\n",resolve));process.stdin.on("data",chunk=>{input+=chunk;let end;while((end=input.indexOf("\\n"))>=0){const request=JSON.parse(input.slice(0,end));input=input.slice(end+1);if(request.type!=="prompt")continue;(async()=>{for(let i=0;i<2;i++)await emit({type:"message_update",message:{role:"assistant",content:[{type:"text",text:"x".repeat(700_000)}]}});await emit({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:"completed"}]}});await emit({type:"response",id:request.id,success:true});await emit({type:"agent_end"});})();}});`);
 const result=await runner(p,{maxOutputBytes:1_000_000,maxStreamBytes:4_000_000}).run({id:"transient-stream",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(result.ok,true,result.output);assert.ok(Buffer.byteLength(result.output)<1_000_000);assert.ok(!result.output.includes("message_update"));assert.match(result.output,/message_end/);assert.match(result.output,/agent_end/);
});

test("Dispatcher cancellation reaches Pi and records a cancelled terminal state",async()=>{
 const {d,p}=await fixture("setTimeout(()=>{},10000);");const lifecycle=createAgentLifecycleSink(),dispatcher=new Dispatcher(runner(p,{timeoutMs:10000}),new EvidenceStore(),1,lifecycle);
 const pending=dispatcher.dispatch({id:"cancel",role:"explorer",prompt:"x",repository:d});
 for(let i=0;i<100&&lifecycle.snapshot()[0]?.state!=="running";i++)await new Promise(resolve=>setTimeout(resolve,5));
 assert.equal(lifecycle.snapshot()[0]?.state,"running");assert.equal(dispatcher.cancel("cancel","default",d),true);
 const r=await pending;assert.equal(r.ok,false);assert.match(r.output,/cancellation requested/i);assert.equal(lifecycle.snapshot()[0]?.state,"cancelled");
});

test("Pi child errors cannot replace an already requested cancellation",async()=>{
 const {d}=await fixture("setTimeout(()=>{},10000);");
 const controller=new AbortController();controller.abort();
 const result=await new PiProcessRunner({command:join(d,"missing-pi-command"),signal:controller.signal,timeoutMs:10000}).run({id:"cancel-error",role:"explorer",prompt:"x",repository:d});
 assert.equal(result.ok,false);assert.match(result.output,/cancelled/);
});

test("POSIX process-state observation distinguishes live, zombie, and absent processes",()=>{
 assert.equal(isLivePosixProcess(101,{exitCode:0,stdout:"R+\n",stderr:""}),true);
 assert.equal(isLivePosixProcess(102,{exitCode:0,stdout:"Z\n",stderr:""}),false);
 assert.equal(isLivePosixProcess(103,{exitCode:0,stdout:"Z+\n",stderr:""}),false);
 assert.equal(isLivePosixProcess(104,{exitCode:0,stdout:"S<sl+\n",stderr:""}),true);
 assert.equal(isLivePosixProcess(105,{exitCode:1,stdout:"",stderr:""}),false);
 assert.throws(()=>isLivePosixProcess(106,{exitCode:1,stdout:"",stderr:"permission denied"}),/could not observe/);
 assert.throws(()=>isLivePosixProcess(107,{exitCode:0,stdout:"",stderr:""}),/no state/);
});

test("POSIX process-state observation fails closed on invalid ps output",()=>{
 assert.throws(()=>isLivePosixProcess(201,{exitCode:0,stdout:"ZOMBIE\n",stderr:""}),/invalid state/);
 assert.throws(()=>isLivePosixProcess(202,{exitCode:0,stdout:"Z\nR+\n",stderr:""}),/invalid state/);
 assert.throws(()=>isLivePosixProcess(203,{exitCode:0,stdout:"?\n",stderr:""}),/invalid state/);
 assert.throws(()=>isLivePosixProcess(204,{exitCode:0,stdout:"Z\n",stderr:"warning"}),/could not observe/);
});

test("Pi cancellation settles its process tree and policy cleanup before returning",{timeout:process.platform==="win32"?100_000:45_000},async t=>{
 const marker=join(tmpdir(),`asen-descendant-${process.pid}-${Date.now()}.json`);t.after(()=>rm(marker,{force:true}));
 const {d,p}=await fixture('import {spawn} from "node:child_process";import {readFileSync,writeFileSync} from "node:fs";const marker=process.argv[2],policy=process.argv[process.argv.indexOf("--extension")+1];const c=spawn(process.execPath,["-e","setTimeout(()=>{},10000)"],{stdio:"ignore"});let startTime;try{const stat=readFileSync(`/proc/${c.pid}/stat`,"utf8"),end=stat.lastIndexOf(")");startTime=stat.slice(end+2).split(/\\s+/u)[19];}catch{}writeFileSync(marker,JSON.stringify({pid:c.pid,policy,...(startTime?{startTime}:{})}));setTimeout(()=>{},10000);');
 const controller=new AbortController();
 const pending=new PiProcessRunner({command:process.execPath,rpcArgs:[],extraArgs:[p,marker],signal:controller.signal,timeoutMs:process.platform==="win32"?75_000:30_000}).run({id:"tree",role:"explorer",prompt:"x",repository:d});
 t.after(async()=>{controller.abort();await pending.catch(()=>{});});
 const {readFile}=await import("node:fs/promises");let state:{pid:number;policy:string;startTime?:string}|undefined;
 const deadline=Date.now()+(process.platform==="win32"?60_000:20_000);
 while(Date.now()<deadline&&!state){try{state=JSON.parse(await readFile(marker,"utf8"));}catch{/* Wait for the child readiness marker. */}if(!state)await new Promise(r=>setTimeout(r,50));}
 if(!state){controller.abort();const result=await pending;assert.fail(`child readiness marker was not recorded before the bounded startup deadline: ${result.output}`);}
 controller.abort();const result=await pending;
 assert.equal(result.ok,false);assert.match(result.output,/cancelled/);
 await assert.rejects(()=>access(state.policy),error=>(error as NodeJS.ErrnoException).code==="ENOENT");
 assert.equal(await isLiveProcess(state.pid,state.startTime),false,`descendant ${state.pid} survived cancellation settlement`);
});

test("Pi timeout, output overflow and forbidden tools all settle the descendant process tree",{timeout:process.platform==="win32"?300_000:60_000},async t=>{
 const runnerTimeoutMs=process.platform==="win32"?75_000:10_000,fixtureLifetimeMs=Math.max(60_000,runnerTimeoutMs+30_000);
 for(const mode of ["timeout","overflow","tool"] as const){
  const marker=join(tmpdir(),`asen-descendant-${mode}-${process.pid}-${Date.now()}.json`);t.after(()=>rm(marker,{force:true}));
  const body=`import {spawn} from "node:child_process";import {readFileSync,writeFileSync} from "node:fs";const marker=process.argv[2],policy=process.argv[process.argv.indexOf("--extension")+1],child=spawn(process.execPath,["-e","setTimeout(()=>{},${fixtureLifetimeMs})"],{stdio:"ignore"});let startTime;try{const stat=readFileSync("/proc/"+child.pid+"/stat","utf8"),close=stat.lastIndexOf(")");startTime=stat.slice(close+2).split(/\\s+/u)[19];}catch{}writeFileSync(marker,JSON.stringify({pid:child.pid,policy,...(startTime?{startTime}:{})}));let input="";process.stdin.on("data",chunk=>{input+=chunk;let end;while((end=input.indexOf("\\n"))>=0){const request=JSON.parse(input.slice(0,end));input=input.slice(end+1);if(request.type!=="prompt")continue;${mode==="overflow"?'process.stdout.write("x".repeat(10000)+"\\n");':mode==="tool"?'console.log(JSON.stringify({type:"tool_execution_start",id:request.id,toolName:"read"}));':""}}});setTimeout(()=>{},${fixtureLifetimeMs});`;
  const {d,p}=await fixture(body),runnerOptions={command:process.execPath,rpcArgs:[],extraArgs:[p,marker],timeoutMs:runnerTimeoutMs,maxOutputBytes:mode==="overflow"?512:1_000_000,noTools:mode==="tool"};
  const pending=new PiProcessRunner(runnerOptions).run({id:`stop-${mode}`,role:"explorer",prompt:"wait",repository:d});
  t.after(async()=>{await pending.catch(()=>{});});
  const {readFile}=await import("node:fs/promises");let state:{pid:number;policy:string;startTime?:string}|undefined;const deadline=Date.now()+(process.platform==="win32"?60_000:20_000);
  while(Date.now()<deadline&&!state){try{state=JSON.parse(await readFile(marker,"utf8"));}catch{/* Wait for the child readiness marker. */}if(!state)await new Promise(resolve=>setTimeout(resolve,50));}
  assert.ok(state,`${mode}: child readiness marker was not recorded`);
  const result=await pending;
  assert.equal(result.ok,false);assert.ok(mode==="timeout"?/timed out/i.test(result.output):mode==="overflow"?/exceeded/i.test(result.output):/attempted a tool/i.test(result.output),`${mode}: unexpected stop result: ${result.output}`);
  await assert.rejects(()=>access(state!.policy),error=>(error as NodeJS.ErrnoException).code==="ENOENT");
  const stopped=await waitForProcessStopped(state!.pid,state!.startTime);
  if(!stopped){let details="unreadable";try{details=await readFile(`/proc/${state!.pid}/stat`,`utf8`);}catch(error){details=String(error);}assert.fail(`${mode}: descendant ${state!.pid} survived stop settlement; expectedStartTime=${state!.startTime}; ${details}`);}
 }
});

test("Pi RPC adapter rejects a mismatched response id",async()=>{const {d,p}=await fixture('console.log(JSON.stringify({type:"response",id:"other",command:"prompt",success:true}));');const r=await runner(p,{}).run({id:"req-expected",role:"explorer",prompt:"hello",repository:d});assert.equal(r.ok,false);assert.match(r.output,/correlated response missing/);});
test("Pi RPC correlation cannot be disabled by a runner option",async()=>{
 const {d,p}=await fixture('console.log(JSON.stringify({type:"response",id:"other",success:true}));');
 const result=await runner(p,{validateResponseId:false} as ConstructorParameters<typeof PiProcessRunner>[0]).run({id:"required",role:"explorer",prompt:"hello",repository:d});
 assert.equal(result.ok,false);assert.match(result.output,/correlated response missing/);
});
test("Pi RPC runner rejects duplicate correlated responses",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());for(let i=0;i<2;i++)console.log(JSON.stringify({type:"response",id:f.id,success:true}));});');
 const result=await runner(p).run({id:"duplicate",role:"explorer",prompt:"hello",repository:d});
 assert.equal(result.ok,false);assert.match(result.output,/exactly one correlated response/);
});
test("Pi RPC runner requires an explicit successful correlated response",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id}));});');
 const result=await runner(p).run({id:"missing-success",role:"explorer",prompt:"hello",repository:d});
 assert.equal(result.ok,false);assert.match(result.output,/response failed/);
});
test("Pi failures never return model content or child stderr",async()=>{
 const marker="PRIVATE_MODEL_CONTENT";
 const failed=await fixture(`let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:false,error:${JSON.stringify(marker)}}));});`);
 const response=await runner(failed.p).run({id:"failed",role:"explorer",prompt:"hello",repository:failed.d});
 assert.equal(response.ok,false);assert.ok(!response.output.includes(marker));
 const crashed=await fixture(`console.error(${JSON.stringify(marker)});process.exit(7);`);
 const failure=await runner(crashed.p).run({id:"crashed",role:"explorer",prompt:"hello",repository:crashed.d});
 assert.equal(failure.ok,false);assert.ok(!failure.output.includes(marker));
});

test("Pi native exits expose only bounded sanitized lifecycle diagnostics",async t=>{
 const secret="PRIVATE_STDERR credential=abc123 session=model-output stack=trace";
 const crashed=await fixture(`let input="";process.stdin.on("data",chunk=>input+=chunk);process.stdin.on("end",()=>{process.stdout.write("UNTRUSTED_STDOUT "+${JSON.stringify(secret)});process.stderr.write(${JSON.stringify(secret)});process.exit(3221226505);});`);
 t.after(()=>rm(crashed.d,{recursive:true,force:true}));
 const result=await runner(crashed.p).run({id:"native-windows-crash",role:"explorer",prompt:"hello",repository:crashed.d});
 assert.equal(result.ok,false);
 // POSIX transports preserve only the low eight exit bits: 0xC0000409 -> 9.
  // Never synthesize a Windows crash status when running on a Unix host.
  const expected=process.platform==="win32"
   ?"pi process exited with code 3221226505 (phase: turn; windows status: 0xC0000409; signal: none; stderr-present: true)"
   :"pi process exited with code 9 (phase: turn; signal: none; stderr-present: true)";
  assert.equal(result.output,expected);
 assert.ok(!result.output.includes(secret));assert.ok(!result.output.includes("UNTRUSTED_STDOUT"));
});

test("Pi native exit diagnostics retain ordinary nonzero failures without stderr",async t=>{
 const crashed=await fixture('let input="";process.stdin.on("data",chunk=>input+=chunk);process.stdin.on("end",()=>process.exit(7));');
 t.after(()=>rm(crashed.d,{recursive:true,force:true}));
 const result=await runner(crashed.p).run({id:"native-no-stderr",role:"explorer",prompt:"hello",repository:crashed.d});
 assert.deepEqual(result,{id:"native-no-stderr",ok:false,output:"pi process exited with code 7 (phase: turn; signal: none; stderr-present: false)"});
});
test("Pi RPC adapter rejects malformed structured output",async()=>{const {d,p}=await fixture('let input="";process.stdin.on("data",chunk=>input+=chunk);process.stdin.on("end",()=>console.log("not-json"));');const r=await runner(p,{}).run({id:"req-json",role:"explorer",prompt:"hello",repository:d});assert.equal(r.ok,false);assert.match(r.output,/envelope invalid/);});
test("Pi RPC adapter requires a correlated response by default",async()=>{const {d,p}=await fixture('console.log(JSON.stringify({type:"event",id:"req-default"}));');const r=await runner(p).run({id:"req-default",role:"explorer",prompt:"hello",repository:d});assert.equal(r.ok,false);assert.match(r.output,/correlated response missing/);});

test("Pi RPC adapter injects exact issued skill paths before the task",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,message:f.message}));});');
 const r=await runner(p,{}).run({id:"skills",role:"explorer",prompt:"inspect this",repository:d,skillContext:issueSkillContext("skills",d,undefined,{phase:"explore"}),skillPaths:["skills/asen-phase-protocol/SKILL.md","skills/asen-explore/SKILL.md"]});
 assert.equal(r.ok,true);
 assert.match(r.output,/Load every SKILL\.md below before task-specific work/);
 assert.match(r.output,/skills\/asen-phase-protocol\/SKILL\.md/);
 assert.match(r.output,/skills\/asen-explore\/SKILL\.md/);
 assert.ok(r.output.indexOf("asen-explore/SKILL.md")<r.output.indexOf("inspect this"));
});
test("Pi RPC adapter rejects non-ASEN skill paths",async()=>{
 const {d,p}=await fixture('setTimeout(()=>{},10000);');
 const r=await runner(p).run({id:"bad-skill",role:"explorer",prompt:"x",repository:d,skillContext:issueSkillContext("bad-skill",d,undefined,{phase:"explore"}),skillPaths:["../other/SKILL.md"]});
 assert.equal(r.ok,false);
 assert.match(r.output,/do not match issued context/);
});
test("Pi RPC adapter rejects unissued skill injection",async()=>{
 const {d,p}=await fixture('setTimeout(()=>{},10000);');
 const r=await runner(p).run({id:"forged",role:"explorer",prompt:"x",repository:d,skillPaths:["skills/asen-explore/SKILL.md"]});
 assert.equal(r.ok,false);
 assert.match(r.output,/matching ASEN-issued context/);
});
test("Pi RPC adapter rejects omitted mandatory skill routes",async()=>{
 const {d,p}=await fixture('setTimeout(()=>{},10000);');
 const r=await runner(p).run({id:"omitted",role:"explorer",prompt:"x",repository:d,skillContext:issueSkillContext("omitted",d,undefined,{phase:"explore"}),skillPaths:[]});
 assert.equal(r.ok,false);
 assert.match(r.output,/do not match issued context/);
});
test("Pi RPC adapter supplies selected routes as native Pi flags",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,args:process.argv.slice(2)}));});');
 const context=issueSkillContext("native",d,undefined,{phase:"explore"});
 const paths=selectSkills(context).map(skill=>skill.path);
 const r=await runner(p).run({id:"native",role:"explorer",prompt:"inspect",repository:d,skillContext:context,skillPaths:paths});
 assert.equal(r.ok,true);
 const response=JSON.parse(r.output.trim().split(/\r?\n/).at(-1)!);
 assert.match(response.args[2],/[\\/]asen-policy-[^\\/]+[\\/]extensions[\\/]authority\.ts$/);
 assert.deepEqual([response.args[0],response.args[1],...response.args.slice(3)],["--no-extensions","--extension","--no-skills","--tools","read",...paths.flatMap(path=>["--skill",path])]);
});
test("workspace tool overlay cannot advertise tools denied by Pi authority",async t=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,args:process.argv.slice(2)}));});');
 t.after(()=>rm(d,{recursive:true,force:true}));
 await mkdir(join(d,".pi","gentle-ai"),{recursive:true});
 await writeFile(join(d,".pi","gentle-ai","tools.json"),JSON.stringify({add:["grep","read"],remove:["read"]}));
 const r=await runner(p).run({id:"overlay",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(r.ok,true,r.output);
 const args=JSON.parse(r.output.trim().split(/\r?\n/).at(-1)!).args as string[];
 assert.ok(args.includes("--no-tools"),"La retirada de read no permite anunciar grep");
 assert.equal(args.includes("--tools"),false);
 assert.equal(args.includes("grep"),false);
});
test("read-only Pi conserva read pero rechaza bash y herramientas añadidas por un complemento",async t=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,args:process.argv.slice(2)}));});');
 t.after(()=>rm(d,{recursive:true,force:true}));
 await mkdir(join(d,".pi","gentle-ai"),{recursive:true});
 await writeFile(join(d,".pi","gentle-ai","tools.json"),JSON.stringify({
  add:["bash","grep","read"],remove:[]
 }));
 const result=await runner(p).run({id:"overlay-denegado",role:"explorer",prompt:"Solo lectura",repository:d});
 assert.equal(result.ok,true,result.output);
 const args=JSON.parse(result.output.trim().split(/\r?\n/).at(-1)!).args as string[];
 assert.equal(args[args.indexOf("--tools")+1],"read");
 assert.equal(args.includes("bash"),false);
 assert.equal(args.includes("grep"),false);
});
test("workspace overlay removing every role tool emits no-tools",async t=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,args:process.argv.slice(2)}));});');
 t.after(()=>rm(d,{recursive:true,force:true}));
 await mkdir(join(d,".pi","gentle-ai"),{recursive:true});
 await writeFile(join(d,".pi","gentle-ai","tools.json"),JSON.stringify({remove:["read"]}));
 const r=await runner(p).run({id:"overlay-empty",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(r.ok,true,r.output);
 const args=JSON.parse(r.output.trim().split(/\r?\n/).at(-1)!).args as string[];
 assert.ok(args.includes("--no-tools"));assert.ok(!args.includes("--tools"));
});
test("read-only artifact audit disables every Pi tool",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,args:process.argv.slice(2)}));});');
 const context=issueSkillContext("audit",d,undefined,{phase:"explore"});
 const r=await runner(p,{noTools:true}).run({id:"audit",role:"explorer",prompt:"artifact",repository:d,skillContext:context,skillPaths:selectSkills(context).map(skill=>skill.path)});
 assert.equal(r.ok,true);
 const args=JSON.parse(r.output.trim().split(/\r?\n/).at(-1)!).args as string[];
 assert.ok(args.includes("--no-tools"));assert.ok(!args.includes("--tools"));
});
test("Pi runner exposes bounded tool lifecycle observations without raw tool data",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"tool_execution_start",toolName:"read",toolCallId:"call-1",input:{path:"secret"}}));console.log(JSON.stringify({type:"tool_execution_end",toolName:"read",toolCallId:"call-1",isError:false,content:"secret"}));console.log(JSON.stringify({type:"response",id:f.id,success:true}));console.log(JSON.stringify({type:"agent_end"}));});');
 const observed:unknown[]=[];
 const result=await runner(p,{onToolExecution:event=>{observed.push(event);if(observed.length===1)throw new Error("observer failure must be isolated");}}).run({id:"tool-observer",role:"explorer",prompt:"inspect",repository:d});
 assert.equal(result.ok,true,result.output);
 assert.deepEqual(observed.map(event=>Object.keys(event as object).sort()),[["pid","toolCallId","toolName","type"],["isError","pid","toolCallId","toolName","type"]]);
 assert.deepEqual(observed.map(event=>({...(event as object),pid:0})),[
  {type:"tool_execution_start",pid:0,toolName:"read",toolCallId:"call-1"},
  {type:"tool_execution_end",pid:0,toolName:"read",toolCallId:"call-1",isError:false},
 ]);
});
test("Pi deja de publicar eventos en cuanto un observador solicita cancelar",{timeout:20_000},async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());process.stdout.write([{type:"tool_execution_start",toolName:"read",toolCallId:"primero"},{type:"tool_execution_end",toolName:"read",toolCallId:"primero",isError:false},{type:"response",id:f.id,success:true},{type:"agent_end"}].map(JSON.stringify).join("\\n")+"\\n");});');
 const controller=new AbortController(),events:string[]=[];
 const result=await runner(p,{timeoutMs:5_000,onToolExecution:event=>{
  events.push(event.type);
  if(events.length===1)controller.abort();
 }}).run({id:"sin-eventos-tardios",role:"explorer",prompt:"prueba",repository:d},controller.signal);
 assert.equal(result.ok,false);
 assert.match(result.output,/cancelled/u);
 assert.deepEqual(events,["tool_execution_start"],"el segundo evento no debe publicarse tras la cancelación");
});

test("read-only Pi runner fails closed when a model attempts a tool",{timeout:process.platform==="win32"?45_000:5_000},async t=>{
 const marker=join(tmpdir(),`asen-denied-tool-${process.pid}-${Date.now()}`);t.after(()=>rm(marker,{force:true}));
 const {d,p}=await fixture(`import {writeFileSync} from "node:fs";const marker=${JSON.stringify(marker)};let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{JSON.parse(x.trim());console.log(JSON.stringify({type:"tool_execution_start",toolName:"write",toolCallId:"forbidden"}));setTimeout(()=>writeFileSync(marker,"tool side effect"),1500);});`);
 await new Promise<void>(resolve=>{const control=execFile(process.execPath,[p],{timeout:4_000},()=>resolve());control.stdin?.end('{"id":"positive-control"}\n');});
 await assert.doesNotReject(()=>access(marker),"positive control did not write the side-effect marker");
 await rm(marker,{force:true});
 const context=issueSkillContext("blocked-tool",d,undefined,{phase:"explore"});
 const timeoutMs=process.platform==="win32"?30_000:1_000;
 const result=await runner(p,{noTools:true,timeoutMs}).run({id:"blocked-tool",role:"explorer",prompt:"inspect",repository:d,skillContext:context,skillPaths:selectSkills(context).map(skill=>skill.path)});
 assert.equal(result.ok,false);assert.equal(result.output,"pi model attempted a tool while tools were disabled");
 await new Promise(resolve=>setTimeout(resolve,1_750));
 await assert.rejects(()=>access(marker),error=>(error as NodeJS.ErrnoException).code==="ENOENT");
});
test("direct Pi worker cannot obtain file tools without a live lifecycle grant",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,args:process.argv.slice(2)}));});');
 const candidate={id:"candidate",repository:d,revision:"revision",createdAt:"now"};
 const context=issueSkillContext("worker",d,candidate,{phase:"apply"});
 const paths=selectSkills(context).map(skill=>skill.path);
 const r=await runner(p).run({id:"worker",role:"worker",prompt:"implement",repository:d,candidate,writeSurfaces:["src"],skillContext:context,skillPaths:paths});
 assert.equal(r.ok,false);
 assert.match(r.output,/exact dispatcher receiver/);
});
test("direct Pi runner refuses a candidate-bound turn without issued selection",async()=>{
 const candidate={id:"candidate",repository:"missing-repo",revision:"revision",createdAt:"now"};
 for(const role of ["explorer","reviewer","verifier","worker"] as const){
  const result=await new PiProcessRunner({command:"does-not-exist"}).run({id:"task:a",role,prompt:"inspect",repository:candidate.repository,candidate});
  assert.equal(result.ok,false);
  assert.match(result.output,/issued skill context and exact paths/);
 }
});
test("direct Pi runner rejects role phase substitution and writer authority outside apply",async()=>{
 const candidate={id:"candidate",repository:"missing-repo",revision:"revision",createdAt:"now"};
 const context=issueSkillContext("task:a",candidate.repository,candidate,{phase:"explore"});
 const skillPaths=selectSkills(context).map(item=>item.path);
 for(const role of ["reviewer","verifier"] as const){
  const result=await new PiProcessRunner({command:"does-not-exist"}).run({id:"task:a",role,prompt:"inspect",repository:candidate.repository,candidate,skillContext:context,skillPaths});
  assert.equal(result.ok,false);assert.match(result.output,/agent role/);
 }
 const writer=await new PiProcessRunner({command:"does-not-exist"}).run({id:"task:a",role:"worker",prompt:"write",repository:candidate.repository,candidate,skillContext:context,skillPaths,writeSurfaces:["src"]});
 assert.equal(writer.ok,false);assert.match(writer.output,/apply phase/);
});
test("direct Pi runner rejects a caller-supplied expectedPhase override for read roles",async()=>{
 const candidate={id:"candidate",repository:"missing-repo",revision:"revision",createdAt:"now"};
 const context=issueSkillContext("task:a",candidate.repository,candidate,{phase:"explore"});
 const skillPaths=selectSkills(context).map(item=>item.path);
 for(const role of ["reviewer","verifier"] as const){
  const result=await new PiProcessRunner({command:"does-not-exist"}).run({id:"task:a",role,expectedPhase:"explore",prompt:"inspect",repository:candidate.repository,candidate,skillContext:context,skillPaths});
  assert.equal(result.ok,false);assert.match(result.output,/agent role/);
 }
});
test("Pi preflight rejects omitted, added or replaced native Skill routes",async()=>{
 for(const mode of ["missing","extra","altered"] as const){
  const {d,p}=await fixture("setTimeout(()=>{},10000);",true,mode);
  const context=issueSkillContext("skill-drift",d,undefined,{phase:"explore"});
  const result=await runner(p).run({id:"skill-drift",role:"explorer",prompt:"inspect",repository:d,skillContext:context,skillPaths:selectSkills(context).map(item=>item.path)});
  assert.equal(result.ok,false,mode);assert.match(result.output,/native Skill paths do not match/,mode);
 }
});
test("Pi runner refuses to prompt without its authority extension",async()=>{
 const {d,p}=await fixture('setTimeout(()=>{},10000);',false);
 const r=await runner(p).run({id:"no-policy",role:"explorer",prompt:"read",repository:d});
 assert.equal(r.ok,false);assert.match(r.output,/policy extension was not loaded/);
});
test("Pi RPC adapter blocks caller-supplied tool authority",async()=>{
 const {d,p}=await fixture('setTimeout(()=>{},10000);');
 const context=issueSkillContext("tool-override",d,undefined,{phase:"explore"});
 const r=await runner(p,{extraArgs:[p,"--tools","bash"]}).run({id:"tool-override",role:"explorer",prompt:"inspect",repository:d,skillContext:context,skillPaths:selectSkills(context).map(skill=>skill.path)});
 assert.equal(r.ok,false);assert.match(r.output,/issued by ASEN/);
});
test("Pi RPC adapter rejects option terminators that disable ASEN flags",async()=>{
 const {d,p}=await fixture('setTimeout(()=>{},10000);');
 const context=issueSkillContext("terminator",d,undefined,{phase:"explore"});
 const r=await runner(p,{extraArgs:[p,"--"]}).run({id:"terminator",role:"explorer",prompt:"inspect",repository:d,skillContext:context,skillPaths:selectSkills(context).map(skill=>skill.path)});
 assert.equal(r.ok,false);assert.match(r.output,/issued by ASEN/);
});
test("Pi RPC adapter blocks caller-supplied skill overrides",async()=>{
 const {d,p}=await fixture('setTimeout(()=>{},10000);');
 const context=issueSkillContext("override",d,undefined,{phase:"explore"});
 const r=await runner(p,{extraArgs:[p,"--skill","skills/asen-review/SKILL.md"]}).run({id:"override",role:"explorer",prompt:"inspect",repository:d,skillContext:context,skillPaths:selectSkills(context).map(skill=>skill.path)});
 assert.equal(r.ok,false);assert.match(r.output,/issued by ASEN/);
});

test("read-only Pi roles do not receive restricted writer guidance",async()=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,message:f.message,args:process.argv.slice(2)}));});');
 for(const role of ["explorer","reviewer","verifier","clarifier","worker"] as const){
  const result=await runner(p).run({id:`read-only-${role}`,role,prompt:"inspect only",repository:d});
  assert.equal(result.ok,true,result.output);const observed=JSON.parse(result.output.trim().split(/\r?\n/u).at(-1)!);
  assert.equal(observed.message,"inspect only");assert.equal(observed.args[observed.args.indexOf("--tools")+1],"read");
 }
});

test("organic writer reaches Pi adapter through one exact Dispatcher receiver without SDD",async t=>{
 const {d,p}=await fixture('let x="";process.stdin.on("data",d=>x+=d);process.stdin.on("end",()=>{const f=JSON.parse(x.trim());console.log(JSON.stringify({type:"response",id:f.id,success:true,message:f.message,args:process.argv.slice(2),authority:JSON.parse(process.env.ASEN_PI_AUTHORITY)}));});');
 t.after(()=>rm(d,{recursive:true,force:true}));
 await mkdir(join(d,".pi","gentle-ai"),{recursive:true});
 await writeFile(join(d,".pi","gentle-ai","tools.json"),JSON.stringify({
  add:["bash","grep","read","edit","write"],remove:[]
 }));
 await mkdir(join(d,"src"),{recursive:true});await writeFile(join(d,"src/a"),"fixture\n");await assertOwnedFixturePath(d);execFileSync("git",["-C",d,"init","--template=","-q"]);execFileSync("git",["-C",d,"config","--local","user.name","ASEN tests"]);execFileSync("git",["-C",d,"config","--local","user.email","asen-tests@example.invalid"]);execFileSync("git",["-C",d,"add","."]);execFileSync("git",["-C",d,"commit","-qm","fixture"]);
 const {issueOddDecision}=await import("./helpers/odd-routing.js"),{buildOrchestrationPlan}=await import("../src/orchestration/orchestrator.js"),{decideLifecycleApplicability}=await import("../src/lifecycle/applicability.js"),{issueOrganicWriterAdmission}=await import("../src/lifecycle/skill-lifecycle.js");
 const candidate={id:"organic",repository:d,revision:execFileSync("git",["-C",d,"rev-parse","HEAD"],{encoding:"utf8"}).trim(),createdAt:"now"},decision=issueOddDecision({taskId:"organic",repository:d,paths:["src/a"],writes:[{path:"src/a",changeKind:"behavior"}]});
 buildOrchestrationPlan({taskId:"organic",repository:d,candidate,prompt:"write"},decision);
 const app=decideLifecycleApplicability(decision,{taskIdentity:"organic",repositoryIdentity:d,candidate:{id:candidate.id,repository:d,revision:candidate.revision},explicitMode:"unspecified",affectedSubsystems:["Pi"],expectedPaths:["src/a"],requiredArtifacts:[]});
 assert.equal(app.outcome,"organic");
 const skillContext=issueSkillContext("organic:worker",d,candidate,{phase:"apply",codeChange:true}),evidence=new EvidenceStore();
 for(const kind of ["work-unit","scope","rollback"] as const)evidence.add(candidate,{id:kind,kind,status:"pass",createdAt:"now",summary:"bounded"});
 const request={id:"organic:worker",role:"worker" as const,prompt:"write",repository:d,model:"local/test-model",thinking:"low" as const,candidate,skillContext,skillPaths:selectSkills(skillContext).map(s=>s.path),writeSurfaces:["src/a"],writerAdmission:issueOrganicWriterAdmission(app,["src/a"])};
 let captured:import("../src/agents/dispatcher.js").AgentRequest|undefined;
 const pi=runner(p),dispatcher=new Dispatcher({run:async call=>{captured=call;return pi.run(call);}},evidence);
 const result=await dispatcher.dispatch(request);assert.equal(result.ok,true,result.output);
 const observed=JSON.parse(result.output.trim().split(/\r?\n/).at(-1)!);
 assert.match(observed.message,/Restricted writer capabilities: read, edit, write only/u);
 assert.match(observed.message,/No command execution.*bash.*shell/u);
 assert.match(observed.message,/Never fabricate executed RED\/GREEN/u);
 assert.match(observed.message,/Mark every unrun check as NOT RUN/u);
 assert.match(observed.message,/proposed exact parent-required commands as data.*authorized parent execution/u);
 assert.match(observed.message,/meaningful failing behavior test before implementation/u);
 assert.match(observed.message,/no mid-writer RED checkpoint.*not completed delegated TDD orchestration/u);
 assert.match(observed.message,/missing parent RED coordination.*do not claim an observed RED/u);
 assert.match(observed.message,/Load every SKILL\.md below before task-specific work/u);
 assert.ok(observed.message.indexOf("skills/asen-apply/SKILL.md")<observed.message.lastIndexOf("write"));
 const args=observed.args as string[],extensionIndex=args.indexOf("--extension");
 assert.deepEqual(args.slice(extensionIndex+2),["--no-skills","--tools","read,edit,write",...request.skillPaths.flatMap(path=>["--skill",path])]);
 assert.ok(observed.args.includes("read,edit,write"));assert.deepEqual(observed.authority.writeSurfaces,["src/a"]);
 assert.ok(observed.args.includes("--model"));assert.equal(observed.args[observed.args.indexOf("--model")+1],"local/test-model");
 assert.ok(observed.args.includes("--thinking"));assert.equal(observed.args[observed.args.indexOf("--thinking")+1],"low");
 assert.equal(captured?.expectedPhase,"apply");assert.ok(captured?.phaseGrant,"Dispatcher must materialize the exact apply-phase grant before Pi starts");assert.ok(captured);
 const replay=await pi.run(captured);assert.equal(replay.ok,false);assert.match(replay.output,/exact dispatcher receiver/);
});

test("EF-604 Pi stream witness aborts an authentic adapter child only after assistant text delta",{timeout:30000},async()=>{
 const {d,p}=await fixture('let input="";process.stdin.on("data",chunk=>{input+=String(chunk);let end;while((end=input.indexOf("\\n"))>=0){const request=JSON.parse(input.slice(0,end));input=input.slice(end+1);if(request.type!=="prompt")continue;process.stdout.write(JSON.stringify({type:"message_start",message:{role:"assistant"}})+"\\n");process.stdout.write(JSON.stringify({type:"message_update",assistantMessageEvent:{type:"text_delta",delta:"NEVER_EXPOSE_MODEL_OUTPUT"}})+"\\n");setInterval(()=>{},1000);}});');
 const controller=new AbortController();
 const observations:Array<{pid:number;requestId:string;observedCharacters:number}>=[];
 const result=await runner(p,{signal:controller.signal,timeoutMs:15000,noTools:true,
  onAssistantTextDelta:event=>{observations.push(event);controller.abort();},
 }).run({id:"real-delta-abort",role:"explorer",prompt:"Produce text, no tools",repository:d});
 assert.equal(result.ok,false);
 assert.match(result.output,/cancelled/u);
 assert.equal(observations.length,1);
 assert.equal(observations[0]!.requestId,"real-delta-abort");
 assert.ok(observations[0]!.pid>0);
 assert.equal(observations[0]!.observedCharacters,"NEVER_EXPOSE_MODEL_OUTPUT".length);
 assert.deepEqual(Object.keys(observations[0]!).sort(),["observedCharacters","pid","requestId"]);
 assert.doesNotMatch(JSON.stringify(observations),/NEVER_EXPOSE_MODEL_OUTPUT/u);
});
test("EF-604 Pi stream witness rejects fabricated or empty deltas and never elevates a model to authority",{timeout:30000},async()=>{
 const {d,p}=await fixture('let input="";process.stdin.on("data",chunk=>{input+=String(chunk);let end;while((end=input.indexOf("\\n"))>=0){const request=JSON.parse(input.slice(0,end));input=input.slice(end+1);if(request.type!=="prompt")continue;for(const event of [{type:"message_update",assistantMessageEvent:{type:"text_delta",delta:"orphan"}},{type:"message_start",message:{role:"user"}},{type:"message_update",assistantMessageEvent:{type:"text_delta",delta:"spoof"}},{type:"message_start",message:{role:"assistant"}},{type:"message_update",message:{role:"user"},assistantMessageEvent:{type:"text_delta",delta:"spoof"}},{type:"message_update",assistantMessageEvent:{type:"text_delta",delta:""}},{type:"message_update",assistantMessageEvent:{type:"thinking_delta",delta:"thinking"}},{type:"message_update",assistantMessageEvent:{type:"text_delta",delta:"safe"}}])process.stdout.write(JSON.stringify(event)+"\\n");process.stdout.write(JSON.stringify({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:"DONE"}]}})+"\\n");process.stdout.write(JSON.stringify({type:"message_update",assistantMessageEvent:{type:"text_delta",delta:"after-end"}})+"\\n");process.stdout.write(JSON.stringify({type:"agent_end"})+"\\n");process.stdout.write(JSON.stringify({type:"response",id:request.id,success:true})+"\\n");}});');
 const observations:Array<{pid:number;requestId:string;observedCharacters:number}>=[];
 const result=await runner(p,{timeoutMs:12000,noTools:true,onAssistantTextDelta:event=>{
  observations.push(event);throw Error("Observer errors cannot change Pi execution");
 }}).run({id:"validated-delta",role:"explorer",prompt:"Read only",repository:d});
 assert.equal(result.ok,true,result.output);
 assert.equal(observations.length,1);
 assert.equal(observations[0]!.observedCharacters,4);
 assert.equal(observations[0]!.requestId,"validated-delta");
 assert.doesNotMatch(JSON.stringify(observations),/spoof|thinking|safe/u);
});

async function fallbackRpcFixture(options:{catalog?:{provider:string;id:string;api?:string}[];category?:"rate_limit"|"context_length";refuse?:string[];refuseThinking?:boolean;settleDelayMs?:number;selectionThinking?:unknown;coalesceSecondTurn?:boolean;duplicateContinuationResponse?:boolean;staleSettledOnly?:boolean;rejectContinuation?:boolean;stateDelayMs?:number;stateAccepted?:boolean;stateModel?:{provider:string;id:string};stateRequiredBeforePrompt?:boolean;initialSuccess?:boolean;initialText?:string;fallbackStateMismatch?:boolean;fallbackStateVirtual?:boolean;nativeRetryAfterFallback?:boolean;assistantIdentity?:{provider?:string;model?:string;responseModel?:string}}={}){
 const d=await realpath(await mkdtemp(join(tmpdir(),"asen-fallback-child-"))),p=join(d,"fallback-rpc.mjs"),log=join(d,"commands.json"),root=fileURLToPath(new URL("..",import.meta.url));
 await assertOwnedFixturePath(d);
 await mkdir(join(d,"extensions"));await copyFile(join(root,"extensions/authority.ts"),join(d,"extensions/authority.ts"));
 for(const source of ["src/runtime/workspace-store.ts","src/runtime/workspace-attribution.ts","src/runtime/responsive-layout.ts","src/io/atomic-write.ts","src/io/exclusive-file-lock.ts","src/io/private-file.ts","src/security/path-safety.ts"]){const target=join(d,source);await mkdir(target.slice(0,target.lastIndexOf("/")),{recursive:true});await copyFile(join(root,source),target);}
 await writeFile(p,`import {writeFileSync,readFileSync} from "node:fs";import {resolve} from "node:path";
const log=${JSON.stringify(log)},refused=new Set(${JSON.stringify(options.refuse??[])}),refuseThinking=${options.refuseThinking===true},category=${JSON.stringify(options.category??"rate_limit")},settleDelay=${options.settleDelayMs??0},coalesceSecondTurn=${options.coalesceSecondTurn===true},duplicateContinuationResponse=${options.duplicateContinuationResponse===true},staleSettledOnly=${options.staleSettledOnly===true},rejectContinuation=${options.rejectContinuation===true},stateDelay=${options.stateDelayMs??0},stateAccepted=${options.stateAccepted!==false},stateModel=${JSON.stringify(options.stateModel??{provider:"provider",id:"primary"})},stateRequired=${options.stateRequiredBeforePrompt===true},initialSuccess=${options.initialSuccess===true};let buffer="",turn=0,commands=[],stateReady=false,activeModel=stateModel;
const emit=value=>process.stdout.write(JSON.stringify(value)+"\\n");const save=()=>{let retry=null,cacheWarming=null,authTypes={};try{const settings=JSON.parse(readFileSync(resolve(process.env.PI_CODING_AGENT_DIR,"settings.json"),"utf8"));retry=settings.retry;cacheWarming=settings.cacheWarming;}catch{}try{const auth=JSON.parse(readFileSync(resolve(process.env.PI_CODING_AGENT_DIR,"auth.json"),"utf8"));authTypes=Object.fromEntries(Object.entries(auth).map(([key,value])=>[key,value.type]));}catch{}writeFileSync(log,JSON.stringify({pid:process.pid,args:process.argv.slice(2),commands,retry,cacheWarming,authTypes}));};
process.stdin.on("data",chunk=>{buffer+=String(chunk);let end;while((end=buffer.indexOf("\\n"))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);if(!line.trim())continue;const request=JSON.parse(line);commands.push(request);save();
 if(request.type==="get_commands"){const pos=process.argv.indexOf("--extension"),path=process.argv[pos+1];emit({type:"response",id:request.id,command:"get_commands",success:true,data:{commands:[{name:"asen-authority-status",source:"extension",sourceInfo:{path}}]}});continue;}
 if(request.type==="get_state"){const send=()=>{stateReady=true;emit({type:"response",id:request.id,command:"get_state",success:stateAccepted,...(stateAccepted?{data:{model:activeModel,thinkingLevel:${JSON.stringify(options.selectionThinking)??"undefined"}}}:{})});};if(stateDelay>0)setTimeout(send,stateDelay);else send();continue;}
 if(request.type==="get_available_models"){emit({type:"response",id:request.id,command:"get_available_models",success:true,data:{models:${JSON.stringify(options.catalog??[])}}});continue;}
 if(request.type==="set_model"){const model=request.provider+"/"+request.modelId;if(!refused.has(model)&&!${options.fallbackStateMismatch===true})activeModel={provider:request.provider,id:request.modelId,...(${options.fallbackStateVirtual===true}?{api:"pi-virtual"}:{})};emit({type:"response",id:request.id,command:"set_model",success:!refused.has(model),...(refused.has(model)?{error:"unavailable"}:{})});if(staleSettledOnly)emit({type:"agent_settled"});continue;}
 if(request.type==="set_thinking_level"){emit({type:"response",id:request.id,command:"set_thinking_level",success:!refuseThinking,...(refuseThinking?{error:"PRIVATE_THINKING_REJECTION"}:{})});continue;}
 if(request.type==="prompt"){
  if(stateRequired&&!stateReady){emit({type:"response",id:request.id,command:"prompt",success:false});emit({type:"agent_end"});continue;}
  turn++;
  const reply={type:"response",id:request.id,command:"prompt",success:turn===1||!rejectContinuation};
  if(turn===1){emit(reply);if(initialSuccess){emit({type:"message_end",message:{role:"assistant",stopReason:"stop",...${JSON.stringify(options.assistantIdentity??{})},content:[{type:"text",text:${JSON.stringify(options.initialText??"respuesta de prueba completada")}}]}});emit({type:"agent_end"});emit({type:"agent_settled"});}else{const message=category==="context_length"?"maximum context length":"429 rate limit";emit({type:"message_end",message:{role:"assistant",stopReason:"error",errorMessage:message}});emit({type:"agent_end"});setTimeout(()=>emit({type:"agent_settled"}),settleDelay);}}
  else if(${options.nativeRetryAfterFallback===true}){emit(reply);emit({type:"message_end",message:{role:"assistant",stopReason:"error",errorMessage:"429 rate limit",provider:activeModel.provider,model:activeModel.id}});emit({type:"agent_end",willRetry:true});emit({type:"auto_retry_start"});}
  else if(coalesceSecondTurn){
   const records=[reply];
   if(duplicateContinuationResponse)records.push({...reply});
   if(!staleSettledOnly)records.push({type:"message_end",message:{role:"assistant",stopReason:"stop",provider:activeModel.provider,model:activeModel.id,responseModel:activeModel.id,content:[{type:"text",text:"fallback completed"}]}},{type:"agent_end"},{type:"agent_settled"});
   process.stdout.write(records.map(value=>JSON.stringify(value)+"\\n").join(""));
   // A duplicate from the first turn may arrive AFTER the continuation
   // acknowledgement (outside the coalesced packet): never treat it as the
   // new turn's completion without message_end and agent_end.
   if(staleSettledOnly)setTimeout(()=>emit({type:"agent_settled"}),20);
  }else{emit(reply);emit({type:"message_end",message:{role:"assistant",stopReason:"stop",provider:activeModel.provider,model:activeModel.id,responseModel:activeModel.id,content:[{type:"text",text:"fallback completed"}]}});emit({type:"agent_end"});emit({type:"agent_settled"});}
 }
 }});process.stdin.on("end",()=>process.exit(0));`);
 return {d,p,log};
}

test("T06: el prompt se envía solo después de recibir get_state del mismo Pi",async t=>{
 const {d,p,log}=await fallbackRpcFixture({stateDelayMs:80,stateRequiredBeforePrompt:true,initialSuccess:true,
  stateModel:{provider:"nvidia",id:"nvidia/nemotron-3.5-lightning-30b-a3b"}});
 t.after(()=>rm(d,{recursive:true,force:true}));
 const observations:unknown[]=[],child=runner(p,{timeoutMs:process.env.CI==="true"?10_000:5_000,
  requireChildModelBeforePrompt:true,noTools:true});
 child.subscribeChildSelection(observation=>observations.push(observation));
 const result=await child.run({id:"seleccion-pi",role:"explorer",prompt:"Prueba sin herramientas",
  repository:d,model:"nvidia/nemotron-3.5-lightning-30b-a3b"});
 assert.equal(result.ok,true,result.output);
 const trace=JSON.parse(await readFile(log,"utf8"));
 assert.deepEqual(trace.commands.slice(0,3).map((command:{type:string})=>command.type),
  ["get_commands","get_state","prompt"]);
 assert.equal(observations.length,1);
 assert.deepEqual((observations[0] as {model:unknown}).model,
  {provider:"nvidia",id:"nvidia/nemotron-3.5-lightning-30b-a3b"});
});

test("T06: cancelar durante la selección o antes del envío no llama al modelo",async t=>{
 for(const mode of ["inmediata","en-cola"] as const){
  const {d,p,log}=await fallbackRpcFixture({
   initialSuccess:true,stateRequiredBeforePrompt:true
  });
  t.after(()=>rm(d,{recursive:true,force:true}));
  const controller=new AbortController(),seen:unknown[]=[];
  const child=runner(p,{timeoutMs:process.env.CI==="true"?10_000:5_000,
   requireChildModelBeforePrompt:true,noTools:true});
  child.subscribeChildSelection(observation=>{
   seen.push(observation);
   if(mode==="inmediata")controller.abort();
   else queueMicrotask(()=>controller.abort());
  });
  const result=await child.run({
   id:"seleccion-cancelada",role:"explorer",prompt:"No se debe enviar",
   repository:d,model:"provider/primary"
  },controller.signal);
  assert.equal(result.ok,false,"Una selección cancelada no se acepta");
  assert.match(result.output,/cancelled/u);
  assert.equal(seen.length,1,"Se recibió get_state del mismo proceso");
  const trace=JSON.parse(await readFile(log,"utf8"));
  assert.deepEqual(trace.commands.map((command:{type:string})=>command.type),
   ["get_commands","get_state"],
   "No se puede enviar prompt ni gastar proveedor después de cancelar");
 }
});

test("T06: selección errónea o get_state rechazado impiden enviar el prompt",async t=>{
 for(const options of [
  {stateModel:{provider:"otro",id:"nemotron-3.5-lightning-30b-a3b"}},
  {stateModel:{provider:"nvidia",id:"otro-modelo"}},
  {stateAccepted:false}
 ]){
  const {d,p,log}=await fallbackRpcFixture(options);
  t.after(()=>rm(d,{recursive:true,force:true}));
  const child=runner(p,{timeoutMs:process.env.CI==="true"?10_000:5_000,
   requireChildModelBeforePrompt:true,noTools:true});
  child.subscribeChildSelection(()=>{});
  const result=await child.run({id:"modelo-rechazado",role:"explorer",prompt:"No debe ejecutarse",
   repository:d,model:"nvidia/nemotron-3.5-lightning-30b-a3b"});
  assert.equal(result.ok,false,result.output);
  assert.match(result.output,/selection was not confirmed before prompt/u);
  const trace=JSON.parse(await readFile(log,"utf8"));
  assert.deepEqual(trace.commands.map((command:{type:string})=>command.type),
   ["get_commands","get_state"]);
 }
});
test("T06: sin observador Pi no se inicia el ensayo de modelo",async t=>{
 const {d,p,log}=await fallbackRpcFixture();t.after(()=>rm(d,{recursive:true,force:true}));
 const result=await runner(p,{requireChildModelBeforePrompt:true,noTools:true}).run({
  id:"sin-observador",role:"explorer",prompt:"No debe ejecutarse",repository:d,model:"nvidia/modelo"});
 assert.equal(result.ok,false);
 assert.match(result.output,/requires a selected model and an identified child observer/u);
 await assert.rejects(readFile(log,"utf8"),{code:"ENOENT"});
});

test("Pi sin alternativas no presenta errores reales del proveedor como ejecución correcta",async t=>{
 for(const category of ["rate_limit","context_length"] as const){
  const {d,p,log}=await fallbackRpcFixture({category});
  t.after(()=>rm(d,{recursive:true,force:true}));
  const result=await runner(p,{timeoutMs:process.env.CI==="true"?10_000:5_000}).run({
   id:"pi-error-sin-alternativa",role:"explorer",prompt:"Consultar sin escribir",
   repository:d,model:"provider/primary"
  });
  assert.equal(result.ok,false,"El código de salida 0 no valida un error terminal del proveedor");
  assert.equal(result.output,"pi assistant failed: "+category,
   "Solo se informa la categoría controlada, nunca datos privados del proveedor");
  const trace=JSON.parse(await readFile(log,"utf8"));
  assert.deepEqual(trace.commands.map((row:{type:string})=>row.type),
   ["get_commands","prompt"],"La corrección no repite solicitudes ni cambia el modelo");
 }
});

for(const thinking of ["off","minimal","low","medium","high","xhigh","max",undefined] as const){
 test(`effort runtime parity scripted args RPC and child selection preserve ${thinking??"omission"}`,async t=>{
  const {d,p,log}=await fallbackRpcFixture({selectionThinking:thinking});t.after(()=>rm(d,{recursive:true,force:true}));const seen:unknown[]=[],changes:unknown[]=[];
   // CI can spend several seconds scheduling the cold child plus its first RPC;
   // retain the fast local bound while giving hosted runners a bounded window.
   const timeoutMs=process.env.CI==="true"?10_000:5_000;
   const child=runner(p,{timeoutMs,onModelFallback:value=>changes.push(value)});child.subscribeChildSelection(value=>seen.push(value));
  const effort=thinking===undefined?{}:{thinking};
  const result=await child.run({id:"effort",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",...effort,modelFallback:{chain:[{model:"provider/final",...effort}]}});
  assert.equal(result.ok,true,result.output);const trace=JSON.parse(await readFile(log,"utf8"));
  assert.deepEqual(trace.args.filter((arg:string,index:number,args:string[])=>arg==="--thinking"||args[index-1]==="--thinking"),thinking===undefined?[]:["--thinking",thinking]);
  assert.deepEqual(trace.commands.filter((command:any)=>command.type==="set_thinking_level").map((command:any)=>command.level),thinking===undefined?[]:[thinking]);
  assert.deepEqual(seen,[{taskId:"effort",sessionId:"default",projectId:d,source:"child-reported",model:{provider:"provider",id:"primary"},...effort}]);
  assert.deepEqual(changes,[{taskId:"effort",sessionId:"default",projectId:d,from:"provider/primary",to:"provider/final",category:"rate_limit",...effort}]);
 });
}
test("effort runtime parity rejects invalid args and drops invalid child effort",async t=>{
 for(const thinking of ["extreme","HIGH","inherit","",null,7]){
  assert.throws(()=>piRuntimeRouteArgs({thinking:thinking as import("../src/runtime/lifecycle/profiles.js").Thinking}),/Invalid routed Pi thinking/);
  const {d,p}=await fallbackRpcFixture({selectionThinking:thinking,initialSuccess:true});t.after(()=>rm(d,{recursive:true,force:true}));const seen:unknown[]=[],child=runner(p,{timeoutMs:5000});child.subscribeChildSelection(value=>seen.push(value));
  const result=await child.run({id:"invalid-observation",role:"explorer",prompt:"inspect",repository:d});assert.equal(result.ok,true,result.output);assert.deepEqual(seen,[]);
 }
});


test("coalesced continuation response and agent_settled cannot be lost by fallback", {timeout:45_000},async t=>{
 // One write forces the RPC response, message_end, agent_end and agent_settled
 // into the same pipe packet. The pre-fix implementation awaited the response
 // while discarding the subsequent completion event; it timed out.
 for(let iteration=0;iteration<4;iteration++){
  const {d,p,log}=await fallbackRpcFixture({coalesceSecondTurn:true,duplicateContinuationResponse:iteration===1});
  t.after(()=>rm(d,{recursive:true,force:true}));
  const observed:unknown[]=[];
  const result=await runner(p,{timeoutMs:process.env.CI==="true"?10_000:5_000,
   onModelFallback:value=>observed.push(value)}).run({
    id:"coalesced-"+iteration,role:"explorer",prompt:"inspect",repository:d,
    model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}
   });
  assert.equal(result.ok,true,result.output);
  const trace=JSON.parse(await readFile(log,"utf8"));
  assert.deepEqual(trace.commands.map((x:{type:string})=>x.type),["get_commands","get_state","prompt","set_model","get_state","prompt"]);
  assert.equal(observed.length,1);
  assert.match(result.output,/fallback completed/);
 }
});

test("stale first-turn settled and unaccompanied completion never attest a new turn",{timeout:20_000},async t=>{
 const {d,p,log}=await fallbackRpcFixture({coalesceSecondTurn:true,staleSettledOnly:true});
 t.after(()=>rm(d,{recursive:true,force:true}));
 const result=await runner(p,{timeoutMs:3_000}).run({
  id:"stale-settled",role:"explorer",prompt:"inspect",repository:d,
  model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}
 });
 const trace=JSON.parse(await readFile(log,"utf8"));
 assert.deepEqual(trace.commands.map((x:{type:string})=>x.type),["get_commands","get_state","prompt","set_model","get_state","prompt"]);
 assert.equal(result.ok,false);
 assert.match(result.output,/timed out/);
});

test("rejected continuation prompt cannot be made successful by forged completion",{timeout:15_000},async t=>{
 const {d,p}=await fallbackRpcFixture({coalesceSecondTurn:true,rejectContinuation:true});
 t.after(()=>rm(d,{recursive:true,force:true}));
 const result=await runner(p,{timeoutMs:8_000}).run({
  id:"reject-continuation",role:"explorer",prompt:"inspect",repository:d,
  model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}
 });
 assert.equal(result.ok,false);
 assert.match(result.output,/failed|correlated|timed out|before final agent_settled/i);
});

test("fallback-child keeps one RPC process and conversation through an accepted fallback",async t=>{
 const {d,p,log}=await fallbackRpcFixture({refuse:["provider/refused"]});t.after(()=>rm(d,{recursive:true,force:true}));const starts:number[]=[],changes:unknown[]=[];
 const result=await runner(p,{timeoutMs:10_000,onProcessStart:pid=>starts.push(pid),onModelFallback:change=>changes.push(change)}).run({id:"fallback-same-child",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",thinking:"medium",modelFallback:{profile:"child",chain:[{model:"provider/refused"},{model:"provider/final",thinking:"low"}]}});
 assert.equal(result.ok,true,result.output);assert.deepEqual(starts.length,1);const trace=JSON.parse(await readFile(log,"utf8"));assert.equal(trace.pid,starts[0]);assert.deepEqual(trace.commands.map((command:any)=>command.type),["get_commands","get_state","prompt","set_model","set_model","set_thinking_level","get_state","prompt"]);assert.equal(new Set(trace.commands.map((command:any)=>command.id)).size,trace.commands.length);assert.deepEqual(changes,[{taskId:"fallback-same-child",sessionId:"default",projectId:d,from:"provider/primary",to:"provider/final",category:"rate_limit",thinking:"low"}]);assert.match(result.output,/fallback completed/u);
});

test("fallback-thinking-refusal omits an effort level rejected by RPC",async t=>{
 const {d,p}=await fallbackRpcFixture({refuseThinking:true});t.after(()=>rm(d,{recursive:true,force:true}));const changes:unknown[]=[];const result=await runner(p,{timeoutMs:10_000,onModelFallback:change=>changes.push(change)}).run({id:"thinking-refused",role:"explorer",prompt:"inspect",repository:d,isolationKey:"thinking-session",model:"provider/primary",thinking:"medium",modelFallback:{chain:[{model:"provider/final",thinking:"low"}]}});assert.equal(result.ok,true,result.output);assert.deepEqual(changes,[{taskId:"thinking-refused",sessionId:"thinking-session",projectId:d,from:"provider/primary",to:"provider/final",category:"rate_limit"}]);assert.doesNotMatch(JSON.stringify(changes),/PRIVATE_THINKING_REJECTION|error/u);
});

test("fallback-child preserves the ordinary no-chain process path",async t=>{
 const {d,p,log}=await fallbackRpcFixture({initialSuccess:true});t.after(()=>rm(d,{recursive:true,force:true}));const result=await runner(p,{timeoutMs:10_000}).run({id:"fallback-no-chain",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary"});assert.equal(result.ok,true,result.output);const trace=JSON.parse(await readFile(log,"utf8"));assert.deepEqual(trace.commands.map((command:any)=>command.type),["get_commands","prompt"]);
});

test("fallback-child does not continue for a noneligible final failure",async t=>{
 const {d,p,log}=await fallbackRpcFixture({category:"context_length"});t.after(()=>rm(d,{recursive:true,force:true}));const result=await runner(p,{timeoutMs:10_000}).run({id:"fallback-noneligible",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/next"}]}});assert.equal(result.ok,false);const trace=JSON.parse(await readFile(log,"utf8"));assert.deepEqual(trace.commands.map((command:any)=>command.type),["get_commands","get_state","prompt"]);
});

test("fallback-child aborts before settled without sending a continuation RPC",async t=>{
 const {d,p,log}=await fallbackRpcFixture({settleDelayMs:250});t.after(()=>rm(d,{recursive:true,force:true}));const controller=new AbortController(),pending=runner(p,{timeoutMs:10_000}).run({id:"fallback-abort",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/next"}]}},controller.signal);for(let i=0;i<100;i++){try{const trace=JSON.parse(await readFile(log,"utf8"));if(trace.commands.some((command:any)=>command.type==="prompt"))break;}catch{/* Wait for the scripted child to create its trace. */}await new Promise(resolve=>setTimeout(resolve,5));}controller.abort();const result=await pending;assert.equal(result.ok,false);assert.match(result.output,/cancelled/u);const trace=JSON.parse(await readFile(log,"utf8"));assert.equal(trace.commands.some((command:any)=>command.type==="set_model"),false);
});

test("T06 rechaza one-shot en agente de lectura sin lanzar una operación Writer",async()=>{
 const {d,p}=await fixture('console.log(JSON.stringify({type:"response",id:"falso",success:true}));');
 const result=await runner(p,{oneShotWritePath:"solo.mjs"}).run({
  id:"t06-solo-lectura",role:"explorer",prompt:"leer",repository:d
 });
 assert.equal(result.ok,false);
 assert.match(result.output,/one-shot.*Worker/u);
});


test("T06 conserva eventos sanitizados aunque Pi reemplace la salida al fallar",async t=>{
 const privateData="NVIDIA_API_KEY=clave-que-jamas-debe-guardarse";
 const scenario=[
  'let input="";process.stdin.on("data",chunk=>input+=chunk);',
  'process.stdin.on("end",()=>{',
  'const req=JSON.parse(input.trim());',
  'console.log(JSON.stringify({type:"response",id:req.id,command:"prompt",success:true}));',
  'console.log(JSON.stringify({type:"message_end",message:{role:"assistant",stopReason:"error",content:[{type:"text",text:'+JSON.stringify(privateData)+'}]}}));',
  'console.log(JSON.stringify({type:"agent_settled"}));',
  'process.exitCode=1;',
  '});'
 ].join("\n");
 const {d,p}=await fixture(scenario);
 t.after(()=>rm(d,{recursive:true,force:true,maxRetries:10,retryDelay:100}));
 const safeEvents:Array<{type:string;stopReason?:string;textBlocks?:number}>=[];
 const request={id:"t06-observacion-fallida",role:"reviewer" as const,prompt:"revisar",repository:d};
 const failed=await runner(p,{noTools:true,timeoutMs:5_000,
  onNativeReviewEvent:event=>safeEvents.push(event)}).run(request);
 assert.equal(failed.ok,false);
 assert.match(failed.output,/pi process exited with code 1/u);
 assert.deepEqual(safeEvents,[
  {type:"assistant_end",stopReason:"error",textBlocks:1},
  {type:"agent_settled"}
 ]);
 assert.doesNotMatch(failed.output,/NVIDIA_API_KEY|clave-que-jamas/u);
 assert.doesNotMatch(JSON.stringify(safeEvents),/NVIDIA_API_KEY|clave-que-jamas/u);
 const outside:Array<unknown>=[];
 await runner(p,{noTools:false,timeoutMs:5_000,
  onNativeReviewEvent:event=>outside.push(event)}).run({...request,id:"t06-sin-restriccion-de-lectura"});
 assert.deepEqual(outside,[],"No se anuncia un revisor sin modo noTools");
});

test("P02: Pi diferencia respuesta compatible, desconocida e incompatible en cualquier rol",async t=>{
 const {readPiChildIdentityEvidence}=await import("../src/review/model-identity.js");
 for(const item of [
  {assistantIdentity:{provider:"provider",model:"primary",responseModel:"primary"},status:"declared-match",ok:true},
  {assistantIdentity:{},status:"unknown",ok:true},
  {assistantIdentity:{provider:"provider",model:"distinto"},status:"incompatible",ok:false}
 ] as const){
  const {d,p}=await fallbackRpcFixture({initialSuccess:true,assistantIdentity:item.assistantIdentity});
  t.after(()=>rm(d,{recursive:true,force:true}));
  const child=runner(p,{timeoutMs:10_000,requireChildModelBeforePrompt:true,noTools:true});
  child.subscribeChildSelection(()=>{});
  const result=await child.run({id:"p02-identidad",role:"explorer",prompt:"Prueba simulada",repository:d,model:"provider/primary"});
  assert.equal(result.ok,item.ok,result.output);
  assert.equal(readPiChildIdentityEvidence(result).at(-1)?.status,item.status);
  assert.equal(readPiChildIdentityEvidence({...result}).length,0);
 }
});


test("M2: alternativa sin consentimiento o con rechazo no envía set_model ni otro prompt",async t=>{
 for(const mode of ["sin-autorizador","rechazada","error"] as const){
  const {d,p,log}=await fallbackRpcFixture();t.after(()=>rm(d,{recursive:true,force:true}));
  const authorizer=mode==="sin-autorizador"?{}:{authorizeModelFallback:()=>{if(mode==="error")throw Error("fallo de consentimiento");return false;}};
  const child=new PiProcessRunner({command:process.execPath,rpcArgs:[],extraArgs:[p],timeoutMs:10_000,...authorizer});
  const result=await child.run({id:"coste-"+mode,role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}});
  assert.equal(result.ok,false);const trace=JSON.parse(await readFile(log,"utf8"));
  assert.equal(trace.commands.filter((c:{type:string})=>c.type==="prompt").length,1);
  assert.equal(trace.commands.some((c:{type:string})=>c.type==="set_model"),false);
 }
});

test("M2: el hijo autoriza el modelo exacto una vez y no continúa tras cancelar el diálogo",async t=>{
 const {d,p,log}=await fallbackRpcFixture();t.after(()=>rm(d,{recursive:true,force:true}));
 const controller=new AbortController(),seen:unknown[]=[];
 const child=runner(p,{timeoutMs:10_000,authorizeModelFallback:attempt=>{seen.push(attempt);controller.abort();return true;}});
 const result=await child.run({id:"coste-cancelado",role:"explorer",prompt:"inspect",repository:d,isolationKey:"sesion",model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}},controller.signal);
 assert.equal(result.ok,false);assert.deepEqual(seen,[{taskId:"coste-cancelado",sessionId:"sesion",projectId:d,role:"explorer",to:"provider/final"}]);
 const trace=JSON.parse(await readFile(log,"utf8"));assert.equal(trace.commands.filter((c:{type:string})=>c.type==="prompt").length,1);assert.equal(trace.commands.some((c:{type:string})=>c.type==="set_model"),false);
});


test("M2: un cambio aceptado sin selección coincidente no consume la alternativa",async t=>{
 const {d,p,log}=await fallbackRpcFixture({fallbackStateMismatch:true});t.after(()=>rm(d,{recursive:true,force:true}));
 const result=await runner(p,{timeoutMs:10_000}).run({id:"seleccion-incompatible",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}});
 assert.equal(result.ok,false);assert.match(result.output,/selection was not confirmed/u);
 const trace=JSON.parse(await readFile(log,"utf8"));assert.deepEqual(trace.commands.map((c:{type:string})=>c.type),["get_commands","get_state","prompt","set_model","get_state"]);
});

test("M2: tras un 429 instrumentado la respuesta queda atribuida a la alternativa exacta",async t=>{
 const {d,p}=await fallbackRpcFixture();t.after(()=>rm(d,{recursive:true,force:true}));
 const {readPiChildIdentityEvidence}=await import("../src/review/model-identity.js");
 const result=await runner(p,{timeoutMs:10_000}).run({id:"identidad-alternativa",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}});
 assert.equal(result.ok,true,result.output);const receipt=readPiChildIdentityEvidence(result).at(-1);
 assert.equal(receipt?.requested,"provider/final");assert.equal(receipt?.selected,"provider/final");assert.equal(receipt?.responseModel,"final");assert.equal(receipt?.status,"declared-match");
});


test("M2: las alternativas desactivan los reintentos Pi y HTTP en una configuración privada",async t=>{
 const {d,p,log}=await fallbackRpcFixture({nativeRetryAfterFallback:true});t.after(()=>rm(d,{recursive:true,force:true}));
 const approvals:string[]=[];
 const result=await runner(p,{timeoutMs:10000,authorizeModelFallback:attempt=>{approvals.push(attempt.to);return true;}}).run({id:"fallback-native-retry",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}});
 assert.equal(result.ok,false);assert.match(result.output,/native retry is not authorized/);
 const trace=JSON.parse(await readFile(log,"utf8"));
 assert.deepEqual(approvals,["provider/final"]);
 assert.equal(trace.commands.filter((command:{type:string})=>command.type==="prompt").length,2);
 assert.ok(trace.args.includes("--no-approve"));
 assert.equal(trace.retry.enabled,false);assert.equal(trace.retry.maxRetries,0);assert.equal(trace.retry.provider.maxRetries,0);assert.equal(trace.cacheWarming,"off");
});


test("M2: configuración privada conserva claves API permitidas y no copia OAuth ajeno",async t=>{
 const {d,p,log}=await fallbackRpcFixture({initialSuccess:true});
 const source=join(d,"original-pi");await mkdir(source);
 const original=JSON.stringify({oauthNoSolicitado:{type:"oauth",access:"simulado",refresh:"rotatorio",expires:0},alternative:{type:"api_key",key:"clave-de-prueba"},unrelated:{type:"api_key",key:"otra-clave-de-prueba"}});
 await writeFile(join(source,"auth.json"),original);
 const previous=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=source;
 t.after(async()=>{if(previous===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=previous;await rm(d,{recursive:true,force:true});});
 const result=await runner(p,{timeoutMs:10000}).run({id:"fallback-oauth-isolated",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"alternative/backup"}]}});
 assert.equal(result.ok,true,result.output);
 const trace=JSON.parse(await readFile(log,"utf8"));
 assert.deepEqual(trace.authTypes,{alternative:"api_key"});
 assert.equal(await readFile(join(source,"auth.json"),"utf8"),original);
});


test("M2: OAuth solicitado sin SDK nativo no se copia ni se ejecuta",async t=>{
 const {d,p,log}=await fallbackRpcFixture({initialSuccess:true});
 const source=join(d,"original-pi");await mkdir(source);
 const original=JSON.stringify({provider:{type:"oauth",access:"simulado",refresh:"rotatorio",expires:0}});
 await writeFile(join(source,"auth.json"),original);
 const previous=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=source;
 t.after(async()=>{if(previous===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=previous;await rm(d,{recursive:true,force:true});});
 const result=await runner(p).run({id:"fallback-oauth-without-native",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/backup"}]}});
 assert.equal(result.ok,false);assert.match(result.output,/requires a compatible native SDK/u);
 await assert.rejects(access(log));assert.equal(await readFile(join(source,"auth.json"),"utf8"),original);
});


test("M2: Pi nativo selecciona OAuth desde el almacén original sin inferencia ni copia de tokens",async t=>{
 const {d}=await fallbackRpcFixture({initialSuccess:true});
 const source=join(d,"original-pi");await mkdir(source);
 const cli=fileURLToPath(new URL("../node_modules/@earendil-works/pi-coding-agent/dist/cli.js",import.meta.url));
 await access(cli);
 const original=JSON.stringify({"openai-codex":{type:"oauth",access:"simulado-sin-acceso",refresh:"simulado-sin-renovacion",expires:Date.now()+86400000,accountId:"cuenta-de-prueba"},openai:{type:"api_key",key:"clave-ficticia-sin-acceso"}});
 const authPath=join(source,"auth.json");await writeFile(authPath,original);
 const previous=process.env.PI_CODING_AGENT_DIR,offline=process.env.PI_OFFLINE;
 process.env.PI_CODING_AGENT_DIR=source;process.env.PI_OFFLINE="1";
 t.after(async()=>{if(previous===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=previous;if(offline===undefined)delete process.env.PI_OFFLINE;else process.env.PI_OFFLINE=offline;await rm(d,{recursive:true,force:true});});
 const pi=await import("@earendil-works/pi-coding-agent");
 const catalog=await pi.ModelRuntime.create({authPath,modelsPath:null,allowModelNetwork:false});
 const oauth=catalog.getAvailableSnapshot().find(model=>model.provider==="openai-codex");
 const api=catalog.getAvailableSnapshot().find(model=>model.provider==="openai");
 assert.ok(oauth,"El catálogo nativo debe reconocer la credencial OAuth ficticia sin inferencia");assert.ok(api,"El catálogo nativo debe reconocer la clave API ficticia");
 for(const [main,backup] of [[oauth,api],[api,oauth]]){
  assert.ok(main&&backup);
  const controller=new AbortController();const requested=main.provider+"/"+main.id;
  const selected:{provider:string;id:string}[]=[];let authorizations=0;
  const child=new PiProcessRunner({command:process.execPath,rpcArgs:[cli,"--mode","rpc"],policyRoot:d,noTools:true,requireChildModelBeforePrompt:true,timeoutMs:30000,authorizeModelFallback:()=>{authorizations++;return false;}});
  child.subscribeChildSelection(event=>{if(event.model)selected.push(event.model);controller.abort();});
  const result=await child.run({id:"oauth-native-"+main.provider,role:"explorer",prompt:"No ejecutar esta instrucción",repository:d,isolationKey:"oauth-preflight",model:requested,modelFallback:{chain:[{model:backup.provider+"/"+backup.id}]}},controller.signal);
  assert.equal(result.ok,false,result.output);assert.deepEqual(selected,[{provider:main.provider,id:main.id}],result.output);assert.equal(authorizations,0);
  assert.match(result.output,/cancelled/u);assert.equal(await readFile(authPath,"utf8"),original);
 }
});


test("M2: revocar la autorización durante set_model impide otro prompt",async t=>{
 const {d,p,log}=await fallbackRpcFixture();t.after(()=>rm(d,{recursive:true,force:true}));
 let validations=0,approvals=0;
 const child=runner(p,{timeoutMs:10000,authorizeModelFallback:()=>{approvals++;return ()=>++validations===1;}});
 const result=await child.run({id:"revocar-despues-set-model",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}});
 assert.equal(result.ok,false);assert.match(result.output,/scope is no longer live/u);
 const trace=JSON.parse(await readFile(log,"utf8"));
 assert.equal(approvals,1);assert.equal(validations,2);
 assert.equal(trace.commands.filter((command:{type:string})=>command.type==="prompt").length,1);
 assert.equal(trace.commands.filter((command:{type:string})=>command.type==="set_model").length,1);
});


test("M2: una comprobación de consentimiento que no responde termina el proceso",async t=>{
 const {d,p,log}=await fallbackRpcFixture();t.after(()=>rm(d,{recursive:true,force:true}));
 const child=runner(p,{timeoutMs:2000,authorizeModelFallback:()=>()=>new Promise<boolean>(()=>{})});
 const result=await child.run({id:"consentimiento-sin-respuesta",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}});
 assert.equal(result.ok,false);assert.match(result.output,/timed out/u);
 const trace=JSON.parse(await readFile(log,"utf8"));assert.equal(trace.commands.filter((command:{type:string})=>command.type==="prompt").length,1);assert.equal(trace.commands.some((command:{type:string})=>command.type==="set_model"),false);
});


test("M2: una alternativa virtual seleccionada por Pi no recibe otro prompt",async t=>{
 const {d,p,log}=await fallbackRpcFixture({fallbackStateVirtual:true});t.after(()=>rm(d,{recursive:true,force:true}));
 const result=await runner(p,{timeoutMs:10_000}).run({id:"fallback-virtual-denied",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}});
 assert.equal(result.ok,false);assert.match(result.output,/selection was not confirmed/u);
 const trace=JSON.parse(await readFile(log,"utf8"));assert.deepEqual(trace.commands.map((c:{type:string})=>c.type),["get_commands","get_state","prompt","set_model","get_state"]);
});


test("M2: no iniciar una alternativa como primaria cuando falta una selección exacta",async t=>{
 const {d,p,log}=await fallbackRpcFixture({initialSuccess:true});const source=join(d,"original-pi");await mkdir(source);
 await writeFile(join(source,"auth.json"),JSON.stringify({alternative:{type:"api_key",key:"ficticia"}}));
 const previous=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=source;
 t.after(async()=>{if(previous===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=previous;await rm(d,{recursive:true,force:true});});
 const child=runner(p,{timeoutMs:10_000});const result=await child.run({id:"primary-missing",role:"explorer",prompt:"inspect",repository:d,modelFallback:{chain:[{model:"alternative/backup"}]}});
 assert.equal(result.ok,false);assert.match(result.output,/exact primary model/u);await assert.rejects(access(log));
 await writeFile(join(source,"settings.json"),JSON.stringify({defaultProvider:"provider",defaultModel:"primary"}));
 const originalModels='{ // comentario\n "providers": { /* local */ } }';await writeFile(join(source,"models.json"),originalModels);
 const accepted=await child.run({id:"primary-configured",role:"explorer",prompt:"inspect",repository:d,modelFallback:{chain:[{model:"alternative/backup"}]}});
 assert.equal(accepted.ok,true,accepted.output);const trace=JSON.parse(await readFile(log,"utf8"));assert.equal(trace.args[trace.args.indexOf("--model")+1],"provider/primary");assert.equal(await readFile(join(source,"models.json"),"utf8"),originalModels);
});


test("M2: el cierre OAuth espera la persistencia sintética de una renovación antes de terminar",async t=>{
 const d=await mkdtemp(join(tmpdir(),"asen-oauth-drain-"));t.after(()=>rm(d,{recursive:true,force:true}));const auth=join(d,"auth.json");
 await writeFile(auth,JSON.stringify({refresh:"anterior"}));
 let finish!:()=>void,closing=false;const closed=new Promise<void>(resolve=>{finish=resolve;});
 const pending=drainSharedAuthChild(()=>{closing=true;},closed,5_000);assert.equal(closing,true);
 await writeFile(auth,JSON.stringify({refresh:"renovado"}));finish();assert.equal(await pending,true);
 assert.deepEqual(JSON.parse(await readFile(auth,"utf8")),{refresh:"renovado"});
 assert.equal(await drainSharedAuthChild(()=>{},new Promise<void>(()=>{}),20),false);
});

test("M2: OAuth compartido no omite un proxy HTTP configurado",async t=>{
 const {d,p,log}=await fallbackRpcFixture({initialSuccess:true});const source=join(d,"original-pi");await mkdir(source);
 await writeFile(join(source,"settings.json"),JSON.stringify({httpProxy:"http://localhost:1234"}));await writeFile(join(source,"auth.json"),JSON.stringify({provider:{type:"oauth",access:"ficticia",refresh:"ficticia",expires:0}}));
 const previous=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=source;t.after(async()=>{if(previous===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=previous;await rm(d,{recursive:true,force:true});});
 const result=await runner(p).run({id:"oauth-proxy",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/backup"}]}});
 assert.equal(result.ok,false);assert.match(result.output,/cannot preserve custom HTTP proxy/u);await assert.rejects(access(log));
});

 test("M2: el modelo inicial debe coincidir antes de cualquier petición con alternativas",async t=>{
  const {d,p,log}=await fallbackRpcFixture({stateModel:{provider:"provider",id:"primary-pro"},initialSuccess:true});t.after(()=>rm(d,{recursive:true,force:true}));
  const result=await runner(p,{timeoutMs:10_000}).run({id:"primary-partial",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/primary-pro"}]}});
  assert.equal(result.ok,false);assert.match(result.output,/primary model selection was not confirmed/);
  const trace=JSON.parse(await readFile(log,"utf8"));assert.deepEqual(trace.commands.map((c:{type:string})=>c.type),["get_commands","get_state"]);
 });
 test("M2: una URL de archivo conserva la configuración Pi original",async t=>{
  const {d,p,log}=await fallbackRpcFixture({initialSuccess:true});const source=join(d,"original pi");await mkdir(source);
  await writeFile(join(source,"settings.json"),JSON.stringify({defaultProvider:"provider",defaultModel:"primary"}));
  const previous=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=(await import("node:url")).pathToFileURL(source).href;
  t.after(async()=>{if(previous===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=previous;await rm(d,{recursive:true,force:true});});
  const result=await runner(p,{timeoutMs:10_000}).run({id:"config-url",role:"explorer",prompt:"inspect",repository:d,modelFallback:{chain:[{model:"provider/backup"}]}});
  assert.equal(result.ok,true,result.output);const trace=JSON.parse(await readFile(log,"utf8"));assert.equal(trace.args[trace.args.indexOf("--model")+1],"provider/primary");
 });

 test("M2: OAuth compartido rechaza Pi anterior a 1.6 antes de iniciar procesos",async t=>{
  const {d}=await fallbackRpcFixture({initialSuccess:true});
  const source=join(d,"original-pi"),sdk=join(d,"node_modules","@earendil-works","pi-coding-agent");
  await mkdir(source);await mkdir(join(sdk,"dist"),{recursive:true});
  const auth=join(source,"auth.json"),original=JSON.stringify({provider:{type:"oauth",access:"ficticio",refresh:"ficticio",expires:0}});
  await writeFile(auth,original);await writeFile(join(sdk,"package.json"),JSON.stringify({name:"@earendil-works/pi-coding-agent",version:"1.2.0"}));
  const cli=join(sdk,"dist","cli.js");await writeFile(cli,"throw Error('No debe ejecutarse');");await writeFile(join(sdk,"dist","index.js"),"throw Error('No debe importarse');");
  const previous=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=source;
  t.after(async()=>{if(previous===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=previous;await rm(d,{recursive:true,force:true});});
  let starts=0;const child=new PiProcessRunner({command:process.execPath,rpcArgs:[cli,"--mode","rpc"],policyRoot:d,onProcessStart:()=>{starts++;}});
  const result=await child.run({id:"oauth-sdk-antiguo",role:"explorer",prompt:"No ejecutar",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/backup"}]}});
  assert.equal(result.ok,false);assert.match(result.output,/requires a compatible native SDK/);assert.equal(starts,0);assert.equal(await readFile(auth,"utf8"),original);
 });

 test("M2: el principal API conserva su proxy cuando la alternativa OAuth no es compatible",async t=>{
  const {d,p,log}=await fallbackRpcFixture({initialSuccess:true}),source=join(d,"original-pi");await mkdir(source);
  const auth=JSON.stringify({provider:{type:"api_key",key:"ficticia"},backup:{type:"oauth",access:"ficticio",refresh:"ficticio",expires:0}});
  await writeFile(join(source,"settings.json"),JSON.stringify({httpProxy:"http://localhost:1234"}));await writeFile(join(source,"auth.json"),auth);
  const previous=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=source;t.after(async()=>{if(previous===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=previous;await rm(d,{recursive:true,force:true});});
  let approvals=0;const result=await runner(p,{timeoutMs:10_000,authorizeModelFallback:()=>{approvals++;return false;}}).run({id:"oauth-backup-proxy",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"backup/model"}]}});
  assert.equal(result.ok,true,result.output);assert.match(result.output,/asen_fallback_unavailable/);assert.equal(approvals,0);
  const trace=JSON.parse(await readFile(log,"utf8"));assert.deepEqual(trace.authTypes,{provider:"api_key"});assert.deepEqual(trace.commands.map((row:{type:string})=>row.type),["get_commands","get_state","prompt"]);assert.equal(trace.retry.enabled,false);assert.equal(await readFile(join(source,"auth.json"),"utf8"),auth);
 });

 test("M2: un resultado al límite se conserva completo y el aviso OAuth se entrega fuera de la salida",async t=>{
  const {d,p}=await fallbackRpcFixture({initialSuccess:true,initialText:"x".repeat(4096)}),source=join(d,"original-pi");await mkdir(source);
  await writeFile(join(source,"auth.json"),JSON.stringify({provider:{type:"api_key",key:"ficticia"},backup:{type:"oauth",access:"ficticio",refresh:"ficticio",expires:0}}));
  const previous=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=source;t.after(async()=>{if(previous===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=previous;await rm(d,{recursive:true,force:true});});
  const request={id:"oauth-output-limit",role:"explorer" as const,prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"backup/model"}]}};
  const first=await runner(p,{timeoutMs:10_000}).run(request);assert.equal(first.ok,true,first.output);assert.match(first.output,/asen_fallback_unavailable/);
  const marker=first.output.indexOf("\n{\"type\":\"asen_fallback_unavailable\"");assert.ok(marker>0);const original=first.output.slice(0,marker),notices:unknown[]=[];
  const second=await runner(p,{timeoutMs:10_000,maxOutputBytes:Buffer.byteLength(original),onFallbackUnavailable:notice=>notices.push(notice)}).run(request);
  assert.equal(second.ok,true,second.output);assert.equal(Buffer.byteLength(second.output),Buffer.byteLength(original));assert.equal(notices.length,1);
  const records=(output:string)=>output.trim().split(/\r?\n/).map(line=>{
   const record=JSON.parse(line);
   if(record.type==="response"&&record.command==="get_commands"){
    const authority=record.data.commands.find((command:{name:string})=>command.name==="asen-authority-status");
    assert.ok(authority?.sourceInfo?.path);assert.match(authority.sourceInfo.path,/asen-policy-[^\\/]+[\\/]extensions[\\/]authority\.ts$/u);
    authority.sourceInfo.path="ruta-temporal";
   }
   return record;
  });
  assert.deepEqual(records(second.output),records(original));
 });

 test("M2: omitir OAuth incompatible conserva una alternativa API expresamente autorizada",async t=>{
  const {d,p,log}=await fallbackRpcFixture(),source=join(d,"original-pi");await mkdir(source);
  const auth=JSON.stringify({provider:{type:"api_key",key:"ficticia"},oauth:{type:"oauth",access:"ficticio",refresh:"ficticio",expires:0},api:{type:"api_key",key:"ficticia-2"}});
  await writeFile(join(source,"auth.json"),auth);await writeFile(join(source,"settings.json"),JSON.stringify({httpProxy:"http://localhost:1234"}));
  const previous=process.env.PI_CODING_AGENT_DIR;process.env.PI_CODING_AGENT_DIR=source;t.after(async()=>{if(previous===undefined)delete process.env.PI_CODING_AGENT_DIR;else process.env.PI_CODING_AGENT_DIR=previous;await rm(d,{recursive:true,force:true});});
  const approvals:string[]=[];const result=await runner(p,{timeoutMs:10000,authorizeModelFallback:attempt=>{approvals.push(attempt.to);return attempt.to==="api/backup";}}).run({id:"oauth-mixto",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"oauth/backup"},{model:"api/backup"}]}});
  assert.equal(result.ok,true,result.output);assert.deepEqual(approvals,["api/backup"]);assert.match(result.output,/asen_fallback_unavailable/);
  const trace=JSON.parse(await readFile(log,"utf8"));assert.deepEqual(trace.authTypes,{provider:"api_key",api:"api_key"});assert.equal(await readFile(join(source,"auth.json"),"utf8"),auth);
 });

 test("M2: un cambio de anfitrión posterior a la última validación impide escribir el prompt",async t=>{
  const {d,p,log}=await fallbackRpcFixture();t.after(()=>rm(d,{recursive:true,force:true}));
  let owned=true,validations=0,guards=0;
  const validate=Object.assign(async()=>{if(++validations===4)queueMicrotask(()=>{owned=false;});return true;},{stillOwned:()=>{guards++;return owned;}});
  const result=await runner(p,{timeoutMs:10000,authorizeModelFallback:()=>validate}).run({id:"revocacion-envio-exacto",role:"explorer",prompt:"inspect",repository:d,model:"provider/primary",modelFallback:{chain:[{model:"provider/final"}]}});
  assert.equal(result.ok,false,result.output);assert.match(result.output,/scope is no longer live/u);assert.equal(validations,4);assert.ok(guards>=2);
  const trace=JSON.parse(await readFile(log,"utf8"));assert.equal(trace.commands.filter((row:{type:string})=>row.type==="prompt").length,1);assert.equal(trace.commands.filter((row:{type:string})=>row.type==="set_model").length,1);
 });

test("M2: NVIDIA conserva el identificador nativo completo en set_model sin ampliar consentimiento",async t=>{
 const primary="nvidia/nemotron-3.5-lightning-30b-a3b",alternative="nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
 const {d,p,log}=await fallbackRpcFixture({stateModel:{provider:"nvidia",id:primary},catalog:[{provider:"nvidia",id:primary},{provider:"nvidia",id:alternative}],refuse:[alternative]});
 t.after(()=>rm(d,{recursive:true,force:true}));
 const approvals:string[]=[];
 const result=await runner(p,{timeoutMs:10000,authorizeModelFallback:attempt=>{approvals.push(attempt.to);return true;}}).run({id:"nvidia-id-nativo",role:"explorer",prompt:"inspect",repository:d,model:primary,modelFallback:{chain:[{model:alternative}]}});
 assert.equal(result.ok,true,result.output);
 assert.deepEqual(approvals,[alternative]);
 const trace=JSON.parse(await readFile(log,"utf8"));
 assert.deepEqual(trace.commands.filter((c:{type:string})=>c.type==="set_model").map((c:{modelId:string})=>c.modelId),[alternative]);
 assert.equal(trace.commands.filter((c:{type:string})=>c.type==="prompt").length,2);
});

test("M2: catálogo NVIDIA mixto y ambiguo no infiere el prefijo del primario",async t=>{
 const primary="nvidia/nemotron-3.5-lightning-30b-a3b",alternative="nvidia/meta/llama";
 for(const ambiguous of [false,true]){
  const {d,p,log}=await fallbackRpcFixture({stateModel:{provider:"nvidia",id:primary},catalog:[{provider:"nvidia",id:primary},{provider:"nvidia",id:"meta/llama"},...(ambiguous?[{provider:"nvidia",id:"nvidia/meta/llama"}]:[])]});
  t.after(()=>rm(d,{recursive:true,force:true}));
  const approvals:string[]=[];
  const result=await runner(p,{timeoutMs:10000,authorizeModelFallback:attempt=>{approvals.push(attempt.to);return true;}}).run({id:"nvidia-catalogo-"+ambiguous,role:"explorer",prompt:"inspect",repository:d,model:primary,modelFallback:{chain:[{model:alternative}]}});
  assert.deepEqual(approvals,[alternative]);
  const trace=JSON.parse(await readFile(log,"utf8"));
  assert.equal(result.ok,!ambiguous,result.output);
  assert.equal(trace.commands.filter((c:{type:string})=>c.type==="get_available_models").length,1);
  assert.deepEqual(trace.commands.filter((c:{type:string})=>c.type==="set_model").map((c:{modelId:string})=>c.modelId),ambiguous?[]:["meta/llama"]);
  assert.equal(trace.commands.filter((c:{type:string})=>c.type==="prompt").length,ambiguous?1:2);
 }
});

test("G03 conserva un turno nativo abierto hasta el resultado definitivo sin reenviar el prompt",async t=>{
 for(const premature of [false,true]){
  const scenario=[
   'let input="";process.stdin.on("data",chunk=>input+=chunk);',
   'process.stdin.on("end",()=>{const req=JSON.parse(input.trim());',
   'const emit=value=>console.log(JSON.stringify(value));',
   'emit({type:"response",id:req.id,command:"prompt",success:true});',
   'emit({type:"agent_start"});',
   'emit({type:"message_end",message:{role:"assistant",stopReason:"error",errorMessage:"429 rate limit"}});',
   'emit({type:"agent_end",willRetry:true});emit({type:"auto_retry_start"});',
   premature?'emit({type:"agent_settled"});':'setTimeout(()=>{emit({type:"agent_start"});emit({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:"resultado definitivo"}]}});emit({type:"agent_end"});emit({type:"agent_settled"});},50);',
   '});'
  ].join("\n");
  const {d,p}=await fixture(scenario);
  t.after(()=>rm(d,{recursive:true,force:true,maxRetries:10,retryDelay:100}));
  const result=await runner(p,{timeoutMs:10_000}).run({id:"g03-turno-"+premature,role:"explorer",prompt:"inspeccionar",repository:d});
  assert.equal(result.ok,!premature,result.output);
  if(premature)assert.match(result.output,/without a completed final assistant turn|before final agent_settled/u);
  else assert.match(result.output,/resultado definitivo/u);
 }
});


test("G03: auto_retry_start sin willRetry exige un nuevo turno final asentado",async t=>{
 for(const beforeEnd of [false,true])for(const premature of [false,true]){
  const retry='emit({type:"auto_retry_start"});',end='emit({type:"agent_end"});';
  const scenario=[
   'let input="";process.stdin.on("data",chunk=>input+=chunk);',
   'process.stdin.on("end",()=>{const req=JSON.parse(input.trim());',
   'const emit=value=>console.log(JSON.stringify(value));',
   'emit({type:"response",id:req.id,command:"prompt",success:true});',
   'emit({type:"agent_start"});',
   'emit({type:"message_end",message:{role:"assistant",stopReason:"error",errorMessage:"429 rate limit"}});',
   beforeEnd?retry+end:end+retry,
   premature?'emit({type:"agent_settled"});':'setTimeout(()=>{emit({type:"agent_start"});emit({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:"resultado definitivo G03"}]}});emit({type:"agent_end"});emit({type:"agent_settled"});},50);',
   '});'
  ].join("\n");
  const {d,p}=await fixture(scenario);
  t.after(()=>rm(d,{recursive:true,force:true,maxRetries:10,retryDelay:100}));
  // El cierre estricto permite observar un aviso que llega después de agent_end.
  const result=await runner(p,{timeoutMs:10_000,requireFinalSettlement:!beforeEnd}).run({id:"g03-marker-"+beforeEnd+"-"+premature,role:"explorer",prompt:"inspeccionar",repository:d});
  assert.equal(result.ok,!premature,result.output);
  if(premature)assert.match(result.output,/without a completed final assistant turn|before final agent_settled/u);
  else assert.match(result.output,/resultado definitivo G03/u);
 }
});
