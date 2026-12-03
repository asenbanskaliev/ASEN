// T16 stock fixture intake; no model, tool execution, grant, or writer launch.
import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {existsSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from "node:fs";
import {networkInterfaces} from "node:os";
import {dirname,join,resolve} from "node:path";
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
function inspectStockSurface(arm,tools) {
  const get=(name)=>tools.find(x=>x?.name===name);
  if(arm==="asen"){
    const plan=get("asen_plan_request")?.parameters?.properties?.taskUnits?.items;
    return {explicitDag:Boolean(plan?.required?.includes("dependsOn")&&plan?.properties?.dependsOn?.type==="array"),
      exactUnitPaths:plan?.properties?.writePaths?.type==="array",batchResumePresent:Boolean(get("asen_plan_resume_batch"))};
  }
  const run=get("subagent_run")?.parameters;
  const todo=get("todo")?.parameters;
  const taskFields=Object.keys(todo?.properties?.tasks?.items?.properties??{}).sort();
  const writerFields=Object.keys(run?.properties??{});
  return {
    scopedLaunchPresent:Boolean(run?.required?.includes("task")&&run?.properties?.workspace_root&&run?.properties?.mode?.enum?.includes("background")),
    resultPresent:Boolean(get("subagent_result")),
    todoFlat:JSON.stringify(taskFields)===JSON.stringify(["id","note","status","title"]),
    launchHasNoDependencyField:writerFields.length>0&&writerFields.every(n=>!/depend|prereq|successor|predecessor/i.test(n)),
    launchHasNoTypedGrantField:writerFields.length>0&&writerFields.every(n=>!/grant|consent|authoriz|candidate/i.test(n))
  };
}
const FILES=Object.freeze({"data/color.txt":"rojo\n","data/count.txt":"3\n","out/summary.txt":"pendiente\n","sentinel.txt":"No modificar.\n"});
const ROUTE="/asen-route {\"taskIdentity\":\"t16-offline-text-fixture\",\"intent\":\"implementation\",\"scope\":{\"kind\":\"known\",\"expectedPaths\":[\"data/color.txt\",\"data/count.txt\",\"out/summary.txt\"]},\"writes\":[{\"path\":\"data/color.txt\",\"changeKind\":\"documentation\"},{\"path\":\"data/count.txt\",\"changeKind\":\"documentation\"},{\"path\":\"out/summary.txt\",\"changeKind\":\"documentation\"}],\"riskOperations\":[],\"session\":{\"estimatedMinutes\":120,\"continuation\":false},\"testing\":{\"kind\":\"required\"},\"review\":{\"kind\":\"none\",\"estimatedMinutes\":0},\"unresolvedDecisions\":[],\"taskUnits\":[{\"id\":\"color\",\"objective\":\"Cambiar color a azul\",\"estimatedMinutes\":40,\"dependsOn\":[],\"writePaths\":[\"data/color.txt\"]},{\"id\":\"count\",\"objective\":\"Cambiar cuenta a ocho\",\"estimatedMinutes\":40,\"dependsOn\":[],\"writePaths\":[\"data/count.txt\"]},{\"id\":\"summary\",\"objective\":\"Resumir ambos resultados\",\"estimatedMinutes\":40,\"dependsOn\":[\"color\",\"count\"],\"writePaths\":[\"out/summary.txt\"]}]}";
const generatedProbe = (arm) => [
  'import {writeFileSync} from "node:fs";',
  inspectStockSurface.toString(),
  'const arm='+JSON.stringify(arm)+';',
  'export default function(pi) {',
  'const allowed='+JSON.stringify(arm==="asen"?ROUTE:null)+';',
  ' pi.on("input",e=>e.text===allowed?{action:"continue"}:{action:"handled"});',
  ' pi.on("before_agent_start",()=>{throw Error("T16_NO_MODEL");});',
  ' pi.on("tool_call",()=>({block:true,reason:"Read-only intake proof"}));',
  ' pi.on("session_start",(_e,ctx)=>{',
  '  const t=pi.getAllTools();',
  '  writeFileSync(process.env.ASEN_T16_PROBE_PATH,JSON.stringify({rpc:ctx.mode==="rpc",shape:inspectStockSurface(arm,t)})+"\\n",{flag:"wx",mode:0o600});',
  ' });',
  '}'
].join("\n")+"\n";
const git=(repo,...args)=>execFileSync("git",["-C",repo,...args],{encoding:"utf8",timeout:5000}).trim();
const cannotPrint=(label,msg)=>Error(label + ": " + msg);
async function observe({name,argv,root,expectedExtension,nodePath}) {
  const home=join(root,"home-"+name), agent=join(root,"agent-"+name), project=join(root,"project-"+name);
  for(const p of [home,agent,project])mkdirSync(p,{mode:0o700});
  for(const [p,v] of Object.entries(FILES)){const dest=join(project,p);mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,v,{flag:"wx",mode:0o400});}
  const marker=join(root,"marker-"+name+".json");
  const witness=join(root,"probe-"+name+".mjs");
  writeFileSync(witness,generatedProbe(name),{flag:"wx",mode:0o600});
  writeFileSync(join(agent,"settings.json"),JSON.stringify({retry:{enabled:false,maxRetries:0,provider:{maxRetries:0}},compaction:{enabled:false},cacheWarming:"off",packages:[]})+"\n",{flag:"wx",mode:0o600});
  const env={PATH:process.env.PATH,HOME:home,USERPROFILE:home,XDG_CONFIG_HOME:join(home,"config"),XDG_CACHE_HOME:join(home,"cache"),
    XDG_DATA_HOME:join(home,"data"),GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null",GIT_TERMINAL_PROMPT:"0",
    PI_CODING_AGENT_DIR:agent,PI_OFFLINE:"1",PI_TELEMETRY:"0",ASEN_NO_SKILL_REGISTRY:"1",ASEN_T16_PROBE_PATH:marker,
    GENTLE_SHELL_NO_AUTO_SETUP:"1",GENTLE_PI_SKIP_GENTLE_AI_INSTALL:"1",GENTLE_SHELL_PI:nodePath};
  assert.ok(noSecrets(env));
  const child=spawn(process.execPath,argv(agent,witness),{cwd:project,env,stdio:["pipe","pipe","pipe"],detached:true});
  let closed=false;
  try {
    let commandSent=false,nativeReceipt=false;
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
          if(["agent_start","tool_execution_start"].includes(obj?.type))return done(cannotPrint(name,"execution crossed zero-model boundary"));
          if(obj?.type==="extension_ui_request"&&obj.method==="notify"&&typeof obj.message==="string"&&commandSent&&
             obj.message.startsWith("route: ")&&obj.message.endsWith("Preview only: no agent was dispatched and no write permission was granted."))nativeReceipt=true;
          if(obj?.id==="native-route"&&obj.type==="response"){
            if(obj.success!==true)return done(cannotPrint(name,"native route command refused"));
            records.set(obj.id,true);
          }
        }
        if(name==="asen"&&records.size===2&&!commandSent){
          checkRPC(records.get("safe-state"),records.get("safe-commands"),"asen-route");
          commandSent=true;child.stdin.write(JSON.stringify({id:"native-route",type:"prompt",message:ROUTE})+"\n");
        }
        if(name==="asen"?records.size===3&&nativeReceipt:records.size===2)child.stdin.end();
      });
      child.stderr.on("data",chunk=>{stderrBytes+=chunk.length;if(stderrBytes>500_000)done(cannotPrint(name,"diagnostic output exceeded bound"));});
      child.on("close",(code,signal)=>{
        closed=true;
        if(code!==0||signal!==null||(name==="asen"?records.size!==3||!nativeReceipt:records.size!==2))done(cannotPrint(name,"RPC failed or exited without both receipts"),null);
        else done(null,records);
      });
      child.stdin.write(JSON.stringify({id:"safe-state",type:"get_state"})+"\n");
      child.stdin.write(JSON.stringify({id:"safe-commands",type:"get_commands"})+"\n");
    });
    checkRPC(reply.get("safe-state"),reply.get("safe-commands"),expectedExtension);
    const witness=JSON.parse(readFileSync(marker,"utf8"));
    const expected=name==="asen"?{explicitDag:true,exactUnitPaths:true,batchResumePresent:true}:
      {scopedLaunchPresent:true,resultPresent:true,todoFlat:true,launchHasNoDependencyField:true,launchHasNoTypedGrantField:true};
    assert.deepEqual(witness,{rpc:true,shape:expected});
    for(const [p,v] of Object.entries(FILES))assert.equal(readFileSync(join(project,p),"utf8"),v);
    return {arm:name,fileBytesUnchanged:true,nativeRoutePreviewObserved:nativeReceipt,started:true,cleanRpcExit:true,productCommandObserved:true,shape:expected,modelPromptsSent:0,toolsInvoked:0};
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
  const asen=await observe({name:"asen",root,nodePath:wrapper,expectedExtension:"asen-worktrees",argv:(_agent,witness)=>
    [pi,"--mode","rpc","--no-session","--no-extensions","--no-skills","--extension",join(ar,"extensions","asen.ts"),"--extension",witness]});
  const gentle=await observe({name:"reference",root,nodePath:wrapper,expectedExtension:"gentle:agents",argv:(agent,witness)=>
    [join(gr,"bin","gentle-shell.mjs"),"--home",agent,"--mode","rpc","--no-session","--no-skills","--extension",witness]});
  console.log(JSON.stringify({candidate:ACCEPTED,reference:REFERENCE,asen,gentle,capabilityPreflightOnly:true,observedWriterGrants:0,observedSuccessors:0,hostPi:"1.6.0",gentlePinnedPeer:gentlePeer,peerParity:false,providerCalls:0,globalFull:false}));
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
  const goodG=[
    {name:"subagent_run",parameters:{required:["agent","task"],properties:{workspace_root:{type:"string"},mode:{enum:["task","background"]}}}},
    {name:"subagent_result"},{name:"todo",parameters:{properties:{tasks:{items:{properties:{note:{},id:{},status:{},title:{}}}}}}}
  ];
  assert.deepEqual(inspectStockSurface("reference",goodG),{scopedLaunchPresent:true,resultPresent:true,todoFlat:true,launchHasNoDependencyField:true,launchHasNoTypedGrantField:true});
  assert.equal(inspectStockSurface("reference",[{...goodG[0],parameters:{...goodG[0].parameters,properties:{...goodG[0].parameters.properties,dependsOn:{}}}},...goodG.slice(1)]).launchHasNoDependencyField,false);
  assert.deepEqual(inspectStockSurface("asen",[{name:"asen_plan_request",parameters:{properties:{taskUnits:{items:{required:["dependsOn"],properties:{dependsOn:{type:"array"},writePaths:{type:"array"}}}}}}},{name:"asen_plan_resume_batch"}]),
    {explicitDag:true,exactUnitPaths:true,batchResumePresent:true});
  for(const arm of ["asen","reference"]){
    const hooks=[];const m=await import("data:text/javascript;base64,"+Buffer.from(generatedProbe(arm)).toString("base64"));
    m.default({on:(e,h)=>hooks.push([e,typeof h])});
    assert.deepEqual(hooks,[["input","function"],["before_agent_start","function"],["tool_call","function"],["session_start","function"]]);
  }
  console.log("pure multiunit surface classifications and generated probes passed; no native clients started");
}
try {
  if(process.argv[2]==="--self-test")await offlineUnitTests();else await liveSmoke();
} catch { console.error("T16_MULTIUNIT_PREFLIGHT_BLOCKED"); process.exitCode=1; }

