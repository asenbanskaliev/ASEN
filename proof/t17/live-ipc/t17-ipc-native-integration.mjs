import assert from "node:assert/strict";
import {openT17PiBridge, LANE, SH, TREE, CAP} from "../native-delegated-pi-bridge.mjs";
import {createServer} from "node:http";
import {createHash} from "node:crypto";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,realpathSync,existsSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {execFileSync,spawnSync} from "node:child_process";
import {remainingNs} from "../t17-live-deadline.mjs";
import {pathToFileURL,fileURLToPath} from "node:url";
const root=realpathSync(process.cwd());
const use=(p)=>import(pathToFileURL(join(root,p)).href);
const git=(cwd,...args)=>execFileSync("git",args,{cwd,encoding:"utf8"}).trim();
const head="30836b90f931c679b5c6fc22bc42efd2f2da8691";
assert.equal(git(root,"rev-parse","HEAD"),head);
assert.equal(git(root,"rev-parse","HEAD^{tree}"),"4a8fb7f7175a12b46e9e0920f0f0b4839ac4d4ec");
assert.equal(git(root,"status","--porcelain","--untracked-files=all"),"");
assert.ok(Object.keys(process.env).every(k=>!/(API_KEY|TOKEN|PASSWORD|PROXY|SECRET)/iu.test(k)));
process.env.PI_OFFLINE="1";
process.env.PI_TELEMETRY="0";
const {PiProcessRunner}=await use("src/agents/pi-process-runner.ts");
const {Dispatcher}=await use("src/agents/dispatcher.ts");
const {EvidenceStore}=await use("src/evidence/store.ts");
const {issueOddDecision}=await use("tests/helpers/odd-routing.ts");
const {buildOrchestrationPlan}=await use("src/orchestration/orchestrator.ts");
const {decideLifecycleApplicability}=await use("src/lifecycle/applicability.ts");
const {issueOrganicWriterAdmission}=await use("src/lifecycle/skill-lifecycle.ts");
const {issueSkillContext}=await use("src/skills/context.ts");
const {selectSkills}=await use("src/skills/registry.ts");
const {createT06ReadOnlyGitFixture}=await use("src/runtime/agents/t06-read-only-git-fixture.ts");
const scratch=mkdtempSync(join(tmpdir(),"asen-t17-synthetic-pi-"));
const cfg=join(scratch,"config"), failure=[];mkdirSync(cfg);
process.env.PI_CODING_AGENT_DIR=cfg;
const save=(n,v)=>writeFileSync(join(cfg,n),JSON.stringify(v),{mode:0o600});
const models=["writer","judge-a","judge-b"], ledger=[];
let active=null;const observations=[],ledgerTickets=[];
const [socket,brokerUid,brokerGid,clientGid,mode,handoff]=process.argv.slice(2);
assert.ok(handoff?.startsWith("/"));
const {binding,clock}=JSON.parse(readFileSync(handoff,"utf8"));
const boundedMs=(cap)=>{const n=Math.min(cap,Number(remainingNs(clock)/1_000_000n));assert.ok(n>0);return n;};
assert.ok(socket?.startsWith("/"));
for(const x of [brokerUid,brokerGid,clientGid])assert.match(x,/^[0-9]+$/u);
assert.ok(mode==="0600"||mode==="0660");
const guard=fileURLToPath(new URL("./t17-ipc-guard.py",import.meta.url));
const bridge=openT17PiBridge({binding,
takeVerifiedTurn:async t=>{
  ledgerTickets.push(t.ordinal);
  const x=spawnSync("/usr/bin/python3",[guard,"call","--socket",socket,"--broker-uid",brokerUid,"--broker-gid",brokerGid,"--client-gid",clientGid,"--socket-mode",mode],
   {encoding:"utf8",input:JSON.stringify(t),timeout:boundedMs(8500),maxBuffer:8192,env:{PATH:"/usr/bin:/bin"}});
  assert.equal(x.status,0,"private IPC turn failed");
  return JSON.parse(x.stdout);
}});
const server=createServer(async (req,res)=>{
 try{
  assert.equal(req.method,"POST");assert.equal(req.url,"/v1/chat/completions");
  assert.equal(req.headers.authorization,"Bearer LOCAL_SYNTHETIC_T17");
  assert.ok(active);let raw="";
  for await (const chunk of req){raw+=chunk;assert.ok(Buffer.byteLength(raw)<131072);}
  const x=JSON.parse(raw);assert.equal(x.model,active.model);
  const i=active.calls++;assert.ok(i<(active.path?2:1),"unexpected synthetic transport replay");
  const toolNames=(x.tools??[]).map(t=>t.function.name);
  assert.ok(toolNames.every(n=>n==="write"));
  const observed=x.messages.some(m=>m.role==="tool");
  assert.equal(observed,Boolean(active.path&&i));
  if(active.path&&!i)assert.deepEqual(toolNames,["write"]);
  else if(!active.path)assert.deepEqual(toolNames,[]);
  ledger.push({role:active.name,turn:i+1,sawToolResult:observed});
  const witness=active.path?{path:active.path,exactBytes:i?readFileSync(join(active.project,active.path),"utf8"):null,
   oneShotClaim:existsSync(join(scratch,active.name+"-attribution.json.t06-claim"))}:{fixedJointChecksPassed:active.joint?.size===2};
  const {delta,finish}=await bridge.accept({role:active.name,request:x,witness});
  res.setHeader("Content-Type","text/event-stream");
  const send=(delta,finish_reason=null)=>res.write("data: "+JSON.stringify({id:"synthetic-"+ledger.length,object:"chat.completion.chunk",created:1,model:x.model,choices:[{index:0,delta,finish_reason}],usage:{prompt_tokens:128,completion_tokens:12,total_tokens:140}})+"\n\n");
  send(delta);send({},finish);res.end("data: [DONE]\n\n");
 }catch(e){failure.push(String(e));res.statusCode=400;res.end();}
});
await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
const selection={phase:"apply",codeChange:true,risk:"high"};
let fixture;
try{
 save("models.json",{providers:{synthetic:{baseUrl:"http://127.0.0.1:"+server.address().port+"/v1",api:"openai-completions",apiKey:"LOCAL_SYNTHETIC_T17",models:models.map(id=>({id,name:id,contextWindow:32000,maxTokens:128,input:["text"],reasoning:false}))}}});
 save("settings.json",{retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}},cacheWarming:"off"});
 save("tools.json",{remove:["read","edit"]});
 const skillPaths=selectSkills(selection).map(s=>s.path);
 fixture=createT06ReadOnlyGitFixture({skillRoot:root,skillPaths});
 const cli=join(root,"node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js");
 assert.equal(JSON.parse(readFileSync(join(root,"node_modules/@earendil-works/pi-coding-agent/package.json"),"utf8")).version,"1.6.0");
 const processIds=new Set(), roles=[], joint=new Map();
 for(const [name,model,path,value,project] of [
  ["worker-a","writer","a.txt","rebma",fixture.children[0]],
  ["worker-b","writer","b.txt","hcrib",fixture.children[1]],
  ["judge-a","judge-a",null,null,fixture.sourceRoot],["judge-b","judge-b",null,null,fixture.sourceRoot]
 ]){
  assert.equal(git(project,"rev-parse","HEAD"),fixture.head);
  assert.equal(git(project,"status","--porcelain"),"");
  const pid=[], tools=[], settled=[], chosen=[], createdAt=new Date().toISOString();
  const task="t17-"+name, id=task+(path?":worker":""), isolationKey="fixture:"+name;
  const role=path?"worker":"explorer";
  const evidence=new EvidenceStore();
  const runner=new PiProcessRunner({command:process.execPath,rpcArgs:[cli,"--mode","rpc"],policyRoot:root,
   requireChildModelBeforePrompt:true,requireFinalSettlement:true,noTools:!path,timeoutMs:boundedMs(path?24000:12000),
   onProcessStart:x=>pid.push(x),onToolExecution:e=>tools.push([e.type,e.toolName,e.isError??false]),
   onNativeReviewEvent:e=>settled.push(e.type),
   ...(path?{oneShotWritePath:path,exactWriteReceipt:{path,fileSha256:createHash("sha256").update(value).digest("hex")},
    attributionFile:join(scratch,name+"-attribution.json")}:{}),
  });
  runner.subscribeChildSelection(e=>{if(e.taskId===id&&e.sessionId===isolationKey&&e.projectId===project&&e.model)chosen.push(e.model);});
  const candidate={id:"candidate-"+name,repository:project,revision:fixture.head,createdAt};
  let extras={};
  if(path){
   const decision=issueOddDecision({taskId:task,repository:project,paths:[path],writes:[{path,changeKind:"behavior"}]});
   const plan=buildOrchestrationPlan({taskId:task,repository:project,prompt:"Synthetic fixture",candidate},decision);
   const applicability=decideLifecycleApplicability(decision,{taskIdentity:task,repositoryIdentity:project,candidate:{id:candidate.id,repository:project,revision:fixture.head},explicitMode:"organic",affectedSubsystems:["fixture"],expectedPaths:[path],requiredArtifacts:[]});
   const skillContext=issueSkillContext(id,project,candidate,selection);
   evidence.addRouteDecision(candidate,plan.routeEvidence,{id:"route-"+name,summary:"Synthetic fixture only",createdAt});
   for(const kind of ["work-unit","scope","rollback"])evidence.add(candidate,{id:name+"-"+kind,kind,status:"pass",summary:"Synthetic path only",createdAt});
   extras={candidate,writeSurfaces:[path],skillContext,skillPaths:selectSkills(skillContext).map(s=>s.path),writerAdmission:issueOrganicWriterAdmission(applicability,[path]),owner:{kind:"user",id:"fixture:"+name}};
  }
  active={name,model,path,value,project,joint,calls:0};
  const result=await new Dispatcher(runner,evidence,1).dispatch({id,role,repository:project,isolationKey,model:"synthetic/"+model,thinking:"off",prompt:path?"Write generated fixture "+path:"Review these frozen synthetic A/B results: "+JSON.stringify([...joint])+". These receipts are algorithmically fixed; verdict here is a protocol test.",...extras});
  assert.ok(result.ok,JSON.stringify({name,output:result.output.slice(-1500),failure,ledger}));
  assert.deepEqual(chosen,[{provider:"synthetic",id:model}]);assert.equal(pid.length,1);assert.ok(!processIds.has(pid[0]));processIds.add(pid[0]);
  assert.equal(active.calls,path?2:1);
  observations.push({role:name,pid:pid[0],exactSession:true,settled:path?result.ok:settled.includes("agent_settled"),toolCycles:path?1:0});
  if(path){assert.deepEqual(tools,[["tool_execution_start","write",false],["tool_execution_end","write",false]]);assert.equal(readFileSync(join(project,path),"utf8"),value);assert.equal(git(project,"status","--porcelain"),"M "+path);assert.ok(existsSync(join(scratch,name+"-attribution.json.t06-claim")));joint.set(path,createHash("sha256").update(readFileSync(join(project,path))).digest("hex"));}
  else{assert.equal(joint.size,2);assert.deepEqual(tools,[]);assert.ok(settled.includes("agent_settled"));assert.match(result.output,/PASS/u);}
  roles.push({name,realPiProcess:true,correlatedSelection:true,toolCycles:path?1:0,bridgedCalls:active.calls});
 }
 assert.deepEqual(failure,[]);
 const summary=bridge.finalize({nativeEvidence:observations});
 assert.equal(summary.bridgeVerifiedTurns.length,6);
 assert.equal(summary.originalT17Admitted,false);
 assert.equal(ledgerTickets.length,6);
 assert.equal(git(fixture.sourceRoot,"status","--porcelain"),"");
 assert.equal(git(root,"status","--porcelain","--untracked-files=all"),"");
 console.log(JSON.stringify({variant:"real-delegated-native-pi-private-ipc",head,roles,bridgedCalls:ledger.length,providerReceiptsRequireHostAudit:true,accepted:false,originalT17Admitted:false},null,2));
}finally{await new Promise(resolve=>server.close(resolve));fixture?.cleanup();rmSync(scratch,{recursive:true,force:true});}




