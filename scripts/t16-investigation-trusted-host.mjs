// Inactive host entry. This is not a GitHub secret binding or a live trigger.
import assert from "node:assert/strict";
import {constants,fsyncSync,closeSync,openSync,fstatSync,fchmodSync,readFileSync,writeFileSync,lstatSync,linkSync,unlinkSync} from "node:fs";
import {isAbsolute,join} from "node:path";
import {runTrustedLiveSlot} from "./t16-investigation-trusted-broker.mjs";
import {packTrustedRelease} from "./t16-investigation-trusted-release.mjs";
const HOST_ARMED=false;
function readHost(path,max){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const s=fstatSync(fd);
  assert.ok(s.isFile()&&s.nlink===1&&s.uid===process.getuid()&&(s.mode&0o022)===0&&s.size>0&&s.size<=max);
  const bytes=readFileSync(fd);assert.equal(s.size,bytes.length);return bytes;
 }finally{closeSync(fd);}
}
function release(root,slot,bytes){
 const st=lstatSync(root);
 assert.ok(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o022)===0);
 const target=join(root,slot+".release"),tmp=target+".pending";
 const fd=openSync(tmp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o644);
 try{writeFileSync(fd,bytes);fchmodSync(fd,0o644);fsyncSync(fd);}finally{closeSync(fd);}
 linkSync(tmp,target); // atomic no-clobber publication to the worker's read-only mount
 unlinkSync(tmp);
 const d=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try{fsyncSync(d);}finally{closeSync(d);}
}
async function main(){
 if(!HOST_ARMED)throw Error("INVESTIGATION_HOST_ENTRY_DISABLED");
 const [root,witnessDir,artifactDir,leaseDir,releaseDir,slot]=process.argv.slice(2);
 assert.ok([root,witnessDir,artifactDir,leaseDir,releaseDir].every(isAbsolute));
 assert.match(slot,/^(asen|reference)-[123]$/u);
 assert.equal(process.env.GITHUB_REPOSITORY,"asenbanskaliev/ASEN");
 assert.equal(process.env.GITHUB_WORKFLOW_SHA,process.env.GITHUB_SHA);
 assert.equal(process.env.GITHUB_RUN_ATTEMPT,"1");
 assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_TRIGGERING_ACTOR);
 assert.equal(process.env.GITHUB_EVENT_NAME,"push");
 assert.equal(process.env.GITHUB_JOB,"investigation-broker");
 assert.ok(!process.env.GH_TOKEN&&!process.env.GITHUB_TOKEN);
 const scope={repository:process.env.GITHUB_REPOSITORY,workflowRef:process.env.GITHUB_WORKFLOW_REF,
  ref:process.env.GITHUB_REF,eventName:process.env.GITHUB_EVENT_NAME,jobId:process.env.GITHUB_JOB,runAttempt:process.env.GITHUB_RUN_ATTEMPT,
  pinnedActorId:process.env.T16_PINNED_ACTOR_ID,pinnedActor:process.env.T16_PINNED_ACTOR,
  runId:process.env.GITHUB_RUN_ID,workflowSha:process.env.GITHUB_WORKFLOW_SHA,headSha:process.env.GITHUB_SHA,
  actorId:process.env.GITHUB_ACTOR_ID,actor:process.env.GITHUB_ACTOR,triggeringActor:process.env.GITHUB_TRIGGERING_ACTOR,
  firstPublicBodySha256:process.env.T16_FIRST_PUBLIC_BODY_SHA256,readContractSha256:process.env.T16_READ_CONTRACT_SHA256};
 const readyBytes=readHost(join(artifactDir,slot+".json"),4096),witnessBytes=readHost(join(witnessDir,slot+".json"),4096);
 const signed={bytes:readHost(join(leaseDir,"grant.json"),4096),sig:readHost(join(leaseDir,"grant.sig"),128).toString("ascii")};
 const credentialNotBound=()=>{throw Error("INVESTIGATION_CREDENTIAL_BINDING_NOT_INSTALLED");};
 const result=await runTrustedLiveSlot({root,scope,signed,slot,readyBytes,witnessBytes},credentialNotBound);
 release(releaseDir,slot,packTrustedRelease(result,JSON.parse(witnessBytes)));
 console.log(JSON.stringify({slot,runId:scope.runId,state:result.receipt.state,result:result.receipt.result}));
 if(result.receipt.state!=="verified"||result.receipt.result==="answer-wrong")process.exitCode=1;
}
main().catch(()=>{console.error("INVESTIGATION_TRUSTED_HOST_CLOSED");process.exitCode=1;});
