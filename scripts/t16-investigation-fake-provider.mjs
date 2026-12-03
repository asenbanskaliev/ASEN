// Isolated fake only. Reads exact public fixture frames. No external API or credentials.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {MODEL} from "./t16-direct-http-json.mjs";
import {FILES,makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
import {readFrame,writeFrame,sha,verifyRequest,encodeReply,pipeSelfCheck} from "./t16-investigation-pipe-contract.mjs";
try{
 assert.equal(pipeSelfCheck(),9);
 const [arm,limitText]=process.argv.slice(2);
 assert.ok(["asen","reference"].includes(arm)&&["1","3"].includes(limitText));
 assert.equal(process.getuid(),20000);
 assert.ok(!Object.keys(process.env).some(k=>/(?:API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PROXY)/iu.test(k)));
 const limit=Number(limitText),paths=Object.keys(FILES),state=makeInvestigationFixtureArm(arm);
 const trace=[];
 for(;;){
   const frame=readFrame();
   if(frame===null)break;
   assert.ok(trace.length<limit);
   const ordinal=trace.length+1;
   const {ticket,body:expected}=state.beginTurn();
   const request=verifyRequest(frame,arm,ordinal,expected);
   const p=ordinal<3?paths[ordinal-1]:null;
   const id=p?"call_"+randomBytes(12).toString("hex"):null;
   const call=p?{id,type:"function",function:{name:"read",arguments:JSON.stringify({path:p})}}:null;
   const m=call?{role:"assistant",content:null,tool_calls:[call]}:{role:"assistant",content:"B 07:40"};
   const bytes=Buffer.from(JSON.stringify({id:"separate-fixture-worker-"+ordinal,object:"chat.completion",model:MODEL,
     choices:[{index:0,finish_reason:call?"tool_calls":"stop",message:m}],usage:{prompt_tokens:128,completion_tokens:2,total_tokens:130}}));
   const observed=state.recordHttp(ticket,{status:200,contentType:"application/json",bytes});
   if(call){
     assert.deepEqual(observed,{action:"read-fixture",toolCallId:id,path:p});
     // This is a public expected transcript mirror, never evidence of a native read.
     state.recordNativeRead({toolCallId:id,toolName:"read",args:{path:p},content:[{type:"text",text:FILES[p]}],isError:false});
     state.bindNativeWire({assistant:{role:"assistant",tool_calls:[call]},tool:{role:"tool",tool_call_id:id,content:FILES[p]}});
   }else assert.deepEqual(observed,{action:"settled",answer:"B 07:40",correct:true});
   const response=encodeReply(arm,ordinal,sha(request),bytes);
   trace.push({ordinal,requestSha256:response.requestSha256,responseSha256:response.bodySha256});
   writeFrame(response);
 }
 assert.equal(trace.length,limit);
 console.error(JSON.stringify({schema:"asen.t16.dry.investigation.separate-worker/v1",arm,uid:process.getuid(),
   closedChannelControls:9,trace,providerContact:false}));
}catch{console.error("T16_FAKE_PROVIDER_BLOCKED");process.exitCode=1;}
