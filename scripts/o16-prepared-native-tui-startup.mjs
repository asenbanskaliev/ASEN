// O16 provider-free readiness: open the exact prepared fixture via a Linux Pi PTY.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
const exact="30836b90f931c679b5c6fc22bc42efd2f2da8691";
const [source,receipt]=process.argv.slice(2);
assert.equal(process.platform,"linux");
assert.equal(process.version,"v22.19.0");
assert.equal(source,"/work/asen");assert.equal(receipt,"/out/o16-tui-startup.json");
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
const operator=join(root,"operator.ts"),guard=join(root,"no-execution.ts"),seen=join(root,"startup.json");
const guardContents=[
 "import {writeFileSync} from 'node:fs';",
 "export default function(pi) {",
 "let modelAttempts=0,toolAttempts=0;",
 "pi.on('before_agent_start',()=>{modelAttempts++;throw Error('O16 startup forbids models');});",
 "pi.on('tool_call',()=>{toolAttempts++;return {block:true,reason:'O16 startup forbids tools'};});",
 "pi.on('session_start',(_event,ctx)=>{if(ctx.mode!=='tui'||ctx.hasUI!==true)throw Error('Native Pi TUI required');setTimeout(()=>ctx.shutdown(),1500);});",
 "pi.on('session_shutdown',(_event,ctx)=>writeFileSync("+JSON.stringify(seen)+",JSON.stringify({mode:ctx.mode,hasUI:ctx.hasUI,modelAttempts,toolAttempts}),{mode:0o600,flag:'wx'}));",
 "}"
].join("\n");
writeFileSync(guard,guardContents,{mode:0o600,flag:"wx"});
const env={...base,HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,PI_CODING_AGENT_DIR:agent,ASEN_MAX_AGENTS:"2",ASEN_NO_SKILL_REGISTRY:"1"};
const flags=["--session","--no-extensions","--extension","--no-skills","--no-builtin-tools"];
const help=run(process.execPath,[cli,"--help"],{cwd:project,env});
for(const f of flags) assert.ok(help.includes(f),"Pinned CLI does not advertise "+f);
const argv=[process.execPath,cli,"--session",session,"--no-extensions","--extension",operator,"--extension",guard,"--no-skills","--no-builtin-tools"];
// node-pty passes argv directly, including the package scope @earendil-works.
// The same node-pty dependency as the support matrix; no keyboard data is sent.
const pty=createRequire(join(source,"package.json"))("node-pty");
const child=pty.spawn(process.execPath,argv.slice(1),{cwd:project,env,cols:100,rows:30,name:"xterm-256color"});
let timedOut=false;
const closed=await new Promise((resolve,reject)=>{
  const deadline=setTimeout(()=>{timedOut=true;child.kill();},35000);
  const cleanup=setTimeout(()=>reject(Error("PTY cleanup unconfirmed")),40000);
  child.onData(()=>{});
  child.onExit(result=>{clearTimeout(deadline);clearTimeout(cleanup);resolve(result);});
});
assert.equal(timedOut,false);assert.equal(closed.exitCode,0);assert.ok(!closed.signal);
assert.deepEqual(parse(seen),{mode:"tui",hasUI:true,modelAttempts:0,toolAttempts:0});
const actual=parse(marker);assert.ok(typeof actual.sessionId==="string"&&actual.sessionId.length>0);
assert.equal(relative(project,actual.projectId),"");assert.equal(relative(session,actual.sessionFile),"");
assert.equal(existsSync(session),true);
assert.equal(git(project,"status","--porcelain","--untracked-files=all"),"");
assert.deepEqual(readdirSync(join(root,"home",".asen")).filter(n=>/approval|claim|parallel|worktree|journal/i.test(n)),[]);
for(const f of ["a.txt","b.txt","c.txt"]) assert.equal(readFileSync(join(project,f),"utf8"),"original\n");
assert.equal(git(project,"worktree","list","--porcelain").split("\n").filter(l=>l.startsWith("worktree ")).length,1);
assert.ok(!existsSync(auth)||Object.keys(parse(auth)).length===0,"No auth data is allowed");
const output={schema:"asen.o16.tui-startup/v1",sourceSha:exact,piVersion:"1.6.0",mode:"tui",exactProjectAndSession:true,preparedGraph:"2+1",keyboardBytes:0,writerWorktrees:0,trackedFilesChanged:0,modelAttempts:0,toolAttempts:0,providerCalls:0,consentObserved:false,o16Acceptance:false};
writeFileSync(receipt,JSON.stringify(output,null,2)+"\n",{mode:0o600,flag:"wx"});
console.log("O16_FIXTURE_NATIVE_TUI_STARTUP_PASS no consent or execution");
