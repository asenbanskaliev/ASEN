// Inert, synthetic host harness for one hosted wiring test. No network client.
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {existsSync,readFileSync,writeFileSync,mkdtempSync,cpSync,rmSync} from "node:fs";
import {join} from "node:path";
import {sha} from "./t16-investigation-pipe-contract.mjs";
import {ROUTE,LEASE_REF,WORKFLOW_REF} from "./t16-investigation-inert-route.mjs";
import {FILES,makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
import {runTrustedFixtureSlot,runTrustedLiveSlot} from "./t16-investigation-trusted-broker.mjs";
import {packTrustedRelease,publishTrustedRelease} from "./t16-investigation-trusted-release.mjs";
const pack=o=>Buffer.from(JSON.stringify(o)+"\n");
const E=process.env;
const scope={runId:E.GITHUB_RUN_ID,workflowSha:E.GITHUB_WORKFLOW_SHA,headSha:E.GITHUB_SHA,actorId:"1",
 actor:"fixture",triggeringActor:"fixture",
 firstPublicBodySha256:sha(makeInvestigationFixtureArm("asen").beginTurn().body),readContractSha256:sha(pack(FILES))};
const fixedRef="refs/heads/test/asen-t16-investigation-format-failure-20261203";
assert.equal(E.GITHUB_REF,fixedRef);assert.equal(E.GITHUB_RUN_ATTEMPT,"1");
assert.equal(E.GITHUB_WORKFLOW_SHA,E.GITHUB_SHA);
assert.ok(!Object.keys(E).some(k=>/(?:API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PROXY)/iu.test(k)));
const [command,root,witnessDir,artifactDir,leaseDir,releaseDir,slot]=process.argv.slice(2);
if(command==="seed"){
 const now=Math.floor(Date.now()/1000),{publicKey,privateKey}=generateKeyPairSync("ed25519");
 const o={schema:"asen.t16.investigation.external-grant/v1",audience:"asen.t16.investigation.live",
  repository:"asenbanskaliev/ASEN",workflowRef:WORKFLOW_REF,workflowSha:scope.workflowSha,headSha:scope.headSha,
  job:"investigation-broker",runId:scope.runId,runAttempt:1,actorId:scope.actorId,actor:scope.actor,triggeringActor:scope.actor,
  leaseOrigin:LEASE_REF,endpoint:"https://"+ROUTE.hostname+ROUTE.path,model:ROUTE.model,firstPublicBodySha256:scope.firstPublicBodySha256,
  readContractSha256:scope.readContractSha256,modes:["serial-read","serial-read","final"],arms:["asen","reference"],maxPerArm:3,maxTotal:6,
  grantId:sha("fixture:"+scope.runId+":"+scope.workflowSha),notBefore:now-5,expiresAt:now+170};
 const bytes=Buffer.from(JSON.stringify(o));
 for(const [name,value] of [["grant.json",bytes],["grant.sig",sign(null,bytes,privateKey).toString("base64url")],
  ["fixture-public.pem",publicKey.export({type:"spki",format:"pem"})]]){
  writeFileSync(join(root,name),value,{mode:0o600,flag:"wx"});
 }
}else if(command==="hang"){
 // Exercise outer Docker deadline and exact CID cleanup, not provider or process recovery.
 await new Promise(resolve=>setTimeout(resolve,30000));
}else{
 assert.equal(command,"run-fixture");
 const formatFixture=E.GITHUB_REF==="refs/heads/test/asen-t16-investigation-format-failure-20261203";
 assert.match(slot,/^(asen|reference)-[123]$/u);
 const witnessBytes=readFileSync(join(witnessDir,slot+".json")),readyBytes=readFileSync(join(artifactDir,slot+".json"));
 const signed={anchor:readFileSync(join(leaseDir,"fixture-public.pem"),"ascii"),bytes:readFileSync(join(leaseDir,"grant.json")),
  sig:readFileSync(join(leaseDir,"grant.sig"),"ascii")};
 const witness=JSON.parse(witnessBytes),args={root,scope,signed,slot,readyBytes,witnessBytes};
 const ordinal=Number(slot.at(-1)),path=Object.keys(FILES)[ordinal-1];
 const fixture=(id=slot)=>async request=>{
  assert.equal(request.method,"POST");assert.equal(request.retryLimit,0);assert.equal(request.redirect,"error");
  const call=path?{id:"fixture_tool_"+slot,type:"function",
   function:{name:"read",arguments:'{  "path": "'+path+'" }'}}:null;
  const raw=Buffer.from(JSON.stringify({object:"chat.completion",id:"fixture-response-"+id,model:ROUTE.model,
   choices:[{index:0,finish_reason:call?"tool_calls":"stop",message:call?{role:"assistant",content:null,tool_calls:[call]}:
   {role:"assistant",content:formatFixture&&slot==="asen-3"?"RAW_SENTINEL_UNSTRUCTURED_FORMAT_NEVER_RELEASE":"B 07:40"}}],usage:{prompt_tokens:120,completion_tokens:3,total_tokens:123},fixtureUnknown:"DO_NOT_RETURN"}));
  return {status:200,contentType:"application/json",contentLength:raw.length,chunks:(async function*(){yield raw;})()};
 };
 let tests=0;
 if(slot==="asen-1"){
  let touched=0;
  const mustNot=()=>{touched++;throw Error("SHOULD_NOT_RUN");};
  await assert.rejects(runTrustedLiveSlot(args,mustNot),/DISABLED/);
  await assert.rejects(runTrustedFixtureSlot({...args,witnessBytes:pack({...witness,readySha256:"f".repeat(64)})},mustNot));
  await assert.rejects(runTrustedFixtureSlot({...args,witnessBytes:pack({...witness,runId:"999"})},mustNot));
  assert.equal(touched,0);assert.ok(!existsSync(join(root,slot+".attempt")));tests+=3;
  const isolated=mkdtempSync(join(root,"timeout-"));
  try{
   const late={...args,root:isolated};
   const stopped=await runTrustedFixtureSlot(late,()=>new Promise(()=>{}));
   assert.equal(stopped.receipt.state,"unknown");
   assert.ok(existsSync(join(isolated,"campaign.terminal")));
   await assert.rejects(runTrustedFixtureSlot(late,mustNot));
   assert.equal(touched,0);tests++;
  }finally{rmSync(isolated,{recursive:true,force:true});}
  const orphan=mkdtempSync(join(root,"orphan-"));
  try{
   writeFileSync(join(orphan,slot+".projection"),"orphan",{mode:0o600});
   await assert.rejects(runTrustedFixtureSlot({...args,root:orphan},mustNot));
   assert.equal(touched,0);assert.ok(!existsSync(join(orphan,slot+".attempt")));tests++;
  }finally{rmSync(orphan,{recursive:true,force:true});}
 }
 if(slot==="reference-1"){
  const isolated=mkdtempSync(join(root,"duplicate-"));
  try{
   for(const name of ["campaign.claim",...["asen-1","asen-2","asen-3"].flatMap(s=>["attempt","projection","receipt"].map(x=>s+"."+x))].filter(name=>!(formatFixture&&name==="asen-3.projection"))){
    cpSync(join(root,name),join(isolated,name));
   }
   const rejected=await runTrustedFixtureSlot({...args,root:isolated},fixture("asen-1"));
   assert.equal(rejected.receipt.state,"unknown");assert.equal(rejected.projection,null);
   assert.ok(existsSync(join(isolated,"campaign.terminal")));
   assert.equal(existsSync(join(isolated,slot+".projection")),false);tests++;
  }finally{rmSync(isolated,{recursive:true,force:true});}
 }
 const result=await runTrustedFixtureSlot(args,fixture());
 assert.equal(result.receipt.state,"verified");
 const release=packTrustedRelease(result,witness);
 assert.ok(!release.includes("RAW_SENTINEL_UNSTRUCTURED_FORMAT_NEVER_RELEASE"));
 if(formatFixture&&slot==="asen-3"){assert.equal(result.projection,null);assert.equal(result.receipt.result,"answer-format-invalid");assert.equal(result.receipt.answerScore,false);}
 else assert.ok(!result.projection.includes("DO_NOT_RETURN"));
 publishTrustedRelease(releaseDir,slot,release);
 console.log(JSON.stringify({slot,artifactId:witness.artifactId,tests,fixtureOnly:true,providerContact:false}));
}
