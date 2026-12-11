import {createHash,createPublicKey,KeyObject,verify} from "node:crypto";
import {R4_NVIDIA_CONTRACT as contract} from "./r4-nvidia-request.mjs";

export const R4_RUN_GRANT_SCHEMA="asen.r4.signed-run/v1";
const domain=R4_RUN_GRANT_SCHEMA+"\0",MAX_BYTES=4096,MAX_WINDOW_MS=10*60_000;
const fixed=Object.freeze({
 schema:R4_RUN_GRANT_SCHEMA,purpose:"nvidia-r4-writer-fixture",repository:"asenbanskaliev/ASEN",pr:201,
 branch:"work/asen-r3-host-diario-20261209",attempt:1,endpoint:contract.endpoint,model:contract.model,
 maxRequests:2,maxOutputTokens:contract.maxOutputTokens,additionalCostCents:0,
 fixtureSha256:createHash("sha256").update(JSON.stringify([contract.path,contract.content])).digest("hex"),
});
const hex40=/^[a-f0-9]{40}$/u,hex64=/^[a-f0-9]{64}$/u,hex128=/^[a-f0-9]{128}$/u;
const run=/^[1-9][0-9]{0,19}$/u;
const format=(value,pattern)=>typeof value==="string"&&pattern.test(value)&&!/[\r\n]/u.test(value);
const validTime=time=>Number.isSafeInteger(time)&&time>=0;
const reject=reason=>Object.freeze({status:"blocked",reason,canSend:false});

/** Cuerpo canónico para que el firmante externo vea exactamente qué autoriza. */
export function createR4RunGrantBody({candidateSha,treeSha,workflowSha,runId,nonce,notBefore,expiresAt}={}){
 if(![candidateSha,treeSha,workflowSha].every(v=>format(v,hex40))||!format(runId,run)||!format(nonce,hex64)||
    !validTime(notBefore)||!validTime(expiresAt)||expiresAt<=notBefore||expiresAt-notBefore>MAX_WINDOW_MS)
   throw new Error("Ámbito o vigencia inválidos para R4");
 return Object.freeze({...fixed,candidateSha,treeSha,workflowSha,runId,nonce,notBefore,expiresAt});
}

export function r4RunGrantSigningBytes(fields){
 return Buffer.from(domain+JSON.stringify(createR4RunGrantBody(fields)),"utf8");
}

function read(raw){
 if(typeof raw!=="string"||Buffer.byteLength(raw,"utf8")>MAX_BYTES)throw new Error();
 const input=JSON.parse(raw);
 if(input===null||typeof input!=="object"||Array.isArray(input)||!format(input.signature,hex128))throw new Error();
 const body=createR4RunGrantBody(input);
 // Detecta duplicados, propiedades extras, distinto ámbito y serialización ambigua.
 if(JSON.stringify({...body,signature:input.signature})!==raw)throw new Error();
 return {body,signature:Buffer.from(input.signature,"hex")};
}

/** La clave y su huella vienen de política externa al candidato.
 * Una firma válida no es una reserva durable ni activa un transporte.
 */
export function verifyR4RunGrant(raw,{pinnedPublicKey,pinnedKeySha256,expected,now=Date.now()}={}){
 let key;
 try{
  if(!format(pinnedKeySha256,hex64)||!(pinnedPublicKey instanceof KeyObject)||pinnedPublicKey.type!=="public"||pinnedPublicKey.asymmetricKeyType!=="ed25519")
   return reject("no-trusted-signer");
  const der=pinnedPublicKey.export({type:"spki",format:"der"});
  if(createHash("sha256").update(der).digest("hex")!==pinnedKeySha256)return reject("no-trusted-signer");
  key=createPublicKey({key:der,format:"der",type:"spki"});
 }catch{return reject("no-trusted-signer");}
 let doc;
 try{doc=read(raw);}catch{return reject("invalid-document");}
 const {body,signature}=doc;
 if(!expected||expected.attempt!==1||["candidateSha","treeSha","workflowSha","runId"].some(k=>expected[k]!==body[k]))
  return reject("different-run");
 if(!validTime(now)||now<body.notBefore||now>=body.expiresAt)return reject("not-current");
 if(!verify(null,r4RunGrantSigningBytes(body),key,signature))return reject("invalid-signature");
 return Object.freeze({status:"signature-verified",candidateSha:body.candidateSha,runId:body.runId,
   attempt:1,nonce:body.nonce,expiresAt:body.expiresAt,canSend:false,durableReservation:false});
}
