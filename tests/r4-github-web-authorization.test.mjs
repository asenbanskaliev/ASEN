import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {createR4RunGrantBody} from "../scripts/r4-signed-run-grant.mjs";
import {inspectR4GitHubWebAuthorization} from "../scripts/r4-github-web-authorization.mjs";

function fixture(){
 const expected={candidateSha:"a".repeat(40),treeSha:"b".repeat(40),workflowSha:"c".repeat(40),runId:"54321",
  nonce:"d".repeat(64),notBefore:1000,expiresAt:3000,authorizationBase:"e".repeat(40),attempt:1};
 const raw=JSON.stringify(createR4RunGrantBody(expected))+"\n",branchSha="f".repeat(40);
 const blob=createHash("sha1").update("blob "+Buffer.byteLength(raw)+"\0").update(raw).digest("hex");
 return {expected,raw,branchSha,now:2000,commit:{sha:branchSha,author:{id:87990400,login:"asenbanskaliev"},
  committer:{login:"web-flow"},parents:[{sha:expected.authorizationBase}],files:[{filename:"autorizaciones-r4/54321.json",sha:blob,status:"added"}],
  commit:{verification:{verified:true,reason:"valid",signature:"-----BEGIN PGP SIGNATURE-----\nfixture"}}}};
}
test("R4 liga la firma web del titular al único archivo y no autoriza el transporte",()=>{
 const x=fixture();
 assert.deepEqual(inspectR4GitHubWebAuthorization(x),{status:"owner-web-signature-observed",runId:x.expected.runId,
  attempt:1,candidateSha:x.expected.candidateSha,authorizationSha:x.branchSha,canSend:false,durableReservation:false});
});
test("R4 no admite otra identidad, firma de bot, commit unsigned o ref cambiado",()=>{
 for(const [mutate,reason] of [
  [x=>x.commit.author.id=1,"not-an-owner-web-commit"],
  [x=>x.commit.committer.login="automated[bot]","not-an-owner-web-commit"],
  [x=>x.commit.commit.verification.verified=false,"signature-not-verified-by-github"],
  [x=>x.commit.commit.verification.reason="unsigned","signature-not-verified-by-github"],
  [x=>x.branchSha="0".repeat(40),"not-an-owner-web-commit"],
  [x=>x.commit.parents.push({sha:x.branchSha}),"not-an-owner-web-commit"],
 ]){const x=fixture();mutate(x);assert.equal(inspectR4GitHubWebAuthorization(x).reason,reason);}
});
test("R4 no admite otro caso, fechas, reintentos, ni un commit que modifique más que el permiso",()=>{
 for(const [mutate,reason] of [
  [x=>x.expected.runId="54322","different-grant"],
  [x=>x.now=3000,"not-current"],
  [x=>x.expected.attempt=2,"expected-run-not-pinned"],
  [x=>x.commit.files[0].sha="0".repeat(40),"different-signed-file"],
  [x=>x.commit.files.push({...x.commit.files[0],filename:".github/workflows/otro.yml"}),"different-signed-file"],
 ]){const x=fixture();mutate(x);assert.equal(inspectR4GitHubWebAuthorization(x).reason,reason);}
});
