import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {FILES,makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
import {MODEL} from "./t16-direct-http-json.mjs";
import {clarifyKeylessFinalFormat,FORMAT_CLARIFICATION} from "./t16-investigation-format-sensitivity.mjs";
const hash=x=>createHash("sha256").update(x).digest("hex");
const first="19942d5e4e3e2351591b4711548a0cb0ef6dbe8f0922d8fe681b3b2a517a444b";
const edge=(id,message,finish_reason="stop",over={})=>({status:200,contentType:"application/json",
 bytes:Buffer.from(JSON.stringify({id,object:"chat.completion",model:MODEL,choices:[{index:0,finish_reason,message}],usage:{prompt_tokens:120,completion_tokens:3,total_tokens:123},...over}))});
function drive(arm){
 const state=makeInvestigationFixtureArm(arm), original=[], clarified=[];
 for(const n of [1,2,3]){
  const {ticket,body}=state.beginTurn();
  original.push(body);clarified.push(clarifyKeylessFinalFormat(body,n));
  if(n===3)return {state,ticket,original,clarified};
  const path=Object.keys(FILES)[n-1], id="synthetic-"+arm+"-"+n;
  const call={id,type:"function",function:{name:"read",arguments:JSON.stringify({path})}};
  const score=state.recordHttp(ticket,edge("variant-response-"+arm+"-"+n,{role:"assistant",content:null,tool_calls:[call]},"tool_calls"));
  assert.deepEqual(score,{action:"read-fixture",toolCallId:id,path});
  state.recordNativeRead({toolCallId:id,toolName:"read",args:{path},content:[{type:"text",text:FILES[path]}],isError:false});
  state.bindNativeWire({assistant:{role:"assistant",tool_calls:[call]},tool:{role:"tool",tool_call_id:id,content:FILES[path]}});
 }
}
function canonicalizeSyntheticIDs(body){
 const v=JSON.parse(body), ids=new Map();
 for(const x of v.messages){
  if(x.role==="assistant")for(const t of x.tool_calls){assert.ok(!ids.has(t.id));ids.set(t.id,"causal-"+(ids.size+1));t.id=ids.get(t.id);}
  if(x.role==="tool"){assert.ok(ids.has(x.tool_call_id));x.tool_call_id=ids.get(x.tool_call_id);}
 }
 return v;
}
test("only third-turn system text changes; paired bodies differ solely by causal IDs",()=>{
 const a=drive("asen"), g=drive("reference");
 for(const r of [a,g]){
  assert.equal(hash(r.original[0]),first);assert.ok(r.original[0].equals(r.clarified[0]));
  assert.ok(r.original[1].equals(r.clarified[1]));assert.ok(!r.original[2].equals(r.clarified[2]));
  const before=JSON.parse(r.original[2]), after=JSON.parse(r.clarified[2]);
  assert.equal(after.messages[0].content,before.messages[0].content+FORMAT_CLARIFICATION);
  assert.ok(!FORMAT_CLARIFICATION.includes("B 07:40"));
  after.messages[0].content=before.messages[0].content;
  assert.ok(Buffer.from(JSON.stringify(after)).equals(r.original[2]));
 }
 for(let n=0;n<3;n++)assert.deepEqual(canonicalizeSyntheticIDs(a.clarified[n]),canonicalizeSyntheticIDs(g.clarified[n]));
 for(let n=1;n<3;n++)assert.ok(!a.clarified[n].equals(g.clarified[n]));
 assert.throws(()=>clarifyKeylessFinalFormat(a.original[2],2));
});
test("unchanged primary grader keeps strict correct, exact wrong and hash-only invalid outcomes",()=>{
 for(const [text, expected, score] of [
  ["B 07:40","answer-correct",true],["A 07:20","answer-wrong",false],
  ["Salida: B 07:40","answer-format-invalid",false],["`B 07:40`","answer-format-invalid",false],
  ["B 07:40\r\n","answer-format-invalid",false],["B\u00a007:40","answer-format-invalid",false],
  ["RAW_FREE_TEXT_SENTINEL","answer-format-invalid",false]
 ]){
  const r=drive("asen");const out=r.state.recordHttp(r.ticket,edge("format-fixture-final",{role:"assistant",content:text}));
  const row=r.state.summary().receipts.at(-1);
  assert.equal(row.result,expected); assert.equal(row.answerScore,score);assert.equal(row.answerSha256,hash(text));
  if(expected==="answer-format-invalid"){
   assert.deepEqual(out,{action:"observed-final",result:expected,correct:false});
   assert.ok(!JSON.stringify(row).includes(text));
  }
 }
});
test("non-format invalids still terminal: extra tool, wrong model, bad usage, refusal and incomplete",()=>{
 for(const [answer,expected] of [
  [edge("format-fixture-final",{role:"assistant",content:"B 07:40",tool_calls:[{id:"extra"}]}),"stop"],
  [edge("format-fixture-final",{role:"assistant",content:"B 07:40"},"stop",{model:"wrong-model"}),"stop"],
  [edge("format-fixture-final",{role:"assistant",content:"B 07:40"},"stop",{usage:{prompt_tokens:5,completion_tokens:2,total_tokens:99}}),"stop"],
  [edge("format-fixture-final",{role:"assistant",content:null,refusal:"no"}),"answer-refused"],
  [edge("format-fixture-final",{role:"assistant",content:"B 07:40"},"length"),"answer-incomplete"]
 ]){
  const r=drive("reference"), out=r.state.recordHttp(r.ticket,answer);assert.equal(r.state.summary().phase,"blocked");
  if(expected==="stop")assert.equal(out.action,"stop");else assert.equal(out.result,expected);
 }
});
