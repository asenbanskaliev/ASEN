import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {buildR5R6Plan,main} from "../scripts/r5-r6-preflight.mjs";

const SHA="452f0a0bdd52fd3df95123738967aa1ea2a187c9";
const limits=Object.freeze({
 r5RequestsPerRun:2,r6RequestsPerCell:1,inputTokensPerRequest:500,outputTokensPerRequest:100,
 inputMicrosPerMillion:100000,outputMicrosPerMillion:350000,fixedMicrosPerRequest:2,fixedMicrosTotal:5
});

test("R5 genera nueve pares únicos y alterna el orden de los sistemas",()=>{
 const plan=buildR5R6Plan(SHA),pairs=plan.r5.pairs;
 assert.equal(pairs.length,9);
 assert.deepEqual(pairs.map(p=>p.runs[0].system),["asen","reference","asen","reference","asen","reference","asen","reference","asen"]);
 assert.deepEqual([...new Set(pairs.map(p=>p.scenario))],["directo","investigacion","varias-unidades"]);
 for(const scenario of new Set(pairs.map(p=>p.scenario)))
  assert.deepEqual(pairs.filter(p=>p.scenario===scenario).map(p=>p.repetition),[1,2,3]);
 const runs=pairs.flatMap(p=>p.runs);
 assert.equal(new Set(runs.map(r=>r.id)).size,18);
 for(const pair of pairs)assert.deepEqual(new Set(pair.runs.map(r=>r.system)),new Set(["asen","reference"]));
 for(const run of runs)assert.equal(run.commit,run.system==="asen"?SHA:plan.referenceSha);
 assert.deepEqual(plan,buildR5R6Plan(SHA));
});

test("R6 fija SHA y Pi en doce celdas, sin reutilizar ni programar P16 histórico",()=>{
 const {r6,excludedEvidence,authorizedToExecute,providerExperimentExecuted,globalFull}=buildR5R6Plan(SHA);
 assert.equal(new Set(r6.cells.map(c=>c.id)).size,12);
 for(const os of ["linux","win32","darwin"])
  assert.deepEqual(r6.cells.filter(c=>c.platform===os).map(c=>c.mode),["tui","rpc","json","print"]);
 assert.ok(r6.cells.every(c=>c.piVersion==="1.6.0"&&c.candidateSha===SHA));
 assert.ok(excludedEvidence.some(c=>c.id==="P16-44812419140"));
 assert.ok(excludedEvidence.every(c=>c.repeat===false&&c.reuseAsCandidateEvidence===false));
 assert.equal(authorizedToExecute,false);
 assert.equal(providerExperimentExecuted,false);
 assert.equal(globalFull,false);
});

test("sin cotas verificables no inventa costes, y una estimación cero no concede permiso",()=>{
 assert.deepEqual(buildR5R6Plan(SHA).budget,{maximumRequests:null,maximumInputTokens:null,maximumOutputTokens:null,estimatedMaximumUsdMicros:null,pricingVerified:false});
 const zero={...limits,inputMicrosPerMillion:0,outputMicrosPerMillion:0,fixedMicrosPerRequest:0,fixedMicrosTotal:0};
 const plan=main([SHA,"--limits-json",JSON.stringify(zero)]);
 assert.equal(plan.budget.estimatedMaximumUsdMicros,"0");
 assert.equal(plan.budget.pricingVerified,false);
 assert.equal(plan.authorizedToExecute,false);
});

test("calcula la cota exacta y redondea una fracción hacia arriba",()=>{
 assert.deepEqual(buildR5R6Plan(SHA,limits).budget,{maximumRequests:"48",maximumInputTokens:"24000",
  maximumOutputTokens:"4800",estimatedMaximumUsdMicros:"4181",pricingVerified:false});
 const fractional={...limits,inputMicrosPerMillion:1,outputMicrosPerMillion:0,fixedMicrosPerRequest:0,fixedMicrosTotal:0};
 assert.equal(buildR5R6Plan(SHA,fractional).budget.estimatedMaximumUsdMicros,"1");
});

test("no admite cotas parciales, desbordadas, valores secretos ni más de un intento por celda",()=>{
 assert.throws(()=>main(["452f0a0b"]),/SHA completo/);
 assert.throws(()=>main([SHA,"--limits-json","{" ]),/JSON de cotas/);
 assert.throws(()=>buildR5R6Plan(SHA,{...limits,r6RequestsPerCell:2}),/una sola solicitud/);
 assert.throws(()=>buildR5R6Plan(SHA,{...limits,r5RequestsPerRun:0}),/inválida/);
 assert.throws(()=>buildR5R6Plan(SHA,{...limits,fixedMicrosTotal:Number.MAX_SAFE_INTEGER}),/inválida/);
 assert.throws(()=>buildR5R6Plan(SHA,{...limits,inputMicrosPerMillion:-1}),/inválida/);
 assert.throws(()=>buildR5R6Plan(SHA,{...limits,datoAjeno:"no se admite"}),/sólo las cotas/);
 assert.throws(()=>buildR5R6Plan(SHA,{r5RequestsPerRun:1}),/todas las cotas/);
});

test("la CLI funciona con entorno sin credenciales y salida determinista",()=>{
 const script=fileURLToPath(new URL("../scripts/r5-r6-preflight.mjs",import.meta.url));
 const env=process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{};
 const good=spawnSync(process.execPath,[script,SHA],{env,encoding:"utf8",timeout:5000});
 assert.equal(good.status,0,good.stderr);
 assert.equal(good.stderr,"");
 assert.deepEqual(JSON.parse(good.stdout),buildR5R6Plan(SHA));
 const bad=spawnSync(process.execPath,[script,"invalid"],{env,encoding:"utf8",timeout:5000});
 assert.equal(bad.status,2);
 assert.equal(bad.stdout,"");
 assert.match(bad.stderr,/SHA completo/);
});
