import assert from "node:assert/strict";
import test from "node:test";
import {HTTP_200_REJECTIONS,MODEL,makeT16DirectHttpDecoder} from "../scripts/t16-direct-http-json.mjs";

const decode=makeT16DirectHttpDecoder("broker");
const sentinel="not-for-diagnostic-output";
const make=()=>({id:"mock-12",object:"chat.completion",created:86,model:MODEL,
 choices:[{index:0,finish_reason:"stop",message:{role:"assistant",content:"43"}}],
 usage:{prompt_tokens:120,completion_tokens:2,total_tokens:122},extra:sentinel});
const pack=(x=make(),extra={})=>{
 const bytes=Buffer.isBuffer(x)?x:Buffer.from(typeof x==="string"?x:JSON.stringify(x));
 return {status:200,contentType:"application/json",contentLength:String(bytes.length),bytes,...extra};
};
const alter=f=>{const x=make();f(x);return pack(x);};
const raw=JSON.stringify(make());
const rows=new Map([
 ["body-size",[pack(Buffer.alloc(0)),pack(Buffer.alloc(16385,32)),{...pack(),bytes:"not bytes"}]],
 ["media-type",[pack(make(),{contentType:"text/event-stream"}),pack(make(),{contentType:"application/json; charset=utf-16"})]],
 ["encoding",[pack(make(),{contentEncoding:"gzip"}),pack(make(),{contentEncoding:"identity, "+sentinel})]],
 ["content-length",[pack(make(),{contentLength:"0"}),pack(make(),{contentLength:"9999"})]],
 ["utf8",[pack(Buffer.from([0xc3,0x28])),pack(Buffer.from([0xff]))]],
 ["json",[pack(raw+" discarded"),pack(raw.replace('"id":"mock-12"','"id":"mock-12","\\u0069d":"dup"')),
   pack("[".repeat(18)+"]".repeat(18)),pack(JSON.stringify(Array(1025).fill(null))),pack(Buffer.concat([Buffer.from([239,187,191]),Buffer.from(raw)]))]],
 ["envelope",[alter(x=>x.object="chat.completion.chunk"),alter(x=>x.id="id\nline"),alter(x=>x.error=sentinel),alter(x=>x.created=-1)]],
 ["model",[alter(x=>x.model="private/"+sentinel),alter(x=>delete x.model)]],
 ["choice",[alter(x=>x.choices=[]),alter(x=>x.choices.push(x.choices[0])),alter(x=>x.choices[0].index=9)]],
 ["finish",[alter(x=>x.choices[0].finish_reason="tool_calls"),alter(x=>x.choices[0].finish_reason=sentinel)]],
 ["message",[alter(x=>x.choices[0].message=null),alter(x=>x.choices[0].message.role="tool")]],
 ["missing-text",[alter(x=>{x.choices[0].message.content=null;x.choices[0].message.reasoning_content=sentinel;}),
   alter(x=>x.choices[0].message.content=[{type:"text",text:sentinel}]),alter(x=>delete x.choices[0].message.content)]],
 ["empty-text",[alter(x=>{x.choices[0].message.content="";x.choices[0].message.reasoning_content=sentinel;})]],
 ["text",[alter(x=>x.choices[0].message.content="á".repeat(1025)),alter(x=>x.choices[0].message.content="\ud800")]],
 ["tools",[alter(x=>x.choices[0].message.tool_calls=[{name:sentinel}]),alter(x=>x.choices[0].message.function_call=null)]],
 ["reasoning",[alter(x=>x.choices[0].message.reasoning_content={private:sentinel})]],
 ["usage",[alter(x=>delete x.usage),alter(x=>x.usage.total_tokens=1),alter(x=>x.usage.prompt_tokens=0),
   alter(x=>x.usage.completion_tokens=Fraction()),alter(x=>x.usage.total_tokens=10000001)]],
]);
function Fraction(){return 1.5;}
const outputs=r=>({outcome:"unverified",receipt:{schema:"asen.t16.direct-http/v1",source:"broker",fixture:false,status:200,rejection:r}});

test("table covers exactly the closed rejection vocabulary",()=>{
 assert.deepEqual([...rows.keys()],HTTP_200_REJECTIONS);
});
for(const [reason,fixtures] of rows){
 test("typed HTTP 200 refusal: "+reason,()=>{
  for(const sample of fixtures){
   const out=decode(sample);
   assert.deepEqual(out,outputs(reason));
   assert.ok(!JSON.stringify(out).includes(sentinel));
  }
 });
}
test("diagnostic cannot be injected from response; first failed check has priority",()=>{
 const x=make();
 x.rejection="usage";
 x.choices[0].message.content=sentinel;
 assert.deepEqual(decode(pack(x,{contentType:"text/html",contentEncoding:"gzip"})),outputs("media-type"));
 assert.deepEqual(decode(pack(x,{bytes:Buffer.alloc(0),contentType:"text/html"})),outputs("body-size"));
});
test("successful output is literal (not a fixture substitution); receipt has no new fields",()=>{
 const x=make();x.choices[0].message.content=" 42 \n";
 x.choices[0].message.reasoning_content=sentinel;x.choices[0].message.tool_calls=[];
 const result=decode(pack(x,{contentType:'Application/JSON; charset="UTF-8"',contentEncoding:"IDENTITY"}));
 assert.equal(result.outcome,"verified_200");assert.equal(result.output," 42 \n");assert.equal(result.settled,true);
 assert.deepEqual(Object.keys(result.receipt),["schema","source","fixture","status","model","finish","responseIdSha256","httpBodySha256","outputSha256","usage"]);
 assert.equal(JSON.stringify(result.receipt).includes(sentinel),false);
});
test("valid unsettled length/null/absent finish remains verified 200, with no refusal code",()=>{
 for(const why of ["length",null,undefined]){
  const result=decode(alter(x=>x.choices[0].finish_reason=why));
  assert.equal(result.outcome,"verified_200");assert.equal(result.settled,false);
  assert.equal(result.output,"43");assert.equal(Object.hasOwn(result.receipt,"rejection"),false);
 }
});
test("non-200 preserves HTTP rejections/unknown with no parsed body or category",()=>{
 for(const status of [202,204,302,400,429,499,500,504,601,undefined]){
  const result=decode(pack(sentinel,{status,contentType:"example/invalid"}));
  assert.equal(result.outcome,status>=400&&status<=499?"http_rejected":"unverified");
  assert.deepEqual(result.receipt,{schema:"asen.t16.direct-http/v1",source:"broker",fixture:false,status:Number.isInteger(status)&&status>=100&&status<=599?status:null});
 }
});
test("fixture provenance stays outside controlled incoming fields",()=>{
 const fixture=makeT16DirectHttpDecoder("fixture");
 const x=make();x.source="broker";x.fixture=false;delete x.usage;
 assert.deepEqual(fixture(pack(x)).receipt,{schema:"asen.t16.direct-http/v1",source:"fixture",fixture:true,status:200,rejection:"usage"});
});
