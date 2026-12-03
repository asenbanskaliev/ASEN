// Fixed anonymous stdio channels to fixture worker. No socket, route, or free-form RPC.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readSync,writeSync} from "node:fs";
const SHA=/^[a-f0-9]{64}$/u;
const ARMS=["asen","reference"];
const REQ="asen.t16.dry.investigation.ipc-request/v1";
const RES="asen.t16.dry.investigation.ipc-response/v1";
export const sha=x=>createHash("sha256").update(x).digest("hex");
const only=(x,fields)=>x!==null&&typeof x==="object"&&!Array.isArray(x)&&
 Object.keys(x).length===fields.length&&fields.every(k=>Object.hasOwn(x,k));
const text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
const cap=11000;
let queued=Buffer.alloc(0);
export function readFrame(){
 for(;;){
   const end=queued.indexOf(10);
   if(end>=0){
      assert.ok(end>0&&end<=cap);
      const raw=text.decode(queued.subarray(0,end));
      queued=queued.subarray(end+1);
      const value=JSON.parse(raw);
      assert.equal(raw,JSON.stringify(value)); // compact encoding: no duplicate keys or hidden suffix
      return value;
   }
   assert.ok(queued.length<cap);
   const b=Buffer.alloc(1024);
   const n=readSync(0,b,0,b.length,null);
   if(n===0){assert.equal(queued.length,0);return null;}
   queued=Buffer.concat([queued,b.subarray(0,n)]);
 }
}
export function writeFrame(value){
 const body=Buffer.from(JSON.stringify(value)+"\n");
 assert.ok(body.length<=cap);
 let i=0;
 while(i<body.length){const n=writeSync(1,body,i,body.length-i);assert.ok(n>0);i+=n;}
}
const goodArmOrdinal=(arm,ordinal)=>ARMS.includes(arm)&&Number.isSafeInteger(ordinal)&&ordinal>=1&&ordinal<=3;
const body=(value,expected)=>{
 assert.ok(typeof value==="string"&&value.length<=9000&&SHA.test(expected));
 const b=Buffer.from(value,"base64");
 assert.ok(b.length>0&&b.length<=6500&&b.toString("base64")===value);
 assert.equal(sha(b),expected);
 return b;
};
export function encodeRequest(arm,ordinal,bytes){
 assert.ok(goodArmOrdinal(arm,ordinal));
 return {schema:REQ,arm,ordinal,bodySha256:sha(bytes),body:bytes.toString("base64")};
}
export function verifyRequest(x,arm,ordinal,expected){
 assert.ok(goodArmOrdinal(arm,ordinal)&&only(x,["schema","arm","ordinal","bodySha256","body"]));
 assert.equal(x.schema,REQ);assert.equal(x.arm,arm);assert.equal(x.ordinal,ordinal);
 const actual=body(x.body,x.bodySha256);
 assert.ok(actual.equals(expected)); // allows only the exact public fixture transcript
 return actual;
}
export function encodeReply(arm,ordinal,requestSha256,bytes){
 assert.ok(goodArmOrdinal(arm,ordinal)&&SHA.test(requestSha256));
 return {schema:RES,arm,ordinal,requestSha256,bodySha256:sha(bytes),body:bytes.toString("base64")};
}
export function verifyReply(x,arm,ordinal,requestSha256){
 assert.ok(goodArmOrdinal(arm,ordinal)&&only(x,["schema","arm","ordinal","requestSha256","bodySha256","body"]));
 assert.equal(x.schema,RES);assert.equal(x.arm,arm);assert.equal(x.ordinal,ordinal);assert.equal(x.requestSha256,requestSha256);
 return body(x.body,x.bodySha256);
}
export function pipeSelfCheck(){
 const sample=Buffer.from("public-input"),reply=Buffer.from("public-result");
 const r=encodeRequest("asen",1,sample),v=encodeReply("asen",1,r.bodySha256,reply);
 assert.deepEqual(verifyRequest(r,"asen",1,sample),sample);
 assert.deepEqual(verifyReply(v,"asen",1,r.bodySha256),reply);
 assert.throws(()=>verifyRequest({...r,route:"http://untrusted.invalid"},"asen",1,sample));
 assert.throws(()=>verifyRequest({...r,body:Buffer.from("unknown").toString("base64")},"asen",1,sample));
 assert.throws(()=>verifyRequest(encodeRequest("asen",1,Buffer.from("unknown")),"asen",1,sample));
 assert.throws(()=>verifyRequest({...r,ordinal:2},"asen",1,sample));
 assert.throws(()=>verifyReply({...v,payload:"unknown"},"asen",1,r.bodySha256));
 assert.throws(()=>verifyReply(v,"reference",1,r.bodySha256));
 assert.throws(()=>verifyReply(v,"asen",1,"a".repeat(64)));
 return 9;
}
