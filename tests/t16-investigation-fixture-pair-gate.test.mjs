import assert from "node:assert/strict";
import test from "node:test";
import {mkdtempSync,readFileSync,readdirSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {MODEL} from "../scripts/t16-direct-http-json.mjs";
import {FILES,makeInvestigationFixtureArm} from "../scripts/t16-investigation-fixture-protocol.mjs";
import {encodeRequest,sha} from "../scripts/t16-investigation-pipe-contract.mjs";
import {buildReadBinding,makeInvestigationFixturePair} from "../scripts/t16-investigation-fixture-pair-gate.mjs";

const paths=Object.keys(FILES);
const fresh=t=>{const p=mkdtempSync(join(tmpdir(),"t16-pair-"));t.after(()=>rmSync(p,{recursive:true,force:true}));return p;};
const read=(root,name)=>JSON.parse(readFileSync(join(root,name),"utf8"));
function fixture(r,answer="B 07:40"){
 const call=r.ordinal<3?{id:"fixture:"+r.arm+":"+r.ordinal,type:"function",
   function:{name:"read",arguments:JSON.stringify({path:paths[r.ordinal-1]})}}:null;
 const message=call?{role:"assistant",content:null,tool_calls:[call]}:{role:"assistant",content:answer};
 const bytes=Buffer.from(JSON.stringify({id:"response-"+r.arm+"-"+r.ordinal,model:MODEL,object:"chat.completion",
   choices:[{index:0,finish_reason:call?"tool_calls":"stop",message}],usage:{prompt_tokens:120,completion_tokens:10,total_tokens:130}}));
 return {status:200,contentType:"application/json",bytes};
}
function source(arm){
 const state=makeInvestigationFixtureArm(arm);
 let prior=null;
 return {
   next(){const {ticket,body}=state.beginTurn();return {ticket,frame:encodeRequest(arm,ticket.ordinal,body),prior};},
   accept(ticket,r){
     const result=state.recordHttp(ticket,r);
     if(result.action==="read-fixture"){
       const txt=FILES[result.path], id=result.toolCallId;
       const call={id,type:"function",function:{name:"read",arguments:JSON.stringify({path:result.path})}};
       state.recordNativeRead({toolCallId:id,toolName:"read",args:{path:result.path},
         content:[{type:"text",text:txt}],isError:false});
       state.bindNativeWire({assistant:{role:"assistant",tool_calls:[call]},tool:{role:"tool",tool_call_id:id,content:txt}});
       prior=buildReadBinding(ticket.ordinal,result,sha(txt),sha(r.bytes));
     }
     return result;
   }
 };
}
test("first complete pair: six reserved-and-receipted fixture frames, no raw bytes in evidence",async t=>{
 const root=fresh(t),seen=[];
 const pair=makeInvestigationFixturePair(root,(r,data)=>{
   assert.deepEqual(read(root,r.arm+"-"+r.ordinal+".reserved"),r);
   assert.equal(sha(data),r.requestSha256);seen.push([r.arm,r.ordinal]);
   return fixture(r);
 });
 for(const arm of ["asen","reference"]){
   const s=source(arm);
   for(let n=1;n<=3;n++){
     const {ticket,frame,prior}=s.next();
     const out=await pair.dispatch(frame,prior);
     assert.equal(out.accepted,true);
     assert.ok(out.response);s.accept(ticket,out.response);
   }
 }
 assert.deepEqual(seen,[["asen",1],["asen",2],["asen",3],["reference",1],["reference",2],["reference",3]]);
 assert.equal(pair.summary().verifiedFixtureReceipts,6);assert.equal(pair.summary().actualProviderCalls,0);
 assert.equal(pair.summary().phase,"fixture-pair-complete");
 assert.equal(readdirSync(root).length,14);
 assert.doesNotMatch(readFileSync(join(root,"asen-1.receipt"),"utf8"),/fixture:asen:1|Pasajeros|tool_calls/);
 assert.equal((await pair.dispatch(source("reference").next().frame)).accepted,false);
 assert.throws(()=>makeInvestigationFixturePair(root,()=>{assert.fail("no restart");}));
});
test("actual previous receipt and ID/text evidence are all required before turn two",async t=>{
 for(const field of ["toolIdSha256","resultSha256","previousReplySha256","pathSha256","ordinal"]){
   const root=fresh(t);let calls=0;
   const pair=makeInvestigationFixturePair(root,r=>{calls++;return fixture(r);});
   const s=source("asen"),first=s.next(),a=await pair.dispatch(first.frame,first.prior);
   s.accept(first.ticket,a.response);
   const second=s.next();
   const out=await pair.dispatch(second.frame,{...second.prior,[field]:"f".repeat(64)});
   assert.deepEqual(out,{accepted:false,phase:"refused-before-dispatch"});
   assert.equal(calls,1);assert.equal(readdirSync(root).includes("asen-2.reserved"),false);
   assert.equal((await pair.dispatch(source("reference").next().frame)).accepted,false);
 }
});
test("arbitrary routing/unknown frame, stock body and wrong order are rejected before reserve",async t=>{
 const a=source("asen").next();
 for(const frame of [{...a.frame,url:"https://example.invalid"},encodeRequest("asen",1,Buffer.from("stock context")),source("reference").next().frame]){
   const root=fresh(t);const pair=makeInvestigationFixturePair(root,()=>assert.fail("must not dispatch"));
   assert.equal((await pair.dispatch(frame)).phase,"refused-before-dispatch");
   assert.deepEqual(readdirSync(root).sort(),["pair.started","pair.terminal"]);
 }
});
test("no receipt after attempted fixture dispatch is unknown, not a successful receipt or fallback",async t=>{
 const root=fresh(t);const pair=makeInvestigationFixturePair(root,()=>{throw Error("do not retain");});
 const out=await pair.dispatch(source("asen").next().frame);
 assert.deepEqual(out,{accepted:false,phase:"fixture-dispatch-unknown"});
 assert.equal(read(root,"asen-1.unknown").phase,"fixture-dispatch-unknown");
 assert.equal(pair.summary().reservedFixtureAttempts,1);assert.equal(pair.summary().verifiedFixtureReceipts,0);
 assert.equal(readdirSync(root).includes("reference-1.reserved"),false);
});
test("non-200 or malformed fixture causes global stop",async t=>{
 for(const status of [202,429,500,200]){
   const root=fresh(t);const pair=makeInvestigationFixturePair(root,()=>({status,contentType:"application/json",bytes:Buffer.from("{")}));
   assert.equal((await pair.dispatch(source("asen").next().frame)).phase,"fixture-reply-rejected");
   assert.equal((await pair.dispatch(source("reference").next().frame)).accepted,false);
   assert.equal(readdirSync(root).includes("reference-1.reserved"),false);
 }
});
test("wrong well-formed first answer is recorded but no reference arm starts",async t=>{
 const root=fresh(t);const pair=makeInvestigationFixturePair(root,r=>fixture(r,"A 07:20"));
 const s=source("asen");
 for(let turn=1;turn<=3;turn++){
   const {ticket,frame,prior}=s.next();const out=await pair.dispatch(frame,prior);
   if(turn<3){assert.equal(out.accepted,true);s.accept(ticket,out.response);}
   else assert.equal(out.phase,"fixture-answer-wrong");
 }
 assert.equal(read(root,"asen-3.receipt").phase,"answer-wrong");
 assert.equal((await pair.dispatch(source("reference").next().frame)).accepted,false);
});
test("timeout aborts the injected callback without opening a retry slot",async t=>{
 const root=fresh(t);
 let aborted=false;
 const pair=makeInvestigationFixturePair(root,(_r,_b,signal)=>new Promise(resolve=>{
    signal.addEventListener("abort",()=>{aborted=true;resolve(undefined);});
 }));
 const out=await pair.dispatch(source("asen").next().frame);
 assert.equal(out.phase,"fixture-dispatch-unknown");
 assert.equal(aborted,true);assert.equal(pair.summary().reservedFixtureAttempts,1);
 assert.equal(readdirSync(root).includes("reference-1.reserved"),false);
});
