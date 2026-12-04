// O16 provider-free readiness: observe, but never answer, the first native Pi scope dialog.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { stripVTControlCharacters } from "node:util";
const exact="30836b90f931c679b5c6fc22bc42efd2f2da8691";
const [source,receipt]=process.argv.slice(2);
assert.equal(process.platform,"linux");
assert.equal(process.version,"v22.19.0");
assert.equal(source,"/work/asen");assert.equal(receipt,"/out/o16-first-scope-dialog.json");
const run=(bin,args,options)=>execFileSync(bin,args,{encoding:"utf8",timeout:45000,maxBuffer:150000,...options});
const parse=file=>JSON.parse(readFileSync(file,"utf8"));
const pin=join(source,"node_modules","@earendil-works","pi-coding-agent");
const packageMetadata=parse(join(pin,"package.json"));
assert.equal(packageMetadata.version,"1.6.0");
const bin=typeof packageMetadata.bin==="string"?packageMetadata.bin:packageMetadata.bin.pi;
assert.match(bin,/^[a-zA-Z0-9._/-]+$/u);assert.ok(!bin.includes("..")&&!bin.startsWith("/"));
const cli=realpathSync(join(pin,bin));assert.ok(cli.startsWith(pin+"/"));
const base={PATH:"/usr/local/bin:/usr/bin:/bin",TERM:"xterm-256color",LANG:"C.UTF-8",HOME:"/tmp",TMPDIR:"/tmp",GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null",GIT_TERMINAL_PROMPT:"0",PI_TELEMETRY:"0"};
const git=(cwd,...args)=>run("git",["-C",cwd,...args],{env:base}).trim();
assert.equal(git(source,"rev-parse","HEAD"),exact);
assert.equal(git(source,"status","--porcelain","--untracked-files=all"),"");
const roots=()=>readdirSync(tmpdir()).filter(x=>/^asen-p04-humano-/u.test(x)), before=roots();
run(process.execPath,["--import","tsx","scripts/p04-ensayo-humano.mjs","preparar",exact,"nvidia/nemotron-3.5-lightning-30b-a3b"],{cwd:source,env:base});
const added=roots().filter(x=>!before.includes(x));assert.equal(added.length,1);
const root=realpathSync(join(tmpdir(),added[0]));assert.equal(dirname(root),"/tmp");assert.equal(basename(root),added[0]);
const project=join(root,"project"),home=join(root,"home"),agent=join(home,"pi");
const session=join(root,"parent.jsonl"),marker=join(root,"parent-identity.json"),auth=join(agent,"auth.json");
const meta=parse(join(root,"manifest.json")), preview=parse(join(root,"preview.json"));
assert.equal(meta.sourceSha,exact);assert.equal(git(project,"rev-parse","HEAD"),meta.baseline);
assert.deepEqual(preview.execution,{started:false,authorized:false});
assert.deepEqual(preview.tasks.map(x=>x.writeSurfaces[0]).sort(),["a.txt","b.txt","c.txt"]);
assert.equal(preview.tasks.filter(x=>x.dependsOn.length===0).length,2);
assert.equal(existsSync(auth),false);assert.equal(existsSync(marker),false);
const operator=join(root,"operator.ts"),guard=join(root,"no-execution.ts"),seen=join(root,"startup.json"),modelAttempt=join(root,"model-attempt"),toolAttempt=join(root,"tool-attempt");
const guardContents=[
 "import {writeFileSync} from 'node:fs';",
 "export default function(pi) {",
 "pi.on('before_agent_start',()=>{writeFileSync("+JSON.stringify(modelAttempt)+",'blocked');throw Error('O16 dialog forbids models');});",
 "pi.on('tool_call',()=>{writeFileSync("+JSON.stringify(toolAttempt)+",'blocked');return {block:true,reason:'O16 dialog forbids tools'};});",
 "pi.on('session_start',(_event,ctx)=>{if(ctx.mode!=='tui'||ctx.hasUI!==true)throw Error('Native Pi TUI required');writeFileSync("+JSON.stringify(seen)+",JSON.stringify({mode:ctx.mode,hasUI:ctx.hasUI}),{mode:0o600,flag:'wx'});});",
 "}"
].join("\n");
writeFileSync(guard,guardContents,{mode:0o600,flag:"wx"});
const env={...base,HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,PI_CODING_AGENT_DIR:agent,ASEN_MAX_AGENTS:"2",ASEN_NO_SKILL_REGISTRY:"1"};
const flags=["--session","--no-extensions","--extension","--no-skills","--no-builtin-tools"];
const help=run(process.execPath,[cli,"--help"],{cwd:project,env});
for(const f of flags) assert.ok(help.includes(f),"Pinned CLI does not advertise "+f);
const argv=[process.execPath,cli,"--session",session,"--no-extensions","--extension",operator,"--extension",guard,"--no-skills","--no-builtin-tools"];
// Pin and type only the exact P04-generated documented command, once. Never send a response.
const command=readFileSync(join(root,"plan.txt"),"utf8").trimEnd();
assert.match(command,/^\/asen-plan [^\u0000-\u001f\u007f]+$/u);
const parsed=JSON.parse(command.slice("/asen-plan ".length));
assert.equal(parsed.taskIdentity,"p04-human-2-plus-1");
assert.deepEqual(parsed.taskUnits.map(x=>x.writePaths[0]).sort(),["a.txt","b.txt","c.txt"]);
assert.equal(parsed.taskUnits.filter(x=>x.dependsOn.length===0).length,2);
assert.deepEqual(parsed.riskOperations,[]);
const pty=createRequire(join(source,"package.json"))("node-pty");
const child=pty.spawn(process.execPath,argv.slice(1),{cwd:project,env,cols:180,rows:42,name:"xterm-256color"});
let buffer="",submitted=false,observed=false,timedOut=false,inspectResult=null,observationError=null;
const title="Preparar dos carpetas Git aisladas?";
const runInspect=()=>JSON.parse(run(process.execPath,["--import","tsx","scripts/p04-ensayo-humano.mjs","inspeccionar",root],{cwd:source,env:base}));
const closed=await new Promise((resolve,reject)=>{
  const deadline=setTimeout(()=>{timedOut=true;child.kill("SIGKILL");},25000);
  const cleanup=setTimeout(()=>reject(Error("PTY cleanup unconfirmed")),30000);
  const waiting=setInterval(()=>{
    if(!submitted&&existsSync(seen)&&existsSync(marker)){
      submitted=true;clearInterval(waiting);
      // Bracketed paste prevents the one-line fixture JSON being reinterpreted as keys.
      setTimeout(()=>child.write("\x1b[200~"+command+"\x1b[201~\r"),1100);
    }
  },100);
  child.onData(data=>{
    buffer=(buffer+data).slice(-65536);
    if(!submitted||observed)return;
    const clean=stripVTControlCharacters(buffer).replace(/\s+/gu," ");
    if(!clean.includes(title)||!clean.includes("a.txt")||!clean.includes("b.txt")||!clean.includes(meta.baseline))return;
    if(clean.includes("Preparar sesiones hijas Pi sin iniciar modelos?")||clean.includes("Autorizar las dos escrituras ODD exactas de este lote?")){
      observationError=new Error("Unexpected later consent");child.kill("SIGKILL");return;
    }
    observed=true;
    try{inspectResult=runInspect();}catch{observationError=new Error("P04 read-only inspection refused the still-pending fixture");}
    // End the test process without entering or simulating a dialog response.
    child.kill("SIGTERM");
  });
  child.onExit(result=>{clearTimeout(deadline);clearTimeout(cleanup);clearInterval(waiting);resolve(result);});
});
assert.equal(timedOut,false);if(observationError)throw observationError;
assert.equal(observed,true,"First exact native scope dialog not observed");
assert.ok(closed.signal||closed.exitCode===0||closed.exitCode===143,"Observed PTY did not close normally or by the sent termination");
assert.deepEqual(parse(seen),{mode:"tui",hasUI:true});
assert.ok(!existsSync(modelAttempt)&&!existsSync(toolAttempt),"Forbidden inference or tool attempt");
assert.equal(inspectResult.status,"plan-guardado-verificado");
assert.equal(inspectResult.autorizacion,"no-acreditada");assert.equal(inspectResult.ejecucion,"no-acreditada");
assert.deepEqual(inspectResult.tareas.map(x=>[x.archivo,x.dependencias,x.estado]).sort(),[["a.txt",0,"planned"],["b.txt",0,"planned"],["c.txt",2,"planned"]]);
assert.equal(existsSync(join(root,"project-worktrees")),false);
const actual=parse(marker);assert.ok(typeof actual.sessionId==="string"&&actual.sessionId.length>0);
assert.equal(relative(project,actual.projectId),"");assert.equal(relative(session,actual.sessionFile),"");
assert.equal(existsSync(session),true);
assert.equal(git(project,"status","--porcelain","--untracked-files=all"),"");
assert.deepEqual(readdirSync(join(root,"home",".asen")).filter(n=>/approval|claim|parallel|worktree|journal/i.test(n)),[]);
for(const f of ["a.txt","b.txt","c.txt"]) assert.equal(readFileSync(join(project,f),"utf8"),"original\n");
assert.equal(git(project,"worktree","list","--porcelain").split("\n").filter(l=>l.startsWith("worktree ")).length,1);
assert.ok(!existsSync(auth)||Object.keys(parse(auth)).length===0,"No auth data is allowed");
const output={schema:"asen.o16.first-native-scope-dialog/v1",sourceSha:exact,piVersion:"1.6.0",mode:"tui",exactProjectAndSession:true,storedGraph:"2+1",commandSubmissions:1,firstGitScopeDialogObserved:true,dialogAnswers:0,writerPermissionShown:false,writerWorktrees:0,trackedFilesChanged:0,modelAttempts:0,toolAttempts:0,providerCalls:0,o16Acceptance:false};
writeFileSync(receipt,JSON.stringify(output,null,2)+"\n",{mode:0o600,flag:"wx"});
console.log("O16_FIRST_NATIVE_SCOPE_DIALOG_PASS no response and no execution");
