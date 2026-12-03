import assert from "node:assert/strict";
import {createHash,verify} from "node:crypto";
import {repeatLeaseBytes} from "./t16b-direct-repeats-live-scope.mjs";

// RFC 8032 test vector public key, NEVER a production authorization key.
const PUBLIC_FIXTURE_DER="302a300506032b6570032100d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a";
const sha=x=>createHash("sha256").update(x).digest("hex");
function verifyCore(raw,sig,scope,now,key,summarizeExpired){
  assert.ok(Buffer.isBuffer(raw)&&raw.length>0&&raw.length<=4096);
  assert.equal(key?.type,"public");
  assert.equal(key.asymmetricKeyType,"ed25519");
  assert.equal(Object.keys(sig).length,1);
  assert.equal(typeof sig.ed25519,"string");
  assert.match(sig.ed25519,/^[A-Za-z0-9_-]{86}$/);
  const signature=Buffer.from(sig.ed25519,"base64url");
  assert.equal(signature.length,64);
  assert.equal(signature.toString("base64url"),sig.ed25519);
  assert.equal(verify(null,raw,key,signature),true);
  const lease=JSON.parse(new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(raw));
  if(summarizeExpired)assert.ok(Number.isSafeInteger(lease.notBefore)&&lease.notBefore<=now);
  const expected=repeatLeaseBytes({...scope,grantId:lease.grantId,notBefore:lease.notBefore,expiresAt:lease.expiresAt},
    summarizeExpired?lease.notBefore:now);
  assert.ok(raw.equals(expected));
  return {grantSha256:sha(raw),notBefore:lease.notBefore,expiresAt:lease.expiresAt};
}
function fixtureKey(key){
  return key?.type==="public"&&key.asymmetricKeyType==="ed25519"&&
    key.export({type:"spki",format:"der"}).toString("hex")===PUBLIC_FIXTURE_DER;
}
export function assertPinnedExternalDirectKey(key){
  assert.equal(key?.type,"public");
  assert.equal(key.asymmetricKeyType,"ed25519");
  assert.ok(!fixtureKey(key),"public fixture signer is permanently rejected");
}
export function verifyExternallyAuthorizedDirectGrant(raw,sig,scope,now,key,{summarizeExpired=false}={}){
  assertPinnedExternalDirectKey(key);
  return Object.freeze(verifyCore(raw,sig,scope,now,key,summarizeExpired));
}
export function verifyPublicFixtureGrant(raw,sig,scope,now,key){
  assert.ok(fixtureKey(key),"fixture verification is restricted to public RFC vector");
  return Object.freeze({...verifyCore(raw,sig,scope,now,key,false),syntheticOnly:true});
}
