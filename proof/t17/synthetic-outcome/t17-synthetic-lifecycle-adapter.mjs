import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {join} from "node:path";
import {createSyntheticOutcomeJournal,inspectSyntheticOutcome} from "./t17-synthetic-outcome-journal.mjs";
const PINS=Object.freeze({
 "native-delegated-pi-bridge.mjs":"b7d73314abca44b07230ae9f3d89233eea4b1f0f40c64874b119a6c94a870182",
 "t17-provider-sse.mjs":"f072554abee51b1d9e895ef478acc68616d4ab44bde6b1ece72f79c7aa4f3017",
 "t17-strict-json.mjs":"4fac4a0e1222191c3b7e16a9da7897012396f2cccee56efbefdc7bf301f941ff",
});
const cases=["before-fd","ready","tls-failed","stalled","invalid-receipt","verified-receipt"];
const sha=b=>createHash("sha256").update(b).digest("hex");
// Test-only, injected functions; no socket, fetch, key, credential, or grant.
export async function runSyntheticLifecycle({reviewedDir,path,testCase}={}){
 if(!cases.includes(testCase))throw Error("T17_SYNTHETIC_LIFECYCLE_CASE_REQUIRED");
 for(const [name,pin] of Object.entries(PINS)){
  if(sha(readFileSync(join(reviewedDir,name)))!==pin)throw Error("T17_SYNTHETIC_LIFECYCLE_SOURCE_PIN");
 }
 const {openT17PiBridge,LANE,SH,TREE,CAP,MODELS}=await import(pathToFileURL(join(reviewedDir,"native-delegated-pi-bridge.mjs")).href);
 const {attachT17Provider,canonicalT17ProviderBodyForOrdinal}=await import(pathToFileURL(join(reviewedDir,"t17-provider-sse.mjs")).href);
 const binding={lane:LANE,sha:SH,tree:TREE,attempt:1,maxRequests:CAP,run:"1",lease:"1".repeat(64)};
 const caseId="dummy-"+testCase,journal=createSyntheticOutcomeJournal(path,caseId);
 let fakePostEntries=0, fakeBridgeAccepted=false;
 const result=()=>{
  const x=inspectSyntheticOutcome(path,caseId);
  return Object.freeze({scope:"synthetic-only",phase:x.phase,journalVerified:x.journalVerified,evidenceStatus:x.status,
   fakePostEntries,fakeBridgeAccepted,observed:x.observedCounts,attemptLower:x.lowerBound,attemptUpper:x.upperBound,
   providerContact:false,originalT17Admitted:false});
 };
 try{
  journal.append("pre-key");journal.append("before-fd");
  if(testCase==="before-fd"){journal.append("closed");return result();}
  journal.append("fd-handoff");
  if(testCase==="ready"){journal.append("closed");return result();}
  const takeVerifiedTurn=attachT17Provider({binding,deadlineMs:testCase==="stalled"?30:2000,
   consumeOrdinal:async(t,signal)=>{
    signal.throwIfAborted();journal.append("reserved",t.ordinal);return true;
   },
   post:async (_unusedUrl,o)=>{
    fakePostEntries++;
    o.signal.throwIfAborted();
    if(o.method!=="POST"||o.redirect!=="error"||o.body!==canonicalT17ProviderBodyForOrdinal(1))
     throw Error("T17_SYNTHETIC_POST_MISMATCH");
    journal.append("tls-started",1);
    if(testCase==="tls-failed")throw Error("T17_SYNTHETIC_TLS_REFUSED");
    journal.append("request-write-started",1);
    if(testCase==="stalled"){
     await new Promise((_,reject)=>o.signal.addEventListener("abort",()=>reject(Error("T17_SYNTHETIC_STALL_ABORTED")),{once:true}));
     throw Error("T17_SYNTHETIC_STALL_UNKNOWN");
    }
    const base={id:"synthetic-wire-receipt",object:"chat.completion.chunk",model:MODELS.writer};
    const frame=x=>"data: "+JSON.stringify({...base,...x})+"\n\n";
    const text=frame({choices:[{index:0,delta:{role:"assistant",tool_calls:[{index:0,id:"fixture-tool",type:"function",
     function:{name:"write",arguments:'{"path":"a.txt","content":"rebma"}'}}]},finish_reason:"tool_calls"}]})+
     frame({choices:[],usage:{prompt_tokens:128,completion_tokens:12,total_tokens:140}})+
     (testCase==="invalid-receipt"?"":"data: [DONE]\n\n");
    journal.append("response-observed",1);
    return new Response(text,{headers:{"content-type":"text/event-stream"}});
   }});
  const bridge=openT17PiBridge({binding,takeVerifiedTurn:async ticket=>{
   const receipt=await takeVerifiedTurn(ticket);
   journal.append("receipt-validated",ticket.ordinal);
   return receipt;
  }});
  try{
   await bridge.accept({role:"worker-a",request:{model:"writer",messages:[{role:"user",content:"fixture"}],
    tools:[{type:"function",function:{name:"write"}}]}});
   fakeBridgeAccepted=true;
  }catch{ /* no raw errors or model data emitted */ }
  // In the stall scenario deliberately model missing externally observed teardown,
  // not a verified terminal inventory even though the local promise timed out.
  if(testCase!=="stalled")journal.append("closed");
  return result();
 }finally{journal.release();}
}
