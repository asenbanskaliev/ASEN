import assert from "node:assert/strict";
import {lstatSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createSyntheticOutcomeJournal,inspectSyntheticOutcome} from "./t17-synthetic-outcome-journal.mjs";

const schema="asen.t17.synthetic-artifact-retention/v1";
const cases=["verified-zero","unknown-terminal"];
const names=["t17-retention-arm-unknown-terminal","t17-retention-arm-verified-zero","t17-retention-terminal-verified-zero"];
const yes=x=>assert.ok(x,"T17_INERT_RETENTION_REFUSED");
const id=/^[1-9][0-9]{0,20}$/u, sha=/^[a-f0-9]{40}$/u;
const repo="asenbanskaliev/ASEN", branch="proof/asen-t17-synthetic-arm-terminal";
function tuple(caseId,head,run,attempt){
 yes(cases.includes(caseId)&&sha.test(head)&&id.test(run)&&attempt==="1");
 return {caseId,head,run,attempt:1};
}
function write(file,x){writeFileSync(file,JSON.stringify(x)+"\n",{flag:"wx",mode:0o600});}
function read(file){
 const st=lstatSync(file);yes(st.isFile()&&!st.isSymbolicLink()&&st.size>0&&st.size<1024);
 const raw=readFileSync(file,"utf8"),x=JSON.parse(raw);
 yes(raw===JSON.stringify(x)+"\n");return x;
}
const arm=tuple=>({schema,kind:"before-key",scope:"synthetic-only",tuple});
const terminal=(tuple,x)=>({schema,kind:"terminal",scope:"synthetic-only",tuple,phase:x.phase,
 journalStatus:x.status,lower:x.lowerBound,upper:x.upperBound,reserved:x.observedCounts.reserved,
 tlsStarted:x.observedCounts["tls-started"],writeStarted:x.observedCounts["request-write-started"],
 responseObserved:x.observedCounts["response-observed"],receiptValidated:x.observedCounts["receipt-validated"],
 fakeOnly:true,originalT17Admitted:false});
function play(caseId,head,run,attempt,artifactId,file,output){
 yes(id.test(artifactId));
 const t=tuple(caseId,head,run,attempt);
 // The pinned GitHub upload must report an ID before this step can invoke a dummy fixture.
 assert.deepEqual(read(file),arm(t));
 const d=mkdtempSync(join(tmpdir(),"t17-inert-"));
 try{
  const path=join(d,"journal"),caseName="dummy-"+caseId,j=createSyntheticOutcomeJournal(path,caseName);
  try{
   j.append("pre-key");j.append("before-fd");j.append("fd-handoff");
   j.append("reserved",1);j.append("tls-started",1); // simulated, no socket or POST
   if(caseId==="verified-zero")j.append("closed");
  }finally{j.release();}
  const x=inspectSyntheticOutcome(path,caseName);
  if(caseId==="verified-zero"){
   yes(x.journalVerified===true&&x.upperBound===0&&x.observedCounts.reserved===1);
   write(output,terminal(t,x));
  }else yes(x.journalVerified===false&&x.upperBound===null&&x.observedCounts.reserved===1);
 }finally{rmSync(d,{recursive:true,force:true});}
}
function verifyLocal(dir,head,run,attempt){
 assert.deepEqual(readdirSync(dir).sort(),names);
 for(const name of names)assert.deepEqual(readdirSync(join(dir,name)),["receipt.json"]);
 const zero=tuple("verified-zero",head,run,attempt),unknown=tuple("unknown-terminal",head,run,attempt);
 assert.deepEqual(read(join(dir,names[0],"receipt.json")),arm(unknown));
 assert.deepEqual(read(join(dir,names[1],"receipt.json")),arm(zero));
 const t=read(join(dir,names[2],"receipt.json"));
 const syntheticClosed={phase:"fd-handoff",status:"verified-closed",lowerBound:0,upperBound:0,
  observedCounts:{reserved:1,"tls-started":1,"request-write-started":0,"response-observed":0,"receipt-validated":0}};
 assert.deepEqual(t,terminal(zero,syntheticClosed));
 // Derive distinction from independently retrieved inventory, not from step exit codes.
 return {scope:"synthetic-only",independentFixtures:2,verifiedNoHttpWrite:1,unknownWithoutTerminal:1,
  originalT17Admitted:false,providerContact:false};
}
async function verifyRemote(run,head){
 yes(id.test(run)&&sha.test(head));
 const base="https://api.github.com/repos/"+repo+"/actions/runs/"+run;
 const get=async route=>{
  const url=base+route, res=await fetch(url,{method:"GET",redirect:"error",cache:"no-store",credentials:"omit",
   signal:AbortSignal.timeout(6000),
   headers:{Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"asen-t17-inert-retention-reader"}});
  yes(res.ok&&res.url===url&&res.body&&/^application\/(?:vnd.github\+)?json\b/iu.test(res.headers.get("content-type")??""));
  let bytes=0;const parts=[];
  for await(const p of res.body){bytes+=p.length;yes(bytes<=65536);parts.push(p);}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts)));
 };
 const [meta,inventory,jobs]=await Promise.all([get(""),get("/artifacts"),get("/attempts/1/jobs")]);
 yes(String(meta.id)===run&&meta.event==="push"&&meta.head_sha===head&&meta.head_branch===branch&&
  meta.repository?.full_name===repo&&meta.head_repository?.full_name===repo&&meta.run_attempt===1&&meta.run_number===1);
 yes(inventory.total_count===3&&inventory.artifacts?.length===3);
 assert.deepEqual(inventory.artifacts.map(x=>x.name).sort(),names);
 const ids=new Set();
 for(const x of inventory.artifacts){
  yes(id.test(String(x.id))&&!ids.has(x.id)&&x.expired===false&&/^sha256:[a-f0-9]{64}$/u.test(x.digest)&&
   String(x.workflow_run?.id)===run&&x.workflow_run?.head_sha===head&&x.workflow_run?.head_branch===branch);
  ids.add(x.id);
 }
 yes(jobs.total_count===3&&jobs.jobs?.length===3);
 assert.deepEqual(jobs.jobs.map(x=>x.name).sort(),["fixture-unknown-terminal","fixture-verified-zero","independent-read-only-checker"]);
 for(const j of jobs.jobs){
  yes(String(j.run_id)===run&&j.run_attempt===1&&j.head_sha===head&&
   (j.name==="independent-read-only-checker"?j.status==="in_progress":j.status==="completed"&&j.conclusion==="success"));
  if(!j.name.startsWith("fixture-"))continue;
  const markerName="t17-retention-arm-"+j.name.slice("fixture-".length);
  const marker=inventory.artifacts.find(x=>x.name===markerName);
  const saved=j.steps.find(x=>x.name==="Persist immutable pre-key marker before any fixture step");
  const work=j.steps.find(x=>x.name==="Perform one networkless dummy case only after marker upload");
  const t=x=>typeof x==="string"&&x.endsWith("Z")?Date.parse(x):NaN;
  yes(saved?.conclusion==="success"&&work?.conclusion==="success"&&
   t(saved.started_at)<=t(marker?.created_at)&&t(marker?.created_at)<=t(work.started_at)&&
   t(saved.completed_at)<=t(work.started_at));
 }
}
const [mode,...args]=process.argv.slice(2);
try{
 if(mode==="arm"){const [caseId,head,run,attempt,p]=args;write(p,arm(tuple(caseId,head,run,attempt)));}
 else if(mode==="simulate")play(...args);
 else if(mode==="verify-control-plane")await verifyRemote(...args);
 else if(mode==="verify-retained")console.log(JSON.stringify(verifyLocal(...args)));
 else throw Error();
}catch{console.error("T17_INERT_RETENTION_REFUSED");process.exitCode=1;}
