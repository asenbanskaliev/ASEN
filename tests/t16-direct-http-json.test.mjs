import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {PassThrough} from "node:stream";
import test from "node:test";
import {makeT16DirectHttpDecoder,MODEL} from "../scripts/t16-direct-http-json.mjs";

const fixture=makeT16DirectHttpDecoder("fixture");
const viaBroker=makeT16DirectHttpDecoder("broker");
const sha=s=>createHash("sha256").update(s).digest("hex");
function body() {return {id:"id-123",object:"chat.completion",created:1677652288,model:MODEL,
  system_fingerprint:"fp_44709d6fcb",choices:[{index:0,message:{role:"assistant",content:" 42 \n"},finish_reason:"stop"}],
  usage:{prompt_tokens:9,completion_tokens:12,total_tokens:21}};}
const pack=(x=body(),props={})=>{
  const bytes=typeof x==="string"?Buffer.from(x):Buffer.isBuffer(x)?x:Buffer.from(JSON.stringify(x));
  return {status:200,contentType:"application/json",contentLength:String(bytes.length),bytes,...props};
};
const alter=(fn)=>{const x=body();fn(x);return x;};

test("literal model output is preserved, including wrong answer and whitespace",()=>{
  const edge=pack(), out=fixture(edge);
  assert.equal(out.outcome,"verified_200");assert.equal(out.settled,true);assert.equal(out.output," 42 \n");
  assert.deepEqual(out.receipt,{schema:"asen.t16.direct-http/v1",source:"fixture",fixture:true,status:200,model:MODEL,finish:"stop",
    responseIdSha256:sha("id-123"),httpBodySha256:sha(edge.bytes),outputSha256:sha(" 42 \n"),usage:{prompt:9,completion:12,total:21}});
  assert.equal(JSON.stringify(out.receipt).includes("id-123"),false);
  assert.equal(JSON.stringify(out.receipt).includes(JSON.stringify(out.output)),false);
});
test("bounded de-framed chunks at local response adapter edge preserve bytes/hashes",async()=>{
  const src=Buffer.from(JSON.stringify(alter(x=>x.choices[0].message.content="Árbol 🧪")));
  const pipe=new PassThrough();pipe.write(src.subarray(0,91));pipe.end(src.subarray(91));
  const parts=[];for await(const chunk of pipe)parts.push(chunk);
  const bytes=Buffer.concat(parts), out=fixture({status:200,contentType:"Application/JSON; charset=UTF-8",bytes});
  assert.equal(out.output,"Árbol 🧪");assert.equal(out.receipt.httpBodySha256,sha(src));
});
test("reasoning is not returned or retained, no-tool null/empty fields accepted",()=>{
  for(const tool_calls of [null,[]]){
    const x=alter(x=>Object.assign(x.choices[0].message,{reasoning_content:"reasoning-not-for-proof",tool_calls}));
    const y=fixture(pack(x));assert.equal(y.outcome,"verified_200");assert.equal(y.output," 42 \n");
    assert.equal(JSON.stringify(y).includes("reasoning-not-for-proof"),false);
  }
});
test("provenance is set outside the inbound response and never an auth/billing claim",()=>{
  const spoof=alter(x=>Object.assign(x,{source:"broker",fixture:false,providerContact:true,billingVerified:true}));
  const x=fixture(pack(spoof)),y=viaBroker(pack());
  assert.equal(x.receipt.fixture,true);assert.equal(x.receipt.source,"fixture");
  assert.equal(y.receipt.fixture,false);assert.equal(y.receipt.source,"broker");
  assert.equal("providerContact" in x.receipt,false);assert.equal("billingVerified" in y.receipt,false);
});
test("truncated by generation or missing finish preserves output but isn't settled",()=>{
  for(const finish_reason of ["length",null,undefined]){
    const y=fixture(pack(alter(x=>x.choices[0].finish_reason=finish_reason)));
    assert.equal(y.outcome,"verified_200");assert.equal(y.settled,false);assert.equal(y.output," 42 \n");
  }
});
test("reject non-JSON, compressed, length mismatch and incomplete response",()=>{
  const edge=pack();
  for(const attrs of [{contentType:"text/event-stream"},{contentType:"application/json; charset=utf-16"},
     {contentEncoding:"gzip"},{contentLength:String(edge.bytes.length+1)},{contentLength:edge.bytes.length},
     {bytes:edge.bytes.subarray(0,-1),contentLength:undefined}]){
    const y=fixture({...edge,...attrs});assert.equal(y.outcome,"unverified");assert.equal("output" in y,false);
  }
});
test("size, invalid UTF8 and malformed/deep JSON fail closed",()=>{
  for(const x of [Buffer.alloc(16385,32),Buffer.from([0xc3,0x28]),"[".repeat(18)+"]".repeat(18),"{\"a\":1,}"]){
    assert.equal(fixture(pack(x)).outcome,"unverified");
  }
  assert.equal(fixture(pack(alter(x=>x.choices[0].message.content="Á".repeat(1025)))).outcome,"unverified");
});
test("duplicate keys including escaped alias and trailing garbage fail closed",()=>{
  const x=JSON.stringify(body());
  for(const y of [x.replace('"id":"id-123"','"id":"id-123","id":"id-999"'),
    x.replace('"completion_tokens":12','"completion_tokens":12,"\\u0063ompletion_tokens":12'),x+" x"]){
    assert.equal(fixture(pack(y)).outcome,"unverified");
  }
});
test("wrong exact model, object, invalid id or HTTP error-as-success is denied",()=>{
  for(const [key,value] of [["model","private/"+MODEL],["object","chat.completion.chunk"],["id","a\nb"],["error",null]]){
    assert.equal(fixture(pack(alter(x=>x[key]=value))).outcome,"unverified");
  }
});
test("tool/function calls, wrong choice and unterminated scalar surrogate denied",()=>{
  for(const fn of [
    x=>x.choices[0].message.tool_calls=[{id:"unexpected"}],x=>x.choices[0].message.function_call={name:"x"},
    x=>x.choices[0].finish_reason="tool_calls",x=>x.choices[0].index=1,x=>x.choices.push(x.choices[0]),
    x=>x.choices[0].message.content="\ud800",x=>x.choices[0].message.role="tool"]){
    assert.equal(fixture(pack(alter(fn))).outcome,"unverified");
  }
});
test("usage missing, fractional, negative or inconsistent never substituted",()=>{
  for(const fn of [x=>delete x.usage,x=>x.usage.prompt_tokens=0,x=>x.usage.total_tokens=1,
    x=>x.usage.completion_tokens=-1,x=>x.usage.completion_tokens=1.5,x=>x.usage.prompt_tokens="9"]){
    assert.equal(fixture(pack(alter(fn))).outcome,"unverified");
  }
});
test("typed HTTP reject vs unknown never exposes raw error payload",()=>{
  const secret="fixture error string which must not escape";
  for(const status of [400,401,403,422,429,499]){
    const y=fixture(pack(secret,{status}));assert.equal(y.outcome,"http_rejected");
    assert.deepEqual(y.receipt,{schema:"asen.t16.direct-http/v1",source:"fixture",fixture:true,status});
  }
  for(const status of [undefined,202,204,302,500,504,900]){
    const y=fixture(pack(secret,{status}));assert.equal(y.outcome,"unverified");
    assert.equal(JSON.stringify(y).includes(secret),false);assert.equal("output" in y,false);
  }
});

import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {makeT16FixtureEdge} from "../scripts/t16-direct-fixture-edge.mjs";

test("identical retry across a reopened edge spends no new fixture ticket; malformed outcome persists",async()=>{
  const root=mkdtempSync(join(tmpdir(),"t16-direct-"));
  const request="a".repeat(64);
  const receipts=[];
  const responder=ticket=>{
    // The local callback observes reserved evidence before it produces an answer.
    assert.deepEqual(JSON.parse(readFileSync(join(root,ticket.arm+".reserved"),"utf8")),ticket);
    receipts.push(ticket.arm);
    return ticket.arm==="asen"?pack():pack("{malformed sensitive fixture bytes");
  };
  const edge=makeT16FixtureEdge(root,responder);
  let reopened;
  try {
    assert.equal((await edge.direct("asen",request)).output," 42 \n");
    const results=await Promise.allSettled([edge.direct("gentle",request),edge.direct("gentle",request)]);
    assert.equal(results[0].value.outcome,"unverified");
    assert.equal(results[1].reason.code,"EEXIST");
    reopened=makeT16FixtureEdge(root,responder);
    await assert.rejects(reopened.direct("asen","b".repeat(64)),{code:"EEXIST"});
    await assert.rejects(reopened.direct("gentle",request),{code:"EEXIST"});
    assert.deepEqual(receipts,["asen","gentle"]);
    const good=JSON.parse(readFileSync(join(root,"asen.outcome"),"utf8"));
    assert.equal(good.classification,"verified_200");
    assert.equal("output" in good,false);
    const bad=readFileSync(join(root,"gentle.outcome"),"utf8");
    assert.equal(bad.includes("sensitive"),false);
    assert.deepEqual(JSON.parse(bad).receipt,{schema:"asen.t16.direct-http/v1",source:"fixture",fixture:true,status:200});
  } finally { reopened?.close(); edge.close(); rmSync(root,{recursive:true,force:true}); }
});
