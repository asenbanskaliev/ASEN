import assert from "node:assert/strict";
import {spawn,execFileSync} from "node:child_process";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,lstatSync,rmSync} from "node:fs";
import {join,dirname,resolve} from "node:path";
import {performance} from "node:perf_hooks";
import {fixture,deriveByteAudit,scoreTrial,selfTest,auditSelfTest} from "./t16-multiunit-outcome-scorer.mjs";
const roles=Object.freeze({
 color:{path:"data/color.txt",before:"rojo\n",after:"azul\n"},
 count:{path:"data/count.txt",before:"3\n",after:"8\n"},
 summary:{path:"out/summary.txt",before:"pendiente\n",after:"color=azul;count=8\n"}
});
const keyList=Object.keys(fixture).sort();
const script=[
 'const {readFileSync,writeFileSync}=require("node:fs");',
 'const x=JSON.parse(process.argv[1]);',
 'if(readFileSync(x.path,"utf8")!==x.before)process.exit(51);',
 'if(x.path==="out/summary.txt"&&(readFileSync("data/color.txt","utf8")!=="azul\\n"||readFileSync("data/count.txt","utf8")!=="8\\n"))process.exit(52);',
 'setTimeout(()=>writeFileSync(x.path,x.after,{flag:"r+",mode:0o600}),30);'
].join("\n");
function git(root,...args){return execFileSync("git",["-C",root,"-c","core.hooksPath=/dev/null",...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:5000,env:{PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:"/dev/null",HOME:"/tmp",LC_ALL:"C"}}).trim();}
function scan(root){
 const got=Object.create(null),extra=[];
 const walk=(rel)=>{for(const name of readdirSync(join(root,rel)).sort()){
  const p=rel?rel+"/"+name:name;
  if(p===".git")continue;
  const full=join(root,p),s=lstatSync(full);
  if(s.isSymbolicLink()||!(s.isDirectory()||s.isFile())||s.isFile()&&(s.nlink!==1||(s.mode&0o111)!==0||s.size>4096)){extra.push("unsafe-entry");continue;}
  if(s.isDirectory()) {if(!["data","out"].includes(p)){extra.push("extra-dir");continue;}walk(p);}
  else if(!keyList.includes(p))extra.push("extra-file");
  else got[p]=readFileSync(full);
 }};walk("");return {got,extra};
}
function audit(before,after){const a=deriveByteAudit(before.got,after.got);return {...a,extraChanges:[...before.extra,...after.extra,...a.extraChanges]};}
async function runProduct(product){
 const temp=mkdtempSync("/tmp/t16-outcome-"),main=join(temp,"summary");mkdirSync(main,{mode:0o700});
 const launch=performance.now(),now=()=>Math.floor((performance.now()-launch)*1e3);
 try{
  git(main,"init","-q");git(main,"config","user.name","T16 offline fixture");git(main,"config","user.email","fixture@example.invalid");
  for(const [p,v] of Object.entries(fixture)){mkdirSync(dirname(join(main,p)),{recursive:true});writeFileSync(join(main,p),v,{flag:"wx",mode:0o600});}
  git(main,"add",".");git(main,"commit","-qm","fixture");
  const worktrees={summary:main};
  for(const role of ["color","count"]){const p=join(temp,role);git(main,"worktree","add","--detach","-q",p,"HEAD");worktrees[role]=p;}
  const physical=new Map(Object.entries(worktrees).map(([role,dir])=>[role,resolve(dir,git(dir,"rev-parse","--absolute-git-dir"))]));
  assert.equal(new Set(physical.values()).size,3);
  const started=now(),before=scan(main),extras=[];
  async function one(role,predecessors=[]){
   const cwd=worktrees[role],before=scan(cwd),spec=roles[role],observedAt=now();
   // This is a fake authority receipt by the independent fixture conductor,
   // never native product authority and never authenticated provider evidence.
   const kind=product==="asen"?(role==="summary"?"human-successor-grant":"human-writer-grant"):(role==="summary"?"native-scoped-parent":"native-surface-lease");
   const start=now(),child=spawn(process.execPath,["-e",script,JSON.stringify(spec)],{cwd,env:{PATH:process.env.PATH,HOME:"/tmp"},stdio:"ignore"});
   const code=await new Promise((ok,fail)=>{let t=setTimeout(()=>{child.kill("SIGKILL");fail(Error("timeout"));},3000);child.once("error",e=>{clearTimeout(t);fail(e);});child.once("close",c=>{clearTimeout(t);ok(c);});});
   const end=now(),a=audit(before,scan(cwd));extras.push(...a.extraChanges);
   // Observer checks full byte change and Git identity independently of child output.
   assert.equal(resolve(cwd,git(cwd,"rev-parse","--absolute-git-dir")),physical.get(role));
   assert.ok(Number.isInteger(child.pid)&&child.pid>0);
   return {role,processId:"pid-"+child.pid,worktreeId:"worktree-"+role,completionId:"completion-"+role,start,end,completedAt:now(),
    grant:{kind,receiptId:"synthetic-grant-"+role,paths:[spec.path],observedAt},permitObserved:true,exitCode:code,changed:a.changed,
    ...(role==="summary"?{predecessorReceipts:predecessors}:{})};
  }
  const prod=await Promise.all([one("color"),one("count")]);
  for(const row of prod){
   assert.equal(row.exitCode,0);const role=row.role,p=roles[role].path;
   assert.deepEqual(Object.keys(row.changed),[p]);
   const bytes=readFileSync(join(worktrees[role],p));
   assert.equal(bytes.toString("utf8"),roles[role].after);writeFileSync(join(main,p),bytes,{flag:"r+"});
  }
  const last=await one("summary",prod.map(x=>x.completionId)),f=audit(before,scan(main));
  extras.push(...f.extraChanges);
  const ended=now();
  const observations={schema:"asen.t16.product-outcome-observation/v1",product,provenance:"synthetic",mode:"fixture-rehearsal",observer:"independent-host-v1",
   started,ended,reported:"completed",begin:f.before,final:f.after,steps:[...prod,last],extraChanges:extras,provider:null};
  // Scorer uses abstract integral host ticks. Convert reported timings from µs.
  const result=scoreTrial(observations);assert.equal(result.verdict,"synthetic-pass");
  const negative=structuredClone(observations);
  negative.steps[2].predecessorReceipts=[prod[0].completionId,prod[0].completionId];
  assert.equal(scoreTrial(negative).verdict,"failed");
  assert.ok(result.metrics.parallelOverlapMs>0);
  return {model:"none",authority:"synthetic-harness",mode:"fixture-only",profileTemplate:product,verdict:result.verdict,
   physicalWorktreesVerified:physical.size,childProcessesObserved:3,scopeAndFinalBytesVerified:true,
   duplicatePredecessorRejected:true,wallMs:result.metrics.wallMs/1000,writerOverlapMs:result.metrics.parallelOverlapMs/1000};
 }finally{rmSync(temp,{recursive:true,force:true});}
}
const unitControls=selfTest()+auditSelfTest();
console.log(JSON.stringify({schema:"asen.t16.synthetic-multiunit-host-observation/v1",unitControls,canonicalO16:false,stockAgentTrials:0,
 hostedProviderCalls:0,childRoleLaunchesAreFixtureScripts:true,rows:[await runProduct("asen"),await runProduct("gentle")]}));
