// T16 exact pinned native smoke: one approved prompt per arm to synthetic loopback only.
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {existsSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {networkInterfaces} from "node:os";
import {createServer} from "node:http";
import {createHash} from "node:crypto";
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
const generatedProbe = (prompt) => [
  'import {writeFileSync} from "node:fs";',
  oneShotFixtureConsent.toString(),
  'const expected='+JSON.stringify(prompt)+';',
  'export default function(pi) {',
  ' const noTools=()=>{const all=pi.getAllTools(),active=pi.getActiveTools();return Array.isArray(all)&&all.length===0&&Array.isArray(active)&&active.length===0;};',
  ' const gate=oneShotFixtureConsent(expected,kind=>writeFileSync(process.env.ASEN_T16_ADMISSION_PATH+"."+kind,kind+"\\n",{flag:"wx",mode:0o600}));',
  ' pi.on("input",event=>gate.input(event));',
  ' pi.on("before_agent_start",(event,ctx)=>{gate.before(event,ctx,noTools);});',
  ' pi.on("session_start",(_e,ctx)=>{',
  '  writeFileSync(process.env.ASEN_T16_PROBE_PATH,JSON.stringify({rpc:ctx.mode==="rpc",toolsObserved:noTools()})+"\\n",{flag:"wx",mode:0o600});',
  ' });',
  '}'
].join("\n")+"\n";
const git=(repo,...args)=>execFileSync("git",["-C",repo,...args],{encoding:"utf8",timeout:5000}).trim();
const cannotPrint=(label,msg)=>Error(label + ": " + msg);
const MOCK_MODEL="t16-matched-rpc";
const MOCK_AUTH="LOCAL_SYNTHETIC_T16";
const PROMPT="Calcula 17 + 26. Responde solo con el número. No uses herramientas ni modifiques archivos.";
function attachSyntheticTransport() {
  let slot=null, fatal=false, requests=0;
  const server=createServer(async (req,res)=>{
    try{
      assert.ok(slot&&!fatal);assert.ok(!existsSync(slot.admission+".denied"),"fixture denied by probe");
      assert.equal(readFileSync(slot.admission+".armed","utf8"),"armed\n","fixture not armed by probe");
      assert.equal(req.method,"POST");assert.equal(req.url,"/v1/chat/completions");
      assert.equal(req.headers.authorization,"Bearer "+MOCK_AUTH);
      const parts=[];let n=0;
      for await(const x of req){n+=x.byteLength;assert.ok(n<=32768,"synthetic body bound");parts.push(x);}
      const body=Buffer.concat(parts);
      const request=JSON.parse(body.toString("utf8"));
      assert.equal(request.model,MOCK_MODEL);
      assert.equal(request.stream,true);
      assert.equal((request.tools??[]).length,0,"direct case must not expose tools");
      const users=request.messages.filter(m=>m.role==="user");
      assert.equal(users.length,1);
      const actual=typeof users[0].content==="string"?users[0].content:users[0].content.map(x=>x.text??"").join("");
      assert.equal(actual,PROMPT);
      assert.equal(slot.calls,0,"no second upstream request is allowed");
      // Count the exact JSON bytes observed on the mock. This is not a provider-token estimate.
      slot.calls=1;slot.rawBytes=n;slot.rawDigest=createHash("sha256").update(body).digest("hex");++requests;
      res.setHeader("Content-Type","text/event-stream");
      function frame(delta,finish_reason=null){
        res.write("data: "+JSON.stringify({id:"t16-local-"+requests,object:"chat.completion.chunk",created:1,model:MOCK_MODEL,
          choices:[{index:0,delta,finish_reason}],usage:{prompt_tokens:128,completion_tokens:2,total_tokens:130}})+"\n\n");
      }
      frame({role:"assistant",content:"43"});frame({},"stop");res.end("data: [DONE]\n\n");
    }catch{fatal=true;res.statusCode=400;res.end();}
  });
  return {server,start(admission){assert.ok(!fatal&&!slot);slot={admission,calls:0,rawBytes:0,rawDigest:null};},
    finish(){assert.ok(!fatal&&slot?.calls===1&&slot.rawBytes>0&&slot.rawDigest&&!existsSync(slot.admission+".denied"));const x=slot;slot=null;
      return {requests:x.calls,serializedBytes:x.rawBytes,bodyDigest:x.rawDigest};},
    count:()=>requests};
}
async function observe({name,argv,root,expectedExtension,nodePath,transport}) {
  const home=join(root,"home-"+name), agent=join(root,"agent-"+name), project=join(root,"project-"+name);
  for(const p of [home,agent,project])mkdirSync(p,{mode:0o700});
  const marker=join(root,"marker-"+name+".json");
  const witness=join(root,"probe-"+name+".mjs");
  const admission=join(root,"admission-"+name);
  writeFileSync(witness,generatedProbe(PROMPT),{flag:"wx",mode:0o600});
  writeFileSync(join(agent,"settings.json"),JSON.stringify({retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}},compaction:{enabled:false},packages:[]})+"\n",{flag:"wx",mode:0o600});
  const provider="synthetic";
  writeFileSync(join(agent,"models.json"),JSON.stringify({providers:{[provider]:{baseUrl:"http://127.0.0.1:"+transport.server.address().port+"/v1",
    api:"openai-completions",apiKey:MOCK_AUTH,models:[{id:MOCK_MODEL,name:MOCK_MODEL,contextWindow:32000,maxTokens:128,input:["text"],reasoning:false}]}}}),{flag:"wx",mode:0o600});
  transport.start(admission);
  const env={PATH:process.env.PATH,HOME:home,USERPROFILE:home,XDG_CONFIG_HOME:join(home,"config"),XDG_CACHE_HOME:join(home,"cache"),
    XDG_DATA_HOME:join(home,"data"),GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null",GIT_TERMINAL_PROMPT:"0",
    PI_CODING_AGENT_DIR:agent,PI_OFFLINE:"1",PI_TELEMETRY:"0",ASEN_NO_SKILL_REGISTRY:"1",ASEN_T16_PROBE_PATH:marker,ASEN_T16_ADMISSION_PATH:admission,
    GENTLE_SHELL_NO_AUTO_SETUP:"1",GENTLE_PI_SKIP_GENTLE_AI_INSTALL:"1",GENTLE_SHELL_PI:nodePath};
  assert.ok(noSecrets(env));
  const child=spawn(process.execPath,argv(agent,witness).concat(["--no-tools","--model","synthetic/"+MOCK_MODEL,"--thinking","off"]),{cwd:project,env,stdio:["pipe","pipe","pipe"],detached:true});
  let closed=false;
  try {
    const reply=await new Promise((ok,fail)=>{
      let stdout="",total=0,stderrBytes=0,settled=false,stop=null,sent=false,acked=false,start=false,ended=false,final=false,sawSettled=false;
      const records=new Map();
      function done(error,result) {
        if(settled)return;
        settled=true;clearTimeout(stop);
        error?fail(error):ok(result);
      }
      stop=setTimeout(()=>done(cannotPrint(name,"strict RPC deadline elapsed")),30000);
      child.on("error",()=>done(cannotPrint(name,"process launch rejected")));
      child.stdin.on("error",()=>done(cannotPrint(name,"RPC input closed")));
      child.stdout.setEncoding("utf8");
      child.stdout.on("data",chunk=>{
        total+=chunk.length;
        if(total>2_000_000){done(cannotPrint(name,"RPC output exceeded bound"));return;}
        stdout+=chunk;
        let pos;
        while((pos=stdout.indexOf("\n"))>=0){
          const line=stdout.slice(0,pos);stdout=stdout.slice(pos+1);
          let obj; try{obj=JSON.parse(line);}catch{continue;}
          if(["safe-state","safe-commands"].includes(obj?.id))records.set(obj.id,obj);
          if(obj?.id==="fixture-prompt"&&obj.type==="response")acked=obj.success===true&&obj.command==="prompt"&&obj.data?.disposition==="started";
          if(obj?.type==="agent_start"&&sent)start=true;
          if(obj?.type==="agent_end"&&sent){if(obj.willRetry===true){done(cannotPrint(name,"unexpected retry"));return;}ended=true;}
          if(obj?.type==="tool_execution_start"){done(cannotPrint(name,"unexpected tool"));return;}
          if(obj?.type==="message_end"&&obj.message?.role==="assistant"&&sent){
            const m=obj.message;
            const answer=(Array.isArray(m.content)?m.content:[]).filter(x=>x.type==="text").map(x=>x.text).join("").trim();
            final=m.provider===provider&&m.model===MOCK_MODEL&&m.stopReason==="stop"&&answer==="43";
          }
          if(obj?.type==="agent_settled"&&sent){
            if(obj.aborted!==false||!(acked&&start&&ended&&final)){done(cannotPrint(name,"unverified synthetic settlement"));return;}
            sawSettled=true;
            child.stdin.end();
          }
        }
        if(records.size===2&&!sent){
          try{
            checkRPC(records.get("safe-state"),records.get("safe-commands"),expectedExtension);
            const state=records.get("safe-state").data;
            assert.equal(state.model?.provider,provider);
            assert.equal(state.model?.id,MOCK_MODEL);
            assert.equal(state.thinkingLevel,"off");
          }catch{done(cannotPrint(name,"pre-prompt native identity mismatch"));return;}
          sent=true;
          child.stdin.write(JSON.stringify({id:"fixture-prompt",type:"prompt",message:PROMPT})+"\n");
        }
      });
      child.stderr.on("data",chunk=>{stderrBytes+=chunk.length;if(stderrBytes>500_000)done(cannotPrint(name,"diagnostic output exceeded bound"));});
      child.on("close",(code,signal)=>{
        closed=true;
        if(code!==0||signal!==null||records.size!==2||!sent||!acked||!start||!ended||!final||!sawSettled)done(cannotPrint(name,"RPC failed or exited without both receipts"),null);
        else done(null,records);
      });
      child.stdin.write(JSON.stringify({id:"safe-state",type:"get_state"})+"\n");
      child.stdin.write(JSON.stringify({id:"safe-commands",type:"get_commands"})+"\n");
    });
    checkRPC(reply.get("safe-state"),reply.get("safe-commands"),expectedExtension);
    assert.deepEqual(JSON.parse(readFileSync(marker,"utf8")),{rpc:true,toolsObserved:true},name+": actual tool registry was not observed");
    return {arm:name,started:true,cleanRpcExit:true,productCommandObserved:true,toolRegistryObserved:true,syntheticPromptsSent:1,...transport.finish(),actualProviderReceiptObserved:false};
  } finally {if(!closed&&child.pid)try{process.kill(-child.pid,"SIGKILL");}catch(e){if(e.code!=="ESRCH")throw e;}}
}
async function liveSmoke() {
  assert.equal(process.platform,"linux");
  gate(process.env,networkInterfaces());
  const [a,g,piWrapper,newRoot]=process.argv.slice(2);
  assert.ok(a&&g&&piWrapper&&newRoot,"arguments: ASEN checkout, Gentle checkout, absolute pi executable, fresh run directory");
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
  const transport=attachSyntheticTransport();
  await new Promise((resolve,reject)=>{transport.server.once("error",reject);transport.server.listen(0,"127.0.0.1",resolve);});
  try {
  const asen=await observe({name:"asen",root,nodePath:wrapper,transport,expectedExtension:"asen-status",argv:(_agent,witness)=>
    [pi,"--mode","rpc","--no-session","--no-extensions","--no-skills","--extension",join(ar,"extensions","asen.ts"),"--extension",witness]});
  const gentle=await observe({name:"reference",root,nodePath:wrapper,transport,expectedExtension:"gentle:status",argv:(agent,witness)=>
    [join(gr,"bin","gentle-shell.mjs"),"--home",agent,"--mode","rpc","--no-session","--no-skills","--extension",witness]});
  assert.equal(transport.count(),2);
  console.log(JSON.stringify({candidate:ACCEPTED,reference:REFERENCE,asen,gentle,directSyntheticOnly:true,hostPi:"1.6.0",gentlePinnedPeer:gentlePeer,peerParity:false,syntheticRequests:2,providerCalls:0,globalFull:false}));
  } finally { await new Promise(resolve=>transport.server.close(resolve)); }
}
async function offlineUnitTests(){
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
  assert.deepEqual(events,[["input","function"],["before_agent_start","function"],["session_start","function"]]);
  console.log("readiness, one-shot admission, rejects and generated probe syntax passed; no native clients started");
}
if(process.argv[2]==="--self-test")await offlineUnitTests();else await liveSmoke();
