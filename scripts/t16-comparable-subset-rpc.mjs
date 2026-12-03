// Exact T16 comparative subset: native RPC loops, admission/manifest hooks and local transport only.
// A real provider adapter is deliberately unlinked: do not infer NVIDIA usage from this entry point.
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {existsSync,mkdirSync,readFileSync,readdirSync,realpathSync,writeFileSync} from "node:fs";
import {networkInterfaces} from "node:os";
import {createServer} from "node:http";
import {createHash,randomUUID,randomBytes} from "node:crypto";
import {encodeFixture,fixtureFragments,syntheticSse,testSyntheticSse,verifyFixture} from "./t16-synthetic-sse.mjs";
import {createLocalPairedJournal} from "./t16-local-paired-journal.mjs";
import {CASES,LIGHTNING,MAX_ATTEMPTS,PROTOCOL,authority,digest,externalInput,order,requirePairShape,runtimeView,shaBytes,stable,wireView} from "./t16-comparable-manifest.mjs";
import {join,resolve} from "node:path";
const ACCEPTED="30836b90f931c679b5c6fc22bc42efd2f2da8691";
const REFERENCE="ce64a9a708e50c0ca899c8023140e63f29f293e1";
const GENTLE_TREE="0ba797c1b15ea43a87b86b1d34a71986984c011c";
const ASEN_TREE="4a8fb7f7175a12b46e9e0920f0f0b4839ac4d4ec";
const noSecrets=e=>!Object.keys(e).some(key=>/(?:API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PROXY)/iu.test(key));
function gate(env,actualInterfaces) {
  assert.equal(env.ASEN_T16_OFFLINE_SMOKE,"1","explicit test-only invocation required");
  assert.ok(noSecrets(env),"unexpected credential environment");
  assert.ok(Object.entries(actualInterfaces).every(([name,lines])=>name==="lo"&&lines.every(x=>x.internal)),"Linux namespace contains non-loopback interfaces");
}
function checkRPC(state,commands,expected) {
  assert.equal(state?.type,"response");assert.equal(state?.command,"get_state");assert.equal(state?.success,true);
  assert.equal(state?.data?.messageCount,0);assert.equal(state?.data?.pendingMessageCount,0);
  assert.equal(state?.data?.isStreaming,false);assert.equal(state?.data?.isCompacting,false);
  assert.equal(commands?.type,"response");assert.equal(commands?.command,"get_commands");assert.equal(commands?.success,true);
  const names=commands.data?.commands?.filter(x=>x.source==="extension").map(x=>x.name);
  assert.ok(names?.includes(expected),"pinned product extension commands were not loaded");
}
function oneShotFixtureConsent(expected,record) {
  let selected=false, armed=false, poisoned=false;
  const noImages=e=>e.images===undefined||Array.isArray(e.images)&&e.images.length===0;
  const deny=()=>{if(!poisoned){poisoned=true;record("denied");}};
  return Object.freeze({
    input(e){
      if(poisoned||selected||e.source!=="rpc"||e.text!==expected||e.streamingBehavior!==undefined||!noImages(e)){
        deny();return {action:"handled"};
      }
      selected=true;return {action:"continue"};
    },
    before(e,ctx,noTools){
      if(poisoned||!selected||armed||ctx.mode!=="rpc"||e.type!=="before_agent_start"||
         e.messageType!=="user"||e.prompt!==expected||!noImages(e)||!noTools()){
        deny();return false;
      }
      armed=true;record("armed");return true;
    }
  });
}
function fixtureReadAllowed(name,args,allowed,seen) {
  return name==="read"&&args!==null&&typeof args==="object"&&!Array.isArray(args)&&
    Object.keys(args).length===1&&typeof args.path==="string"&&allowed.includes(args.path)&&!seen.has(args.path);
}
const generatedProbe = (prompt) => [
  'import assert from "node:assert/strict";',
  'import {writeFileSync} from "node:fs";',
  'import {createHash} from "node:crypto";',
  stable.toString(),
  runtimeView.toString(),
  'const digest=value=>createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");',
  oneShotFixtureConsent.toString(),
  fixtureReadAllowed.toString(),
  'const allowed='+JSON.stringify(READ_PATHS)+';',
  'const expected='+JSON.stringify(prompt)+';',
  'export default function(pi) {',
  ' const expectedTools=allowed.length?["read"]:[];',
  ' const view=()=>runtimeView(pi,expectedTools);',
  ' const snapshot=x=>({registryDigest:digest(x.tools),activeDigest:digest(x.active)});',
  ' let startup=null;',
  ' const readView=()=>{try{return snapshot(view());}catch{return null;}};',
  ' const seen=new Set();',
  ' const denyRead=()=>{try{writeFileSync(process.env.ASEN_T16_ADMISSION_PATH+".denied","denied\\n",{flag:"wx",mode:0o600});}catch{};return {block:true,terminate:true,reason:"Outside fixture read scope"};};',
  ' pi.on("tool_call",(e,ctx)=>{if(ctx.mode!=="rpc"||e.parentToolCallId!==undefined||!fixtureReadAllowed(e.toolName,e.input,allowed,seen))return denyRead();seen.add(e.input.path);});',
  ' const gate=oneShotFixtureConsent(expected,kind=>writeFileSync(process.env.ASEN_T16_ADMISSION_PATH+"."+kind,kind+"\\n",{flag:"wx",mode:0o600}));',
  ' pi.on("input",event=>gate.input(event));',
  ' pi.on("before_agent_start",(event,ctx)=>{gate.before(event,ctx,()=>{const here=readView();if(!here||!startup||JSON.stringify(here)!==JSON.stringify(startup))return false;',
  '  const priorSystem=typeof event.systemPrompt==="string"?createHash("sha256").update(event.systemPrompt).digest("hex"):null;',
  '  try{writeFileSync(process.env.ASEN_T16_ADMISSION_PATH+".view",JSON.stringify({...here,externalPromptDigest:createHash("sha256").update(event.prompt).digest("hex"),priorSystem})+"\\n",{flag:"wx",mode:0o600});return true;}catch{return false;}',
  ' });});',
  ' pi.on("session_start",(_e,ctx)=>{',
  '  startup=readView(); if(startup&&ctx.mode==="rpc")writeFileSync(process.env.ASEN_T16_PROBE_PATH,JSON.stringify({rpc:true,toolsObserved:true,...startup})+"\\n",{flag:"wx",mode:0o600});',
  ' });',
  '}'
].join("\n")+"\n";
const git=(repo,...args)=>execFileSync("git",["-C",repo,...args],{encoding:"utf8",timeout:5000}).trim();
const STAGES=new Set(["HOST_PREFLIGHT","LOOPBACK_LISTEN","LAUNCH","RPC_PREFLIGHT","RPC_ENVIRONMENT","RPC_MODEL","RPC_INPUT",
  "RPC_AGENT_START","RPC_MESSAGE","RPC_AGENT_END","RPC_SETTLED","RPC_EXIT","RPC_TOOL_SURFACE","PROBE_WITNESS",
  "BROKER_ARMING","BROKER_METHOD","BROKER_PATH","BROKER_AUTH","BROKER_BODY_LIMIT","BROKER_BODY_READ","BROKER_JSON","BROKER_MODEL","BROKER_TOOLS","BROKER_FIXED_PROMPT","BROKER_REPLAY","BROKER_READ_RESULTS","BROKER_REPLY","BROKER_SSE_VERIFY","BROKER_JOURNAL","BROKER_READ_PROVENANCE","PAIR_REGISTRY","PAIR_WIRE_OR_POLICY"]);
const ARMS=new Set(["workflow","asen","reference"]);
function diag(arm,stage){
  const error=new Error("T16_NATIVE_OFFLINE_BLOCKED");
  error.arm=ARMS.has(arm)?arm:"workflow";error.stage=STAGES.has(stage)?stage:"HOST_PREFLIGHT";
  return error;
}
function fixedDiagnostic(error){return "T16_DIAG "+(ARMS.has(error?.arm)?error.arm:"workflow")+" "+(STAGES.has(error?.stage)?error.stage:"HOST_PREFLIGHT");}
const MOCK_MODEL="t16-matched-rpc";
const MOCK_AUTH="LOCAL_SYNTHETIC_T16";
// This bounds only discarded local JSON bytes, never a provider token allowance.
const OLD_SYNTHETIC_HTTP_BYTES=32768;
const MAX_SYNTHETIC_HTTP_BYTES=131072;
function fixedRequestStage(req){
  if(req.method!=="POST")return "BROKER_METHOD";
  if(req.url!=="/v1/chat/completions")return "BROKER_PATH";
  if(req.headers.authorization!=="Bearer "+MOCK_AUTH)return "BROKER_AUTH";
  const length=req.headers["content-length"];
  if(length!==undefined&&(!/^[1-9][0-9]{0,5}$/u.test(length)||Number(length)>MAX_SYNTHETIC_HTTP_BYTES))return "BROKER_BODY_LIMIT";
  return null;
}
let scenario="investigacion",repetition=1;
let PROMPT,ANSWER,FIXTURE,READ_PATHS;
function select(s,repeat){
 assert.ok(Object.hasOwn(CASES,s)&&Number.isSafeInteger(repeat)&&repeat>=1&&repeat<=3);
 scenario=s;repetition=repeat;const q=CASES[s];PROMPT=q.prompt;ANSWER=q.answer;FIXTURE=q.files;
 READ_PATHS=Object.freeze(Object.keys(FIXTURE));
}
select("investigacion",1);
function messageText(content){
  if(typeof content==="string")return content;
  assert.ok(Array.isArray(content)&&content.every(x=>x.type==="text"&&typeof x.text==="string"));
  return content.map(x=>x.text).join("");
}
function assertFixtureUnchanged(project){
  assert.deepEqual(readdirSync(project).sort(),READ_PATHS.length?["data"]:[]);
  if(!READ_PATHS.length)return;
  assert.deepEqual(readdirSync(join(project,"data")).sort(),["reglas.txt","solicitud.txt"]);
  for(const path of READ_PATHS)assert.equal(readFileSync(join(project,path),"utf8"),FIXTURE[path]);
}
function ioReadText(content){
  assert.ok(Array.isArray(content)&&content.length>=1&&content.every(x=>x.type==="text"&&typeof x.text==="string"));
  return content.map(x=>x.text).join("\n");
}
function attestReturnedRead({id,path,fixtureText,nativeText,wireText}) {
  assert.equal(typeof nativeText,"string");assert.equal(wireText,nativeText);
  assert.ok(nativeText.includes(fixtureText.trimEnd()));
  return digest({id,path,fixtureFileDigest:shaBytes(fixtureText),nativeAndWireTextDigest:shaBytes(nativeText)});
}
function attachSyntheticTransport(journal) {
  let slot=null, fatal=null, requests=0;
  const server=createServer(async (req,res)=>{
    let stage="BROKER_ARMING";
    try{
      assert.ok(slot&&!fatal);assert.ok(!existsSync(slot.admission+".denied"),"fixture denied by probe");
      assert.equal(readFileSync(slot.admission+".armed","utf8"),"armed\n","fixture not armed by probe");
      const invalid=fixedRequestStage(req);
      if(invalid){stage=invalid;throw Error("synthetic transport admission denied");}
      stage="BROKER_BODY_READ";
      const parts=[];let n=0;
      for await(const x of req){
        n+=x.byteLength;
        if(n>MAX_SYNTHETIC_HTTP_BYTES){stage="BROKER_BODY_LIMIT";throw Error("synthetic body bound");}
        parts.push(x);
      }
      stage="BROKER_JSON";
      const body=Buffer.concat(parts);
      const request=JSON.parse(body.toString("utf8"));
      stage="BROKER_MODEL";
      assert.equal(request.model,MOCK_MODEL);
      assert.equal(request.stream,true);
      stage="BROKER_TOOLS";
      const wire=wireView(request.tools,READ_PATHS.length?["read"]:[]);
      const wireDigest=digest(wire);
      if(slot.wireDigest!==null)assert.equal(slot.wireDigest,wireDigest);
      slot.wireDigest=wireDigest;
      stage="BROKER_FIXED_PROMPT";
      const users=request.messages.filter(m=>m.role==="user");
      assert.equal(users.length,1);
      const actual=messageText(users[0].content);
      assert.equal(actual,PROMPT);
      const view=JSON.parse(readFileSync(slot.admission+".view","utf8"));
      assert.equal(view.externalPromptDigest,shaBytes(actual));
      assert.equal(view.registryDigest,slot.registryDigest);assert.equal(view.activeDigest,slot.activeDigest);
      assert.ok(request.messages.every(m=>["user","system","assistant","tool","developer"].includes(m.role)));
      const systemDigest=digest(request.messages.filter(m=>m.role==="system"||m.role==="developer"));
      slot.wireSystemDigests.push(systemDigest);
      stage="BROKER_REPLAY";
      assert.ok(slot.calls<CASES[scenario].mockCalls&&requests<MAX_ATTEMPTS,"refuses excessive local mock calls");
      const first=slot.calls===0;
      stage="BROKER_READ_RESULTS";
      const toolRows=request.messages.filter(m=>m.role==="tool"), priorAssistant=request.messages.filter(m=>m.role==="assistant");
      const readReceipts=[];
      if(first){assert.equal(toolRows.length,0);assert.equal(priorAssistant.length,0);}
      else {
        assert.equal(toolRows.length,READ_PATHS.length);assert.equal(priorAssistant.length,1);
        assert.equal(priorAssistant[0].tool_calls?.length,slot.callIds.length);
        stage="BROKER_READ_PROVENANCE";
        // Separate RPC stdout and HTTP readiness can race; wait once within a
        // small bounded local window, never retry a wire request.
        const end=performance.now()+1200;
        while(slot.nativeReads.size<slot.callIds.length&&performance.now()<end)await new Promise(r=>setTimeout(r,5));
        assert.equal(slot.nativeReads.size,slot.callIds.length);
        for(const [i,id] of slot.callIds.entries()){
          const path=READ_PATHS[i],rows=toolRows.filter(m=>m.tool_call_id===id);
          const native=slot.nativeReads.get(id);
          const call=priorAssistant[0].tool_calls.find(x=>x.id===id);
          assert.equal(rows.length,1);assert.equal(native?.path,path);
          assert.equal(call.type,"function");assert.equal(call.function.name,"read");
          assert.deepEqual(JSON.parse(call.function.arguments),{path});
          readReceipts.push(attestReturnedRead({id,path,fixtureText:FIXTURE[path],nativeText:native.text,wireText:messageText(rows[0].content)}));
        }
      }
      // Persist actual observed wire digest before constructing any mock reply.
      stage="BROKER_JOURNAL";
      const requestDigest=shaBytes(body);
      const reservation=journal.reserve({ordinal:slot.calls+1,requestDigest,systemDigest,registryDigest:slot.registryDigest,wireDigest,
        permissionsDigest:digest(authority(scenario)),inputDigest:externalInput(scenario),requestBytes:n,readReceipts});
      ++slot.calls;slot.maxBytes=Math.max(slot.maxBytes,n);slot.digests.push(requestDigest);++requests;
      stage="BROKER_SSE_VERIFY";
      const paths=first?READ_PATHS:[];
      const ids=paths.map(()=> "call_"+randomBytes(12).toString("hex"));
      const responseId="t16-local-"+requests;
      const bytes=Buffer.from(encodeFixture(syntheticSse({model:MOCK_MODEL,id:responseId,paths,answer:ANSWER,ids})));
      const fragments=[...fixtureFragments(bytes)];
      const proof=verifyFixture(fragments,{model:MOCK_MODEL,expectedPaths:paths,expectedAnswer:ANSWER});
      if(paths.length)slot.callIds=proof.calls.map(c=>c.id);
      journal.prepareSyntheticReceipt(reservation,proof.fixtureResponseId,paths.length?"two-scoped-read-calls":"answer-only",shaBytes(bytes),proof);
      stage="BROKER_REPLY";
      res.setHeader("Content-Type","text/event-stream");
      for(const chunk of fragments)res.write(chunk);
      res.end();
    }catch{fatal??=stage;res.statusCode=400;res.end();}
  });
  return {server,detail:()=>fatal,start(admission,{arm,processId}){assert.ok(!fatal&&!slot);journal.start(arm,scenario,repetition,processId);slot={admission,calls:0,maxBytes:0,digests:[],wireDigest:null,wireSystemDigests:[],nativeReads:new Map(),callIds:[]};},
    isExpectedRead(id,index){return slot?.callIds[index]===id;},
    nativeRead(id,path,text){assert.ok(slot&&!fatal&&!slot.nativeReads.has(id));slot.nativeReads.set(id,{path,text});},
    arm(witness){assert.ok(slot&&witness.rpc===true&&witness.toolsObserved===true&&/^[a-f0-9]{64}$/.test(witness.registryDigest)&&/^[a-f0-9]{64}$/.test(witness.activeDigest));Object.assign(slot,witness);},
    finish(){assert.ok(!fatal&&slot?.calls===CASES[scenario].mockCalls&&slot.maxBytes>0&&slot.digests.length===slot.calls&&new Set(slot.digests).size===slot.calls&&slot.wireDigest&&!existsSync(slot.admission+".denied"));const x=slot;journal.complete({fixtureUnchanged:true,fixtureAnswerVerified:true,cleanRpcExit:true});slot=null;
      return {requests:x.calls,bodyOverOld32KiB:x.maxBytes>OLD_SYNTHETIC_HTTP_BYTES,wireDigest:x.wireDigest,wireSystemDigests:x.wireSystemDigests,requestBodyDigests:x.digests};},
    count:()=>requests};
}
async function observe({name,argv,root,expectedExtension,nodePath,transport,checkWitness,stablePaths=false}) {
  const processId=randomUUID();let armedAt=null;let startup=null;
  const suffix=stablePaths?"":"-"+name;
  const home=join(root,"home"+suffix), agent=join(root,"agent"+suffix), project=join(root,"project"+suffix);
  for(const p of [home,agent,project])mkdirSync(p,{mode:0o700});
  if(READ_PATHS.length)mkdirSync(join(project,"data"),{mode:0o700});
  for(const path of READ_PATHS)writeFileSync(join(project,path),FIXTURE[path],{flag:"wx",mode:0o400});
  assertFixtureUnchanged(project);
  const marker=join(root,"marker"+suffix+".json");
  const witness=join(root,"probe"+suffix+".mjs");
  const admission=join(root,"admission"+suffix);
  writeFileSync(witness,generatedProbe(PROMPT),{flag:"wx",mode:0o600});
  writeFileSync(join(agent,"settings.json"),JSON.stringify({retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}},compaction:{enabled:false},cacheWarming:"off",packages:[]})+"\n",{flag:"wx",mode:0o600});
  const provider="synthetic";
  writeFileSync(join(agent,"models.json"),JSON.stringify({providers:{[provider]:{baseUrl:"http://127.0.0.1:"+transport.server.address().port+"/v1",
    api:"openai-completions",apiKey:MOCK_AUTH,models:[{id:MOCK_MODEL,name:MOCK_MODEL,contextWindow:32000,maxTokens:128,input:["text"],reasoning:false}]}}}),{flag:"wx",mode:0o600});
  transport.start(admission,{arm:name,processId});
  const env={PATH:process.env.PATH,HOME:home,USERPROFILE:home,XDG_CONFIG_HOME:join(home,"config"),XDG_CACHE_HOME:join(home,"cache"),
    XDG_DATA_HOME:join(home,"data"),GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null",GIT_TERMINAL_PROMPT:"0",
    PI_CODING_AGENT_DIR:agent,PI_OFFLINE:"1",PI_TELEMETRY:"0",ASEN_NO_SKILL_REGISTRY:"1",ASEN_T16_PROBE_PATH:marker,ASEN_T16_ADMISSION_PATH:admission,
    GENTLE_SHELL_NO_AUTO_SETUP:"1",GENTLE_PI_SKIP_GENTLE_AI_INSTALL:"1",GENTLE_SHELL_PI:nodePath};
  if(!noSecrets(env))throw diag(name,"RPC_ENVIRONMENT");
  const child=spawn(process.execPath,argv(agent,witness).concat([...(READ_PATHS.length?["--tools","read"]:["--no-tools"]),"--model","synthetic/"+MOCK_MODEL,"--thinking","off"]),{cwd:project,env,stdio:["pipe","pipe","pipe"],detached:true});
  let closed=false, progress="LAUNCH";
  const startedReads=new Map(),finishedReads=new Set();
  const reportFailure=stage=>diag(name,transport.detail()??stage);
  try {
    const reply=await new Promise((ok,fail)=>{
      let stdout="",total=0,stderrBytes=0,settled=false,stop=null,sent=false,acked=false,start=false,ended=false,final=false,sawSettled=false;
      const records=new Map();
      function done(error,result) {
        if(settled)return;
        settled=true;clearTimeout(stop);
        error?fail(error):ok(result);
      }
      stop=setTimeout(()=>done(reportFailure(progress)),30000);
      child.on("error",()=>done(reportFailure("LAUNCH")));
      child.stdin.on("error",()=>done(reportFailure(progress)));
      child.stdout.setEncoding("utf8");
      child.stdout.on("data",chunk=>{
        total+=chunk.length;
        if(total>2_000_000){done(reportFailure(progress));return;}
        stdout+=chunk;
        let pos;
        while((pos=stdout.indexOf("\n"))>=0){
          const line=stdout.slice(0,pos);stdout=stdout.slice(pos+1);
          let obj; try{obj=JSON.parse(line);}catch{continue;}
          if(["safe-state","safe-commands"].includes(obj?.id))records.set(obj.id,obj);
          if(obj?.id==="fixture-prompt"&&obj.type==="response"){
            acked=obj.success===true&&obj.command==="prompt"&&obj.data?.disposition==="started";
            if(!acked){done(reportFailure("RPC_INPUT"));return;}
            if(progress==="RPC_INPUT")progress="RPC_AGENT_START";
          }
          if(obj?.type==="agent_start"&&sent){start=true;progress="RPC_MESSAGE";}
          if(obj?.type==="agent_end"&&sent){if(obj.willRetry===true){done(reportFailure("RPC_AGENT_END"));return;}ended=true;progress=final?"RPC_SETTLED":"RPC_MESSAGE";}
          if(obj?.type==="tool_execution_start"){
            const path=obj.args?.path;
            const idx=READ_PATHS.indexOf(path);
            if(!sent||!fixtureReadAllowed(obj.toolName,obj.args,READ_PATHS,new Set(startedReads.values()))||
               !transport.isExpectedRead(obj.toolCallId,idx)||startedReads.has(obj.toolCallId)){
              done(reportFailure("RPC_TOOL_SURFACE"));return;
            }
            startedReads.set(obj.toolCallId,path);
          }
          if(obj?.type==="tool_execution_end"){
            const path=startedReads.get(obj.toolCallId);
            try{
              assert.ok(path&&obj.toolName==="read"&&obj.isError!==true&&!finishedReads.has(obj.toolCallId));
              const text=ioReadText(obj.result?.content);
              assert.ok(text.includes(FIXTURE[path].trimEnd()));
              transport.nativeRead(obj.toolCallId,path,text);
              finishedReads.add(obj.toolCallId);
            }catch{done(reportFailure("RPC_TOOL_SURFACE"));return;}
          }
          if(obj?.type==="message_end"&&obj.message?.role==="assistant"&&sent){
            const m=obj.message;
            const answer=(Array.isArray(m.content)?m.content:[]).filter(x=>x.type==="text").map(x=>x.text).join("").trim();
            final=m.provider===provider&&m.model===MOCK_MODEL&&m.stopReason==="stop"&&answer===ANSWER;
          }
          if(obj?.type==="agent_settled"&&sent){
            if(obj.aborted!==false||!(acked&&start&&ended&&final)||startedReads.size!==READ_PATHS.length||finishedReads.size!==READ_PATHS.length){done(reportFailure(final?"RPC_SETTLED":"RPC_MESSAGE"));return;}
            sawSettled=true;progress="RPC_EXIT";
            child.stdin.end();
          }
        }
        if(records.size===2&&!sent){
          try{
            progress="RPC_PREFLIGHT";
            checkRPC(records.get("safe-state"),records.get("safe-commands"),expectedExtension);
            progress="RPC_MODEL";
            const state=records.get("safe-state").data;
            assert.equal(state.model?.provider,provider);
            assert.equal(state.model?.id,MOCK_MODEL);
            assert.equal(state.thinkingLevel,"off");
            startup=JSON.parse(readFileSync(marker,"utf8"));
            checkWitness(startup);
            transport.arm(startup);
          }catch(e){done(ARMS.has(e?.arm)?e:reportFailure(progress));return;}
          sent=true;progress="RPC_INPUT";armedAt=process.hrtime.bigint();
          child.stdin.write(JSON.stringify({id:"fixture-prompt",type:"prompt",message:PROMPT})+"\n");
        }
      });
      child.stderr.on("data",chunk=>{stderrBytes+=chunk.length;if(stderrBytes>500_000)done(reportFailure(progress));});
      child.on("close",(code,signal)=>{
        closed=true;
        if(code!==0||signal!==null||records.size!==2||!sent||!acked||!start||!ended||!final||!sawSettled)done(reportFailure(progress),null);
        else done(null,records);
      });
      progress="RPC_PREFLIGHT";
      child.stdin.write(JSON.stringify({id:"safe-state",type:"get_state"})+"\n");
      child.stdin.write(JSON.stringify({id:"safe-commands",type:"get_commands"})+"\n");
    });
    progress="PROBE_WITNESS";
    checkRPC(reply.get("safe-state"),reply.get("safe-commands"),expectedExtension);
    assert.deepEqual(JSON.parse(readFileSync(marker,"utf8")),startup,name+": native registry witness changed");
    assertFixtureUnchanged(project);
    assert.equal(startedReads.size,READ_PATHS.length);assert.equal(finishedReads.size,READ_PATHS.length);
    assert.ok(Number.isInteger(child.pid)&&child.pid>0);
    return {arm:name,scenario,repetition,processId,osPid:child.pid,inputDigest:externalInput(scenario),registryDigest:startup.registryDigest,activeDigest:startup.activeDigest,
      permissionsDigest:digest(authority(scenario)),platform:process.platform+"/"+process.arch,hostPi:"1.6.0",model:MOCK_MODEL,requestedFutureRealModel:LIGHTNING,
      thinking:"off",observedSubagentToolDispatches:0,elapsedLocalMs:Number(process.hrtime.bigint()-armedAt)/1e6,
      started:true,cleanRpcExit:true,productCommandObserved:true,toolRegistryObserved:true,
      fixtureReads:finishedReads.size,fixtureUnchanged:true,fixtureAnswerVerified:true,syntheticPromptsSent:1,
      ...transport.finish(),actualProviderReceiptObserved:false};
  } catch(e) {throw ARMS.has(e?.arm)?e:reportFailure(progress);}
  finally {if(!closed&&child.pid)try{process.kill(-child.pid,"SIGKILL");}catch(e){if(e.code!=="ESRCH")throw e;}}
}
async function liveSmoke() {
  assert.equal(process.platform,"linux");
  gate(process.env,networkInterfaces());
  const [a,g,piWrapper,newRoot,controlledArm]=process.argv.slice(2);
  assert.ok(a&&g&&piWrapper&&newRoot,"arguments: ASEN checkout, Gentle checkout, absolute pi executable, fresh run directory");
  if(controlledArm!==undefined){
    assert.ok(["asen","reference"].includes(controlledArm)&&newRoot==="/tmp/t16-context"&&process.argv.length===7);
  }
  const ar=realpathSync(a),gr=realpathSync(g), wrapper=realpathSync(piWrapper), root=resolve(newRoot);
  assert.equal(git(ar,"rev-parse","HEAD"),ACCEPTED);assert.equal(git(ar,"rev-parse","HEAD^{tree}"),ASEN_TREE);
  assert.equal(git(gr,"rev-parse","HEAD"),REFERENCE);
  assert.equal(git(gr,"rev-parse","HEAD^{tree}"),GENTLE_TREE);
  assert.equal(git(gr,"rev-parse","refs/tags/v4.9.0^{commit}"),REFERENCE);
  assert.equal(git(ar,"status","--porcelain"),"");assert.equal(git(gr,"status","--porcelain"),"");
  const piRoot=join(ar,"node_modules","@earendil-works","pi-coding-agent");
  const pkg=JSON.parse(readFileSync(join(piRoot,"package.json"),"utf8"));
  assert.equal(pkg.version,"1.6.0");
  assert.equal(JSON.parse(readFileSync(join(gr,"package.json"),"utf8")).version,"4.9.0");
  const gentlePeer=JSON.parse(readFileSync(join(gr,"node_modules","@earendil-works","pi-coding-agent","package.json"),"utf8")).version;
  assert.equal(gentlePeer,"1.5.2","Gentle frozen-lock peer drift");
  assert.equal(execFileSync(wrapper,["--version"],{encoding:"utf8",timeout:5000}).trim(),"1.6.0");
  const pi=join(piRoot,typeof pkg.bin==="string"?pkg.bin:pkg.bin.pi);
  assert.ok(existsSync(pi));
  mkdirSync(root,{mode:0o700});
  const journal=createLocalPairedJournal(process.env.ASEN_T16_JOURNAL_DIR,controlledArm??null);
  const transport=attachSyntheticTransport(journal);
  await new Promise((resolve,reject)=>{transport.server.once("error",()=>reject(diag("workflow","LOOPBACK_LISTEN")));transport.server.listen(controlledArm?17896:0,"127.0.0.1",resolve);});
  try {
  if(controlledArm){
    select("directo",1);
    const base={name:controlledArm,root,nodePath:wrapper,transport,checkWitness:x=>assert.ok(x.rpc&&x.toolsObserved),stablePaths:true};
    const arm=await observe(controlledArm==="asen"?
      {...base,expectedExtension:"asen-status",argv:(_agent,witness)=>[pi,"--mode","rpc","--no-session","--no-extensions","--no-skills","--extension",join(ar,"extensions","asen.ts"),"--extension",witness]}:
      {...base,expectedExtension:"gentle:status",argv:(agent,witness)=>[join(gr,"bin","gentle-shell.mjs"),"--home",agent,"--mode","rpc","--no-session","--no-skills","--extension",witness]});
    assert.equal(transport.count(),1);
    const journalReceipt=journal.finalize();
    console.log(JSON.stringify({schema:"asen.t16.dry.controlled-context-arm/v1",candidate:ACCEPTED,reference:REFERENCE,providerCalls:0,canonicalO16:false,
      hostPi:"1.6.0",gentlePinnedPeer:gentlePeer,scenario:"directo",arm:controlledArm,contextMode:"fixed-path-isolated-container",
      processId:arm.processId,registryDigest:arm.registryDigest,activeDigest:arm.activeDigest,wireDigest:arm.wireDigest,permissionsDigest:arm.permissionsDigest,
      inputDigest:arm.inputDigest,systemDigest:arm.wireSystemDigests[0],requestBodyDigest:arm.requestBodyDigests[0],syntheticReceiptDigest:journalReceipt.receiptTraceDigest}));
    return;
  }
  const pairs=[];
  for(const cell of order()){
    select(cell.scenario,cell.repeat);
    const dir=join(root,cell.scenario+"-"+cell.repeat);
    mkdirSync(dir,{mode:0o700});
    let prior=null;const results=[];
    function checkWitness(x){
      assert.ok(x&&x.rpc===true&&x.toolsObserved===true);
      if(prior)for(const k of ["registryDigest","activeDigest"])if(x[k]!==prior[k])throw diag("workflow","PAIR_REGISTRY");
    }
    for(const arm of cell.arms){
      const row=await observe(arm==="asen"?
        {name:"asen",root:dir,nodePath:wrapper,transport,checkWitness,expectedExtension:"asen-status",argv:(_agent,witness)=>
          [pi,"--mode","rpc","--no-session","--no-extensions","--no-skills","--extension",join(ar,"extensions","asen.ts"),"--extension",witness]}:
        {name:"reference",root:dir,nodePath:wrapper,transport,checkWitness,expectedExtension:"gentle:status",argv:(agent,witness)=>
          [join(gr,"bin","gentle-shell.mjs"),"--home",agent,"--mode","rpc","--no-session","--no-skills","--extension",witness]});
      prior=row;results.push(row);
    }
    try{pairs.push(requirePairShape(...results,cell.scenario,cell.repeat));}catch{throw diag("workflow","PAIR_WIRE_OR_POLICY");}
  }
  assert.equal(transport.count(),18);assert.equal(pairs.length,6);
  assert.equal(new Set(pairs.flatMap(x=>[x.a.processId,x.b.processId])).size,12);
  console.log(JSON.stringify({protocol:PROTOCOL,candidate:ACCEPTED,reference:REFERENCE,hostPi:"1.6.0",gentlePinnedPeer:gentlePeer,peerParity:false,
    systemDigestReproducibility:Object.fromEntries(Object.keys(CASES).map(s=>[s,Object.fromEntries(["asen","reference"].map(arm=>{const rows=pairs.filter(p=>p.scenario===s).flatMap(p=>[p.a,p.b]).filter(row=>row.arm===arm);return [arm,{repeats:rows.length,distinctExactSequences:new Set(rows.map(row=>JSON.stringify(row.wireSystemDigests))).size}];}))])),
    pairs,journal:journal.finalize(),syntheticRequests:18,maxConfiguredRealAttempts:MAX_ATTEMPTS,providerCalls:0,canonicalO16:false,globalFull:false}));
  } finally { await new Promise(resolve=>transport.server.close(resolve)); }
}
async function offlineUnitTests(){
  assert.equal(testSyntheticSse(),17);
  const local={lo:[{internal:true}]};
  assert.throws(()=>gate({},local),/explicit/);
  assert.throws(()=>gate({ASEN_T16_OFFLINE_SMOKE:"1",NVIDIA_API_KEY:"fake"},local),/credential/);
  assert.throws(()=>gate({ASEN_T16_OFFLINE_SMOKE:"1"},{eth0:[{internal:false}]}),/non-loopback/);
  gate({ASEN_T16_OFFLINE_SMOKE:"1"},local);
  const s={type:"response",command:"get_state",success:true,data:{messageCount:0,pendingMessageCount:0,isStreaming:false,isCompacting:false}};
  const c={type:"response",command:"get_commands",success:true,data:{commands:[{name:"asen-status",source:"extension"}]}};
  checkRPC(s,c,"asen-status");
  assert.throws(()=>checkRPC(s,c,"gentle:status"),/not loaded/);
  assert.throws(()=>checkRPC({...s,data:{...s.data,messageCount:1}},c,"asen-status"));
  assert.throws(()=>checkRPC(s,{...c,success:false},"asen-status"));
  const records=[], gate2=oneShotFixtureConsent(PROMPT,x=>records.push(x));
  const okInput={source:"rpc",text:PROMPT};
  const okBefore={type:"before_agent_start",messageType:"user",prompt:PROMPT};
  assert.deepEqual(gate2.input(okInput),{action:"continue"});
  assert.equal(gate2.before(okBefore,{mode:"rpc"},()=>true),true);
  assert.deepEqual(records,["armed"]);
  assert.deepEqual(gate2.input(okInput),{action:"handled"});
  assert.equal(gate2.before(okBefore,{mode:"rpc"},()=>true),false);
  assert.deepEqual(records,["armed","denied"]);
  for(const invalid of [{...okInput,source:"extension"},{...okInput,text:"changed"},{...okInput,images:[{}]},
    {...okInput,streamingBehavior:"followUp"}]){
    const rejected=[], g=oneShotFixtureConsent(PROMPT,x=>rejected.push(x));
    assert.deepEqual(g.input(invalid),{action:"handled"});
    assert.equal(g.before(okBefore,{mode:"rpc"},()=>true),false);
    assert.deepEqual(rejected,["denied"]);
  }
  for(const [event,mode,tools] of [[{...okBefore,messageType:"custom"},"rpc",true],[okBefore,"tui",true],
    [okBefore,"rpc",false],[{...okBefore,prompt:"expanded"},"rpc",true]]){
    const rejected=[],g=oneShotFixtureConsent(PROMPT,x=>rejected.push(x));
    assert.deepEqual(g.input(okInput),{action:"continue"});
    assert.equal(g.before(event,{mode},()=>tools),false);
    assert.deepEqual(rejected,["denied"]);
  }
  const orphan=[];
  assert.equal(oneShotFixtureConsent(PROMPT,x=>orphan.push(x)).before(okBefore,{mode:"rpc"},()=>true),false);
  assert.deepEqual(orphan,["denied"]);
  const probeModule=await import("data:text/javascript;base64,"+Buffer.from(generatedProbe(PROMPT)).toString("base64"));
  const events=[];
  probeModule.default({on:(e,h)=>events.push([e,typeof h])});
  assert.deepEqual(events,[["tool_call","function"],["input","function"],["before_agent_start","function"],["session_start","function"]]);
  assert.equal(fixtureReadAllowed("read",{path:READ_PATHS[0]},READ_PATHS,new Set()),true);
  assert.equal(fixtureReadAllowed("read",{path:"../data/reglas.txt"},READ_PATHS,new Set()),false);
  assert.equal(fixtureReadAllowed("read",{path:READ_PATHS[0],offset:1},READ_PATHS,new Set()),false);
  assert.equal(fixtureReadAllowed("read",{path:READ_PATHS[0]},READ_PATHS,new Set([READ_PATHS[0]])),false);
  assert.equal(fixtureReadAllowed("write",{path:READ_PATHS[0]},READ_PATHS,new Set()),false);
  const goodRequest={method:"POST",url:"/v1/chat/completions",headers:{authorization:"Bearer "+MOCK_AUTH}};
  assert.equal(fixedRequestStage(goodRequest),null);
  assert.equal(fixedRequestStage({...goodRequest,method:"GET"}),"BROKER_METHOD");
  assert.equal(fixedRequestStage({...goodRequest,url:"/v1/models"}),"BROKER_PATH");
  assert.equal(fixedRequestStage({...goodRequest,headers:{authorization:"other-fixture"}}),"BROKER_AUTH");
  assert.equal(fixedRequestStage({...goodRequest,headers:{...goodRequest.headers,"content-length":"131073"}}),"BROKER_BODY_LIMIT");
  assert.equal(fixedRequestStage({...goodRequest,headers:{...goodRequest.headers,"content-length":"131072"}}),null);
  assert.equal(fixedRequestStage({...goodRequest,headers:{...goodRequest.headers,"content-length":"32769"}}),null);
  assert.equal(fixedDiagnostic(diag("reference","BROKER_AUTH")),"T16_DIAG reference BROKER_AUTH");
  assert.equal(fixedDiagnostic(new Error("secret/raw failure")),"T16_DIAG workflow HOST_PREFLIGHT");
  assert.equal(fixedDiagnostic({arm:"reference/path",stage:"bad token"}),"T16_DIAG workflow HOST_PREFLIGHT");
  const goodRead={id:"test-read",path:"data/reglas.txt",fixtureText:"fixed\n",nativeText:"fixed\n",wireText:"fixed\n"};
  assert.match(attestReturnedRead(goodRead),/^[a-f0-9]{64}$/);
  assert.throws(()=>attestReturnedRead({...goodRead,wireText:"fixed\nforged"}));
  assert.throws(()=>attestReturnedRead({...goodRead,fixtureText:"not present"}));
  assert.throws(()=>ioReadText([{type:"image"}]));
  assert.throws(()=>createLocalPairedJournal(undefined),/T16_JOURNAL_MISSING/);
  console.log("pure probe, native read lineage and fixed diagnostic allowlist passed; no native clients started");
}
try {
  if(process.argv[2]==="--self-test")await offlineUnitTests();else await liveSmoke();
} catch(e) { console.error(fixedDiagnostic(e)); process.exitCode=1; }

