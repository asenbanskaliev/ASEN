import test from "node:test";
import a from "node:assert/strict";
import {mkdtempSync,rmSync,cpSync,appendFileSync,existsSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {runSyntheticLifecycle as run} from "./t17-synthetic-lifecycle-adapter.mjs";
const reviewedDir=process.env.T17_EXACT_OFFLINE_SOURCE_DIR??fileURLToPath(new URL("./reviewed/",import.meta.url));
const records=new Map();
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),"t17-lifecycle-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return async(testCase)=>{const r=await run({reviewedDir,path:join(dir,testCase),testCase});records.set(testCase,r);return r;};
}
test("before FD and ready-with-no-attempt are distinct terminal facts",async t=>{
 const f=fixture(t),pre=await f("before-fd"),ready=await f("ready");
 a.deepEqual([pre.phase,pre.attemptUpper,pre.fakePostEntries],["before-fd",0,0]);
 a.deepEqual([ready.phase,ready.attemptUpper,ready.fakePostEntries],["fd-handoff",0,0]);
});
test("TLS refusal and interrupted write retain different bounds",async t=>{
 const f=fixture(t),tls=await f("tls-failed"),stall=await f("stalled");
 a.deepEqual([tls.observed.reserved,tls.observed["tls-started"],tls.attemptUpper,tls.fakeBridgeAccepted],[1,1,0,false]);
 a.deepEqual([stall.observed["request-write-started"],stall.attemptUpper,stall.evidenceStatus,stall.fakePostEntries],
  [1,null,"verified-prefix-interrupted",1]);
});
test("exact reviewed SSE parser separates observed partial response from validated receipt",async t=>{
 const f=fixture(t),broken=await f("invalid-receipt"),ok=await f("verified-receipt");
 a.deepEqual([broken.attemptLower,broken.attemptUpper,broken.observed["receipt-validated"],broken.fakeBridgeAccepted],[1,1,0,false]);
 a.deepEqual([ok.attemptLower,ok.attemptUpper,ok.observed["receipt-validated"],ok.fakeBridgeAccepted],[1,1,1,true]);
 for(const x of [broken,ok]){
  a.equal(x.originalT17Admitted,false);a.equal(x.providerContact,false);
  a.doesNotMatch(JSON.stringify(x),/synthetic-wire-receipt|fixture-tool|rebma|nvidia|\.txt|Bearer|api_key/iu);
 }
});
test("off-scope input and missing body pin refuse before any adapter runs",async t=>{
 const f=fixture(t);
 await a.rejects(f("real"),/SYNTHETIC_LIFECYCLE_CASE_REQUIRED/);
 const dir=mkdtempSync(join(tmpdir(),"t17-lifecycle-tamper-"));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const copy=join(dir,"reviewed");cpSync(reviewedDir,copy,{recursive:true});
 appendFileSync(join(copy,"t17-provider-sse.mjs"),"\n// tampered");
 const path=join(dir,"journal");
 await a.rejects(run({reviewedDir:copy,path,testCase:"ready"}),/SYNTHETIC_LIFECYCLE_SOURCE_PIN/);
 a.equal(existsSync(path),false);
});

test.after(()=>{
 const out=process.env.T17_DUMMY_INTEGRATED_OUTPUT;
 if(!out)return;
 const vals=["before-fd","ready","tls-failed","stalled","invalid-receipt","verified-receipt"].map(k=>records.get(k));
 const accepted=vals.filter(r=>r.fakeBridgeAccepted).length;
 const observed=vals.filter(r=>r.observed?.["response-observed"]===1).length;
 const validated=vals.filter(r=>r.observed?.["receipt-validated"]===1).length;
 const unknown=vals.filter(r=>r.attemptUpper===null).length;
 a.deepEqual([accepted,observed,validated,unknown],[1,2,1,1]);
 const x={scope:"synthetic-only",cases:vals.length,preProviderVerified:1,readyWithoutAttempt:1,
  fakeTlsRefusals:1,unclosedUpperUnknown:unknown,fakeResponsesObserved:observed,
  fakeReceiptsValidated:validated,fakeBridgeReceiptsAccepted:accepted,providerContact:false,originalT17Admitted:false};
 writeFileSync(out,JSON.stringify(x)+"\n",{flag:"wx",mode:0o600});
});
