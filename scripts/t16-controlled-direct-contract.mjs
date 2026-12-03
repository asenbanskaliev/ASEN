// Explicitly controlled comparison: stock product RPC on both sides, but the
// broker projects a fixed public no-tool request instead of sending stock context.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {MODEL} from "./t16-direct-http-json.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const pins=Object.freeze({"asen":{"raw":"6ac76bbb14e4196aba96572ab990c4f02d19e323d20c99868f11644049d7dd37","system":"3643a327e57bc8a9a83d9ddbefeb0ba0d60907f5e3b2b4b8fe8cbcf9877b3342"},"reference":{"raw":"721df4f74aa033df124f574497f074e62cbb58484161f2e6960c7c24d58cb6aa","system":"9a51a7d13a536109d5a17136155b6dd59a7a25a90f117c6b863fbeca39c18547"}});
const SYSTEM="You are a calculator. Reply with the result as decimal digits only.";
export const USER="Calcula 17 + 26. Responde solo con el número. No uses herramientas ni modifiques archivos.";
const canonical=JSON.stringify({model:MODEL,messages:[
  {role:"system",content:SYSTEM},{role:"user",content:USER}
],stream:false,temperature:0,max_tokens:32});

function exactPublicWire(bytes){
  return Buffer.isBuffer(bytes)&&bytes.length===Buffer.byteLength(canonical)&&bytes.equals(Buffer.from(canonical));
}
function text(role){
  if(typeof role.content==="string")return role.content;
  assert.ok(Array.isArray(role.content)&&role.content.every(x=>x.type==="text"&&typeof x.text==="string"));
  return role.content.map(x=>x.text).join("");
}
export function admitNativeAndProject(arm,body,request,systemDigest){
  assert.ok(Object.hasOwn(pins,arm)&&pins[arm].raw===sha(body)&&pins[arm].system===systemDigest);
  assert.ok(!request.tools||Array.isArray(request.tools)&&request.tools.length===0);
  assert.ok(request.messages.every(x=>["system","developer","user"].includes(x.role)));
  const users=request.messages.filter(x=>x.role==="user");assert.equal(users.length,1);assert.equal(text(users[0]),USER);
  // No incoming stock system/developer/user content or paths are copied.
  const finalBytes=Buffer.from(canonical);
  assert.ok(exactPublicWire(finalBytes));
  return finalBytes;
}
export function controlledFixtureReply(ticket,finalBytes,fixtureAnswer) {
  assert.ok(ticket.fixture&&ticket.attempt===1&&["asen","gentle"].includes(ticket.arm));
  assert.ok(exactPublicWire(finalBytes));
  assert.equal(ticket.requestSha256,sha(finalBytes));
  const usage={prompt_tokens:120,completion_tokens:2,total_tokens:122};
  const bytes=Buffer.from(JSON.stringify({id:"asen-t16-controlled-fixture",object:"chat.completion",model:MODEL,
    choices:[{index:0,message:{role:"assistant",content:fixtureAnswer},finish_reason:"stop"}],usage}));
  return {status:200,contentType:"application/json",contentLength:String(bytes.length),bytes};
}
export function contractSelfCheck() {
  const edge={fixture:true,attempt:1,arm:"asen",requestSha256:sha(canonical)};
  const original=Buffer.from(canonical);
  assert.equal(controlledFixtureReply(edge,original,"unexpected-but-preserved").status,200);
  assert.equal(controlledFixtureReply({...edge,arm:"gentle"},original,"43").status,200);
  for(const [key,value] of [["stream",true],["temperature",0.1],["max_tokens",33],["model","other"],["tools",[{type:"function"}]],
      ["messages",[{role:"system",content:"arbitrary context"},{role:"user",content:USER}]]]){
    const x={...JSON.parse(canonical),[key]:value};const changed=Buffer.from(JSON.stringify(x));
    assert.throws(()=>controlledFixtureReply({...edge,requestSha256:sha(changed)},changed,"43"));
  }
  assert.throws(()=>controlledFixtureReply({...edge,attempt:2},original,"43"));
  assert.throws(()=>controlledFixtureReply({...edge,fixture:false},original,"43"));
  assert.throws(()=>controlledFixtureReply({...edge,requestSha256:"0".repeat(64)},original,"43"));
  return 11;
}
