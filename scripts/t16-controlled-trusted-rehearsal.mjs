// Trusted-stage rehearsal. Builtins + exact response decoder only. No HTTPS,
// stock clients, provider credential lookup or production entry.
import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,sign,verify,randomBytes} from "node:crypto";
import {constants,closeSync,fsyncSync,lstatSync,openSync,readFileSync,writeSync} from "node:fs";
import {join} from "node:path";
import {MODEL,makeT16DirectHttpDecoder} from "./t16-direct-http-json.mjs";

const sha=x=>createHash("sha256").update(x).digest("hex");
const body=Buffer.from(JSON.stringify({model:MODEL,messages:[
 {role:"system",content:"You are a calculator. Reply with the result as decimal digits only."},
 {role:"user",content:"Calcula 17 + 26. Responde solo con el número. No uses herramientas ni modifiques archivos."}
],stream:false,temperature:0,max_tokens:32}));
export const PUBLIC_BODY_SHA="cba4236a1e7c82270d0662486173fea2863265908b6597d8711eb2aec13b728c";
const ARMS=["asen","reference"];
const signerAudience="asen.t16.controlled.rehearsal/v1";
const decode=makeT16DirectHttpDecoder("fixture");

function append(root,name,v){
 const bytes=Buffer.from(JSON.stringify(v)+"\n");
 const f=openSync(join(root,name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{assert.equal(writeSync(f,bytes),bytes.length);fsyncSync(f);}finally{closeSync(f);}
 const d=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try{fsyncSync(d);}finally{closeSync(d);}
}
function allowedLease(lease,sig,publicKey,scope,now){
 assert.ok(verify(null,Buffer.from(JSON.stringify(lease)),publicKey,sig));
 assert.deepEqual(lease,{...scope,aud:signerAudience,maxAttempts:2,deadline:lease.deadline});
 assert.ok(Number.isInteger(lease.deadline)&&now<=lease.deadline&&lease.deadline<=now+120);
}
function makeFixtureReply(payload,ticket,credential,expected){
 assert.equal(credential,expected);assert.ok(credential.startsWith("TEST_ONLY_T16_"));
 assert.ok(payload.equals(body));assert.equal(sha(payload),ticket.requestSha256);assert.ok(ARMS.includes(ticket.arm));
 const bytes=Buffer.from(JSON.stringify({id:"asen-t16-controlled-fixture",object:"chat.completion",model:MODEL,
  choices:[{index:0,message:{role:"assistant",content:"43"},finish_reason:"stop"}],
  usage:{prompt_tokens:120,completion_tokens:2,total_tokens:122}}));
 return {status:200,contentType:"application/json",contentLength:String(bytes.length),bytes};
}
export function runTrustedRehearsal(root,scope,plan){
 assert.ok(scope&&scope.attempt===1&&/^\d{1,20}$/.test(scope.runId)&&/^\d{1,20}$/.test(scope.actorId)&&/^[a-f0-9]{40}$/.test(scope.workflowSHA));
 assert.equal(scope.requestSha256,PUBLIC_BODY_SHA);
 assert.equal(sha(body),PUBLIC_BODY_SHA);
 assert.deepEqual(plan,{schema:"asen.t16.controlled-plan/v1",...scope,arms:ARMS,attemptCeiling:2,fixture:true});
 const st=lstatSync(root);assert.ok(st.isDirectory()&&st.uid===process.getuid()&&(st.mode&0o077)===0);
 const now=Math.floor(Date.now()/1000);
 // Simulates custody. A real external T16 lease verifier and public trust anchor
 // are intentionally not present. This locally issued signature cannot arm live.
 const {publicKey,privateKey}=generateKeyPairSync("ed25519");
 const lease={...scope,aud:signerAudience,maxAttempts:2,deadline:now+60};
 const sig=sign(null,Buffer.from(JSON.stringify(lease)),privateKey);
 assert.throws(()=>allowedLease(lease,sig,publicKey,{...scope,runId:"0"},now));
 assert.throws(()=>allowedLease(lease,sig,publicKey,{...scope,attempt:2},now));
 assert.throws(()=>allowedLease(lease,sig,publicKey,{...scope,requestSha256:"0".repeat(64)},now));
 assert.throws(()=>allowedLease(lease,sig,publicKey,scope,now+61));
 allowedLease(lease,sig,publicKey,scope,now);
 append(root,"rehearsal.started",{schema:"asen.t16.rehearsal-start/v1",...scope,fixture:true,maxAttempts:2});
 const fixtureCredential="TEST_ONLY_T16_"+randomBytes(24).toString("hex");
 const results=[];
 for(const arm of ARMS){
   allowedLease(lease,sig,publicKey,scope,Math.floor(Date.now()/1000));
   const ticket=Object.freeze({arm,ordinal:results.length+1,requestSha256:PUBLIC_BODY_SHA,fixture:true});
   const reserve=arm+".reserved";append(root,reserve,ticket);
   assert.deepEqual(JSON.parse(readFileSync(join(root,reserve),"utf8")),ticket);
   let outcome;
   try{outcome=decode(makeFixtureReply(body,ticket,fixtureCredential,fixtureCredential));}
   catch{outcome=decode({});}
   const r={arm,requestSha256:PUBLIC_BODY_SHA,classification:outcome.outcome,receipt:outcome.receipt,fixture:true};
   if(outcome.outcome==="verified_200"&&outcome.settled&&/^[0-9]{1,16}$/.test(outcome.output)){
     r.safeDecimal=outcome.output;
   }
   append(root,arm+".outcome",r);
   results.push(r);
   if(!Object.hasOwn(r,"safeDecimal"))break; // no retries or proceeding after failure
 }
 const complete=results.length===2&&results.every(r=>Object.hasOwn(r,"safeDecimal"));
 const summary={schema:"asen.t16.trusted-rehearsal/v1",...scope,phase:complete?"complete":"unknown",
   fixture:true,providerCallsVerifiedZero:true,productionAvailable:false,externalLeaseVerified:false,results};
 append(root,"rehearsal.summary",summary);
 return summary;
}
try{
 const [root,planPath,runId,attempt,workflowSHA,actorId]=process.argv.slice(2);
 const scope={runId,attempt:Number(attempt),workflowSHA,actorId,requestSha256:PUBLIC_BODY_SHA};
 const summary=runTrustedRehearsal(root,scope,JSON.parse(readFileSync(planPath,"utf8")));
 assert.equal(summary.phase,"complete");
 console.log(JSON.stringify(summary));
}catch{console.error("T16_TRUSTED_REHEARSAL_BLOCKED");process.exitCode=1;}
