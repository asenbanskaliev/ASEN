import {createHash,createPublicKey,verify} from "node:crypto";
import {BlockList,isIP} from "node:net";
import {LANE as SYNTHETIC_LANE,SH,TREE,CAP} from "./native-delegated-pi-bridge.mjs";
import {WIRE_DIGEST,INPUT_CONTRACT,ROUTE_POLICY,PUBLIC_CATALOG_SCOPE_DIGEST} from "./t17-input-bound-preflight.mjs";
import {manifestDigest} from "./t17-synthetic-conjunction.mjs";
export const REAL_T17_REF="refs/heads/feat/asen-equipo-E-E1-g2-t17-real-delegated-v3c";
export const REAL_T17_WORKFLOW=".github/workflows/t17-real-delegated-v3c.yml";
export const REAL_T17_LANE="asen.e.t17-real-delegated-disposable/v3";
export const ENDPOINT="https://integrate.api.nvidia.com/v1/chat/completions";
const deny=ok=>{if(!ok)throw Error("T17_REAL_DELEGATED_NOT_ADMITTED");};
const whole=(o,k)=>o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).sort().join(",")===[...k].sort().join(",");
const hex=(x,n)=>typeof x==="string"&&x.length===n&&/^[a-f0-9]+$/u.test(x);
const sid=x=>typeof x==="string"&&/^[1-9][0-9]{0,20}$/u.test(x);
const hash=x=>createHash("sha256").update(x).digest("hex");
const noPublic=new BlockList();
for(const [ip,len] of [["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.88.99.0",24],["192.168.0.0",16],["198.18.0.0",15],["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4]])noPublic.addSubnet(ip,len);
export const publicIp=x=>typeof x==="string"&&isIP(x)===4&&!noPublic.check(x);
const OBS=["repo","ref","workflowPath","workflowSha","workflowId","runId","runNumber","jobId","attempt","subjectSha","tree"];
const keys=["domain","purpose","grantId","nonce",...OBS,"fixtureManifest","maxOrdinals","measuredPromptStop","maxCompletionTokens","endpoint","ipv4","issuedAt","expiresAt","dnsExpiresAt","inputTokenContract","wireDigest","routePolicy","accountCostPolicy","publicCatalogScopeDigest"];
const genuine=new WeakSet();
export function realT17SigningBytes(payload){
 deny(whole(payload,keys));
 return Buffer.from(JSON.stringify(keys.map(k=>[k,payload[k]])),"utf8");
}
export function verifyRealT17Authorization({signed,observed,pinnedKeyPem,pinnedKeySha256,previousSyntheticKeySha256,now=Date.now()}={}){
 deny(whole(signed,["payload","signature"])&&whole(signed.payload,keys)&&whole(observed,OBS)&&
  typeof pinnedKeyPem==="string"&&pinnedKeyPem.length<=256&&hex(pinnedKeySha256,64)&&hex(previousSyntheticKeySha256,64)&&
  pinnedKeySha256!==previousSyntheticKeySha256&&hash(pinnedKeyPem)===pinnedKeySha256&&
  typeof signed.signature==="string"&&/^[A-Za-z0-9+/]{86}==$/u.test(signed.signature));
 const p=signed.payload,key=createPublicKey(pinnedKeyPem);
 deny(key.asymmetricKeyType==="ed25519"&&verify(null,realT17SigningBytes(p),key,Buffer.from(signed.signature,"base64")));
 deny(p.domain===REAL_T17_LANE&&p.purpose==="real-nvidia-bounded-delegated-benign-fixture-only"&&
  hex(p.grantId,64)&&hex(p.nonce,64)&&p.grantId!==p.nonce&&p.repo==="asenbanskaliev/ASEN"&&
  p.ref===REAL_T17_REF&&p.workflowPath===REAL_T17_WORKFLOW&&hex(p.workflowSha,40)&&
  sid(p.workflowId)&&sid(p.runId)&&sid(p.jobId)&&p.attempt==="1"&&p.runNumber==="1"&&
  p.subjectSha===SH&&p.tree===TREE&&p.fixtureManifest===manifestDigest&&p.maxOrdinals===CAP&&
  p.measuredPromptStop===512&&p.maxCompletionTokens===192&&p.endpoint===ENDPOINT&&publicIp(p.ipv4)&&
  p.inputTokenContract===INPUT_CONTRACT&&p.wireDigest===WIRE_DIGEST&&p.routePolicy===ROUTE_POLICY&&
  p.publicCatalogScopeDigest===PUBLIC_CATALOG_SCOPE_DIGEST&&
  p.accountCostPolicy==="OWNER_ATTESTED_NO_COST_SCOPE_NOT_BILLING_VERIFIED"&&
  Number.isSafeInteger(p.issuedAt)&&Number.isSafeInteger(p.expiresAt)&&p.expiresAt>p.issuedAt&&p.expiresAt-p.issuedAt<=120_000&&
  Number.isSafeInteger(p.dnsExpiresAt)&&p.dnsExpiresAt>p.issuedAt&&
  Number.isSafeInteger(now)&&now>=p.issuedAt&&now<Math.min(p.expiresAt,p.dnsExpiresAt));
 for(const k of OBS)deny(p[k]===observed[k]);
 return Object.freeze({...p});
}
export function admitRealT17({controls,consumeUniqueGrant,...authorization}={}){
 const p=verifyRealT17Authorization(authorization);
 // Do not infer measured controls from argv, environment booleans or envelope.
 deny(controls?.freshExternalLedgerVerified===true&&controls.egressIp===p.ipv4&&
  controls.egressTopologyVerified===true&&controls.piLoopbackAndDistinctUidVerified===true&&
  controls.brokerOnlySecretBoundaryVerified===true&&controls.ownerNoCostScopeAttested===true&&controls.publicCatalogScopeDigest===p.publicCatalogScopeDigest&&
  typeof consumeUniqueGrant==="function");
 const keyId=hash(JSON.stringify([REAL_T17_LANE,p.repo,p.grantId]));
 deny(consumeUniqueGrant(Object.freeze({keyId,runId:p.runId,jobId:p.jobId,workflowSha:p.workflowSha,fixtureManifest:manifestDigest}))===true);
 const admission=Object.freeze({ipv4:p.ipv4,endpoint:ENDPOINT,externalDomain:REAL_T17_LANE,manifestDigest,
  binding:projectRealFixtureBinding(p),
 });
 genuine.add(admission);return admission;
}
// Projection for the no-key Pi fixture; this is not a branded real admission.
export function projectRealFixtureBinding(p){
 return Object.freeze({lane:SYNTHETIC_LANE,sha:SH,tree:TREE,attempt:1,maxRequests:CAP,run:p.runId,
  wallExpiryMs:Math.min(p.expiresAt,p.dnsExpiresAt),
  lease:hash(JSON.stringify([REAL_T17_LANE,p.grantId,p.nonce,p.workflowSha,p.runId,p.jobId,p.expiresAt,p.dnsExpiresAt,manifestDigest,WIRE_DIGEST,p.publicCatalogScopeDigest]))});
}
export function requireRealAdmission(v){deny(genuine.has(v));return v;}


// Reserve useful minimum start time without renewing either signed bound.
export function requireRealRemaining(p, floorMs, now=Date.now()){
 deny(Number.isSafeInteger(floorMs)&&floorMs>0&&Number.isSafeInteger(now)&&
  Number.isSafeInteger(p?.expiresAt)&&Number.isSafeInteger(p?.dnsExpiresAt)&&
  Math.min(p.expiresAt,p.dnsExpiresAt)-now>=floorMs);
}
