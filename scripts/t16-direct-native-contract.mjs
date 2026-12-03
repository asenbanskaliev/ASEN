// No credential, provider endpoint, URL, socket or live mode in this module.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {MODEL} from "./t16-direct-http-json.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
// Fixed code pins derived from prior fixture-only proof. Not real eligibility.
const pins = {"asen":{"raw":"6ac76bbb14e4196aba96572ab990c4f02d19e323d20c99868f11644049d7dd37","system":"3643a327e57bc8a9a83d9ddbefeb0ba0d60907f5e3b2b4b8fe8cbcf9877b3342"},"reference":{"raw":"721df4f74aa033df124f574497f074e62cbb58484161f2e6960c7c24d58cb6aa","system":"9a51a7d13a536109d5a17136155b6dd59a7a25a90f117c6b863fbeca39c18547"}};
const FIELDS=new Set(["model","messages","stream","stream_options","max_tokens","max_completion_tokens","store","temperature"]);
const check=(condition,code)=>{if(!condition)throw Object.assign(Error("T16_CONTENT_FIXTURE_DENIED"),{gate:code});};
const ROLES = new Set(["system","developer","user"]);
function fixtureText(msg){
  assert.ok(msg && ROLES.has(msg.role) && Object.keys(msg).every(k=>k==="role"||k==="content"));
  if(typeof msg.content==="string")return msg.content;
  assert.ok(Array.isArray(msg.content) && msg.content.length>0);
  return msg.content.map(p=>{
    assert.ok(p&&p.type==="text"&&typeof p.text==="string"&&Object.keys(p).length===2);
    return p.text;
  }).join("");
}
export function prepareFinal(arm,body,request,systemDigest){
  check(Object.hasOwn(pins,arm)&&pins[arm].raw===sha(body)&&pins[arm].system===systemDigest,"PIN");
  check(sha(JSON.stringify(request))===sha(body),"ROUNDTRIP");
  check(Object.keys(request).every(k=>FIELDS.has(k)),"FIELDS");
  assert.equal(request.model,"t16-matched-rpc");
  assert.equal(request.stream,true);
  check(Array.isArray(request.messages)&&request.messages.filter(m=>m.role==="user").length===1,"MESSAGE_SHAPE");
  check(request.messages.some(m=>m.role==="system"||m.role==="developer"),"MESSAGE_SHAPE");
  assert.ok(request.max_tokens===undefined||Number.isInteger(request.max_tokens)&&request.max_tokens>0&&request.max_tokens<=128);
  assert.ok(request.max_completion_tokens===undefined||Number.isInteger(request.max_completion_tokens)&&request.max_completion_tokens>0&&request.max_completion_tokens<=128);
  assert.ok(request.store===undefined||request.store===false);
  assert.ok(request.temperature===undefined||Number.isFinite(request.temperature)&&request.temperature>=0&&request.temperature<=2);
  if(request.stream_options!==undefined)assert.deepEqual(request.stream_options,{include_usage:true});
  for(const row of request.messages) {
    let txt;try{txt=fixtureText(row);}catch{check(false,"MESSAGE_SHAPE");}
    check(!/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{16,}|(?:nvapi-|gh[pousr]_|github_pat_|sk-(?:proj-)?)\w{16,})/iu.test(txt),"SECRET_PATTERN");
    // Reject absolute POSIX references unless under the controlled fixture root.
    const re=/(?:^|[\s(`"'=])((?:\/(?!\/)[A-Za-z0-9_.-]+)(?:\/[A-Za-z0-9_.-]+)+)/gu;
    for(const [,path] of txt.matchAll(re))check((path==="/tmp/t16-context"||path.startsWith("/tmp/t16-context/"))&&!path.split("/").some(part=>part===".."||part==="."),"PATH");
  }
  // JSON.stringify round-tripped the exact native JSON above. The only modified
  // members are the public model and stream controls. The message segment is unchanged.
  const final={...request,model:MODEL,stream:false};
  delete final.stream_options;
  assert.equal(JSON.stringify(final.messages),JSON.stringify(request.messages));
  return Buffer.from(JSON.stringify(final));
}
export function fixtureReply(ticket,finalBytes,answer,arm){
  assert.equal(ticket.fixture,true);assert.equal(ticket.attempt,1);
  assert.equal(ticket.arm,arm==="asen"?"asen":"gentle");assert.equal(ticket.requestSha256,sha(finalBytes));
  assert.ok(finalBytes.length<131072);
  const x=JSON.parse(finalBytes);
  assert.equal(x.stream,false);assert.equal(x.model,MODEL);assert.ok(!("stream_options" in x));
  const usage={prompt_tokens:120,completion_tokens:2,total_tokens:122};
  const bytes=Buffer.from(JSON.stringify({id:"asen-fixture-"+arm,object:"chat.completion",model:MODEL,
    choices:[{index:0,message:{role:"assistant",content:answer},finish_reason:"stop"}],usage}));
  return {status:200,contentType:"application/json",contentLength:String(bytes.length),bytes};
}
