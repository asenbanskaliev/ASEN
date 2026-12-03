import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {mkdtempSync,mkdirSync,rmSync,readdirSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {LANE,SH,TREE,CAP,MODELS,PROMPT_CAP,COMPLETION_CAP} from "./native-delegated-pi-bridge.mjs";
import {attachT17Provider} from "./t17-provider-sse.mjs";
import {MANIFEST,manifestDigest,t17FixtureSignedBody,consumeSyntheticGrant,readTombstone,makeSyntheticOrdinalGate} from "./t17-synthetic-conjunction.mjs";
const now=1_000_000;
const {publicKey,privateKey}=generateKeyPairSync("ed25519"); // ephemeral deterministic-role fixture only, no provider/access credential.
const publicKeyPem=publicKey.export({format:"pem",type:"spki"});
const observed={repository:"asenbanskaliev/ASEN",ref:"refs/heads/feat/asen-equipo-e-conjunction-proof",
 workflowPath:".github/workflows/t17-delegated-fixture.no-provider.yml",workflowSha:"f".repeat(40),
 workflowId:"800",runId:"900",jobId:"901",attempt:"1",runNumber:"4",candidateSha:SH,tree:TREE};
const fixture={schema:"asen.e.t17-synthetic-conjunction/v1",purpose:"provider-free-e-test-fixture-only",lane:LANE,
 grant:"a".repeat(64),nonce:"b".repeat(64),...observed,manifestDigest,maxOrdinals:CAP,issuedAt:now-5000,expiresAt:now+60000};
const grant=payload=>({payload,signature:sign(null,t17FixtureSignedBody(payload),privateKey).toString("base64")});
const prep=t=>{
 const root=mkdtempSync(join(tmpdir(),"t17-conjunction-"));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const custody=join(root,"custody"),store=join(root,"ordinals");
 for(const d of [custody,store])mkdirSync(d,{mode:0o700});
 return {observed,signed:grant(fixture),custody,publicKeyPem,now,store};
};
const ticket=(binding,i)=>{const [ordinal,role,phase,model]=MANIFEST[i];return {...binding,ordinal,role,phase,model,
 caps:{maxRequests:CAP,promptTokens:PROMPT_CAP,completionTokens:COMPLETION_CAP}};};
const attach=x=>{
 const binding=consumeSyntheticGrant(x);
 const leaseSeal=readTombstone({...x,binding});
 const consumeOrdinal=makeSyntheticOrdinalGate({binding,leaseSeal,store:x.store});
 return {binding,leaseSeal,consumeOrdinal};
};
test("exact signed manifest feeds all six fixed turns through existing mock SSE and durable gates",async t=>{
 const x=prep(t);const {binding,consumeOrdinal}=attach(x);
 let posts=0;const take=attachT17Provider({binding,consumeOrdinal,post:async (url,options)=>{
  const n=++posts;assert.equal(readdirSync(x.store).length,n);
  const [,role,phase,model,path]=MANIFEST[n-1];
  assert.equal(JSON.parse(options.body).model,model);assert.equal(url,"https://integrate.api.nvidia.com/v1/chat/completions");
  const base={id:"synthetic-conj-"+n,model,object:"chat.completion.chunk"};
  const packet=(delta,finish_reason=null)=>({...base,choices:[{index:0,delta,finish_reason}]});
  const tool=phase==="write";
  const delta=tool?{tool_calls:[{index:0,id:"mock-tool-0",type:"function",function:{name:"write",arguments:JSON.stringify({path,content:role==="worker-a"?"rebma":"hcrib"})}}]}
   :{content:phase==="settle"?"DONE":"PASS"};
  const frames=[packet({role:"assistant"}),packet(delta),packet({},tool?"tool_calls":"stop"),{...base,choices:[],usage:{prompt_tokens:110,completion_tokens:22,total_tokens:132}},"[DONE]"];
  return new Response(frames.map(f=>"data: "+(typeof f==="string"?f:JSON.stringify(f))+"\n\n").join(""),{headers:{"content-type":"text/event-stream"}});
 }});
 for(let i=0;i<6;i++)assert.equal((await take(ticket(binding,i))).ordinal,i+1);
 assert.equal(posts,6);await assert.rejects(take(ticket(binding,5)),/BLOCKED/);assert.equal(posts,6);
 assert.equal(readdirSync(x.custody).length,1);
});
test("wrong exact run/job/attempt/sha, expired, wrong lane or signed changed manifest denied without tombstone",t=>{
 const x=prep(t);
 for(const d of [{runId:"942"},{jobId:"941"},{attempt:"2"},{workflowSha:"2".repeat(40)},{candidateSha:"3".repeat(40)}])
  assert.throws(()=>attach({...x,observed:{...x.observed,...d}}),/BLOCKED/);
 for(const d of [{manifestDigest:"3".repeat(64)},{purpose:"provider-ready"},{lane:"t16"}])
  assert.throws(()=>attach({...x,signed:grant({...fixture,...d})}),/BLOCKED/);
 assert.throws(()=>attach({...x,now:fixture.expiresAt+1}),/BLOCKED/);
 assert.deepEqual(readdirSync(x.custody),[]);
});
test("tampered signed payload denied even if observed matches",t=>{
 const x=prep(t),changed={...x.signed.payload,runId:"999"};
 assert.throws(()=>attach({...x,signed:{...x.signed,payload:changed},observed:{...x.observed,runId:"999"}}),/BLOCKED/);
 assert.deepEqual(readdirSync(x.custody),[]);
});
test("already consumed grant denied even with fresh eligible signed GHA run",t=>{
 const x=prep(t);attach(x);assert.throws(()=>attach(x),/GRANT_USED/);
 const revised={...observed,runId:"991",jobId:"992",workflowSha:"0".repeat(40),runNumber:"5"};
 assert.throws(()=>attach({...x,observed:revised,signed:grant({...fixture,...revised})}),/GRANT_USED/);
});
test("role/order wrong stops entire broker session before any post",async t=>{
 const x=prep(t),{binding,consumeOrdinal}=attach(x);let posts=0;
 const provider=attachT17Provider({binding,consumeOrdinal,post:async()=>{posts++;assert.fail();}});
 await assert.rejects(provider({...ticket(binding,0),model:MODELS["judge-a"]}),/BLOCKED/);
 await assert.rejects(provider(ticket(binding,0)),/BLOCKED/);assert.equal(posts,0);
 assert.deepEqual(readdirSync(x.store),[]);
});
test("process reconstruction cannot replay a durable ordinal",t=>{
 const x=prep(t),{binding,leaseSeal,consumeOrdinal}=attach(x);
 assert.equal(consumeOrdinal(ticket(binding,0)),true);
 const reopened=makeSyntheticOrdinalGate({binding,leaseSeal,store:x.store});
 assert.equal(reopened(ticket(binding,0)),false);
 assert.equal(reopened(ticket(binding,1)),false);
 assert.equal(readdirSync(x.store).length,1);
});

