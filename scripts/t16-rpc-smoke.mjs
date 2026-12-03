// T16 exact pinned native smoke test. Never sends a prompt.
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {existsSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {networkInterfaces} from "node:os";
import {join,resolve} from "node:path";
const ACCEPTED="30836b90f931c679b5c6fc22bc42efd2f2da8691";
const REFERENCE="ce64a9a708e50c0ca899c8023140e63f29f293e1";
const GENTLE_TREE="0ba797c1b15ea43a87b86b1d34a71986984c011c";
const ASEN_TREE="4a8fb7f7175a12b46e9e0920f0f0b4839ac4d4ec";
const noSecrets=e=>!Object.keys(e).some(key=>/(?:API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL)/iu.test(key));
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
const probe=String.raw`
import {writeFileSync} from "node:fs";
export default function(pi) {
  pi.registerTool({name:"t16_fixture_probe", label:"T16 smoke", description:"Synthetic namespace probe; do not invoke",
    parameters:{type:"object",properties:{},additionalProperties:false}, execute:async()=>{throw Error("no tool execution intended");}});
  pi.on("before_agent_start",()=>{throw Error("T16 smoke refuses model starts");});
  pi.on("session_start",(_e,ctx)=>{
    const rows=pi.getAllTools();
    writeFileSync(process.env.ASEN_T16_PROBE_PATH,JSON.stringify({
      rpc:ctx.mode==="rpc", toolsObserved:Array.isArray(rows) && rows.some(t=>t.name==="t16_fixture_probe")
    })+"\n",{flag:"wx",mode:0o600});
  });
}
`;
const git=(repo,...args)=>execFileSync("git",["-C",repo,...args],{encoding:"utf8",timeout:5000}).trim();
const cannotPrint=(label,msg)=>Error(label + ": " + msg);
async function observe({name,argv,root,expectedExtension,nodePath}) {
  const home=join(root,"home-"+name), agent=join(root,"agent-"+name), project=join(root,"project-"+name);
  for(const p of [home,agent,project])mkdirSync(p,{mode:0o700});
  const marker=join(root,"marker-"+name+".json");
  const witness=join(root,"probe-"+name+".mjs");
  writeFileSync(witness,probe,{flag:"wx",mode:0o600});
  writeFileSync(join(agent,"settings.json"),JSON.stringify({retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}},compaction:{enabled:false},packages:[]})+"\n",{flag:"wx",mode:0o600});
  const env={PATH:process.env.PATH,HOME:home,USERPROFILE:home,XDG_CONFIG_HOME:join(home,"config"),XDG_CACHE_HOME:join(home,"cache"),
    XDG_DATA_HOME:join(home,"data"),GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null",GIT_TERMINAL_PROMPT:"0",
    PI_CODING_AGENT_DIR:agent,PI_OFFLINE:"1",PI_TELEMETRY:"0",ASEN_NO_SKILL_REGISTRY:"1",ASEN_T16_PROBE_PATH:marker,
    GENTLE_SHELL_NO_AUTO_SETUP:"1",GENTLE_PI_SKIP_GENTLE_AI_INSTALL:"1",GENTLE_SHELL_PI:nodePath};
  assert.ok(noSecrets(env));
  const child=spawn(process.execPath,argv(agent,witness),{cwd:project,env,stdio:["pipe","pipe","pipe"],detached:true});
  let closed=false;
  try {
    const reply=await new Promise((ok,fail)=>{
      let stdout="",total=0,stderrBytes=0,settled=false,stop=null;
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
        }
        if(records.size===2)child.stdin.end();
      });
      child.stderr.on("data",chunk=>{stderrBytes+=chunk.length;if(stderrBytes>500_000)done(cannotPrint(name,"diagnostic output exceeded bound"));});
      child.on("close",(code,signal)=>{
        closed=true;
        if(code!==0||signal!==null||records.size!==2)done(cannotPrint(name,"RPC failed or exited without both receipts"),null);
        else done(null,records);
      });
      child.stdin.write(JSON.stringify({id:"safe-state",type:"get_state"})+"\n");
      child.stdin.write(JSON.stringify({id:"safe-commands",type:"get_commands"})+"\n");
    });
    checkRPC(reply.get("safe-state"),reply.get("safe-commands"),expectedExtension);
    assert.deepEqual(JSON.parse(readFileSync(marker,"utf8")),{rpc:true,toolsObserved:true},name+": actual tool registry was not observed");
    return {arm:name,started:true,cleanRpcExit:true,productCommandObserved:true,toolRegistryObserved:true,modelPromptsSent:0};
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
  const asen=await observe({name:"asen",root,nodePath:wrapper,expectedExtension:"asen-status",argv:(_agent,witness)=>
    [pi,"--mode","rpc","--no-session","--no-extensions","--no-skills","--extension",join(ar,"extensions","asen.ts"),"--extension",witness]});
  const gentle=await observe({name:"reference",root,nodePath:wrapper,expectedExtension:"gentle:status",argv:(agent,witness)=>
    [join(gr,"bin","gentle-shell.mjs"),"--home",agent,"--mode","rpc","--no-session","--no-skills","--extension",witness]});
  console.log(JSON.stringify({candidate:ACCEPTED,reference:REFERENCE,asen,gentle,readinessOnly:true,hostPi:"1.6.0",gentlePinnedPeer:gentlePeer,peerParity:false,providerCalls:0,globalFull:false}));
}
function offlineUnitTests(){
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
  console.log("8 pure assertions passed, no native clients started");
}
if(process.argv[2]==="--self-test")offlineUnitTests();else await liveSmoke();
