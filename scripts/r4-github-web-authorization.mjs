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
