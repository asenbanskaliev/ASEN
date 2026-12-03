// Fixture-only trustee. No network/credentials. An admitted native frame is
// separately checked by the actual global pair gate before the fake response.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {mkdirSync,readFileSync,readdirSync,writeFileSync,renameSync,statSync} from "node:fs";
import {join} from "node:path";
import {MODEL} from "./t16-direct-http-json.mjs";
import {FILES,makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
import {admitTrustedRelease} from "./t16-investigation-trusted-release.mjs";
import {projectValidatedReply} from "./t16-investigation-inert-route.mjs";
import {readFrame,writeFrame,sha,encodeReply,pipeSelfCheck} from "./t16-investigation-pipe-contract.mjs";
import {makeInvestigationFixturePair} from "./t16-investigation-dynamic-gate.mjs";
const pack=x=>Buffer.from(JSON.stringify(x)+"\n");
const witnesses=[];
const TRUSTED_PROJECTION_MODE_AVAILABLE=false;
const trustedProvider=process.argv[3]==="trusted-projection";
const trustedFixture=process.argv[3]==="trusted-fixture";
const trustedMode=trustedProvider||trustedFixture;
let released;
async function awaitExternal(reserve){
 const runId=process.env.T16_RUN_ID,workflowSha=process.env.T16_WORKFLOW_SHA;
 const campaign=trustedProvider?"investigation-live":process.argv[2];
 assert.match(runId,/^[1-9][0-9]{0,19}$/);assert.match(workflowSha,/^[0-9a-f]{40}$/);
 const slot=reserve.arm+"-"+reserve.ordinal;
 const committed={schema:"asen.t16.fixture.dynamic-ready/v1",runId,workflowSha,runAttempt:1,campaign,slot,reserve:trustedProvider?{...reserve,fixtureOnly:false}:reserve};
 const bytes=pack(committed),target="/ready/"+slot;
 writeFileSync(target+".tmp",bytes,{flag:"wx",mode:0o644});
 renameSync(target+".tmp",target+".json"); // release a complete ready record, never raw request bytes
 const until=performance.now()+120000;
 while(performance.now()<until){
  let raw;
  try{
   const path="/trusted-witness/"+slot+".json";
   const st=statSync(path);assert.ok(st.isFile()&&st.size>0&&st.size<1024);
   raw=readFileSync(path,"utf8");
  }catch(error){if(error.code!=="ENOENT")throw error;}
  if(raw!==undefined){
   const marker=JSON.parse(raw);
   assert.match(marker.artifactId,/^[1-9][0-9]{0,19}$/);assert.match(marker.archiveSha256,/^[a-f0-9]{64}$/);
   assert.deepEqual(marker,{schema:"asen.t16.fixture.dynamic-witness/v1",runId,workflowSha,runAttempt:1,campaign,slot,
    readySha256:sha(bytes),artifactId:marker.artifactId,archiveSha256:marker.archiveSha256});
   assert.ok(!witnesses.some(w=>w.artifactId===marker.artifactId));
   witnesses.push(marker);
   if(trustedMode){
    // Leave the 750 ms in-worker interpreter timer for actual interpretation.
    // Wait for the host projection here, before marking the gate dispatched.
    while(performance.now()<until){
      let bytes;
      try{
        const path="/trusted-release/"+marker.slot+".release";
        const s=statSync(path);assert.ok(s.isFile()&&s.size>0&&s.size<=24576);
        bytes=readFileSync(path);
      }catch(error){if(error.code!=="ENOENT")throw error;}
      if(bytes!==undefined){released=admitTrustedRelease(bytes,marker,reserve.requestSha256,trustedProvider?"provider":"fixture-only");break;}
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    assert.ok(released!==undefined);
   }
   return;
  }
  await new Promise(resolve=>setTimeout(resolve,30));
 }
 throw Error("TIMED_OUT_WAITING_FOR_GITHUB_WITNESS");
}
try{
 assert.equal(pipeSelfCheck(),9);
 assert.equal(process.getuid(),20000);
 assert.ok(!Object.keys(process.env).some(k=>/(?:API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PROXY)/iu.test(k)));
 const [mode, requested]=process.argv.slice(2);
 assert.ok(requested===undefined||trustedFixture||trustedProvider&&TRUSTED_PROJECTION_MODE_AVAILABLE);
 assert.ok(["positive","negative"].includes(mode));
 const root="/mock-ledger/journal";
 mkdirSync(root,{mode:0o700});
 const paths=Object.keys(FILES),trace=[],validation=new Map();
 let currentBinding=null;
 const gate=makeInvestigationFixturePair(root,async(reserve,body)=>{
   assert.deepEqual(JSON.parse(readFileSync(join(root,reserve.arm+"-"+reserve.ordinal+".reserved"),"utf8")),reserve);
   assert.equal(sha(body),reserve.requestSha256);
   if(trustedMode){
    const safe=released;
    released=undefined;
    return safe==="verified-format-failure"?safe:safe===null?{status:null}:{status:200,contentType:"application/json",bytes:safe};
   }
   const p=reserve.ordinal<3?paths[reserve.ordinal-1]:null;
   const call=p?{id:"call_"+randomBytes(12).toString("hex"),type:"function",
      function:{name:"read",arguments:JSON.stringify({path:p})}}:null;
   const m=call?{role:"assistant",content:null,tool_calls:[call]}:{role:"assistant",content:"B 07:40"};
   const bytes=Buffer.from(JSON.stringify({id:"pair-worker-"+reserve.arm+"-"+reserve.ordinal,object:"chat.completion",model:MODEL,
     choices:[{index:0,finish_reason:call?"tool_calls":"stop",message:m}],usage:{prompt_tokens:128,completion_tokens:2,total_tokens:130},
     syntheticProviderPrivateMetadata:"intentionally-not-projected"}));
   if(!validation.has(reserve.arm))validation.set(reserve.arm,makeInvestigationFixtureArm(reserve.arm));
   const validator=validation.get(reserve.arm);
   const prospective=validator.beginTurn();
   assert.equal(prospective.ticket.ordinal,reserve.ordinal);
   assert.ok(prospective.body.equals(body));
   const verdict=validator.recordHttp(prospective.ticket,{status:200,contentType:"application/json",bytes});
   const projection=projectValidatedReply(verdict,validator.summary().receipts.at(-1),reserve.ordinal);
   assert.ok(!projection.safe.includes("intentionally-not-projected"));
   assert.notEqual(projection.receipt.providerEnvelopeSha256,projection.receipt.projectionSha256);
   if(p){
     const result=FILES[p];
     validator.recordNativeRead({toolCallId:call.id,toolName:"read",args:{path:p},content:[{type:"text",text:result}],isError:false});
     validator.bindNativeWire({assistant:{role:"assistant",tool_calls:[call]},tool:{role:"tool",tool_call_id:call.id,content:result}});
   }
   trace.push({arm:reserve.arm,ordinal:reserve.ordinal,requestSha256:reserve.requestSha256,
     responseSha256:projection.receipt.projectionSha256,fixtureProviderEnvelopeSha256:projection.receipt.providerEnvelopeSha256,
     precedingProjectedReplySha256:currentBinding?.previousReplySha256??null,priorNativeBindingSha256:reserve.priorNativeBindingSha256});
   return {status:200,contentType:"application/json",bytes:projection.safe};
 },{authorize:awaitExternal,allowExactWrong:trustedMode});
 let refused=null;
 for(;;){
   const packet=readFrame();
   if(packet===null)break;
   assert.ok(packet&&Object.keys(packet).sort().join()==="frame,nativeBinding,schema"&&
      packet.schema==="asen.t16.dry.investigation.integrated-request/v1");
   const f=packet.frame;
   currentBinding=packet.nativeBinding;
   const out=await gate.dispatch(f,currentBinding);
   currentBinding=null;
   if(!out.accepted){
      refused={arm:f.arm,ordinal:f.ordinal,phase:out.phase};
      writeFrame({schema:"asen.t16.dry.investigation.closed/v1",phase:out.phase});
      continue;
   }
   if(out.formatFailed){writeFrame({schema:"asen.t16.dry.investigation.format-failure/v1",arm:f.arm,ordinal:f.ordinal,requestSha256:f.bodySha256});continue;}
   writeFrame(encodeReply(f.arm,f.ordinal,f.bodySha256,out.response.bytes));
 }
 const result=gate.summary(),files=readdirSync(root).sort();
 if(trustedMode){console.error(JSON.stringify({schema:"asen.t16.trustee.review-source/v1",witnesses,phase:result.phase,workerProviderContact:false,providerEvidenceSource:"independent-host-ledger"}));}
 else {
 assert.equal(result.fixtureOnly,true);assert.equal(result.actualProviderCalls,0);
 if(mode==="positive"){
   assert.equal(refused,null);assert.equal(result.phase,"fixture-pair-complete");
   assert.equal(trace.length,6);assert.equal(witnesses.length,6);assert.equal(result.reservedFixtureAttempts,6);assert.equal(result.verifiedFixtureReceipts,6);
   assert.equal(files.length,14);
 }else{
   assert.deepEqual(refused,{arm:"reference",ordinal:1,phase:"refused-before-dispatch"});
   assert.equal(trace.length,1);assert.equal(witnesses.length,1);assert.equal(result.reservedFixtureAttempts,1);assert.equal(result.verifiedFixtureReceipts,1);
   assert.equal(files.length,4);assert.ok(!files.includes("asen-2.reserved")&&!files.includes("reference-1.reserved"));
 }
 console.error(JSON.stringify({schema:"asen.t16.dry.investigation.integrated-worker/v1",mode,uid:process.getuid(),
   trace,refused,result,witnesses,providerContact:false}));
 }
}catch{console.error("T16_INTEGRATED_FIXTURE_PROVIDER_BLOCKED");process.exitCode=1;}
