import test from "node:test";
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import {makeT17Get,makeSeal,BASE,REPO,REF,WORKFLOW,COORD,JOB} from "./t17-external-synthetic-sealer.mjs";
import {LANE,SH,TREE,CAP} from "./native-delegated-pi-bridge.mjs";
import {manifestDigest,t17FixtureSignedBody} from "./t17-synthetic-conjunction.mjs";
const now=1_000_000, grant="3".repeat(64), nonce="4".repeat(64), sha="5".repeat(40), head="6".repeat(40), runId="800", jobId="900";
const env={GITHUB_REPOSITORY:REPO,GITHUB_REF:REF,GITHUB_EVENT_NAME:"push",GITHUB_JOB:JOB,GITHUB_WORKFLOW_REF:REPO+"/"+WORKFLOW+"@"+REF,
 GITHUB_RUN_ATTEMPT:"1",GITHUB_RUN_ID:runId,GITHUB_RUN_NUMBER:"4",GITHUB_SHA:sha,GITHUB_WORKFLOW_SHA:sha};
const {publicKey,privateKey}=generateKeyPairSync("ed25519"); // Ephemeral local fixture signer, never a service credential.
const publicKeyPem=publicKey.export({format:"pem",type:"spki"}).toString();
const pin=createHash("sha256").update(publicKeyPem).digest("hex");
const make=(mutate={})=>{
 const input={schema:"asen.e.t17-synthetic-conjunction/v1",purpose:"provider-free-e-test-fixture-only",lane:LANE,grant,nonce,
  repository:REPO,ref:REF,workflowPath:WORKFLOW,workflowSha:sha,workflowId:"620",runId,jobId,attempt:"1",runNumber:"4",
  candidateSha:SH,tree:TREE,manifestDigest,maxOrdinals:CAP,issuedAt:now-1000,expiresAt:now+60000,...mutate.signed};
 const signed={payload:input,signature:sign(null,t17FixtureSignedBody(input),privateKey).toString("base64")};
 const bytes=Buffer.from(JSON.stringify(signed)), blob=createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex");
 const filePath=`coordination/authorizations/t17-synthetic/${grant}.json`;
 const blobPath=`${BASE}/contents/${filePath}?ref=${head}`;
 const official={
 [`${BASE}/actions/runs/${runId}`]:{repository:{full_name:REPO},head_repository:{full_name:REPO},event:"push",path:WORKFLOW,head_branch:REF.slice(11),
  head_sha:sha,id:800,run_number:4,run_attempt:1,status:"in_progress",workflow_id:620,...mutate.run},
 [`${BASE}/actions/runs/${runId}/attempts/1/jobs`]:{total_count:1,jobs:[{name:JOB,run_id:800,run_attempt:1,id:900,status:"in_progress",head_sha:sha,...mutate.job}],...mutate.jobs},
 [`${BASE}/git/commits/${SH}`]:{sha:SH,tree:{sha:TREE},...mutate.candidate},
 [`${BASE}/git/ref/heads/${COORD}`]:{ref:"refs/heads/"+COORD,object:{type:"commit",sha:head},...mutate.ref},
 [blobPath]:{path:filePath,type:"file",encoding:"base64",size:bytes.length,sha:blob,content:bytes.toString("base64"),...mutate.blob},
 };
 const urls=[];const fetchPublic=async(url,opt)=>{
  urls.push(url);assert.ok(Object.hasOwn(official,url));assert.equal(opt.method,"GET");assert.equal(opt.redirect,"error");
  assert.equal(opt.credentials,"omit");assert.equal(opt.cache,"no-store");assert.equal(opt.headers.Authorization,undefined);
  if(mutate.redirect)return {status:200,redirected:true,url:"https://example.invalid"};
  return new Response(JSON.stringify(official[url]),{headers:{"content-type":"application/json"}});
 };
 return {options:{env,grant,nonce,publicKeyPem,pinnedKeyDigest:pin,fetchPublic,now:()=>now},urls,blobPath};
};
test("verifies exactly public run, job, candidate, coord HEAD and canonical signed blob",async()=>{
 const x=make();const seal=await makeSeal(x.options);assert.equal(seal.observed.jobId,jobId);
 assert.equal(seal.signed.payload.nonce,nonce);assert.equal(x.urls.length,5);assert.equal(x.urls.at(-1),x.blobPath);
});
test("blocks all non-pin hosts, alternate endpoints, credentials, and unpinned references before fetch",async()=>{
 let fetches=0;const get=makeT17Get({grant,runId,fetchPublic:async()=>{fetches++;assert.fail();}});
 for(const url of [
  `http://api.github.com/repos/${REPO}/actions/runs/${runId}`,
  `https://api.github.com.evil.example/repos/${REPO}/actions/runs/${runId}`,
  `https://secret@api.github.com/repos/${REPO}/actions/runs/${runId}`,
  `${BASE}/actions/runs/${runId}/attempts/2/jobs`,`${BASE}/actions/runs/8001`,
  `${BASE}/contents/coordination/authorizations/t17-synthetic/${grant}.json?ref=main`,
  `https://integrate.api.nvidia.com/v1/chat/completions`,
 ])await assert.rejects(get(url),/BLOCKED/);
 assert.equal(fetches,0);
});
for(const [name,mutate] of [
 ["redirect",{redirect:true}],["incorrect run",{run:{id:801}}],["incorrect run attempt",{run:{run_attempt:2}}],
 ["incorrect job",{job:{name:"forged"}}],["additional job",{jobs:{total_count:2}}],
 ["incorrect bound job",{signed:{jobId:"901"}}],["stale job",{job:{status:"completed"}}],
 ["different exact candidate tree",{candidate:{tree:{sha:"9".repeat(40)}}}],
 ["different coordination ref",{ref:{ref:"refs/heads/main"}}],["different blob",{blob:{sha:"1".repeat(40)}}],
 ["old T16 signature domain",{signed:{lane:"t16"}}],["expired envelope",{signed:{issuedAt:now-1000,expiresAt:now-1}}],
])test(name+" fails closed",async()=>{await assert.rejects(makeSeal(make(mutate).options));});
test("untrusted public pin or ambient credential cannot make a GET",async()=>{
 const x=make();await assert.rejects(makeSeal({...x.options,pinnedKeyDigest:"1".repeat(64)}));
 await assert.rejects(makeSeal({...x.options,env:{...env,GITHUB_TOKEN:"fixture-not-a-real-token"}}));assert.equal(x.urls.length,0);
});

