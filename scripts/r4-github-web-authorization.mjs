import {createHash} from "node:crypto";
import {createR4RunGrantBody} from "./r4-signed-run-grant.mjs";

const ownerId=87990400,ownerLogin="asenbanskaliev";
const OID=/^[0-9a-f]{40}$/u;
const gitOid=value=>typeof value==="string"&&value.length===40&&OID.test(value);
const blocked=reason=>Object.freeze({status:"blocked",reason,canSend:false});

/** El anfitrión debe obtener los hechos de la API de GitHub, no del candidato.
 * Una firma de edición web de GitHub es una vía distinta del permiso Ed25519
 * aportado por el usuario. No requiere crear una cuenta ni una clave local.
 * No usa credenciales ni convierte la firma en una reserva.
 */
export function inspectR4GitHubWebAuthorization({expected,raw,commit,branchSha,now=Date.now()}={}){
 if(!expected||expected.attempt!==1||!gitOid(expected.authorizationBase)||!gitOid(branchSha)||
    !Number.isSafeInteger(now)||now<0)return blocked("expected-run-not-pinned");
 let body;
 try{body=createR4RunGrantBody(expected);}catch{return blocked("expected-run-not-pinned");}
 if(now<body.notBefore||now>=body.expiresAt)return blocked("not-current");
 if(typeof raw!=="string"||raw!==JSON.stringify(body)+"\n")return blocked("different-grant");
 const path="autorizaciones-r4/"+body.runId+".json";
 const bytes=Buffer.from(raw,"utf8");
 const blob=createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex");
 if(commit?.sha!==branchSha||commit.author?.id!==ownerId||commit.author?.login!==ownerLogin||
    commit.committer?.login!=="web-flow"||!Array.isArray(commit.parents)||commit.parents.length!==1||
    commit.parents[0]?.sha!==expected.authorizationBase)return blocked("not-an-owner-web-commit");
 const signature=commit.commit?.verification;
 if(signature?.verified!==true||signature.reason!=="valid"||
    typeof signature.signature!=="string"||!signature.signature.startsWith("-----BEGIN PGP SIGNATURE-----"))
  return blocked("signature-not-verified-by-github");
 if(!Array.isArray(commit.files)||commit.files.length!==1||commit.files[0]?.filename!==path||
    commit.files[0]?.status!=="added"||commit.files[0]?.sha!==blob)
  return blocked("different-signed-file");
 return Object.freeze({status:"owner-web-signature-observed",runId:body.runId,attempt:1,
  candidateSha:body.candidateSha,authorizationSha:branchSha,canSend:false,durableReservation:false});
}


/** Reserva atómica por candidato. Sólo el anfitrión externo puede aportar los
 * hechos de GitHub y su transporte autenticado. No abre NVIDIA ni otorga
 * permiso de envío. La protección contra borrado de la referencia debe
 * configurarse fuera del candidato antes de utilizarla en producción. */
export async function reserveR4GitHubWebAuthorization({authorization,createExclusiveRef,readProtection,clock=Date.now}={}){
 if(typeof createExclusiveRef!=="function"||typeof clock!=="function")return blocked("reservation-unavailable");
 if(typeof readProtection!=="function")return blocked("reservation-protection-unverified");
 let verified,notBefore,expiresAt;
 try{
  const expected={...authorization?.expected};
  ({notBefore,expiresAt}=expected);
  verified=inspectR4GitHubWebAuthorization({...authorization,expected,now:clock()});
 }catch{return blocked("invalid-authorization");}
 if(verified.status!=="owner-web-signature-observed")return verified;
 let protection;
 try{protection=inspectR4ReservationProtection(await readProtection());}catch{return blocked("reservation-protection-unverified");}
 if(!protection)return blocked("reservation-protection-unverified");
 // La lectura remota puede consumir toda la vigencia del permiso.
 let beforeCreate;
 try{beforeCreate=clock();}catch{return blocked("reservation-uncertain");}
 if(!Number.isSafeInteger(beforeCreate)||beforeCreate<notBefore||beforeCreate>=expiresAt)
  return blocked("reservation-expired-before-write");
 const ref="refs/tags/asen-r4-consumed/"+verified.candidateSha;
 // Una única creación, nunca consultar y después sobrescribir. El mismo
 // candidato comparte referencia incluso si cambia el ID de ejecución.
 let result;
 try{result=await createExclusiveRef({ref,sha:verified.authorizationSha});}
 catch{return blocked("reservation-uncertain");}
 if(result?.status===422||result?.status===409)return blocked("reservation-conflict");
 if(result?.status!==201||result.ref!==ref||result.sha!==verified.authorizationSha)
  return blocked("reservation-uncertain");
 // Un cambio de política durante la creación invalida el intento consumido.
 let after;
 try{after=inspectR4ReservationProtection(await readProtection());}catch{return blocked("reservation-protection-changed-consumed");}
 if(!after||after.id!==protection.id||after.updatedAt!==protection.updatedAt)
  return blocked("reservation-protection-changed-consumed");
 let now;
 try{now=clock();}catch{return blocked("reservation-uncertain");}
 if(!Number.isSafeInteger(now)||now<notBefore||now>=expiresAt)
  return blocked("reservation-expired-consumed");
 return Object.freeze({status:"reservation-observed",runId:verified.runId,attempt:1,
  candidateSha:verified.candidateSha,authorizationSha:verified.authorizationSha,
  ref,protectionRuleId:protection.id,durableReservation:true,canSend:false});
}

/** Adaptador REST para el anfitrión confiable. No lee variables ni acepta
 * destinos externos. La credencial de GitHub nunca se entrega a Pi. */
export function createR4GitHubExclusiveRef({token,fetcher=fetch}={}){
 if(typeof token!=="string"||!token||/[\r\n]/u.test(token)||typeof fetcher!=="function")
  throw Error("Falta transporte autenticado de reserva R4");
 return async({ref,sha})=>{
  if(typeof ref!=="string"||!/^refs\/tags\/asen-r4-consumed\/[0-9a-f]{40}$/u.test(ref)||!gitOid(sha))
   throw Error("Referencia de reserva R4 no válida");
  const response=await fetcher("https://api.github.com/repos/asenbanskaliev/ASEN/git/refs",{
   method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000),
   headers:{Accept:"application/vnd.github+json","Content-Type":"application/json",
    Authorization:"Bearer "+token,"X-GitHub-Api-Version":"2022-11-28"},
   body:JSON.stringify({ref,sha})});
  if(response.status!==201){void response.body?.cancel().catch(()=>{});return {status:response.status};}
  if(!response.body)throw Error("Respuesta de reserva incompleta");
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{
   for(;;){const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;if(size>16384)throw Error("Respuesta de reserva excedida");chunks.push(value);}
   const doc=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,size)));
   return {status:201,ref:doc.ref,sha:doc.object?.sha};
  }finally{void reader.cancel().catch(()=>{});}
 };
}


/** Verifica la regla externa completa, no una lista incompleta ni un valor
 * booleano suministrado por el candidato. El propietario conserva control
 * administrativo; el proceso de ensayo no puede cambiar la regla. */
export function inspectR4ReservationProtection(rule){
 const refs=rule?.conditions?.ref_name;
 if(!Number.isSafeInteger(rule?.id)||rule.id<=0||rule.name!=="asen-r4-reserva-inmutable"||
    rule.target!=="tag"||rule.source_type!=="Repository"||rule.source!=="asenbanskaliev/ASEN"||
    rule.enforcement!=="active"||!Array.isArray(rule.bypass_actors)||rule.bypass_actors.length!==0||
    !Array.isArray(refs?.include)||refs.include.length!==1||refs.include[0]!=="refs/tags/asen-r4-consumed/*"||
    !Array.isArray(refs.exclude)||refs.exclude.length!==0||!Array.isArray(rule.rules)||
    !rule.rules.some(r=>r?.type==="deletion")||!rule.rules.some(r=>r?.type==="update")||
    rule.rules.some(r=>r?.type==="creation")||
    typeof rule.updated_at!=="string"||!Number.isFinite(Date.parse(rule.updated_at)))return null;
 return Object.freeze({id:rule.id,updatedAt:rule.updated_at});
}

export function createR4GitHubProtectionReader({token,rulesetId,fetcher=fetch}={}){
 if(typeof token!=="string"||!token||/[\r\n]/u.test(token)||typeof fetcher!=="function"||
    !Number.isSafeInteger(rulesetId)||rulesetId<=0)throw Error("Falta configuración externa de protección R4");
 return async()=>{
  const response=await fetcher("https://api.github.com/repos/asenbanskaliev/ASEN/rulesets/"+rulesetId,{
   method:"GET",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(10000),
   headers:{Accept:"application/vnd.github+json",Authorization:"Bearer "+token,"X-GitHub-Api-Version":"2022-11-28"}});
  if(response.status!==200||!response.body){void response.body?.cancel().catch(()=>{});return null;}
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{
   for(;;){const {done,value}=await reader.read();if(done)break;
    size+=value.byteLength;if(size>65536)throw Error("Respuesta de protección excedida");chunks.push(value);}
   const doc=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,size)));
   return doc?.id===rulesetId?doc:null;
  }finally{void reader.cancel().catch(()=>{});}
 };
}
