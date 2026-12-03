// Joined trusted host. A fresh signed one-use lease is required for every slot.
import assert from "node:assert/strict";
import {constants,fsyncSync,closeSync,openSync,fstatSync,fchmodSync,readSync,readFileSync,writeFileSync,lstatSync,linkSync,unlinkSync} from "node:fs";
import {isAbsolute,join} from "node:path";
import {isHashOnlyFinalResult} from "./t16-investigation-fixture-protocol.mjs";
import {assertCurrentSlotWindow} from "./t16-investigation-time-budget.mjs";
import {runTrustedLiveSlot,deriveTrustedEgressPlan} from "./t16-investigation-trusted-broker.mjs";
import {packTrustedRelease,publishTrustedRelease} from "./t16-investigation-trusted-release.mjs";
const HOST_ARMED=false;
function readHost(path,max){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const s=fstatSync(fd);
  assert.ok(s.isFile()&&s.nlink===1&&s.uid===process.getuid()&&(s.mode&0o022)===0&&s.size>0&&s.size<=max);
  const bytes=readFileSync(fd);assert.equal(s.size,bytes.length);return bytes;
 }finally{closeSync(fd);}
}
async function main(){
 if(!HOST_ARMED)throw Error("INVESTIGATION_HOST_ENTRY_DISABLED");
 const [root,witnessDir,artifactDir,leaseDir,releaseDir,slot,mode,kernelPath,slotWindowPath]=process.argv.slice(2);
 assert.ok([root,witnessDir,artifactDir,leaseDir,releaseDir].every(isAbsolute));
 assert.match(slot,/^(asen|reference)-[123]$/u);
 assert.equal(process.env.GITHUB_REPOSITORY,"asenbanskaliev/ASEN");
 assert.equal(process.env.GITHUB_WORKFLOW_SHA,process.env.GITHUB_SHA);
 assert.equal(process.env.GITHUB_RUN_ATTEMPT,"1");
 assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_TRIGGERING_ACTOR);
 assert.equal(process.env.GITHUB_EVENT_NAME,"push");
 assert.equal(process.env.GITHUB_JOB,"investigation-broker");
 assert.ok(!process.env.GH_TOKEN&&!process.env.GITHUB_TOKEN&&!process.env.NVIDIA_API_KEY);
 const scope={repository:process.env.GITHUB_REPOSITORY,workflowRef:process.env.GITHUB_WORKFLOW_REF,
  ref:process.env.GITHUB_REF,eventName:process.env.GITHUB_EVENT_NAME,jobId:process.env.GITHUB_JOB,runAttempt:process.env.GITHUB_RUN_ATTEMPT,
  pinnedActorId:process.env.T16_PINNED_ACTOR_ID,pinnedActor:process.env.T16_PINNED_ACTOR,
  runId:process.env.GITHUB_RUN_ID,workflowSha:process.env.GITHUB_WORKFLOW_SHA,headSha:process.env.GITHUB_SHA,
  actorId:process.env.GITHUB_ACTOR_ID,actor:process.env.GITHUB_ACTOR,triggeringActor:process.env.GITHUB_TRIGGERING_ACTOR,
  firstPublicBodySha256:process.env.T16_FIRST_PUBLIC_BODY_SHA256,readContractSha256:process.env.T16_READ_CONTRACT_SHA256};
 const readyBytes=readHost(join(artifactDir,slot+".json"),4096),witnessBytes=readHost(join(witnessDir,slot+".json"),4096);
 const signed={bytes:readHost(join(leaseDir,"grant.json"),4096),sig:readHost(join(leaseDir,"grant.sig"),128).toString("ascii")};
 const egress={bytes:readHost(join(leaseDir,"egress.json"),4096),sig:readHost(join(leaseDir,"egress.sig"),128).toString("ascii")};
 const args={root,scope,signed,egress,slot,readyBytes,witnessBytes};
 if(mode==="egress-plan"){
  const {policy,rules}=deriveTrustedEgressPlan(args);
  console.log(JSON.stringify({ip:policy.ip,egressSha256:policy.egressSha256,expiresAtMs:policy.expiresAtMs,rules}));
  return;
 }
 assert.equal(mode,"slot");
 assert.ok(isAbsolute(kernelPath)&&isAbsolute(slotWindowPath));
 const slotIdentity={runId:scope.runId,workflowSha:scope.workflowSha,runAttempt:1,slot};
 assertCurrentSlotWindow(slotWindowPath,slotIdentity);
 const kernelProof=JSON.parse(readHost(kernelPath,4096));
 let used=false;
 // The adapter invokes this supplier only after exact authorized TLS.
 function readBearerOnce(){
  assert.ok(!used);used=true;
  assertCurrentSlotWindow(slotWindowPath,slotIdentity);
  const bytes=Buffer.alloc(1025);
  try{
   let count=0;
   while(count<bytes.length){
    const n=readSync(0,bytes,count,bytes.length-count,null);
    if(n===0)break;
    count+=n;
   }
   assert.ok(count>=16&&count<=514);
   const token=new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,count));
   assert.match(token,/^[A-Za-z0-9._~+\/-]{16,512}={0,2}$/u);
   assertCurrentSlotWindow(slotWindowPath,slotIdentity);
   return "Bearer "+token;
  }finally{bytes.fill(0);}
 }
 const result=await runTrustedLiveSlot({...args,kernelProof,slotWindowPath},readBearerOnce);
 publishTrustedRelease(releaseDir,slot,packTrustedRelease(result,JSON.parse(witnessBytes)));
 console.log(JSON.stringify({slot,runId:scope.runId,state:result.receipt.state,result:result.receipt.result,reason:result.receipt.reason??null}));
 if(result.receipt.state!=="verified"||(isHashOnlyFinalResult(result.receipt.result)&&result.receipt.result!=="answer-format-invalid"))process.exitCode=1;
}
main().catch(()=>{console.error("INVESTIGATION_TRUSTED_HOST_CLOSED");process.exitCode=1;});
