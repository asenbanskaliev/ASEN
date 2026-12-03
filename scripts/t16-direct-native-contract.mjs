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
// Compare the entire docs section with the exact source-derived dependency
// section. Do not mask an arbitrary install prefix, user text, or second block.
function pathTokens(text) {
  return [...text.matchAll(/(?:^|[\s(\x60"'=])((?:\/{1,2})[^\s\x60"'()<>\[\],;:!?]+)/gu)].map(row=>row[1]);
}
function fixturePath(path) {
  return (path==="/tmp/t16-context"||path.startsWith("/tmp/t16-context/")) &&
    !path.split("/").some(part=>part===".."||part===".") && !/[@%~\\]/u.test(path);
}
function packedDocsSection(piRoot,docs) {
  check(piRoot==="/work/asen/node_modules/@earendil-works/pi-coding-agent","PATH");
  check(typeof docs==="string"&&docs.startsWith("<docs>\n")&&docs.endsWith("\n</docs>")&&!docs.slice(6).includes("<docs>"),"PATH");
  const paths=pathTokens(docs);
  assert.deepEqual(paths,[piRoot+"/README.md",piRoot+"/docs",piRoot+"/examples"]);
  return docs;
}
function assertPathPolicy(role,txt,docs){
  if(role==="system"){
    const i=txt.indexOf(docs);
    if(i!==-1){
      check((i===0||txt[i-1]==="\n")&&(i+docs.length===txt.length||txt[i+docs.length]==="\n"),"PATH");
      // Only scan slices for validation. Never construct a prompt from slices.
      const otherPaths=pathTokens(txt.slice(0,i)).concat(pathTokens(txt.slice(i+docs.length)));
      check(otherPaths.every(fixturePath),"PATH");
      return 1;
    }
  }
  check(pathTokens(txt).every(fixturePath),"PATH");
  return 0;
}
export function verifyFixtureDocsPolicy(piRoot,docText) {
  const block=packedDocsSection(piRoot,docText);
  const marker=piRoot+"/README.md";
  const bad=[
    ["user",block],["developer",block],
    ["system",block+"\n"+block],["system",block+"\n"+marker],
    ["system",block.replace(marker,marker+"@suffix")],
    ["system",block.replace(marker,marker+"/unreviewed")],
    ["system",block.replace(marker,piRoot+"/wrong.md")],
    ["system",block+"\n /home/example/file"],
    ["system",block+"\n /tmp/t16-context/../elsewhere"],
    ["system",block+"\n /tmp/t16-context/%2e%2e/opaque"],
    ["system",block+"\n /tmp/t16-context/@unexpected"],
  ];
  for(const [role,msg] of bad) assert.throws(()=>assertPathPolicy(role,msg,block),{gate:"PATH"});
  assert.equal(assertPathPolicy("system","preamble\n"+block+"\n /tmp/t16-context/project",block),1);
  return block;
}

export function prepareFinal(arm,body,request,systemDigest,docs){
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
  let docsMatches=0;
  for(const row of request.messages) {
    let txt;try{txt=fixtureText(row);}catch{check(false,"MESSAGE_SHAPE");}
    check(!/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{16,}|(?:nvapi-|gh[pousr]_|github_pat_|sk-(?:proj-)?)\w{16,})/iu.test(txt),"SECRET_PATTERN");
    docsMatches+=assertPathPolicy(row.role,txt,docs);
  }
  check(docsMatches===1,"PATH");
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

// Diagnostic-only classifier. These private raw comparisons are never receipts.
function exactStockLines(assetsSource,guideSource,gentleRoot){
  const one=rows=>{assert.equal(rows.length,1);return rows[0];};
  assert.equal(gentleRoot,"/work/gentle");
  const lines=assetsSource.split("\n");
  const temp=one(lines.filter(x=>x.startsWith("- Keep session work inside the project root")&&x.includes("OS temp directory")));
  assert.deepEqual(pathTokens(temp),["/tmp","/var/tmp"]);
  const assets=one(lines.filter(x=>x.startsWith("Package assets root:")&&x.includes("{{GENTLE_PI_ASSETS_ROOT}}")));
  const expanded=assets.replace("{{GENTLE_PI_ASSETS_ROOT}}",gentleRoot+"/assets");
  assert.deepEqual(pathTokens(expanded),[gentleRoot+"/assets"]);
  const re=/^export const GUIDE_PROMPT_HINT = \x60([^\x60]+)\x60;$/mu;
  const guide=guideSource.match(re)?.[1]?.replace("\x24{GUIDE_TOOL_NAME}","gentle_guide");
  assert.ok(guide&&guide.startsWith("Gentle Shell guided tour:")&&guide.includes("/gentle:guide;"));
  assert.deepEqual(pathTokens(guide),["/gentle"]);
  return Object.freeze({temp,assets:expanded,guide});
}
function classifySystem(rows,docs,stock) {
  const count={docsSection:0,stockTempRule:0,stockAssetsRoot:0,stockGuideCommand:0,otherOutOfFixture:0};
  for(const row of rows){
    const txt=fixtureText(row);
    let atAddendum=false;
    const i=row.role==="system"?txt.indexOf(docs):-1;
    const exactDocs=i!==-1&&txt.indexOf(docs,i+1)===-1&&
      (i===0||txt[i-1]==="\n")&&(i+docs.length===txt.length||txt[i+docs.length]==="\n");
    if(exactDocs)count.docsSection++;
    // Split only to audit, not to replace, remove, or reconstruct any outbound prompt.
    const fragments=exactDocs?[txt.slice(0,i),txt.slice(i+docs.length)]:[txt];
    for(const fragment of fragments)for(const line of fragment.split("\n")){
      if(row.role==="system"&&line==="<addendum>"){atAddendum=true;continue;}
      if(line==="</addendum>"){atAddendum=false;continue;}
      if(atAddendum&&line===stock.temp){count.stockTempRule++;continue;}
      if(atAddendum&&line===stock.assets){count.stockAssetsRoot++;continue;}
      if(atAddendum&&line===stock.guide){count.stockGuideCommand++;continue;}
      count.otherOutOfFixture+=pathTokens(line).filter(p=>!fixturePath(p)).length;
    }
  }
  return count;
}
export function diagnoseGentleOnly(arm,body,request,systemDigest,docs,assetsSource,guideSource,gentleRoot) {
  check(arm==="reference"&&pins.reference.raw===sha(body)&&pins.reference.system===systemDigest,"PIN");
  check(sha(JSON.stringify(request))===sha(body),"ROUNDTRIP");
  check(Object.keys(request).every(k=>FIELDS.has(k)),"FIELDS");
  const stock=exactStockLines(assetsSource,guideSource,gentleRoot);
  const sys=(lines)=>[{role:"system",content:lines.join("\n")}];
  const addendum=(...lines)=>["<addendum>",...lines,"</addendum>"];
  const audit=(...lines)=>classifySystem(sys(lines),docs,stock);
  const positive=audit(docs,...addendum(stock.temp,stock.assets,stock.guide));
  assert.deepEqual(positive,{docsSection:1,stockTempRule:1,stockAssetsRoot:1,stockGuideCommand:1,otherOutOfFixture:0});
  assert.equal(audit(docs,stock.temp).stockTempRule,0);
  assert.equal(audit(docs,stock.temp).otherOutOfFixture,2);
  assert.equal(audit(docs,...addendum(stock.assets+"@other")).stockAssetsRoot,0);
  assert.equal(audit(docs,...addendum(stock.assets+"@other")).otherOutOfFixture,1);
  assert.equal(audit(docs,...addendum(stock.guide.replace(":guide",":other"))).stockGuideCommand,0);
  assert.equal(audit(docs,...addendum(stock.guide.replace(":guide",":other"))).otherOutOfFixture,1);
  assert.equal(classifySystem([{role:"user",content:addendum(stock.temp).join("\n")}],docs,stock).stockTempRule,0);
  assert.equal(audit(docs+"\n"+docs).docsSection,0);
  assert.equal(audit(docs,...addendum("/tmp/t16-context/../other")).otherOutOfFixture,1);
  return {classification:"reference-static-path-characterization",controls:10,...classifySystem(request.messages,docs,stock)};
}
