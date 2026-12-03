import test from "node:test";
import assert from "node:assert/strict";
import {attachT17Provider} from "./t17-provider-sse.mjs";
import {LANE,SH,TREE,CAP,MODELS,PROMPT_CAP,COMPLETION_CAP} from "./native-delegated-pi-bridge.mjs";
const binding={lane:LANE,sha:SH,tree:TREE,attempt:1,maxRequests:CAP,run:"1",lease:"a".repeat(64)};
const steps=[["worker-a","write",MODELS.writer],["worker-a","settle",MODELS.writer],["worker-b","write",MODELS.writer],["worker-b","settle",MODELS.writer],["judge-a","judge",MODELS["judge-a"]],["judge-b","judge",MODELS["judge-b"]]];
const ticket=i=>{const [role,phase,model]=steps[i];return {...binding,ordinal:i+1,role,phase,model,caps:{maxRequests:CAP,promptTokens:PROMPT_CAP,completionTokens:COMPLETION_CAP},prompt:"RAW_PI_INPUT",tool:{name:"forged"}};};
const frames=(i,id="stream-"+i)=>{
 const t=ticket(i), base={id,model:t.model,object:"chat.completion.chunk"};
 const frame=(delta,finish_reason=null)=>({...base,choices:[{index:0,delta,finish_reason}]});
 const chunks=[frame({role:"assistant",reasoning_content:"π_SENSITIVE"} )];
 if(t.phase==="write"){
  const p=i===0?"a.txt":"b.txt",c=i===0?"rebma":"hcrib";
  chunks.push(frame({tool_calls:[{index:0,id:"call-0",type:"function",function:{name:"write",arguments:'{"path":"'+p+'",'}}]}));
  chunks.push(frame({tool_calls:[{index:0,function:{arguments:'"content":"'+c+'"}'}}]}));
 }else chunks.push(frame({content:t.phase==="settle"?"DONE":"PASS"}));
 chunks.push(frame({},t.phase==="write"?"tool_calls":"stop"));
 chunks.push({...base,choices:[],usage:{prompt_tokens:110,completion_tokens:22,total_tokens:132}});
 return [...chunks,"[DONE]"];
};
function wire(fr){
 const body=new TextEncoder().encode(fr.map(j=>"data: "+(typeof j==="string"?j:JSON.stringify(j))+"\r\n\r\n").join(""));
 let i=0;return new Response(new ReadableStream({pull(c){if(i===body.length)c.close();else {c.enqueue(body.slice(i,i+1));i++;}}}),{headers:{"content-type":"text/event-stream; charset=utf-8"}});
}
const create=(forward,over={})=>{
 let takes=0,posts=0;
 const provider=attachT17Provider({binding,consumeOrdinal:async x=>{takes++;assert.equal(x.ordinal,takes);return true;},post:async(u,o)=>{
 posts++;assert.equal(takes,posts);assert.equal(u,"https://integrate.api.nvidia.com/v1/chat/completions");assert.equal(o.redirect,"error");
 assert.doesNotMatch(o.body,/RAW_PI_INPUT|forged/);assert.equal(JSON.parse(o.body).max_tokens,192);
 return forward(posts-1,o);
 },...over});
 return {provider,takes:()=>takes,posts:()=>posts};
};
test("six ordered proof turns, strict fragmented SSE, no secrets or payloads",async()=>{const h=create(i=>wire(frames(i)));
 for(let i=0;i<6;i++){
  const r=await h.provider(ticket(i));
  assert.equal(r.model,steps[i][2]);assert.equal(r.ordinal,i+1);assert.equal(r.promptTokens,110);
  assert.doesNotMatch(JSON.stringify(r),/stream-|call-0|SENSITIVE/);
  if(i===0)assert.deepEqual(r.output,{tool:"write",path:"a.txt",content:"rebma"});
 }
 assert.equal(h.takes(),6);await assert.rejects(h.provider(ticket(5)),/BLOCKED/);assert.equal(h.posts(),6);
});
test("default denied and absent trusted ordinal acknowledgement",async()=>{assert.throws(()=>attachT17Provider(),/BLOCKED/);
 let posts=0;const h=create(()=>{posts++;},{consumeOrdinal:async()=>false});await assert.rejects(h.provider(ticket(0)),/BLOCKED/);assert.equal(posts,0);
});
for(const [name,mutate] of [
 ["partial stream",a=>a.slice(0,-1)],["duplicate end",a=>[...a,"[DONE]"]],
 ["missing usage",a=>a.filter(x=>!x.usage)],["duplicate usage",a=>[...a.slice(0,-1),a.at(-2),a.at(-1)]],
 ["changed response ID",a=>a.map((f,i)=>i===1?{...f,id:"another"}:f)],
 ["wrong model",a=>a.map((f,i)=>i===1?{...f,model:MODELS["judge-a"]}:f)],
 ["bad token total",a=>a.map(x=>x.usage?{...x,usage:{...x.usage,total_tokens:111}}:x)],
 ["tool abuse",a=>a.map((x,i)=>i===1?JSON.parse(JSON.stringify(x).replace('"name":"write"','"name":"bash"')):x)],
 ["duplicate args",a=>a.map((x,i)=>i===2?JSON.parse(JSON.stringify(x).replace('rebma','rebma\\" ,\\"content\\":\\"rebma')):x)],
 ["oversize",a=>a.map((x,i)=>i===0?{...x,ignored:"x".repeat(5000)}:x)],
 ["upstream error frame",a=>[{error:{message:"PRIVATE_SECRET"}},...a]],
])test(name+" denies, permanent no retry",async()=>{const h=create(i=>wire(mutate(frames(i))));await assert.rejects(h.provider(ticket(0)),{message:"T17_PROVIDER_BLOCKED"});await assert.rejects(h.provider(ticket(0)),/BLOCKED/);assert.equal(h.posts(),1);});
test("reused provider response ID fails across stages",async()=>{const h=create(i=>wire(frames(i,"recycled")));await h.provider(ticket(0));await assert.rejects(h.provider(ticket(1)),/BLOCKED/);assert.equal(h.posts(),2);});
test("deadline cancels hung body, no queued retry",async()=>{let canceled=false;const h=create(()=>new Response(new ReadableStream({cancel(){canceled=true;}}),{headers:{"content-type":"text/event-stream"}}),{deadlineMs:25});
 await assert.rejects(h.provider(ticket(0)),/BLOCKED/);await assert.rejects(h.provider(ticket(0)),/BLOCKED/);assert.equal(h.posts(),1);assert.equal(canceled,true);
});

