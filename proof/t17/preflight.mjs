import {createHash,createPublicKey,verify} from "node:crypto";
export const SUBJECT=Object.freeze({
 repository:"asenbanskaliev/ASEN",
 sha:"30836b90f931c679b5c6fc22bc42efd2f2da8691",
 tree:"4a8fb7f7175a12b46e9e0920f0f0b4839ac4d4ec",
});
const hex64=/^[0-9a-f]{64}$/u,git=/^[0-9a-f]{40}$/u,nonce=/^[0-9a-f]{32}$/u,runId=/^[1-9][0-9]{0,17}$/u;
const roles=["host","owner","run"];
export function canonical(value){
 if(value===null||typeof value==="boolean"||typeof value==="string"||Number.isSafeInteger(value))return JSON.stringify(value);
 if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
 if(!value||Object.getPrototypeOf(value)!==Object.prototype)throw Error("non-JSON");
 return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
}
export const fingerprint=value=>createHash("sha256").update(canonical(value)).digest("hex");
export const signingBytes=(role,payload)=>Buffer.from("ASEN/T17/preflight-only-v1/"+role+"\u0000"+canonical(payload));
const check=(value,reason)=>{if(!value)throw Error(reason);};
const same=(a,b)=>canonical(a)===canonical(b),time=x=>Number.isSafeInteger(x)&&x>=0;
const unique=values=>values.length===new Set(values).size;
function authenticate(envelope,role,key){
 check(same(Object.keys(envelope).sort(),["payload","role","signature"])&&envelope.role===role,"role-envelope");
 check(key.asymmetricKeyType==="ed25519","key-algorithm");
 check(typeof envelope.signature==="string"&&/^[A-Za-z0-9_-]{86}$/u.test(envelope.signature),"signature-format");
 const signature=Buffer.from(envelope.signature,"base64url");
 check(signature.toString("base64url")===envelope.signature,"signature-format");
 check(verify(null,signingBytes(role,envelope.payload),key,signature),"signature-invalid:"+role);
 return envelope.payload;
}
// No production mode, provider/token hooks, receipt emission, or acceptance.
export function preflight({mode,envelopes,trust,inspectFlow17,now}){
 const noCredit={syntheticOnly:true,accepted:false,providerCalls:0};
 const block=reason=>({status:"blocked",reason,...noCredit});
 if(mode!=="synthetic-format-only")return block("production-disabled");
 try{
  check(time(now),"clock");
  const keys=Object.fromEntries(roles.map(role=>[role,createPublicKey(trust.publicKeys[role])]));
  check(unique(roles.map(role=>keys[role].export({type:"spki",format:"der"}).toString("base64"))),"roles-share-key");
  const host=authenticate(envelopes.host,"host",keys.host),owner=authenticate(envelopes.owner,"owner",keys.owner),run=authenticate(envelopes.run,"run",keys.run);
  check([host,owner,run].every(p=>p.syntheticOnly===true&&same(p.subject,SUBJECT)),"subject-or-mode");
  check(nonce.test(host.nonce)&&owner.nonce===host.nonce&&run.nonce===host.nonce,"nonce-mismatch");
  check([host.startedAt,host.finishedAt,owner.acceptedAt,run.finishedAt].every(time)&&
   host.startedAt<host.finishedAt&&host.finishedAt<=owner.acceptedAt&&owner.acceptedAt<=run.finishedAt&&run.finishedAt<=now,"time-order");
  check(owner.hostDigest===fingerprint(host)&&run.hostDigest===fingerprint(host)&&run.ownerDigest===fingerprint(owner),"digest-binding");
  check(runId.test(run.id)&&run.id===host.flow.githubRunId&&run.repository===SUBJECT.repository&&
   git.test(run.workflowSha)&&run.workflowSha===trust.workflowSha&&run.workflowPath===trust.workflowPath&&
   run.workflowBranch===trust.workflowBranch&&run.workflowBranch!=="main"&&run.event==="workflow_dispatch"&&
   run.status==="completed"&&run.conclusion==="success"&&run.purpose==="t17-witness-verifier"&&run.attempt===1,"run-origin-or-outcome");
  check(owner.decision==="accept-exact-joined-result"&&hex64.test(host.joinedDigest)&&owner.joinedDigest===host.joinedDigest,"separate-owner-acceptance");
  check(Array.isArray(host.grants)&&host.grants.length===2&&Array.isArray(host.flow.writers)&&host.flow.writers.length===2,"two-grants");
  check(unique(host.grants.map(g=>g.id)),"reused-grant");
  for(const [i,g] of host.grants.entries()){
   const w=host.flow.writers[i];
   check(hex64.test(g.id)&&g.nativeConsentFormat==="fixture-explicit-pi-shape"&&g.taskId===w.taskId&&
    g.sessionId===w.sessionId&&g.worktree===w.worktree&&g.model===w.modelActual&&same(g.paths,w.authorizedPaths),"grant-scope");
   check(time(g.confirmedAt)&&time(g.expiresAt)&&g.confirmedAt>=host.startedAt&&g.expiresAt>g.confirmedAt&&
    g.expiresAt-g.confirmedAt<=300000&&w.startedAtMs>=g.confirmedAt&&w.startedAtMs<g.expiresAt&&w.completedAtMs<=host.finishedAt,"grant-deadline");
  }
  const exact=inspectFlow17(SUBJECT.sha,host.flow);
  check(exact.status==="evidence-ready-for-independent-audit"&&exact.accepted===false,"product-validator-blocked");
  return {status:"format-ready-only",...noCredit};
 }catch(error){return block(error instanceof Error?error.message:"preflight-error");}
}

// Alternative format only: a GitHub environment review never asserts that Pi
// received native keystrokes or supplied real Writer authority.
export function preflightEnvironment({mode,envelope,trust,reservation,consumed,now}){
 const noCredit={syntheticOnly:true,nativePiConsent:false,accepted:false,providerCalls:0};
 const block=reason=>({status:"blocked",reason,...noCredit});
 if(mode!=="synthetic-format-only")return block("production-disabled");
 try{
  check(time(now),"clock");
  const entry=authenticate(envelope,"run",createPublicKey(trust.publicKeys.run));
  check(entry.syntheticOnly===true&&same(entry.subject,SUBJECT),"subject-or-mode");
  check(entry.repository===SUBJECT.repository&&runId.test(entry.id)&&entry.id===reservation.runId&&
   git.test(entry.workflowSha)&&entry.workflowSha===trust.workflowSha&&entry.workflowBranch===trust.workflowBranch&&
   entry.workflowPath===trust.workflowPath&&entry.workflowBranch!=="main"&&entry.attempt===1&&reservation.attempt===1,
   "run-origin-or-attempt");
  check(entry.launcher===trust.launcher&&entry.approver===trust.owner&&entry.launcher!==entry.approver&&
   entry.decision==="approved"&&entry.bypass===false&&entry.preventSelfReview===true&&
   entry.disableAdminBypass===true&&entry.environment===trust.environment&&runId.test(entry.reviewId),
   "owner-review-or-policy");
  check(nonce.test(entry.nonce)&&reservation.nonce===entry.nonce&&hex64.test(entry.manifestDigest)&&
   entry.manifestDigest===reservation.manifestDigest&&same(entry.scopes,reservation.scopes)&&
   entry.scopes.length===2&&entry.scopes.every(s=>Array.isArray(s)&&s.length===1&&/^fixture\/[ab]\.txt$/u.test(s[0]))&&
   unique(entry.scopes.flat()),"manifest-or-scope");
  check([entry.gateAt,entry.approvedAt,reservation.expiresAt].every(time)&&entry.gateAt<=entry.approvedAt&&
   entry.approvedAt<reservation.expiresAt&&entry.approvedAt<=now&&now<reservation.expiresAt,"approval-time");
  check(Array.isArray(consumed)&&!consumed.some(prior=>prior.runId===entry.id||prior.nonce===entry.nonce),"already-consumed");
  return {status:"github-human-approval-format-only",...noCredit};
 }catch(error){return block(error instanceof Error?error.message:"preflight-error");}
}
