// Fixture-only trustee. No network/credentials. An admitted native frame is
// separately checked by the actual global pair gate before the fake response.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {mkdirSync,readFileSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {MODEL} from "./t16-direct-http-json.mjs";
import {FILES} from "./t16-investigation-fixture-protocol.mjs";
import {readFrame,writeFrame,sha,encodeReply,pipeSelfCheck} from "./t16-investigation-pipe-contract.mjs";
import {makeInvestigationFixturePair} from "./t16-investigation-fixture-pair-gate.mjs";
try{
 assert.equal(pipeSelfCheck(),9);
 assert.equal(process.getuid(),20000);
 assert.ok(!Object.keys(process.env).some(k=>/(?:API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PROXY)/iu.test(k)));
 const [mode]=process.argv.slice(2);
 assert.ok(["positive","negative"].includes(mode));
 const root="/mock-ledger/journal";
 mkdirSync(root,{mode:0o700});
 const paths=Object.keys(FILES),trace=[];
 const gate=makeInvestigationFixturePair(root,(reserve,body)=>{
   assert.deepEqual(JSON.parse(readFileSync(join(root,reserve.arm+"-"+reserve.ordinal+".reserved"),"utf8")),reserve);
   assert.equal(sha(body),reserve.requestSha256);
   const p=reserve.ordinal<3?paths[reserve.ordinal-1]:null;
   const call=p?{id:"call_"+randomBytes(12).toString("hex"),type:"function",
      function:{name:"read",arguments:JSON.stringify({path:p})}}:null;
   const m=call?{role:"assistant",content:null,tool_calls:[call]}:{role:"assistant",content:"B 07:40"};
   const bytes=Buffer.from(JSON.stringify({id:"pair-worker-"+reserve.arm+"-"+reserve.ordinal,object:"chat.completion",model:MODEL,
     choices:[{index:0,finish_reason:call?"tool_calls":"stop",message:m}],usage:{prompt_tokens:128,completion_tokens:2,total_tokens:130}}));
   trace.push({arm:reserve.arm,ordinal:reserve.ordinal,requestSha256:reserve.requestSha256,
     responseSha256:sha(bytes),priorNativeBindingSha256:reserve.priorNativeBindingSha256});
   return {status:200,contentType:"application/json",bytes};
 });
 let refused=null;
 for(;;){
   const packet=readFrame();
   if(packet===null)break;
   assert.ok(packet&&Object.keys(packet).sort().join()==="frame,nativeBinding,schema"&&
      packet.schema==="asen.t16.dry.investigation.integrated-request/v1");
   const f=packet.frame;
   const out=await gate.dispatch(f,packet.nativeBinding);
   if(!out.accepted){
      refused={arm:f.arm,ordinal:f.ordinal,phase:out.phase};
      writeFrame({schema:"asen.t16.dry.investigation.closed/v1",phase:out.phase});
      continue;
   }
   writeFrame(encodeReply(f.arm,f.ordinal,f.bodySha256,out.response.bytes));
 }
 const result=gate.summary(),files=readdirSync(root).sort();
 assert.equal(result.fixtureOnly,true);assert.equal(result.actualProviderCalls,0);
 if(mode==="positive"){
   assert.equal(refused,null);assert.equal(result.phase,"fixture-pair-complete");
   assert.equal(trace.length,6);assert.equal(result.reservedFixtureAttempts,6);assert.equal(result.verifiedFixtureReceipts,6);
   assert.equal(files.length,14);
 }else{
   assert.deepEqual(refused,{arm:"reference",ordinal:1,phase:"refused-before-dispatch"});
   assert.equal(trace.length,1);assert.equal(result.reservedFixtureAttempts,1);assert.equal(result.verifiedFixtureReceipts,1);
   assert.equal(files.length,4);assert.ok(!files.includes("asen-2.reserved")&&!files.includes("reference-1.reserved"));
 }
 console.error(JSON.stringify({schema:"asen.t16.dry.investigation.integrated-worker/v1",mode,uid:process.getuid(),
   trace,refused,result,providerContact:false}));
}catch{console.error("T16_INTEGRATED_FIXTURE_PROVIDER_BLOCKED");process.exitCode=1;}
