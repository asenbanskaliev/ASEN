import assert from "node:assert/strict";
import test from "node:test";
import {MODEL} from "../scripts/t16-direct-http-json.mjs";
import {FILES,MAX_PROVIDER_TURNS,makeInvestigationFixtureArm as arm} from "../scripts/t16-investigation-fixture-protocol.mjs";
const PATHS=Object.keys(FILES);
const hash=/^[a-f0-9]{64}$/u;
const requestBody=b=>JSON.parse(b.toString("utf8"));
const call=(id,path)=>({id,type:"function",function:{name:"read",arguments:JSON.stringify({path})}});
let responseSerial=0;
function reply(finish="tool_calls", message={role:"assistant",content:null,tool_calls:[call("realistic-X:1",PATHS[0])]}){
 return {model:MODEL,object:"chat.completion",id:"provider-response-"+(++responseSerial),
    choices:[{index:0,finish_reason:finish,message}],usage:{prompt_tokens:110,completion_tokens:22,total_tokens:132}};
}
function edge(object=reply(),extras={}){
 const bytes=Buffer.isBuffer(object)?object:Buffer.from(JSON.stringify(object));
 return {status:200,contentType:"application/json",contentLength:String(bytes.length),bytes,...extras};
}
const toolReply=(c)=>edge(reply("tool_calls",{role:"assistant",content:null,tool_calls:[c]}));
const result=(content)=>edge(reply("stop",{role:"assistant",content}));
function read(r,c){
 const p=JSON.parse(c.function.arguments).path;
 const now=r.beginTurn();
 assert.deepEqual(r.recordHttp(now.ticket,toolReply(c)),{action:"read-fixture",toolCallId:c.id,path:p});
 r.recordNativeRead(native(c,p));
 r.bindNativeWire(wire(c,p));
 return now;
}
function native(c,p){return {toolCallId:c.id,toolName:"read",args:{path:p},content:[{type:"text",text:FILES[p]}],isError:false};}
function wire(c,p){return {assistant:{role:"assistant",tool_calls:[c]},tool:{role:"tool",tool_call_id:c.id,content:FILES[p]}};}

test("same fixed initial bytes, sequential exact reads, matching ids, verified final and usage",()=>{
 const a=arm("asen"), g=arm("reference");
 const x=read(a,call("A.dynamic:1",PATHS[1]));
 const y=read(g,call("G.dynamic:1",PATHS[0]));
 assert.deepEqual(x.body,y.body);assert.equal(x.ticket.requestSha256,y.ticket.requestSha256);
 const init=requestBody(x.body);assert.equal(init.model,MODEL);assert.equal(init.stream,false);
 assert.equal(init.tools.length,1);assert.deepEqual(init.tools[0].function.parameters.properties.path.enum,PATHS);
 const z=read(a,call("A.dynamic:2",PATHS[0]));
 const middle=requestBody(z.body);
 assert.equal(middle.messages.at(-1).tool_call_id,"A.dynamic:1");
 assert.equal(middle.messages.at(-1).content,FILES[PATHS[1]]);
 const last=a.beginTurn(), final=requestBody(last.body);
 assert.deepEqual(final.messages.filter(x=>x.role==="tool").map(x=>x.tool_call_id),["A.dynamic:1","A.dynamic:2"]);
 assert.equal(final.tools.length,0);
 assert.deepEqual(a.recordHttp(last.ticket,result("B 07:40")),{action:"settled",answer:"B 07:40",correct:true});
 const s=a.summary();
 assert.equal(s.verifiedReads,2);assert.equal(s.prospectiveTurns,MAX_PROVIDER_TURNS);assert.equal(s.answerCorrect,true);
 assert.equal(s.receipts.length,3);assert.ok(s.receipts.every(row=>row.usage.total===132));
 assert.ok(s.receipts.slice(0,2).every(row=>row.nativeWireBound===true&&hash.test(row.readSha256)));
 assert.equal(s.providerContact,false);assert.equal(JSON.stringify(s).includes("A.dynamic:1"),false);
 assert.equal(JSON.stringify(s).includes(FILES[PATHS[0]]),false);
 assert.throws(()=>a.beginTurn());
});

test("wrong well-formed result is measured literally, never replaced by expected",()=>{
 const a=arm("asen");read(a,call("x:1",PATHS[0]));read(a,call("x:2",PATHS[1]));
 const last=a.beginTurn();
 assert.deepEqual(a.recordHttp(last.ticket,result("A 07:20")),{action:"settled",answer:"A 07:20",correct:false});
 assert.equal(a.summary().receipts[2].result,"answer-wrong");assert.equal(a.summary().answerCorrect,false);
});

test("tool not read, duplicate arguments, arbitrary/traversal path, optional offset denied",()=>{
 for(const c of [
  {...call("x",PATHS[0]),function:{name:"write",arguments:'{"path":"data/reglas.txt"}'}},
  call("x","../data/reglas.txt"),call("x","/data/reglas.txt"),call("x","data/otro.txt"),
  {id:"x",type:"function",function:{name:"read",arguments:'{"path":"data/reglas.txt","offset":1}'}},
  {id:"x",type:"function",function:{name:"read",arguments:'{"path":"data/reglas.txt","pa\\u0074h":"data/solicitud.txt"}'}},
  {...call("x",PATHS[0]),id:"a\nb"},call("x".repeat(161),PATHS[0])
 ]){
   const a=arm("asen"), t=a.beginTurn();
   assert.equal(a.recordHttp(t.ticket,toolReply(c)).action,"stop");assert.throws(()=>a.beginTurn());
 }
});
test("parallel or premature answer refused instead of widening budget",()=>{
 const a=arm("asen"),t=a.beginTurn();
 assert.equal(a.recordHttp(t.ticket,edge(reply("tool_calls",{role:"assistant",content:null,tool_calls:[call("a",PATHS[0]),call("b",PATHS[1])]}))).action,"stop");
 const b=arm("reference"),u=b.beginTurn();
 assert.equal(b.recordHttp(u.ticket,result("B 07:40")).action,"stop");
});
test("duplicate ID or previously admitted path denied in turn two",()=>{
 for(const rogue of [call("same",PATHS[1]),call("another",PATHS[0])]){
   const a=arm("asen");read(a,call("same",PATHS[0]));
   const t=a.beginTurn();assert.equal(a.recordHttp(t.ticket,toolReply(rogue)).action,"stop");
 }
});
test("HTTP uncertainty and malformed 200 stop with no retry",()=>{
 for(const e of [edge(reply(),{status:202}),edge(reply(),{status:429}),edge(reply(),{status:503}),edge(reply(),{status:null}),
   edge(reply(),{contentType:"text/event-stream"}),edge(reply(),{contentEncoding:"gzip"}),edge(reply(),{contentLength:"2"}),
   edge(Buffer.alloc(16385)),edge(Buffer.from([0xff])),edge(Buffer.from("{"))]){
  const a=arm("asen"),t=a.beginTurn();assert.equal(a.recordHttp(t.ticket,e).action,"stop");
  assert.throws(()=>a.beginTurn());assert.equal(a.summary().prospectiveTurns,1);
 }
});
test("typed usage and exact model in each turn",()=>{
 for(const mutate of [x=>delete x.usage,x=>x.usage.total_tokens=99,x=>x.usage.completion_tokens=1.5,x=>x.model="unknown"]){
  const x=reply();mutate(x);const a=arm("asen"),t=a.beginTurn();
  assert.equal(a.recordHttp(t.ticket,edge(x)).action,"stop");
 }
});
test("native path, ID, exact text, tool and error enforce real lineage",()=>{
 const c=call("id",PATHS[0]);
 for(const mutate of [x=>x.toolCallId="other",x=>x.args.path=PATHS[1],x=>x.content[0].text+="forged",x=>x.toolName="bash",x=>x.isError=true]){
  const a=arm("asen"),t=a.beginTurn();a.recordHttp(t.ticket,toolReply(c));
  const n=native(c,PATHS[0]);mutate(n);assert.throws(()=>a.recordNativeRead(n));assert.throws(()=>a.beginTurn());
 }
});
test("native wire tool id/content and preceding assistant call cannot be substituted",()=>{
 const c=call("id",PATHS[0]);
 for(const mutate of [x=>x.tool.tool_call_id="wrong",x=>x.tool.content+=" ",x=>x.assistant.tool_calls=[call("id",PATHS[1])],x=>x.tool.role="user",x=>x.tool.name="shell",x=>x.assistant.content="not an empty tool turn"]){
  const a=arm("reference"),t=a.beginTurn();a.recordHttp(t.ticket,toolReply(c));
  a.recordNativeRead(native(c,PATHS[0]));const w=wire(c,PATHS[0]);mutate(w);
  assert.throws(()=>a.bindNativeWire(w));assert.throws(()=>a.beginTurn());
 }
});
test("no advancing before a bound read, no replaced or reused turn tickets",()=>{
 const a=arm("asen"),x=a.beginTurn();assert.throws(()=>a.recordHttp({...x.ticket},edge()));
 const b=arm("reference"),y=b.beginTurn();b.recordHttp(y.ticket,edge());assert.throws(()=>b.beginTurn());
 const c=arm("reference"),z=c.beginTurn();c.recordHttp(z.ticket,edge());assert.throws(()=>c.recordHttp(z.ticket,edge()));
});
test("third tool request or non-stop answer stops within three turns",()=>{
 for(const e of [toolReply(call("x:3",PATHS[0])),edge(reply("length",{role:"assistant",content:"B 07:40"}))]){
  const a=arm("asen");read(a,call("x:1",PATHS[0]));read(a,call("x:2",PATHS[1]));
  const t=a.beginTurn();assert.equal(a.recordHttp(t.ticket,e).action,"stop");assert.throws(()=>a.beginTurn());
 }
});

test("reused HTTP response ID has its own refusal, even with a different read ID/path",()=>{
 const a=arm("asen"),c=call("distinct:1",PATHS[0]),x=a.beginTurn();
 const one=reply("tool_calls",{role:"assistant",content:null,tool_calls:[c]});
 a.recordHttp(x.ticket,edge(one));a.recordNativeRead(native(c,PATHS[0]));a.bindNativeWire(wire(c,PATHS[0]));
 const y=a.beginTurn(),two=reply("tool_calls",{role:"assistant",content:null,tool_calls:[call("distinct:2",PATHS[1])]});
 two.id=one.id;
 assert.deepEqual(a.recordHttp(y.ticket,edge(two)),{action:"stop",reason:"unverifiable-response-id"});
 assert.throws(()=>a.beginTurn());
});

test("pinned Pi-compatible null/empty assistant content and optional exact tool name",()=>{
 for(const content of [null,""]){
  const a=arm("asen"),c=call("runtime-style:1",PATHS[0]),x=a.beginTurn();
  a.recordHttp(x.ticket,toolReply(c));a.recordNativeRead(native(c,PATHS[0]));
  const w=wire(c,PATHS[0]);w.assistant.content=content;w.tool.name="read";
  a.bindNativeWire(w);
  const next=requestBody(a.beginTurn().body);
  assert.equal(next.messages.at(-2).content,null);
  assert.equal(next.messages.at(-1).tool_call_id,c.id);
  assert.equal(next.messages.at(-1).content,FILES[PATHS[0]]);
 }
});
