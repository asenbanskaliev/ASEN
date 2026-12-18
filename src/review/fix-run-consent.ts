import {createPublicKey,verify,type KeyObject} from "node:crypto";
import {hasSensitiveName} from "../security/path-safety.js";
import {validatePortableReviewPaths} from "./review-tree-paths.js";

/**
 * Contrato de evidencia R3 para un host confiable. No leer la clave de variables
 * de entorno del agente: el host fija la clave pública desde su propia política.
 * El host también obtiene el ámbito del Todo/candidato vivo, no del documento
 * firmado, y vuelve a comprobarlo antes de persistir un plan o despachar un
 * Writer. Para el segundo propósito el host reconstruye el plan persistido y
 * exige una autorización distinta; no recicla la planificación ni el informe
 * de los jueces. Una discrepancia de los jueces sigue requiriendo triaje.
 * Firmas hexadecimales sobre UTF-8: dominio (esquema + NUL) y JSON del cuerpo
 * en orden schema, purpose, scope, nonce, notBefore, expiresAt. scope usa SCOPES.
 * Obtener un recibo no habilita acciones ni sustituye WriterAdmission.
 */
export const FIX_CONSENT_SCHEMA="asen.fix-consent/v1";
const DOMAIN=FIX_CONSENT_SCHEMA+"\0",MAX_BYTES=16_384,MAX_WINDOW_MS=10*60_000;
// Misma cota que la propuesta Fix persistida y su revalidación; el límite
// independiente de 16 KiB y la ausencia de autoridad no cambian.
export const FIX_CONSENT_MAX_WRITE_PATHS=100;
const SHA=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u,DIGEST=/^[a-f0-9]{64}$/u;
const CONTROL=/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u;
const SCOPES=["repository","sessionId","taskId","proposalId","baseRevision","candidateRevision","candidateTree","planDigest","writePaths"] as const;
const FIELDS=["schema","purpose","scope","nonce","notBefore","expiresAt","signature"] as const;

export type FixConsentPurpose="save-odd-fix-plan"|"authorize-fix-writer";
export interface FixConsentScope{
 readonly repository:string;
 readonly sessionId:string;
 readonly taskId:string;
 readonly proposalId:string;
 readonly baseRevision:string;
 readonly candidateRevision:string;
 readonly candidateTree:string;
 /** Digest del plan exacto y de la instrucción fresca aportada por el propietario. */
 readonly planDigest:string;
 readonly writePaths:readonly string[];
}
export interface FixConsentClaim{
 readonly nonce:string;
 readonly purpose:FixConsentPurpose;
 readonly notBefore:number;
 readonly expiresAt:number;
}
/**
 * El adaptador pertenece al host: 'true' sólo si registró de forma durable el
 * nonce inédito (compartido por ambos propósitos) y comprobó los dos extremos
 * de vigencia dentro de la misma operación atómica. Error/false bloquean.
 * No basta un Set en producción: debe sobrevivir a reinicios y procesos.
 */
export interface FixConsentJournal{
 claimFreshNonce(claim:FixConsentClaim):Promise<boolean>;
}
interface Document extends FixConsentClaim{
 readonly schema:typeof FIX_CONSENT_SCHEMA;
 readonly scope:FixConsentScope;
 readonly signature:string;
}

function exact(value:unknown,keys:readonly string[]):value is Record<string,unknown>{
 return typeof value==="object"&&value!==null&&Object.getPrototypeOf(value)===Object.prototype&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
}
function text(value:unknown,max:number):value is string{
 return typeof value==="string"&&value.length>0&&value.length<=max&&
  value.trim()===value&&value.normalize("NFC")===value&&!CONTROL.test(value);
}
function format(value:unknown,pattern:RegExp):value is string{
 // El final debe ser literal; '$' por sí solo admite una nueva línea final.
 return typeof value==="string"&&pattern.test(value)&&!CONTROL.test(value);
}
function time(value:unknown):value is number{
 return typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
}
function scopeOf(value:unknown):FixConsentScope{
 if(!exact(value,SCOPES)||!text(value.repository,4096)||!text(value.sessionId,256)||!text(value.taskId,256)||
  !format(value.proposalId,DIGEST)||!format(value.baseRevision,SHA)||!format(value.candidateRevision,SHA)||
  !format(value.candidateTree,SHA)||value.baseRevision.length!==value.candidateRevision.length||
  value.baseRevision.length!==value.candidateTree.length||!format(value.planDigest,DIGEST)||
  !Array.isArray(value.writePaths)||value.writePaths.length<1||value.writePaths.length>FIX_CONSENT_MAX_WRITE_PATHS)
  throw new Error("Ámbito inválido para el consentimiento Fix");
 const requestedPaths=value.writePaths;
 const paths=validatePortableReviewPaths(requestedPaths);
 if(paths.length!==requestedPaths.length||paths.some((path,i)=>path!==requestedPaths[i]||hasSensitiveName(path)))
  throw new Error("El consentimiento Fix exige rutas canónicas, exactas y no sensibles");
 return Object.freeze({
  repository:value.repository,sessionId:value.sessionId,taskId:value.taskId,proposalId:value.proposalId,
  baseRevision:value.baseRevision,candidateRevision:value.candidateRevision,candidateTree:value.candidateTree,
  planDigest:value.planDigest,writePaths:Object.freeze([...paths])
 });
}
function read(raw:string):Document{
 if(typeof raw!=="string"||Buffer.byteLength(raw,"utf8")>MAX_BYTES)
  throw new Error("Tamaño inválido para el consentimiento Fix");
 let parsed:unknown;
 try{parsed=JSON.parse(raw);}catch{throw new Error("JSON inválido para el consentimiento Fix");}
 if(!exact(parsed,FIELDS)||parsed.schema!==FIX_CONSENT_SCHEMA||
  (parsed.purpose!=="save-odd-fix-plan"&&parsed.purpose!=="authorize-fix-writer")||
  !format(parsed.nonce,DIGEST)||!time(parsed.notBefore)||!time(parsed.expiresAt)||
  parsed.expiresAt<=parsed.notBefore||parsed.expiresAt-parsed.notBefore>MAX_WINDOW_MS||
  !format(parsed.signature,/^[a-f0-9]{128}$/u))
  throw new Error("Forma o vigencia inválida para el consentimiento Fix");
 const doc:Document={
  schema:FIX_CONSENT_SCHEMA,purpose:parsed.purpose,scope:scopeOf(parsed.scope),nonce:parsed.nonce,
  notBefore:parsed.notBefore,expiresAt:parsed.expiresAt,signature:parsed.signature
 };
 // Exigir la serialización exacta evita propiedades duplicadas y formas alternativas.
 if(JSON.stringify(doc)!==raw)throw new Error("El consentimiento Fix no usa JSON canónico");
 return doc;
}

type FixConsentHost=Readonly<{publicKey:KeyObject;journal:FixConsentJournal;clock?:()=>number}>;
type ExpectedFixConsent=Readonly<{purpose:FixConsentPurpose;scope:FixConsentScope}>;

function createVerifier(host:FixConsentHost){
 if(host.publicKey.type!=="public"||host.publicKey.asymmetricKeyType!=="ed25519")
  throw new Error("Se requiere una clave pública Ed25519 fijada por el host");
 const pinnedKey=createPublicKey({key:host.publicKey.export({type:"spki",format:"der"}),type:"spki",format:"der"});
 const claimNonce=host.journal.claimFreshNonce.bind(host.journal);
 const clock=host.clock??Date.now;
 const assertCurrent=(doc:Document)=>{
  const now=clock();
  if(!time(now)||now<doc.notBefore||now>=doc.expiresAt)throw new Error("El consentimiento Fix no está vigente");
 };
 return async function verifyAndConsumeFixConsent(raw:string,expected:ExpectedFixConsent,recheck?:()=>Promise<void>){
  const doc=read(raw);
  if(doc.purpose!==expected.purpose||JSON.stringify(doc.scope)!==JSON.stringify(scopeOf(expected.scope)))
   throw new Error("El consentimiento Fix no corresponde al propósito, candidato y ámbito esperados");
  const {signature,...body}=doc;
  if(!verify(null,Buffer.from(DOMAIN+JSON.stringify(body),"utf8"),pinnedKey,Buffer.from(signature,"hex")))
   throw new Error("La firma del consentimiento Fix no es válida");
  assertCurrent(doc);
  const claim=Object.freeze({nonce:doc.nonce,purpose:doc.purpose,notBefore:doc.notBefore,expiresAt:doc.expiresAt});
  if(await claimNonce(claim)!==true)throw new Error("No se pudo consumir el nonce único del consentimiento Fix");
  if(recheck)await recheck();
  assertCurrent(doc);
  return Object.freeze({status:"verified-and-consumed" as const,purpose:doc.purpose,nonce:doc.nonce,
   writerAuthority:false as const,dispatch:false as const});
 };
}

export function createFixConsentVerifier(host:FixConsentHost){
 const verify=createVerifier(host);
 return (raw:string,expected:ExpectedFixConsent)=>verify(raw,expected);
}

export interface LiveFixConsentSnapshot{
 /** Revisión CAS del Todo; no es el SHA Git candidato. */
 readonly todoRevision:number;
 readonly scope:FixConsentScope;
}

/**
 * Frontera sin despacho: el lector pertenece al host, reconstruye datos desde
 * el Todo y el candidato vivos, y no deriva el ámbito del documento firmado.
 * La doble lectura no sustituye la comprobación bajo el bloqueo de lanzamiento.
 */
export function createLiveFixConsentVerifier(host:FixConsentHost,readLive:()=>Promise<LiveFixConsentSnapshot>){
 const verify=createVerifier(host);
 const readSnapshot=async()=>{
  const {todoRevision,scope}=await readLive();
  if(!Number.isSafeInteger(todoRevision)||todoRevision<0)throw new Error("Revisión del Todo Fix inválida");
  return {todoRevision,scope:scopeOf(scope)};
 };
 return async (raw:string,purpose:FixConsentPurpose)=>{
  const before=await readSnapshot();
  return verify(raw,{purpose,scope:before.scope},async()=>{
   const after=await readSnapshot();
   if(after.todoRevision!==before.todoRevision||JSON.stringify(after.scope)!==JSON.stringify(before.scope))
    throw new Error("El plan Fix cambió durante el consentimiento; se requiere una autorización nueva");
  });
 };
}
