import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {makeSyntheticOrdinalGate} from "../t17-synthetic-conjunction.mjs";
import {createInterface} from "node:readline";
import {attachT17Provider} from "../t17-provider-sse.mjs";
assert.equal(process.argv.length,3);
const {binding,leaseSeal}=JSON.parse(readFileSync(process.argv[2],"utf8"));
const gate=makeSyntheticOrdinalGate({binding,leaseSeal,store:join(process.env.HOME,"ordinals")});
assert.equal(process.env.T17_BROKER_FIXTURE_CANARY,"BROKER_CANARY_ONLY");
assert.ok(Object.keys(process.env).every(k=>["PATH","HOME","T17_BROKER_FIXTURE_CANARY"].includes(k)));
let taken=0, posted=0;
const take=attachT17Provider({binding,consumeOrdinal:async t=>{if(!gate(t))return false;return t.ordinal===++taken;},
 post:async (url,options)=>{
  assert.equal(url,"https://integrate.api.nvidia.com/v1/chat/completions");const n=++posted;assert.equal(n,taken);
  const x=JSON.parse(options.body), phase=[1,3].includes(n)?"write":[2,4].includes(n)?"settle":"judge";
  const base={id:"synthetic-broker-"+n,model:x.model,object:"chat.completion.chunk"};
  const packet=(delta,finish_reason=null)=>({...base,choices:[{index:0,delta,finish_reason}]});
  const tool=phase==="write",a=n===1;
  const delta=tool?{tool_calls:[{index:0,id:"mock-call-0",type:"function",function:{name:"write",arguments:JSON.stringify({path:a?"a.txt":"b.txt",content:a?"rebma":"hcrib"})}}]}
   :{content:phase==="settle"?"DONE":"PASS"};
  const frames=[packet({role:"assistant"}),packet(delta),packet({},tool?"tool_calls":"stop"),{...base,choices:[],usage:{prompt_tokens:110,completion_tokens:22,total_tokens:132}},"[DONE]"];
  return new Response(frames.map(f=>"data: "+(typeof f==="string"?f:JSON.stringify(f))+"\n\n").join(""),{headers:{"content-type":"text/event-stream"}});
 }});
try{
 for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  const result=await take(JSON.parse(line));
  process.stdout.write(JSON.stringify(result)+"\n");
 }
 assert.equal(posted,6);assert.equal(taken,6);
}catch{process.exitCode=1;}


