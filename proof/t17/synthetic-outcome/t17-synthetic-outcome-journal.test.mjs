import {mkdtempSync,rmSync,appendFileSync,readFileSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawn} from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import {createSyntheticOutcomeJournal as create,inspectSyntheticOutcome as inspect} from "./t17-synthetic-outcome-journal.mjs";
const id="dummy-v3c";
function temp(t){
 const p=mkdtempSync(join(tmpdir(),"t17-synth-journal-"));
 t.after(()=>rmSync(p,{recursive:true,force:true}));
 return join(p,"events");
}
function throughFd(w){w.append("pre-key");w.append("before-fd");w.append("fd-handoff");}
test("zero only on verified closed inventory; missing, truncated, wrong tuple remain unknown",t=>{
 const p=temp(t),missing=inspect(p,id);assert.deepEqual([missing.status,missing.upperBound],["missing",null]);
 const w=create(p,id);w.append("pre-key");w.append("before-fd");w.append("closed");w.release();
 const closed=inspect(p,id);assert.deepEqual([closed.phase,closed.journalVerified,closed.lowerBound,closed.upperBound],["before-fd",true,0,0]);
 assert.equal(inspect(p,"dummy-wrong").upperBound,null);
 appendFileSync(p,'["torn');
 const corrupt=inspect(p,id);assert.deepEqual([corrupt.status,corrupt.journalVerified,corrupt.upperBound],["unverified",false,null]);
});
test("distinguish pre-key, reserved, TLS, write start, observation and validation",t=>{
 const p=temp(t);
 const w=create(p,id);w.append("pre-key");
 assert.equal(inspect(p,id).phase,"pre-key");
 w.append("before-fd");w.append("fd-handoff");
 w.append("reserved",1);w.append("tls-started",1);w.append("request-write-started",1);
 w.append("response-observed",1);w.append("receipt-validated",1);
 w.append("reserved",2);w.append("tls-started",2);w.append("request-write-started",2);w.append("closed");w.release();
 const x=inspect(p,id);assert.deepEqual([x.lowerBound,x.upperBound],[1,2]);
 assert.deepEqual(Object.values(x.observedCounts),[2,2,2,1,1]);
 assert.equal(x.journalVerified,true);
});
test("reused/reordered ordinals or tampered frames do not pass validation",t=>{
 const p=temp(t),w=create(p,id);throughFd(w);w.append("reserved",1);
 assert.throws(()=>w.append("request-write-started",1));assert.throws(()=>w.append("reserved",1));
 w.append("tls-started",1);w.append("closed");w.release();
 const raw=readFileSync(p,"utf8");writeFileSync(p,raw.replace('"tls-started"','"response-observed"'));
 assert.equal(inspect(p,id).journalVerified,false);
});
test("SIGKILL preserves a synced prefix but never invents a final bound",async t=>{
 const p=temp(t);
 const moduleUrl=new URL("./t17-synthetic-outcome-journal.mjs",import.meta.url).href;
 const code=`import {createSyntheticOutcomeJournal as create} from ${JSON.stringify(moduleUrl)};
 const w=create(process.argv[1],"dummy-v3c");w.append("pre-key");w.append("before-fd");w.append("fd-handoff");
 w.append("reserved",1);w.append("tls-started",1);process.stdout.write("ready\\n");setInterval(()=>{},1000);`;
 const child=spawn(process.execPath,["--input-type=module","-e",code,p],{stdio:["ignore","pipe","ignore"]});
 t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill("SIGKILL");});
 await new Promise((ok,fail)=>{child.stdout.once("data",ok);child.once("error",fail);child.once("exit",()=>fail(Error("early exit")));});
 await new Promise(ok=>{child.once("exit",ok);child.kill("SIGKILL");});
 const x=inspect(p,id);
 assert.deepEqual([x.status,x.phase,x.journalVerified,x.observedCounts["tls-started"],x.upperBound],
 ["verified-prefix-interrupted","fd-handoff",false,1,null]);
 const output=process.env.T17_DUMMY_SANITIZED_OUTPUT;
 if(output){
  // No raw journal frames, hashes from fixture events, paths, child output or environment.
  const summary={scope:"synthetic-only",hardInterruption:"SIGKILL",fixtureSurvived:true,
   durableReserved:x.observedCounts.reserved,durableTlsStarted:x.observedCounts["tls-started"],
   durableWriteStarted:x.observedCounts["request-write-started"],journalVerified:x.journalVerified,
   httpAttemptUpperBound:x.upperBound,originalT17Admitted:false,providerContact:false};
  writeFileSync(output,JSON.stringify(summary)+"\n",{flag:"wx",mode:0o600});
 }
});
