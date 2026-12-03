// Derived bounded read-only native harness from measured #184/#186; no provider path.
// Exact T16 comparative subset: native RPC loops, admission/manifest hooks and local transport only.
// A real provider adapter is deliberately unlinked: do not infer NVIDIA usage from this entry point.
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {existsSync,mkdirSync,readFileSync,readdirSync,realpathSync,writeFileSync,openSync,closeSync,fsyncSync,lstatSync,writeSync,constants} from "node:fs";
import {networkInterfaces} from "node:os";
import {createServer} from "node:http";
import {createHash,randomUUID,randomBytes} from "node:crypto";
import {encodeFixture,fixtureFragments,syntheticSse} from "./t16-synthetic-sse.mjs";
import {verifySerialFixture,serialSseSelfCheck} from "./t16-investigation-serial-sse.mjs";
import {readFrame,writeFrame,encodeRequest,verifyReply,pipeSelfCheck} from "./t16-investigation-pipe-contract.mjs";
import {buildReadBinding} from "./t16-investigation-fixture-pair-gate.mjs";
import {FILES as PUBLIC_FILES,makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
import {CASES,LIGHTNING,MAX_ATTEMPTS,PROTOCOL,authority,digest,externalInput,runtimeView,shaBytes,stable,wireView} from "./t16-comparable-manifest.mjs";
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
  "BROKER_ARMING","BROKER_METHOD","BROKER_PATH","BROKER_AUTH","BROKER_BODY_LIMIT","BROKER_BODY_READ","BROKER_JSON","BROKER_MODEL","BROKER_TOOLS","BROKER_FIXED_PROMPT","BROKER_REPLAY","BROKER_READ_RESULTS","BROKER_REPLY","BROKER_SSE_VERIFY","BROKER_CAUSAL_EXPECTED_STOP","BROKER_JSON_FIXTURE","BROKER_JOURNAL","BROKER_READ_PROVENANCE","PAIR_REGISTRY","PAIR_WIRE_OR_POLICY"]);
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
assert.deepEqual(FIXTURE,PUBLIC_FILES);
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
function append(root,name,r){
  assert.match(name,/^[a-z0-9.-]{1,70}$/u);
  const bytes=Buffer.from(JSON.stringify(r)+"\n");
  assert.ok(bytes.length<=4096);
  const f=openSync(join(root,name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{assert.equal(writeSync(f,bytes),bytes.length);fsyncSync(f);}finally{closeSync(f);}
  const d=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try{fsyncSync(d);}finally{closeSync(d);}
}
function attachInvestigationTransport(root){
  const st=lstatSync(root);
  assert.ok(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o077)===0);
  let slot=null,fatal=null,count=0;
  const mode=process.env.ASEN_T16_CAUSAL_MODE;
  assert.ok(["positive","wire-bytes","wire-id"].includes(mode));
  const server=createServer(async(req,res)=>{
    let stage="BROKER_ARMING";
    try{
      assert.ok(slot&&!fatal&&!slot.processing);slot.processing=true;
      assert.ok(!existsSync(slot.admission+".denied"));
      assert.equal(readFileSync(slot.admission+".armed","utf8"),"armed\n");
      const invalid=fixedRequestStage(req);
      if(invalid){stage=invalid;throw Error("local request denied");}
      stage="BROKER_BODY_READ";
      const parts=[];let n=0;
      for await(const x of req){
        n+=x.byteLength;assert.ok(n<=MAX_SYNTHETIC_HTTP_BYTES);parts.push(x);
      }
      const body=Buffer.concat(parts);
      stage="BROKER_JSON";
      const r=JSON.parse(body.toString("utf8"));
      stage="BROKER_MODEL";
      assert.equal(r.model,MOCK_MODEL);assert.equal(r.stream,true);
      stage="BROKER_TOOLS";
      const wireDigest=digest(wireView(r.tools,["read"]));
      if(slot.wireDigest!==null)assert.equal(slot.wireDigest,wireDigest);
      slot.wireDigest=wireDigest;
      stage="BROKER_FIXED_PROMPT";
      const users=r.messages.filter(m=>m.role==="user");
      assert.equal(users.length,1);assert.equal(messageText(users[0].content),PROMPT);
      const view=JSON.parse(readFileSync(slot.admission+".view","utf8"));
      assert.equal(view.externalPromptDigest,shaBytes(PROMPT));
      assert.equal(view.registryDigest,slot.registryDigest);assert.equal(view.activeDigest,slot.activeDigest);
      assert.ok(r.messages.every(m=>["user","system","assistant","tool","developer"].includes(m.role)));
      const systemDigest=digest(r.messages.filter(m=>m.role==="system"||m.role==="developer"));
        slot.systemDigest=systemDigest;
      stage="BROKER_REPLAY";
      assert.ok(count<3);
      const rows=r.messages.filter(m=>m.role==="assistant"||m.role==="tool");
      assert.equal(rows.length,count*2);
      if(count){
        stage="BROKER_READ_PROVENANCE";
        for(let i=0;i<slot.priorWires.length;i++)assert.equal(digest(rows.slice(i*2,i*2+2)),slot.priorWires[i]);
        const end=performance.now()+1200;
        while(!slot.nativeObserved&&performance.now()<end)await new Promise(r=>setTimeout(r,5));
        assert.equal(slot.nativeObserved,true);
        const [assistant,tool]=rows.slice(-2);
        // Counterfactual adapter mutations, after actual native read was observed.
        // Never send a modified tool result or start a second fixture attempt.
        if(mode!=="positive"){
          assert.equal(count,1);
          assert.equal(tool.tool_call_id,slot.proposed.id);
          assert.equal(tool.content,slot.nativeText);
          assert.equal(assistant.tool_calls?.length,1);
          assert.equal(assistant.tool_calls[0].id,slot.proposed.id);
          const changed=mode==="wire-bytes"?{...tool,content:tool.content+"x"}:{...tool,tool_call_id:"corrupted-id"};
          assert.notEqual(digest(tool),digest(changed));
          assert.throws(()=>slot.gate.bindNativeWire({assistant,tool:changed}),{message:"T16_INVESTIGATION_WIRE_IDENTITY"});
          const refused=slot.gate.summary();
          assert.equal(refused.phase,"blocked");
          assert.equal(refused.prospectiveTurns,1);
          assert.throws(()=>slot.gate.beginTurn(),{message:"T16_INVESTIGATION_TURN"});
          append(root,"causal-negative.json",{schema:"asen.t16.dry.investigation-causal-negative/v1",arm:slot.arm,mode,
            observedNativeRead:true,originalMatches:true,gateRefused:true,prospectiveTurns:1,providerContact:false,
            actualNativeResultSha256:shaBytes(slot.nativeText),observedWireSha256:digest(tool),mutatedWireSha256:digest(changed)});
          stage="BROKER_CAUSAL_EXPECTED_STOP";throw Error("intentional counterfactual stop");
        }
        // Actual native block shape + exact dynamic provider ID and literal tool bytes.
        slot.gate.bindNativeWire({assistant,tool});
        const receipt=slot.gate.summary().receipts.at(-1);
        assert.equal(receipt.nativeWireBound,true);
        slot.priorWires.push(digest([assistant,tool]));
        const linked={schema:"asen.t16.dry.investigation-native-read/v1",arm:slot.arm,
          ordinal:count,toolIdSha256:receipt.toolIdSha256,pathSha256:receipt.pathSha256,readSha256:receipt.readSha256,
          nativeWireSha256:slot.priorWires.at(-1),fixture:true,providerContact:false};
        append(root,"turn-"+count+".native-bound",linked);
        slot.priorBindingSha256=digest(linked);
        slot.nativeObserved=false;
      }
      stage="BROKER_JOURNAL";
      const {ticket,body:publicBody}=slot.gate.beginTurn();
      assert.equal(ticket.ordinal,count+1);
      const projected=JSON.parse(publicBody.toString("utf8"));
      assert.equal(projected.max_tokens,128);assert.equal(projected.stream,false);
      assert.ok(projected.messages.every(m=>["user","system","assistant","tool"].includes(m.role)));
      if(count)assert.equal(projected.messages.at(-1).role,"tool");
      append(root,"turn-"+ticket.ordinal+".reserved",{schema:"asen.t16.dry.investigation-native-reserve/v1",
        ordinal:ticket.ordinal,arm:slot.arm,publicBodySha256:ticket.requestSha256,nativeBodySha256:shaBytes(body),
        publicBytes:publicBody.length,previousNativeReadBindingSha256:slot.priorBindingSha256,fixture:true,providerContact:false});
      if(!count)slot.firstPublicBodySha256=ticket.requestSha256;
      stage="BROKER_JSON_FIXTURE";
      count++;
      const request=encodeRequest(slot.arm,count,publicBody);
      assert.equal(request.bodySha256,ticket.requestSha256);
      // Actual next public frame gets emitted only after the native read binding
      // and the fsynced reservation. There is no network path for this channel.
      const prior=count===1?null:slot.gate.summary().receipts.at(-1);
      const nativeBinding=prior===null?null:buildReadBinding(count-1,{toolCallId:slot.proposed.id,path:slot.proposed.path},prior.readSha256,prior.httpBodySha256);
      assert.ok(prior===null||prior.nativeWireBound===true);
      writeFrame({schema:"asen.t16.dry.investigation.integrated-request/v1",frame:request,nativeBinding});
      const workerFrame=readFrame();
      const formatFailed=workerFrame?.schema==="asen.t16.dry.investigation.format-failure/v1";
      let decoded;
      if(formatFailed){
        assert.equal(process.env.ASEN_T16_TRUSTED_PROJECTION,"1");assert.equal(count,3);
        assert.deepEqual(workerFrame,{schema:"asen.t16.dry.investigation.format-failure/v1",arm:slot.arm,ordinal:count,requestSha256:ticket.requestSha256});
        slot.formatFailed=true;
        // Fixed LOCAL RPC completion only. No provider answer is replayed.
        decoded={action:"settled",answer:"Z 00:00",correct:false};
      }else{
        const workerBytes=verifyReply(workerFrame,slot.arm,count,ticket.requestSha256);
        decoded=slot.gate.recordHttp(ticket,{status:200,contentType:"application/json",bytes:workerBytes});
      }
      let proposed=null;
      if(count<3){
        assert.equal(decoded.action,"read-fixture");assert.equal(decoded.path,READ_PATHS[count-1]);
        const fromTrustedProjection=process.env.ASEN_T16_TRUSTED_PROJECTION==="1";
        assert.match(decoded.toolCallId,fromTrustedProjection?/^[A-Za-z0-9._:-]{1,160}$/u:/^call_[a-f0-9]{24}$/u);
        proposed={path:decoded.path,id:decoded.toolCallId};
      }else{
        assert.equal(decoded.action,"settled");
        assert.equal(decoded.correct,decoded.answer===ANSWER);
        if(process.env.ASEN_T16_TRUSTED_PROJECTION!=="1")assert.equal(decoded.correct,true);
        slot.exactFinal=decoded.answer; // already validated fixture grammar, never the raw provider envelope
      }
      stage="BROKER_SSE_VERIFY";
      const paths=proposed?[decoded.path]:[],ids=proposed?[decoded.toolCallId]:[];
      const responseId="t16-local-"+count;
      const bytes=Buffer.from(encodeFixture(syntheticSse({model:MOCK_MODEL,id:responseId,paths,answer:decoded.answer,ids})));
      const fragments=[...fixtureFragments(bytes)];
      const proof=verifySerialFixture(fragments,{model:MOCK_MODEL,expectedPaths:paths,expectedAnswer:decoded.answer,
        expectedToolIds:process.env.ASEN_T16_TRUSTED_PROJECTION==="1"?ids:null});
      const journaled=slot.gate.summary().receipts.at(-1);
      append(root,"turn-"+count+".reply-prepared",{schema:"asen.t16.dry.investigation-native-reply/v1",...journaled,
        workerRequestSha256:workerFrame.requestSha256,workerResponseSha256:workerFrame.bodySha256??null,formatFailureControlOnly:formatFailed,
        fixtureSseSha256:shaBytes(bytes),syntheticFinish:proof.finish,actualProviderReceiptObserved:false});
      slot.proposed=proposed;
      stage="BROKER_REPLY";
      res.setHeader("Content-Type","text/event-stream");
      for(const chunk of fragments)res.write(chunk);
      res.end();slot.processing=false;
    }catch{fatal??=stage;res.statusCode=400;res.end();}
  });
  return {server,detail:()=>fatal,
    start(admission,{arm,processId}){
      assert.ok(!slot&&!fatal);
      append(root,"campaign.started",{schema:"asen.t16.dry.investigation-native-start/v1",arm,processId,maxTurns:3,uid:process.getuid(),
        fixture:true,providerContact:false});
      slot={arm,admission,processId,wireDigest:null,systemDigest:null,priorWires:[],priorBindingSha256:null,nativeObserved:false,proposed:null,
        gate:makeInvestigationFixtureArm(arm),processing:false};
    },
    isExpectedFinal(answer){
      return count===3&&typeof slot?.exactFinal==="string"&&slot.exactFinal===answer;
    },
    isExpectedRead(id,index){
      return slot?.proposed?.id===id&&READ_PATHS[index]===slot.proposed.path;
    },
    nativeRead(id,path,text,event){
      assert.ok(slot&&!fatal&&!slot.nativeObserved&&slot.proposed?.id===id&&slot.proposed.path===path);
      assert.equal(text,PUBLIC_FILES[path]);slot.nativeText=text;
      slot.gate.recordNativeRead({toolCallId:id,toolName:event.toolName,args:{path},
        content:event.result?.content,isError:event.isError??false});
      slot.nativeObserved=true;
    },
    arm(witness){
      assert.ok(slot&&witness.rpc===true&&witness.toolsObserved===true&&/^[a-f0-9]{64}$/.test(witness.registryDigest)&&/^[a-f0-9]{64}$/.test(witness.activeDigest));
      Object.assign(slot,witness);
    },
    finish(){
      assert.ok(slot&&!fatal&&count===3&&slot.priorWires.length===2&&!slot.proposed);
      const report=slot.gate.summary();
      if(!slot.formatFailed){assert.equal(report.phase,"complete");assert.equal(typeof report.answerCorrect,"boolean");}
      assert.equal(report.verifiedReads,2);
      if(process.env.ASEN_T16_TRUSTED_PROJECTION!=="1")assert.equal(report.answerCorrect,true);
      assert.ok(report.receipts.every(row=>row.fixtureOnly===true));
      assert.equal(new Set(report.receipts.slice(0,2).map(row=>row.toolIdSha256)).size,2);
      const out={...report,...(slot.formatFailed?{phase:"format-failed-no-replay",answerCorrect:false,prospectiveTurns:3}:{}),firstPublicBodySha256:slot.firstPublicBodySha256,wireDigest:slot.wireDigest,
        nativeWireResultDigests:slot.priorWires,providerCalls:0,actualProviderReceiptObserved:false};
      append(root,"campaign.terminal",out);
      return out;
    }
  };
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
      stop=setTimeout(()=>done(reportFailure(progress)),220000);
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
              transport.nativeRead(obj.toolCallId,path,text,obj);
              finishedReads.add(obj.toolCallId);
            }catch{done(reportFailure("RPC_TOOL_SURFACE"));return;}
          }
          if(obj?.type==="message_end"&&obj.message?.role==="assistant"&&sent){
            const m=obj.message;
            const answer=(Array.isArray(m.content)?m.content:[]).filter(x=>x.type==="text").map(x=>x.text).join("");
            const exact=process.env.ASEN_T16_TRUSTED_PROJECTION==="1"?transport.isExpectedFinal(answer):answer.trim()===ANSWER;
            final=m.provider===provider&&m.model===MOCK_MODEL&&m.stopReason==="stop"&&exact;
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
      fixtureReads:finishedReads.size,fixtureUnchanged:true,syntheticPromptsSent:1,
      ...transport.finish(),actualProviderReceiptObserved:false};
  } catch(e) {throw ARMS.has(e?.arm)?e:reportFailure(progress);}
  finally {if(!closed&&child.pid)try{process.kill(-child.pid,"SIGKILL");}catch(e){if(e.code!=="ESRCH")throw e;}}
}
async function liveSmoke() {
  assert.equal(process.platform,"linux");
  gate(process.env,networkInterfaces());
  assert.equal(serialSseSelfCheck(),6);
  assert.equal(pipeSelfCheck(),9);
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
  const transport=attachInvestigationTransport(process.env.ASEN_T16_JOURNAL_DIR);
  await new Promise((resolve,reject)=>{transport.server.once("error",()=>reject(diag("workflow","LOOPBACK_LISTEN")));transport.server.listen(17896,"127.0.0.1",resolve);});
  try {
    assert.ok(["asen","reference"].includes(controlledArm));
    const base={name:controlledArm,root,nodePath:wrapper,transport,checkWitness:x=>assert.ok(x.rpc&&x.toolsObserved),stablePaths:true};
    const arm=await observe(controlledArm==="asen"?
      {...base,expectedExtension:"asen-status",argv:(_agent,witness)=>[pi,"--mode","rpc","--no-session","--no-extensions","--no-skills","--extension",join(ar,"extensions","asen.ts"),"--extension",witness]}:
      {...base,expectedExtension:"gentle:status",argv:(agent,witness)=>[join(gr,"bin","gentle-shell.mjs"),"--home",agent,"--mode","rpc","--no-session","--no-skills","--extension",witness]});
    assert.equal(arm.fixtureReads,2);assert.equal(arm.prospectiveTurns,3);assert.equal(arm.cleanRpcExit,true);
    append(process.env.ASEN_T16_JOURNAL_DIR,"native-side.json",{schema:"asen.t16.dry.investigation-native-arm/v1",arm:arm.arm,verifiedReads:arm.verifiedReads,
      prospectiveTurns:arm.prospectiveTurns,answerCorrect:arm.answerCorrect,formatFailureControlOnly:arm.phase==="format-failed-no-replay",providerCalls:0,actualProviderReceiptObserved:false,
      syntheticUsageTotal:arm.receipts.reduce((n,r)=>n+r.usage.total,0),firstPublicBodySha256:arm.firstPublicBodySha256,
      registryDigest:arm.registryDigest,activeDigest:arm.activeDigest,wireDigest:arm.wireDigest,permissionsDigest:arm.permissionsDigest,
      nativeResultDigests:arm.nativeWireResultDigests,localHarnessRoundTripMs:arm.phase==="format-failed-no-replay"?null:arm.elapsedLocalMs,fixture:true});
  } finally { await new Promise(resolve=>transport.server.close(resolve)); }
}
try {await liveSmoke();}
catch(e){console.error(fixedDiagnostic(e));process.exitCode=1;}
