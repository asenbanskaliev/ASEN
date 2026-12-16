import assert from "node:assert/strict";
import {createHash,generateKeyPairSync,sign} from "node:crypto";
import test from "node:test";
import {createR4RunGrantBody,r4RunGrantSigningBytes,verifyR4RunGrant} from "../scripts/r4-signed-run-grant.mjs";

const owner=generateKeyPairSync("ed25519"),other=generateKeyPairSync("ed25519");
const huella=key=>createHash("sha256").update(key.export({type:"spki",format:"der"})).digest("hex");
const fields={candidateSha:"a".repeat(40),treeSha:"b".repeat(40),workflowSha:"c".repeat(40),runId:"54321",
  nonce:"d".repeat(64),notBefore:1000,expiresAt:3000};
const expected={candidateSha:fields.candidateSha,treeSha:fields.treeSha,workflowSha:fields.workflowSha,runId:fields.runId,attempt:1};
const options={pinnedPublicKey:owner.publicKey,pinnedKeySha256:huella(owner.publicKey),expected,now:2000};
const signed=(record=fields,key=owner.privateKey)=>JSON.stringify({...createR4RunGrantBody(record),
  signature:sign(null,r4RunGrantSigningBytes(record),key).toString("hex")});

test("R4 verifica sólo el permiso firmado del run exacto sin habilitar la red",()=>{
  assert.deepEqual(verifyR4RunGrant(signed(),options),{status:"signature-verified",candidateSha:fields.candidateSha,
    runId:fields.runId,attempt:1,nonce:fields.nonce,expiresAt:3000,canSend:false,durableReservation:false});
});
test("R4 no admite otra clave ni fija como confiable la que aporta el documento",()=>{
  for(const sample of [{...options,pinnedPublicKey:other.publicKey},{...options,pinnedKeySha256:undefined},
    {...options,pinnedPublicKey:owner.privateKey}])
    assert.equal(verifyR4RunGrant(signed(),sample).reason,"no-trusted-signer");
  assert.equal(verifyR4RunGrant(signed(fields,other.privateKey),options).reason,"invalid-signature");
});
test("R4 bloquea otro run, un rerun, u otro candidato, árbol o lanzador",()=>{
  for(const changed of [{runId:"65432"},{attempt:2},{candidateSha:"c".repeat(40)},{treeSha:"a".repeat(40)},{workflowSha:"b".repeat(40)}])
    assert.equal(verifyR4RunGrant(signed(),{...options,expected:{...expected,...changed}}).reason,"different-run");
});
test("R4 no admite aumentar la cuota, cambiar destino ni entregar JSON ambiguo",()=>{
  const text=signed();
  for(const changed of [text.replace('"maxRequests":2','"maxRequests":3'),text.replace('"additionalCostCents":0','"additionalCostCents":1'),
    text.replace('integrate.api.nvidia.com','example.net'),text.replace('"attempt":1','"attempt":2,"attempt":1'),text+"\n"])
    assert.equal(verifyR4RunGrant(changed,options).reason,"invalid-document");
});
test("R4 comprueba inicio, caducidad y duración máxima",()=>{
  for(const now of [999,3000,3001])assert.equal(verifyR4RunGrant(signed(),{...options,now}).reason,"not-current");
  assert.equal(verifyR4RunGrant(signed(),{...options,now:1000}).status,"signature-verified");
  assert.throws(()=>createR4RunGrantBody({...fields,expiresAt:601001}));
  assert.throws(()=>createR4RunGrantBody({...fields,runId:fields.runId+"\n"}));
  assert.equal(verifyR4RunGrant(signed({...fields,nonce:"f".repeat(64)}).replace('"nonce":"'+"f".repeat(64),'"nonce":"'+"d".repeat(64)),options).reason,"invalid-signature");
});
