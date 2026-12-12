import test from "node:test";
import assert from "node:assert/strict";
import {inspectR4GitHubRunContext,collectR4GitHubRunContext,readR4GitHubEvidence} from "../scripts/r4-github-run-context.mjs";

const sha="a".repeat(40),treeSha="b".repeat(40),workflowSha="c".repeat(40);
const repo={full_name:"asenbanskaliev/ASEN"};
const branch="work/asen-r3-host-diario-20261209";
function setup(){
 const pull={number:201,state:"open",head:{repo,ref:branch,sha},base:{repo,ref:"work/asen-flujo-integracion-sin-proveedores-20261209"}};
 return structuredClone({treeSha,env:{GITHUB_RUN_ID:"123",GITHUB_REPOSITORY:repo.full_name,GITHUB_EVENT_NAME:"pull_request",
  GITHUB_RUN_ATTEMPT:"1",ASEN_EXPECTED_SHA:sha,GITHUB_WORKFLOW_SHA:workflowSha},
  event:{pull_request:pull},pull,run:{id:123,head_sha:sha,run_attempt:1,event:"pull_request",head_branch:branch,repository:repo,head_repository:repo}});
}
test("R4 identifica candidato, árbol, workflow e intento, sin conceder uso de la clave",()=>{
 const r=inspectR4GitHubRunContext(setup());
 assert.equal(r.status,"context-verified");
 assert.equal(r.runId,"123");
 assert.equal(r.candidateSha,sha);
 assert.equal(r.workflowSha,workflowSha);
 assert.equal(r.treeSha,treeSha);
 assert.equal(r.canSend,false);
 assert.equal(r.realProviderRequests,0);
});
test("R4 rechaza otra PR, un fork, reintento, nuevo HEAD o ejecución distinta",()=>{
 for(const patch of [x=>x.pull.head.sha="b".repeat(40),x=>x.event.pull_request.number=202,x=>x.env.GITHUB_RUN_ATTEMPT="2",
  x=>x.run.id=124,x=>x.run.run_attempt=2,x=>x.run.head_repository={full_name:"otro/ASEN"},x=>x.run.head_sha="e".repeat(40)]){
  const x=setup();patch(x);assert.equal(inspectR4GitHubRunContext(x).status,"blocked");
 }
});

test("La asociación dinámica al HEAD actual no acredita una ejecución antigua",()=>{
 const x=setup();
 x.run.head_sha="e".repeat(40);
 x.run.pull_requests=[{number:201,head:{sha}}];
 assert.equal(inspectR4GitHubRunContext(x).reason,"different-github-run");
});

test("El recibo identifica el recurso que falló sin copiar respuestas ni cabeceras",async()=>{
 const x=setup();
 const r=await collectR4GitHubRunContext(x,async url=>url.endsWith("/pulls/201")?
  Response.json(x.pull):new Response("No mostrar este cuerpo",{status:403,headers:{"x-ratelimit-remaining":"0"}}));
 assert.deepEqual(r,{status:"blocked",reason:"github-evidence-unavailable",resource:"run",stage:"rate-limit",
  httpStatus:403,canSend:false});
});

test("El lector distingue HTTP, tiempo, tamaño y parseo sin usar credenciales",async()=>{
 for(const [response,stage] of [
  [()=>new Response("not found",{status:404}),"http"],
  [()=>{throw new DOMException("detalle privado","TimeoutError");},"timeout"],
  [()=>new Response(new Uint8Array(524_289)),"size"],
  [()=>new Response("contenido no JSON"),"parse"],
 ]){
  const r=await readR4GitHubEvidence("pull","123",async(url,options)=>{
   assert.equal(url,"https://api.github.com/repos/asenbanskaliev/ASEN/pulls/201");
   assert.equal(options.redirect,"error");
   assert.equal(Object.keys(options.headers).some(key=>key.toLowerCase()==="authorization"),false);
   return response();
  });
  assert.equal(r.stage,stage);
  assert.equal(r.canSend,false);
  assert.doesNotMatch(JSON.stringify(r),/privado|contenido|not found/);
 }
});

test("La consulta remota conserva los controles exactos aun con dos respuestas válidas",async()=>{
 const x=setup();
 const transport=async url=>Response.json(url.endsWith("/pulls/201")?x.pull:x.run);
 assert.equal((await collectR4GitHubRunContext(x,transport)).status,"context-verified");
 x.run.head_sha="e".repeat(40);
 assert.equal((await collectR4GitHubRunContext(x,transport)).reason,"different-github-run");
});
