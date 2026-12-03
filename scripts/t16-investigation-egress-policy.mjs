// Inert Investigation-only public TLS destination policy. No resolver or network client.
import assert from "node:assert/strict";
import {createPublicKey,verify} from "node:crypto";
import {isIP} from "node:net";
import {sha} from "./t16-investigation-pipe-contract.mjs";

export const HOST="integrate.api.nvidia.com";
export const PATH="/v1/chat/completions";
const HEX=/^[a-f0-9]{64}$/u, ID=/^[1-9][0-9]{0,19}$/u;
const BODY_URL=`https://${HOST}${PATH}`;
const audited= new WeakSet();
function ipv4(value){
 assert.equal(typeof value,"string");
 assert.equal(isIP(value),4);
 const p=value.split(".").map(Number);
 assert.equal(p.join("."),value);
 return p;
}
export function publicIpv4(value){
 const [a,b,c]=ipv4(value);
 assert.ok(a!==0&&a!==10&&a!==127&&a<224);
 assert.ok(!(a===100&&b>=64&&b<=127));
 assert.ok(!(a===169&&b===254));
 assert.ok(!(a===172&&b>=16&&b<=31));
 assert.ok(!(a===192&&(b===168||b===0&&(c===0||c===2)||b===88&&c===99)));
 assert.ok(!(a===198&&(b===18||b===19||b===51&&c===100)));
 assert.ok(!(a===203&&b===0&&c===113));
 return value;
}

export function remainingPairBudgetMs({clockMs=Date.now(),expiresAtMs,ordinalIndex}){
 assert.ok(Number.isSafeInteger(clockMs)&&Number.isSafeInteger(expiresAtMs));
 assert.ok(Number.isSafeInteger(ordinalIndex)&&ordinalIndex>=0&&ordinalIndex<6);
 // 12s total artifact index/read + 8s transfer/runner/TLS per remaining slot,
 // 15s for the still-pending cross-product native launch, 10s reserve.
 const requiredMs=(6-ordinalIndex)*20000+(ordinalIndex<3?15000:0)+10000;
 const remainingMs=expiresAtMs-clockMs;
 return Object.freeze({allowed:remainingMs>=requiredMs,remainingMs,requiredMs});
}

export function verifyInvestigationEgress(bytes,signatureBase64Url,anchor,{runId,workflowSha,grantSha256,grantNotBefore,grantExpiresAt},now){
 assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=4096);
 assert.ok(typeof signatureBase64Url==="string"&&/^[A-Za-z0-9_-]{86}$/u.test(signatureBase64Url));
 const sig=Buffer.from(signatureBase64Url,"base64url");
 assert.equal(sig.toString("base64url"),signatureBase64Url);
 const key=createPublicKey(anchor);
 assert.equal(key.asymmetricKeyType,"ed25519");assert.ok(verify(null,bytes,key,sig));
 assert.ok(ID.test(runId)&&/^[a-f0-9]{40}$/u.test(workflowSha)&&HEX.test(grantSha256));
 const o=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 const pin=publicIpv4(o.ipv4);
 assert.ok(HEX.test(o.dnsObservationSha256));
 assert.ok([o.observedAt,o.dnsExpiresAt,now,grantNotBefore,grantExpiresAt].every(Number.isSafeInteger));
 assert.ok(o.observedAt<=now&&now<grantExpiresAt&&grantExpiresAt<=o.dnsExpiresAt);
 assert.ok(o.observedAt<=grantNotBefore&&grantNotBefore-o.observedAt<=30&&o.dnsExpiresAt-o.observedAt<=3600);
 const exact={schema:"asen.t16.investigation.egress/v1",audience:"asen.t16.investigation.egress",
  endpoint:BODY_URL,runId,workflowSha,runAttempt:1,grantSha256,ipv4:pin,resolverAgreement:"two-authenticated-resolvers",
  dnsObservationSha256:o.dnsObservationSha256,observedAt:o.observedAt,dnsExpiresAt:o.dnsExpiresAt};
 assert.ok(bytes.equals(Buffer.from(JSON.stringify(exact))));
 const policy=Object.freeze({ip:pin,egressSha256:sha(bytes),expiresAtMs:grantExpiresAt*1000});
 audited.add(policy);
 return policy;
}

export function fixedInvestigationLookup(policy){
 assert.ok(audited.has(policy));
 return function lookup(hostname,options,callback){
  if(hostname!==HOST||Date.now()>=policy.expiresAtMs||options?.family!==4||options?.all===true||
     typeof callback!=="function"){
   if(typeof callback==="function"){callback(Error("INVESTIGATION_LOOKUP_REFUSED"));return;}
   throw Error("INVESTIGATION_LOOKUP_REFUSED");
  }
  callback(null,policy.ip,4);
 };
}

// Same kernel rules in fixture and eventual deployment; only the approved IP input differs.
export function renderKernelPolicy(ip,{fixtureOnly=false}={}){
 if(fixtureOnly){assert.equal(ip,"198.18.0.2");ipv4(ip);}
 else publicIpv4(ip);
 return `table inet t16_investigation {
 chain ingress {
  type filter hook input priority -100; policy drop;
  ip saddr ${ip} tcp sport 443 ct state established counter accept
  counter drop
 }
 chain egress {
  type filter hook output priority -100; policy drop;
  ip daddr ${ip} tcp dport 443 ct state { new, established } counter accept
  counter drop
 }
 chain transit {
  type filter hook forward priority -100; policy drop;
  counter drop
 }
}
`;
}
