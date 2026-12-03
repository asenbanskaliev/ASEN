import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign} from "node:crypto";
import {HOST,PATH,publicIpv4,verifyInvestigationEgress,fixedInvestigationLookup,renderKernelPolicy,remainingPairBudgetMs} from "./t16-investigation-egress-policy.mjs";
test("strict signed exact route, no DNS, one absolute pair window",()=>{
 const now=Math.floor(Date.now()/1000), {publicKey,privateKey}=generateKeyPairSync("ed25519");
 const anchor=publicKey.export({type:"spki",format:"pem"});
 const scope={runId:"4201",workflowSha:"f".repeat(40),grantSha256:"a".repeat(64),grantNotBefore:now,grantExpiresAt:now+170};
 const claims={schema:"asen.t16.investigation.egress/v1",audience:"asen.t16.investigation.egress",
  endpoint:"https://"+HOST+PATH,runId:scope.runId,workflowSha:scope.workflowSha,runAttempt:1,
  grantSha256:scope.grantSha256,ipv4:"1.1.1.1",resolverAgreement:"two-authenticated-resolvers",
  dnsObservationSha256:"b".repeat(64),observedAt:now-5,dnsExpiresAt:now+190};
 const check=(c)=>{const bytes=Buffer.from(JSON.stringify(c));
  return verifyInvestigationEgress(bytes,sign(null,bytes,privateKey).toString("base64url"),anchor,scope,now);};
 const v=check(claims),lookup=fixedInvestigationLookup(v);
 lookup(HOST,{family:4},(e,address,family)=>{assert.ifError(e);assert.equal(address,"1.1.1.1");assert.equal(family,4);});
 lookup("example.invalid",{family:4},e=>assert.match(e.message,/REFUSED/));
 lookup(HOST,{family:6},e=>assert.match(e.message,/REFUSED/));
 assert.throws(()=>fixedInvestigationLookup({ip:"1.1.1.1"}));
 assert.throws(()=>check({...claims,ipv4:"127.0.0.1"}));
 assert.throws(()=>check({...claims,endpoint:"https://"+HOST+"/alternate"}));
 assert.throws(()=>check({...claims,runId:"4301"}));
 assert.throws(()=>check({...claims,dnsExpiresAt:now+60}));
 assert.throws(()=>publicIpv4("169.254.169.254"));
 assert.throws(()=>publicIpv4("198.18.0.2"));
 assert.match(renderKernelPolicy("198.18.0.2",{fixtureOnly:true}),/ip daddr 198\.18\.0\.2 tcp dport 443/);
 const expiresAtMs=now*1000+180000;
 assert.equal(remainingPairBudgetMs({clockMs:now*1000+35000,expiresAtMs,ordinalIndex:0}).requiredMs,145000);
 assert.ok(remainingPairBudgetMs({clockMs:now*1000+35000,expiresAtMs,ordinalIndex:0}).allowed);
 assert.ok(!remainingPairBudgetMs({clockMs:now*1000+36000,expiresAtMs,ordinalIndex:0}).allowed);
 assert.ok(!remainingPairBudgetMs({clockMs:now*1000+151000,expiresAtMs,ordinalIndex:5}).allowed);
});
