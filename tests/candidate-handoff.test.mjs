import assert from "node:assert/strict";
import test from "node:test";
import {buildCandidateHandoff,collectCandidateHandoff,formatCandidateHandoff} from "../scripts/candidate-handoff.mjs";
const repo={full_name:"asenbanskaliev/ASEN"},sha="a".repeat(40),old="b".repeat(40),base="c".repeat(40);
const branch="work/ensayo",now="2026-12-10T18:00:00Z";
const pr=()=>({number:201,state:"open",head:{sha,ref:branch,repo},base:{sha:base,repo}});
const paths=["ci-rapida.yml","ci.yml","release-gate.yml","pi-reference-1_8.yml","asen-r3-host-sin-proveedores.yml"];
const run=(file,id,extra={})=>({id,run_attempt:1,event:"pull_request",status:"completed",conclusion:"success",
 path:".github/workflows/"+file,created_at:now,head_sha:sha,head_branch:branch,repository:repo,head_repository:repo,...extra});
const packet=(workflow_runs,reviews=[])=>({pr:pr(),runs:{total_count:workflow_runs.length,workflow_runs},reviews,observedAt:now});
const bot=(id,commit_id,state="COMMENTED")=>({id,commit_id,state,submitted_at:now,user:{login:"coderabbitai[bot]"},body:"MENSAJE PRIVADO IGNORADO"});
const passed=()=>paths.map((file,i)=>run(file,500+i));

test("un expediente muestra cinco comprobaciones exactas y revisión sin aprobar por su cuenta",()=>{
 const record=buildCandidateHandoff(packet(passed(),[bot(200,sha)]));
 assert.deepEqual(record.controls.map(c=>c.state),Array(5).fill("passed"));
 assert.equal(record.review.state,"observed");
 assert.equal(record.acceptance,"not-evaluated");
 assert.equal(record.automaticMerge,false);
 assert.equal(record.globalFull,false);
 const text=formatCandidateHandoff(record);
 assert.ok(text.includes(sha));
 assert.equal((text.match(/\]\/|actions\/runs\//g)??[]).length,5);
 assert.ok(!text.includes("MENSAJE PRIVADO IGNORADO"));
 assert.match(text,/instantánea aportada, no autenticada/u);
});
test("nuevo candidato: éxitos y revisión del pasado no entran como vigentes",()=>{
 const record=buildCandidateHandoff(packet(passed().map(row=>({...row,head_sha:old})),[bot(200,old,"APPROVED")]));
 assert.equal(record.ignored.otherCandidate,5);
 assert.equal(record.controls.filter(c=>c.state==="passed").length,0);
 assert.ok(record.controls.every(c=>c.run===null));
 assert.equal(record.review.state,"not-observed");
 assert.match(record.next,/faltan/u);
});
test("un reintento pendiente no hereda verde, un fallo se muestra y un omitido no cuenta",()=>{
 const rows=passed(),record=buildCandidateHandoff(packet([...rows,
  {...rows[1],run_attempt:2,status:"in_progress",conclusion:null},
  {...rows[2],id:777,conclusion:"failure"},{...rows[3],id:778,conclusion:"skipped"}]));
 assert.deepEqual(record.controls.map(c=>c.state),["passed","pending","failed","skipped","passed"]);
 assert.equal(record.controls[1].run.attempt,2);
 assert.match(record.next,/fallida/u);
});
test("mismo intento contradictorio, asociación a otra base y registro incompleto fallan de forma visible",()=>{
 const rows=passed();
 const payload=packet([
  rows[0],{...rows[0],conclusion:"failure"},
  {...rows[1],pull_requests:[{number:201,base:{sha:old}}]},
  rows[2],{...rows[2],id:802,run_attempt:null},
  {...rows[3],head_repository:{full_name:"externo/ASEN"}},
 ]);
 payload.runs.total_count+=3;
 const record=buildCandidateHandoff(payload);
 assert.deepEqual(record.controls.map(c=>c.state),["conflict","missing","unknown","missing","missing"]);
 assert.equal(record.observation.partial,true);
 assert.equal(record.ignored.wrongSource,2);
 assert.equal(record.ignored.unverified,1);
});
test("GitHub sólo lectura, agrupa seis comprobaciones en cuatro peticiones e invalida si la PR cambia",async()=>{
 const p=packet(passed(),[bot(200,sha)]),calls=[];
 const request=async(url,options)=>{
  calls.push([url,options]);assert.equal(options.method,"GET");assert.equal(options.redirect,"error");assert.equal(options.headers.authorization,undefined);
  return Response.json(url.includes("/actions/")?p.runs:url.includes("/reviews?")?p.reviews:p.pr);
 };
 const record=await collectCandidateHandoff(201,{request,now:()=>now});
 assert.equal(record.requests,4);assert.equal(calls.length,4);assert.ok(calls.every(([url])=>url.startsWith("https://api.github.com/repos/asenbanskaliev/ASEN/")));
 assert.ok(calls[1][0].includes("head_sha="+sha));assert.equal(record.observation.source,"github-public");
 let prs=0;
 const race=async url=>{
  if(url.endsWith("/pulls/201")&&++prs===2)return Response.json({...p.pr,head:{...p.pr.head,sha:old}});
  return request(url,{method:"GET",redirect:"error",headers:{}});
 };
 await assert.rejects(collectCandidateHandoff(201,{request:race,now:()=>now}),/cambió/u);
 const partial=await collectCandidateHandoff(201,{now:()=>now,request:(url,opts)=>
  url.includes("/reviews?")?Promise.resolve(new Response(null,{status:503})):request(url,opts)});
 assert.equal(partial.review.state,"unavailable");assert.equal(partial.observation.partial,true);
 assert.ok(partial.controls.every(row=>row.state==="passed"));
 const deny=async()=>new Response(null,{status:403});
 await assert.rejects(collectCandidateHandoff(201,{request:deny,now:()=>now}),/403/u);
});
test("fuzzing de 220 combinaciones mantiene el SHA exacto y no convierte estados incompletos en verdes",()=>{
 let seed=5731;
 const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
 const statuses=["completed","queued","in_progress",undefined],conclusions=["success","cancelled","skipped",null,undefined];
 for(let i=0;i<220;i++){
  const rows=Array.from({length:5},(_,k)=>run(paths[k],500+k,{
   head_sha:next()%3===0?old:sha,status:statuses[next()%4],conclusion:conclusions[next()%5],
   run_attempt:next()%7===0?null:1}));
  const r=buildCandidateHandoff(packet(rows));
  for(let k=0;k<rows.length;k++)if(r.controls[k].state==="passed"){
   assert.equal(rows[k].head_sha,sha);
   assert.equal(rows[k].status,"completed");
   assert.equal(rows[k].conclusion,"success");
   assert.equal(rows[k].run_attempt,1);
  }
  assert.equal(r.globalFull,false);
 }
});

test("el cierre distingue fallos, cancelaciones y bloqueos sin promover su estado",()=>{
 const conclusions=["success","failure","cancelled","action_required","skipped"];
 const record=buildCandidateHandoff(packet(paths.map((file,i)=>run(file,500+i,{conclusion:conclusions[i]}))));
 assert.deepEqual(record.controls.map(c=>c.state),["passed","failed","failed","failed","skipped"]);
 assert.deepEqual(record.controls.map(c=>c.reason),[undefined,undefined,"cancelled","action_required",undefined]);
 const text=formatCandidateHandoff(record);
 assert.match(text,/Resumen: 1\/5 controles superados · Fallidos: 1 · Cancelados: 1 · Bloqueados: 1 · Omitidos: 1/u);
 assert.match(text,/\| CI completa \(integración\) \| Falló \|/u);
 assert.match(text,/\| Release Gate \(paquete\) \| Cancelado, sin veredicto \|/u);
 assert.match(text,/\| Pi 1\.8 exacto \(Pi sin modelos\) \| Bloqueado, requiere actuación \|/u);
 assert.match(record.next,/fallida/u);
 assert.equal(record.acceptance,"not-evaluated");
 assert.equal(record.automaticMerge,false);
 assert.equal(record.globalFull,false);
});

test("el resumen conserva evidencia parcial, pendiente o contradictoria sin asignar un motivo dudoso",()=>{
 const rows=passed(),input=packet([
  rows[0],{...rows[0],conclusion:"cancelled"},
  {...rows[1],status:"queued",conclusion:"action_required"},
  {...rows[2],head_sha:old,conclusion:"action_required"},
 ]);
 input.runs.total_count+=1;
 const record=buildCandidateHandoff(input);
 assert.equal(record.observation.partial,true);
 assert.deepEqual(record.controls.map(c=>c.state),["conflict","pending","missing","missing","missing"]);
 assert.ok(record.controls.every(c=>c.reason===undefined));
 const text=formatCandidateHandoff(record);
 assert.match(text,/listado parcial/u);
 assert.match(text,/Resumen: 0\/5 controles superados · En curso: 1 · Sin evidencia: 3 · Contradictorios: 1/u);
 assert.doesNotMatch(text,/Cancelados|Bloqueados/u);
});

test("cinco controles verdes no ocultan una revisión actual que pide cambios",()=>{
 const record=buildCandidateHandoff(packet(passed(),[
  bot(201,sha,"APPROVED"),bot(202,sha,"CHANGES_REQUESTED"),bot(203,old,"APPROVED"),
 ]));
 assert.deepEqual(record.controls.map(c=>c.state),Array(5).fill("passed"));
 assert.equal(record.review.kind,"CHANGES_REQUESTED");
 assert.match(record.next,/Resolver los cambios solicitados/u);
 const text=formatCandidateHandoff(record);
 assert.match(text,/CodeRabbit: cambios solicitados/u);
 assert.match(text,/#pullrequestreview-202/u);
 assert.equal(record.acceptance,"not-evaluated");
 assert.equal(record.automaticMerge,false);
 assert.equal(record.globalFull,false);
});
test("la revisión de otro SHA no bloquea el actual y una aprobación no lo acepta",()=>{
 const record=buildCandidateHandoff(packet(passed(),[
  bot(201,sha,"APPROVED"),bot(202,old,"CHANGES_REQUESTED"),
 ]));
 assert.doesNotMatch(record.next,/cambios solicitados/u);
 assert.match(formatCandidateHandoff(record),/aprobación observada.*no equivale a aceptación/u);
 assert.equal(record.acceptance,"not-evaluated");
 assert.equal(record.globalFull,false);
});

test("la falta del complemento no detiene la revisión independiente nativa del SHA",()=>{
 for(const evidence of [
  packet(passed()),
  {...packet(passed()),unavailable:["reviews"]},
  packet(passed(),Array.from({length:100},(_,i)=>bot(300+i,old))),
  packet(passed(),[bot(200,sha,"APPROVED")]),
 ]){
  const report=buildCandidateHandoff(evidence);
  assert.match(report.next,/recibo de revisión independiente de ASEN/u);
  assert.doesNotMatch(report.next,/CodeRabbit|Completar el listado/u);
  assert.match(formatCandidateHandoff(report),/CodeRabbit: .*opcional/u);
  assert.equal(report.acceptance,"not-evaluated");
  assert.equal(report.globalFull,false);
  assert.equal(report.automaticMerge,false);
 }
});
test("un listado incompleto de Actions sigue necesitando revisión aunque el complemento no responda",()=>{
 const input={...packet(passed()),unavailable:["reviews"]};
 input.runs.total_count++;
 const report=buildCandidateHandoff(input);
 assert.match(report.next,/Completar el listado/u);
 assert.equal(report.observation.partial,true);
});
test("el expediente no declara opcional la guarda del T06 histórico de la PR 161",()=>{
 const input=packet(passed());
 input.pr.number=161;
 const report=buildCandidateHandoff(input);
 assert.match(report.next,/guarda histórica T06/u);
 assert.match(formatCandidateHandoff(report),/CodeRabbit: .*guarda histórica T06/u);
 assert.doesNotMatch(formatCandidateHandoff(report),/complemento opcional/u);
 assert.equal(report.acceptance,"not-evaluated");
});
test("un comentario posterior no oculta cambios solicitados para el mismo candidato",()=>{
 const record=buildCandidateHandoff(packet(passed(),[
  bot(201,sha,"CHANGES_REQUESTED"),bot(202,sha,"COMMENTED"),bot(203,old,"APPROVED"),
 ]));
 assert.equal(record.review.kind,"CHANGES_REQUESTED");
 assert.match(record.next,/Resolver los cambios solicitados/u);
 assert.match(formatCandidateHandoff(record),/#pullrequestreview-201/u);
 assert.equal(record.acceptance,"not-evaluated");
});
