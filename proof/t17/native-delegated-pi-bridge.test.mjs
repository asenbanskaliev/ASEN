import test from "node:test";
import assert from "node:assert/strict";
import {openT17PiBridge,LANE,SH,TREE,CAP,MODELS} from "./native-delegated-pi-bridge.mjs";
const binding={lane:LANE,sha:SH,tree:TREE,attempt:1,maxRequests:CAP,run:"1",lease:"a".repeat(64)};
const mk=(takeVerifiedTurn,b=binding)=>openT17PiBridge({binding:b,takeVerifiedTurn});
const frame={model:"writer",messages:[{role:"user",content:"PRIVATE INPUT MUST NOT CROSS"}],tools:[{type:"function",function:{name:"write"}}]};
const call={role:"worker-a",request:frame};
const ack=t=>({ordinal:t.ordinal,phase:t.phase,model:t.model,receiptIdHash:String(t.ordinal).repeat(64),promptTokens:80,completionTokens:16,output:{tool:"write",path:"a.txt",content:"rebma"}});
test("default deny, exact cap and attempt",()=>{assert.throws(()=>openT17PiBridge(),/DEFAULT_DENY/);for(const field of [{maxRequests:4},{attempt:2},{sha:"0".repeat(40)},{run:"0"}])assert.throws(()=>mk(ack,{...binding,...field}),/DEFAULT_DENY/);});
test("no arbitrary prompt or local rules cross broker",async()=>{const r=await mk(t=>{assert.equal(t.model,MODELS.writer);assert.deepEqual(t.tool,{name:"write",path:"a.txt",contentPattern:"^[a-z]{5}$"});assert.doesNotMatch(JSON.stringify(t),/PRIVATE INPUT/u);return ack(t);}).accept(call);assert.equal(r.finish,"tool_calls");});
for(const [name,mutate] of [["path injection",t=>({...ack(t),output:{tool:"write",path:"b.txt",content:"rebma"}})],["wrong model",t=>({...ack(t),model:MODELS["judge-a"]})],["token overflow",t=>({...ack(t),completionTokens:193})]]){
 test(name+" permanently closes bridge without retry",async()=>{let n=0;const b=mk(t=>{n++;return mutate(t);});await assert.rejects(b.accept(call),/TURN_BLOCKED/);await assert.rejects(b.accept(call),/DISABLED/);assert.equal(n,1);});
}
test("wrong role never consumes the broker",async()=>{let n=0;const b=mk(t=>{n++;return ack(t);});await assert.rejects(b.accept({...call,role:"worker-b"}),/TURN_BLOCKED/);assert.equal(n,0);});
test("escaped tool does not consume any request",async()=>{let n=0;const b=mk(t=>{n++;return ack(t);});await assert.rejects(b.accept({...call,request:{...frame,tools:[{type:"function",function:{name:"bash"}}]}}),/TURN_BLOCKED/);assert.equal(n,0);});
test("missing actual write witness makes post-tool unavailable",async()=>{let n=0;const b=mk(t=>{n++;return ack(t);});const r=await b.accept(call);
 await assert.rejects(b.accept({role:call.role,request:{...frame,messages:[...frame.messages,r.delta,{role:"tool",tool_call_id:r.delta.tool_calls[0].id,content:"UNTRUSTED"}]}}),/TURN_BLOCKED/);assert.equal(n,1);assert.throws(()=>b.finalize(),/INCOMPLETE/);});

