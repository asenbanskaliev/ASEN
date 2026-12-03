import test from "node:test";
import assert from "node:assert/strict";
import {MODEL} from "./t16-direct-http-json.mjs";
import {FILES,makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
import {captureBoundedHttp} from "./t16-investigation-transport.mjs";
import {projectValidatedReply} from "./t16-investigation-inert-route.mjs";
import {packTrustedRelease,admitTrustedRelease} from "./t16-investigation-trusted-release.mjs";
const enc=x=>Buffer.from(JSON.stringify(x));
const ANSWER="B 07:40";
const finish=(message,why="stop",over={})=>({object:"chat.completion",model:MODEL,id:"completion-final",
 created:1760000000,system_fingerprint:"fixture-marker-private",...over,
 choices:over.choices??[{index:0,finish_reason:why,logprobs:null,message:{role:"assistant",...message}}],
 usage:over.usage??{prompt_tokens:444,completion_tokens:10,total_tokens:454,completion_tokens_details:{reasoning_tokens:2}}});
const edge=x=>({status:200,contentType:"application/json",bytes:Buffer.isBuffer(x)?x:enc(x)});
function completeReads(){
 const arm=makeInvestigationFixtureArm("asen");
 for(const [i,path] of Object.keys(FILES).entries()){
  const t=arm.beginTurn();
  const c={id:"call-"+i,type:"function",function:{name:"read",arguments:JSON.stringify({path})}};
  const response=finish({content:null,tool_calls:[c]},"tool_calls",{id:"completion-read-"+i});
  assert.equal(arm.recordHttp(t.ticket,edge(response)).action,"read-fixture");
  arm.recordNativeRead({toolCallId:c.id,toolName:"read",args:{path},content:[{type:"text",text:FILES[path]}],isError:false});
  arm.bindNativeWire({assistant:{role:"assistant",tool_calls:[c]},tool:{role:"tool",tool_call_id:c.id,content:FILES[path]}});
 }
 const final=arm.beginTurn();
 assert.deepEqual(JSON.parse(final.body).tools,[]);
 return {arm,final};
}
function observe(x){
 const {arm,final}=completeReads();
 const result=arm.recordHttp(final.ticket,edge(x)),row=arm.summary().receipts.at(-1);
 return {result,row,final,arm};
}
function checkNoProjection({row,final,arm}){
 const witness={runId:"4201",workflowSha:"a".repeat(40),slot:"asen-3",artifactId:"123",
  readySha256:"b".repeat(64),archiveSha256:"c".repeat(64)};
 const receipt={artifactId:"123",slot:witness.slot,runId:witness.runId,workflowSha:witness.workflowSha,mode:"fixture-only",
  publicBodySha256:final.ticket.requestSha256,reservationSha256:"d".repeat(64),status:200,state:"verified",
  result:row.result,projectionSha256:null,answerScore:row.answerScore};
 const p=packTrustedRelease({receipt,projection:null},witness);
 assert.equal(JSON.parse(p).state,"verified-terminal");
 assert.equal(admitTrustedRelease(p,witness,final.ticket.requestSha256,"fixture-only"),null);
 assert.throws(()=>arm.beginTurn());
}
test("exact correct and exact wrong remain measurable, extra standard response fields are ignored",()=>{
 for(const [content,correct] of [[ANSWER,true],["A 07:20",false]]){
  const {result,row}=observe(finish({content,tool_calls:null,refusal:null,reasoning_content:"fixture-private-reasoning"}));
  assert.deepEqual(result,{action:"settled",answer:content,correct});
  assert.equal(row.answerScore,correct);
  assert.equal(row.result,correct?"answer-correct":"answer-wrong");
  assert.equal(row.usage.total,454);
  const out=projectValidatedReply(result,row,3);
  assert.equal(JSON.parse(out.safe).choices[0].message.content,content);
  assert.ok(!out.safe.includes("fixture-private-reasoning")&&!out.safe.includes("fixture-marker-private"));
 }
});
test("documented non-final responses are transport-verified but not projected or counted correct",()=>{
 const cases=[
  [finish({content:ANSWER+"\n",tool_calls:[]}),"answer-format-invalid",false],
  [finish({content:"Nonfixture answer text; never forward"}),"answer-format-invalid",false],
  [finish({content:null,reasoning_content:"fixture-private-reasoning"}),"answer-no-content",null],
  [finish({content:ANSWER},"length"),"answer-incomplete",null],
  [finish({content:""},"length"),"answer-incomplete",null],
  [finish({content:ANSWER,refusal:"fixture refusal message"}),"answer-refused",null]
 ];
 for(const [response,result,score] of cases){
  const o=observe(response);
  assert.deepEqual(o.result,{action:"observed-final",result,correct:score});
  assert.equal(o.row.result,result);
  assert.equal(o.row.answerScore,score);assert.equal(o.row.usage.total,454);
  assert.equal(o.row.httpBodySha256.length,64);
  const sanitized=JSON.stringify(o.row);
  for(const x of ["Nonfixture answer text","fixture-private-reasoning","fixture refusal message"])assert.ok(!sanitized.includes(x));
  checkNoProjection(o);
 }
});
test("malformed HTTP 200 has a closed diagnostic and is never projected",()=>{
 const valid=finish({content:ANSWER});
 const cases=[
  [Buffer.from('{"id":"one","id":"two"}'),"response-json"],
  [finish({content:ANSWER},"stop",{model:"other"}),"response-model"],
  [finish({content:ANSWER},"stop",{choices:[...valid.choices,...valid.choices]}),"response-choice"],
  [finish({content:ANSWER},"stop",{usage:{prompt_tokens:1,completion_tokens:2,total_tokens:6}}),"response-usage"],
  [finish({content:ANSWER,tool_calls:[{id:"extra",type:"function"}]}),"final-extra-tool"],
  [finish({content:ANSWER},"tool_calls"),"final-finish"],
  [finish({content:[{type:"text",text:ANSWER}]}),"final-content-shape"],
  [finish({content:ANSWER,refusal:{text:"unexpected"}}),"final-refusal-shape"]
 ];
 for(const [body,reason] of cases){
  const o=observe(body);
  assert.equal(o.result.action,"stop");assert.equal(o.row.reason,reason);
  assert.ok(!o.row.answerScore);assert.throws(()=>o.arm.beginTurn());
 }
});
test("HTTP metadata accepts standard quoted UTF-8 but rejects unsupported encodings and length",async()=>{
 const signal=new AbortController().signal;
 const synthetic=(extra={})=>({status:200,contentType:'application/json; charset="utf-8"',
  chunks:(async function*(){yield Buffer.from("{}");})(),...extra});
 assert.deepEqual((await captureBoundedHttp(synthetic(),signal,{})).bytes,Buffer.from("{}"));
 for(const [extra,code] of [[{contentEncoding:"gzip"},"http-content-encoding"],[{contentLength:12},"http-content-length"],
  [{contentType:"text/event-stream"},"http-content-type"]]){
  const state={};
  await assert.rejects(captureBoundedHttp(synthetic(extra),signal,state));
  assert.equal(state.status,200);assert.equal(state.reason,code);
 }
});
