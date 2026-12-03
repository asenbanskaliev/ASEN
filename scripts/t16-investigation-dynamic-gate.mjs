// Inert broker-side first-pair rehearsal. This file has no URL, network API,
// credential mechanism, external grant, or production switch.
import assert from "node:assert/strict";
import {constants,closeSync,fsyncSync,lstatSync,openSync,writeSync} from "node:fs";
import {join} from "node:path";
import {FILES,makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
import {sha,verifyRequest} from "./t16-investigation-pipe-contract.mjs";

const ARMS=["asen","reference"];
const REQ="asen.t16.dry.investigation.pair-reservation/v1";
const RECEIPT="asen.t16.dry.investigation.pair-receipt/v1";
const BINDING="asen.t16.dry.investigation.prior-native-binding/v1";
const plain=x=>x!==null&&typeof x==="object"&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const full=(x,y)=>plain(x)&&Object.keys(x).sort().join()===Object.keys(y).sort().join()&&
 Object.keys(y).every(k=>x[k]===y[k]);

export function buildReadBinding(ordinal,proposal,resultSha256,previousReplySha256){
 return {schema:BINDING,ordinal,toolIdSha256:sha(proposal.toolCallId),
  pathSha256:sha(proposal.path),resultSha256,previousReplySha256};
}

function journal(root,key,value){
 const b=Buffer.from(JSON.stringify(value)+"\n");
 assert.ok(b.length<4096);
 const f=openSync(join(root,key),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{assert.equal(writeSync(f,b),b.length);fsyncSync(f);}finally{closeSync(f);}
 const d=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try{fsyncSync(d);}finally{closeSync(d);}
}
async function boundedFixture(inject,reserve,body){
 const controller=new AbortController();
 let timer;
 try{
  return await Promise.race([
   Promise.resolve().then(()=>inject(reserve,body,controller.signal)),
   new Promise((_,reject)=>{timer=setTimeout(()=>{reject(Error("fixture-timeout"));controller.abort();},750);}),
  ]);
 }finally{clearTimeout(timer);}
}
export function makeInvestigationFixturePair(root,inject,{authorize=async()=>{},allowExactWrong=false}={}){
 assert.equal(typeof inject,"function");
 assert.equal(typeof authorize,"function");assert.equal(typeof allowExactWrong,"boolean");
 const st=lstatSync(root);
 assert.ok(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o077)===0);
 journal(root,"pair.started",{schema:"asen.t16.dry.investigation.pair-start/v1",maxPerArm:3,maxTotal:6,fixtureOnly:true});
 let index=0,ordinal=1,totalReserved=0,verifiedFixtureReceipts=0;
 let waiting=false,terminal=null,prior=null;
 let state=makeInvestigationFixtureArm(ARMS[index]);
 const snapshot=()=>({phase:terminal??"ready",reservedFixtureAttempts:totalReserved,verifiedFixtureReceipts,
   actualProviderCalls:0,realPairsObserved:0,durableExternalLeaseVerified:false,fixtureOnly:true});
 function close(phase){
  if(terminal===null){
   terminal=phase;
   journal(root,"pair.terminal",{schema:"asen.t16.dry.investigation.pair-end/v1",...snapshot()});
  }
 }
 return Object.freeze({
  async dispatch(frame,claimedNativeBinding=null){
   if(terminal!==null||waiting)return {accepted:false,phase:terminal??"busy"};
   const arm=ARMS[index];
   waiting=true;
   let dispatchAttempted=false,reserved=false,receiptPersisted=false,key;
   try{
    assert.ok(arm&&ordinal>=1&&ordinal<=3&&totalReserved<6);
    assert.ok(prior===null?claimedNativeBinding===null:full(claimedNativeBinding,prior));
    const {ticket,body:expected}=state.beginTurn();
    assert.equal(ticket.ordinal,ordinal);
    const body=verifyRequest(frame,arm,ordinal,expected);
    const requestSha256=sha(body);
    key=arm+"-"+ordinal;
    const reserve={schema:REQ,arm,ordinal,requestSha256,priorNativeBindingSha256:prior===null?null:sha(JSON.stringify(prior)),
      fixtureOnly:true};
    journal(root,key+".reserved",reserve);
    reserved=true;totalReserved++;
    await authorize(Object.freeze(reserve));
    dispatchAttempted=true;
    const edge=await boundedFixture(inject,Object.freeze(reserve),body);
    if(edge==="verified-format-failure"){
     assert.equal(allowExactWrong,true);assert.equal(ordinal,3);
     journal(root,key+".receipt",{schema:RECEIPT,arm,ordinal,requestSha256,status:200,phase:"answer-format-invalid",fixtureOnly:true});
     receiptPersisted=true;verifiedFixtureReceipts++;
     if(++index===ARMS.length)close("fixture-pair-complete");
     else {prior=null;ordinal=1;state=makeInvestigationFixtureArm(ARMS[index]);}
     return {accepted:true,phase:terminal??"fixture-arm-complete",formatFailed:true};
    }
    const adjudicated=state.recordHttp(ticket,edge);
    const row=state.summary().receipts.at(-1);
    assert.ok(row);
    journal(root,key+".receipt",{schema:RECEIPT,arm,ordinal,requestSha256,status:row.status,phase:row.result,
      responseSha256:row.httpBodySha256??null,usage:row.usage??null,fixtureOnly:true});
    receiptPersisted=true;
    if(adjudicated.action==="stop"||adjudicated.action==="observed-final"){close("fixture-reply-rejected");return {accepted:false,phase:terminal};}
    verifiedFixtureReceipts++;
    if(adjudicated.action==="read-fixture"){
     const text=FILES[adjudicated.path];
     const call={id:adjudicated.toolCallId,type:"function",function:{name:"read",arguments:JSON.stringify({path:adjudicated.path})}};
     // Predict only the public bytes allowed in the following request.
     // This mirror is not evidence that a native client performed the read.
     prior=buildReadBinding(ordinal,adjudicated,sha(text),row.httpBodySha256);
     state.recordNativeRead({toolCallId:adjudicated.toolCallId,toolName:"read",args:{path:adjudicated.path},
        content:[{type:"text",text}],isError:false});
     state.bindNativeWire({assistant:{role:"assistant",tool_calls:[call]},tool:{role:"tool",tool_call_id:call.id,content:text}});
     ordinal++;
     return {accepted:true,phase:"fixture-tool",response:edge};
    }
    assert.equal(adjudicated.action,"settled");assert.equal(ordinal,3);
    assert.equal(typeof adjudicated.correct,"boolean");
    if(!adjudicated.correct&&!allowExactWrong){close("fixture-answer-wrong");return {accepted:false,phase:terminal};}
    if(++index===ARMS.length){close("fixture-pair-complete");return {accepted:true,phase:terminal,response:edge};}
    prior=null;ordinal=1;state=makeInvestigationFixtureArm(ARMS[index]);
    return {accepted:true,phase:"fixture-arm-complete",response:edge};
   }catch{
    if(reserved&&!receiptPersisted)journal(root,key+".unknown",{schema:RECEIPT,arm,ordinal,phase:"fixture-dispatch-unknown",fixtureOnly:true});
    close(dispatchAttempted?"fixture-dispatch-unknown":"refused-before-dispatch");
    return {accepted:false,phase:terminal};
   }finally{waiting=false;}
  },
  summary:snapshot,
 });
}
