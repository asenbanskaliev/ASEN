import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {createR4RunGrantBody} from "../scripts/r4-signed-run-grant.mjs";
import {inspectR4GitHubWebAuthorization,reserveR4GitHubWebAuthorization,createR4GitHubExclusiveRef} from "../scripts/r4-github-web-authorization.mjs";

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


test("R4 consume una sola reserva por candidato, aunque cambie la ejecución",async()=>{
 const x=fixture(),seen=new Map();
 const createExclusiveRef=async({ref,sha})=>{
  if(seen.has(ref))return {status:422};
  seen.set(ref,sha);return {status:201,ref,sha};
 };
 const reserve=authorization=>reserveR4GitHubWebAuthorization({authorization,createExclusiveRef,clock:()=>2000});
 const [first,second]=await Promise.all([reserve(x),reserve(x)]);
 assert.equal(first.status,"reservation-observed");
 assert.equal(first.durableReservation,true);
 assert.equal(first.canSend,false);
 assert.equal(second.reason,"reservation-conflict");
 assert.equal(seen.size,1);
 const y=fixture();y.expected.runId="54322";
 y.raw=JSON.stringify(createR4RunGrantBody(y.expected))+"\n";
 y.commit.files[0].filename="autorizaciones-r4/54322.json";
 y.commit.files[0].sha=createHash("sha1").update("blob "+Buffer.byteLength(y.raw)+"\0").update(y.raw).digest("hex");
 assert.equal((await reserve(y)).reason,"reservation-conflict");
});

test("R4 no reserva permisos inválidos ni repite una creación incierta",async()=>{
 const x=fixture();let calls=0;
 const attempt=authorization=>reserveR4GitHubWebAuthorization({authorization,clock:()=>2000,
  createExclusiveRef:async()=>{calls++;throw Error("resultado incierto");}});
 const bad=fixture();bad.commit.author.id=1;
 assert.equal((await attempt(bad)).reason,"not-an-owner-web-commit");
 assert.equal(calls,0);
 assert.equal((await attempt(x)).reason,"reservation-uncertain");
 assert.equal(calls,1);
});

test("R4 bloquea si la reserva no coincide o caduca antes de confirmarse",async()=>{
 const x=fixture();
 for(const kind of ["wrong-ref","wrong-sha","expired"]){
  let reads=0;
  const r=await reserveR4GitHubWebAuthorization({authorization:x,
   clock:()=>++reads===1?2000:kind==="expired"?3000:2000,
   createExclusiveRef:async({ref,sha})=>({status:201,ref:kind==="wrong-ref"?"otra":ref,
    sha:kind==="wrong-sha"?"0".repeat(40):sha})});
  assert.equal(r.reason,kind==="expired"?"reservation-expired-consumed":"reservation-uncertain");
  assert.equal(r.canSend,false);
 }
});

test("R4 usa creación REST exclusiva, sin sobrescritura, redirecciones ni reintentos",async()=>{
 const ref="refs/tags/asen-r4-consumed/"+"a".repeat(40),sha="f".repeat(40);
 let calls=0;
 const create=createR4GitHubExclusiveRef({token:"fixture-no-real",fetcher:async(url,options)=>{
  calls++;
  assert.equal(url,"https://api.github.com/repos/asenbanskaliev/ASEN/git/refs");
  assert.equal(options.method,"POST");
  assert.equal(options.redirect,"error");
  assert.equal(options.headers.Authorization,"Bearer fixture-no-real");
  assert.deepEqual(JSON.parse(options.body),{ref,sha});
  return new Response(JSON.stringify({ref,object:{sha}}),{status:201});
 }});
 assert.deepEqual(await create({ref,sha}),{status:201,ref,sha});
 await assert.rejects(()=>create({ref:"refs/heads/main",sha}));
 assert.equal(calls,1);
 const conflict=createR4GitHubExclusiveRef({token:"fixture-no-real",fetcher:async()=>new Response(null,{status:422})});
 assert.deepEqual(await conflict({ref,sha}),{status:422});
});
