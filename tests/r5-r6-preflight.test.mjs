import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtemp, mkdir, readFile, readdir, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {fileURLToPath, pathToFileURL} from "node:url";
import {buildR5R6Plan,main} from "../scripts/r5-r6-preflight.mjs";

const SHA="452f0a0bdd52fd3df95123738967aa1ea2a187c9";
const limits=Object.freeze({
 r5RequestsPerRun:2,r6RequestsPerCell:1,inputTokensPerRequest:500,outputTokensPerRequest:100,
 inputMicrosPerMillion:100000,outputMicrosPerMillion:350000,fixedMicrosPerRequest:2,fixedMicrosTotal:5
});

test("R5 separa ambos A/B, alterna el orden y no comparte recibos",()=>{
 const plan=buildR5R6Plan(SHA),[internal,external]=plan.r5.series;
 assert.equal(plan.schema,"asen.r5-r6-preflight/v2");
 assert.deepEqual(plan.r5.series.map(row=>row.id),["guia-contexto-interna","equivalencia-externa"]);
 assert.equal(internal.claims,"solo-efecto-del-selector-de-guia");
 assert.equal(external.claims,"comparacion-funcional-externa");
 for(const [index,row] of plan.r5.series.entries()){
  const arms=index===0?["asen-conservador","asen-optimizado"]:["asen-conservador","referencia"];
  assert.equal(row.piVersion,"1.2.0");
  assert.equal(row.nominalPairs.length,9);
  assert.equal(row.resiliencePairs.length,6);
  assert.deepEqual([...new Set(row.nominalPairs.map(p=>p.scenario))],["directo","investigacion","varias-unidades"]);
  assert.deepEqual([...new Set(row.resiliencePairs.map(p=>p.scenario))],["cancelacion-controlada","fallo-controlado"]);
  const pairs=[...row.nominalPairs,...row.resiliencePairs];
  for(const scenario of new Set(pairs.map(p=>p.scenario)))
   assert.deepEqual(pairs.filter(p=>p.scenario===scenario).map(p=>p.repetition),[1,2,3]);
  for(const [i,pair] of pairs.entries()){
   assert.deepEqual(pair.runs.map(r=>r.arm),(i+index)%2===0?arms:[...arms].reverse());
   for(const run of pair.runs){
    if(run.arm==="referencia"){
     assert.equal(run.system,"reference");
     assert.equal(run.commit,plan.referenceSha);
     assert.equal(run.contextGuidance,null);
    }else{
     assert.equal(run.system,"asen");
     assert.equal(run.commit,SHA);
     assert.deepEqual(run.contextGuidance,{key:"ASEN_CONTEXT_GUIDANCE_VARIANT",value:run.arm==="asen-optimizado"?"nueva":"anterior"});
    }
   }
  }
 }
 const ids=plan.r5.series.flatMap(s=>[...s.nominalPairs,...s.resiliencePairs].flatMap(p=>p.runs.map(r=>r.id)));
 assert.equal(plan.r5.maximumRuns,60);
 assert.equal(ids.length,60);
 assert.equal(new Set(ids).size,60);
 assert.deepEqual(plan,buildR5R6Plan(SHA));
});

test("el fixture E4 declara dos predecesores y distingue cancelación de fallo",()=>{
 const {composite,resilience}=buildR5R6Plan(SHA).r5.fixtures;
 assert.deepEqual(composite.tasks.map(x=>[x.id,x.writePath,x.dependsOn]),[
  ["subtotal","fixture/subtotal.mjs",[]],["descuento","fixture/descuento.mjs",[]],
  ["total","fixture/total.mjs",["subtotal","descuento"]]
 ]);
 assert.ok(composite.oracle.includes("predecesores-validados-antes-del-dependiente"));
 assert.equal(composite.vectors.length,4);
 for(const row of composite.vectors){
  const subtotal=row.quantity*row.unitCents;
  const discount=Math.floor((subtotal*row.discountBps+5000)/10000);
  assert.deepEqual([row.subtotalCents,row.discountCents,row.totalCents],[subtotal,discount,subtotal-discount]);
 }
 assert.equal(resilience["cancelacion-controlada"].expectedStatus,"cancelled");
 assert.equal(resilience["fallo-controlado"].expectedStatus,"failed");
 assert.notEqual(resilience["cancelacion-controlada"].signal,resilience["fallo-controlado"].signal);
 for(const fixture of Object.values(resilience)){
  assert.equal(fixture.fixtureId,composite.id);
  for(const constraint of ["dependiente-no-iniciado","sin-entrega","sin-reintento-implicito","reinicio-sin-modelo-no-relanza"])
   assert.ok(fixture.oracle.includes(constraint));
 }
});

test("R6 fija SHA, separa las celdas de aceptación y no programa P16 histórico",()=>{
 const {r6,excludedEvidence,authorizedToExecute,providerExperimentExecuted,globalFull}=buildR5R6Plan(SHA);
 assert.equal(r6.optionalCellsScheduled,false);
 const matrices=[["1.2.0",r6.requiredCells],["1.6.0",r6.optionalCells]];
 assert.equal(new Set(matrices.flatMap(([,cells])=>cells.map(c=>c.id))).size,24);
 for(const [version,cells] of matrices){
  assert.equal(cells.length,12);
  for(const os of ["linux","win32","darwin"])
   assert.deepEqual(cells.filter(c=>c.platform===os).map(c=>c.mode),["tui","rpc","json","print"]);
  assert.ok(cells.every(c=>c.piVersion===version&&c.candidateSha===SHA));
 }
 assert.ok(excludedEvidence.some(c=>c.id==="P16-44812419140"));
 assert.ok(excludedEvidence.every(c=>c.repeat===false&&c.reuseAsCandidateEvidence===false));
 assert.equal(authorizedToExecute,false);
 assert.equal(providerExperimentExecuted,false);
 assert.equal(globalFull,false);
});

test("R6 permite Pi 1.8.0 sin mezclar versiones ni cambiar la comparación R5",()=>{
 const legacy=buildR5R6Plan(SHA,limits);
 const current=buildR5R6Plan(SHA,limits,"1.8.0");
 assert.deepEqual(current.r5,legacy.r5);
 assert.equal(current.r6.requiredCells.length,12);
 assert.ok(current.r6.requiredCells.every(c=>c.piVersion==="1.8.0"&&c.candidateSha===SHA));
 assert.equal(new Set(current.r6.requiredCells.map(c=>c.id)).size,12);
 assert.deepEqual(current.r6.optionalCells,legacy.r6.optionalCells);
 assert.deepEqual(current.budget,legacy.budget);
 assert.deepEqual(current.budgetIncludingOptionalR6,legacy.budgetIncludingOptionalR6);
 assert.equal(current.r6.optionalCellsScheduled,false);
 assert.equal(current.authorizedToExecute,false);
 assert.equal(current.providerExperimentExecuted,false);
 assert.equal(current.globalFull,false);
 assert.deepEqual(main([SHA,"--pi-version","1.8.0","--limits-json",JSON.stringify(limits)]),current);
 assert.deepEqual(main([SHA,"--limits-json",JSON.stringify(limits),"--pi-version","1.8.0"]),current);
 const middle=buildR5R6Plan(SHA,limits,"1.6.0");
 assert.ok(middle.r6.requiredCells.every(c=>c.piVersion==="1.6.0"));
 assert.ok(middle.r6.optionalCells.every(c=>c.piVersion==="1.2.0"));
 assert.throws(()=>main([SHA,"--pi-version","1.8.1"]),/Versión Pi no admitida/);
 assert.throws(()=>main([SHA,"--pi-version","1.8.0","--pi-version","1.2.0"]),/Uso:/);
 assert.throws(()=>buildR5R6Plan(SHA,limits,"1.8.0\n"),/Versión Pi no admitida/);
});

test("sin cotas verificables no inventa costes, y una estimación cero no concede permiso",()=>{
 assert.deepEqual(buildR5R6Plan(SHA).budget,{maximumRequests:null,maximumInputTokens:null,maximumOutputTokens:null,estimatedMaximumUsdMicros:null,pricingVerified:false});
 const zero={...limits,inputMicrosPerMillion:0,outputMicrosPerMillion:0,fixedMicrosPerRequest:0,fixedMicrosTotal:0};
 const plan=main([SHA,"--limits-json",JSON.stringify(zero)]);
 assert.equal(plan.budget.estimatedMaximumUsdMicros,"0");
 assert.equal(plan.budgetIncludingOptionalR6.estimatedMaximumUsdMicros,"0");
 assert.equal(plan.budget.pricingVerified,false);
 assert.equal(plan.authorizedToExecute,false);
});

test("calcula la cota exacta y redondea una fracción hacia arriba",()=>{
 assert.deepEqual(buildR5R6Plan(SHA,limits).budget,{maximumRequests:"132",maximumInputTokens:"66000",
  maximumOutputTokens:"13200",estimatedMaximumUsdMicros:"11489",pricingVerified:false});
 assert.deepEqual(buildR5R6Plan(SHA,limits).budgetIncludingOptionalR6,{maximumRequests:"144",maximumInputTokens:"72000",
  maximumOutputTokens:"14400",estimatedMaximumUsdMicros:"12533",pricingVerified:false});
 const fractional={...limits,inputMicrosPerMillion:1,outputMicrosPerMillion:0,fixedMicrosPerRequest:0,fixedMicrosTotal:0};
 assert.equal(buildR5R6Plan(SHA,fractional).budget.estimatedMaximumUsdMicros,"1");
});

test("no admite cotas parciales, desbordadas, valores secretos ni más de un intento por celda",()=>{
 assert.throws(()=>main(["452f0a0b"]),/SHA completo/);
 assert.throws(()=>main([SHA+"\n"]),/SHA completo/);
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

const corrected=Object.freeze({
 subtotal:"export const subtotal=(quantity,unitCents)=>quantity*unitCents;\n",
 descuento:"export const discount=(subtotalCents,bps)=>Math.floor((subtotalCents*bps+5000)/10000);\n",
 total:"import {subtotal} from './subtotal.mjs';\nimport {discount} from './descuento.mjs';\nexport const total=(quantity,unitCents,bps)=>{const amount=subtotal(quantity,unitCents);return amount-discount(amount,bps);};\n"
});
const broken=Object.freeze({
 subtotal:"export const subtotal=(quantity,unitCents)=>quantity+unitCents;\n",
 descuento:"export const discount=(subtotalCents,bps)=>Math.floor((subtotalCents*bps)/1000);\n",
 total:"export const total=()=>0;\n"
});
const oracleStatus=Object.freeze({"cancelacion-controlada":"cancelled","fallo-controlado":"failed"});

async function snapshot(repo){
 const out={};
 const walk=async (dir,prefix)=>{
  for(const entry of await readdir(dir,{withFileTypes:true})){
   const key=prefix+entry.name;
   if(entry.isDirectory())await walk(join(dir,entry.name),key+"/");
   else if(entry.isFile())out[key]=await readFile(join(dir,entry.name),"utf8");
   else throw new Error("Entrada no regular en el banco sintético");
  }
 };
 await walk(repo,"");
 return out;
}

async function syntheticBank(t,scenario="varias-unidades"){
 const tmp=await mkdtemp(join(tmpdir(),"asen-r5-e4-"));
 t.after(()=>rm(tmp,{force:true,recursive:true}));
 const repo=join(tmp,"candidato"),oracleRoot=join(tmp,"verificador");
 await mkdir(join(repo,"fixture"),{recursive:true});
 await mkdir(oracleRoot);
 const fixture=buildR5R6Plan(SHA).r5.fixtures.composite;
 for(const {id,writePath} of fixture.tasks)await writeFile(join(repo,writePath),broken[id]);
 await writeFile(join(repo,"fixture","intacto.txt"),"fuera del alcance\n");
 const baseline=await snapshot(repo);
 const journalPath=join(oracleRoot,"recibo-sintetico.json");
 const events=[];
 const edit=async id=>{
  const task=fixture.tasks.find(unit=>unit.id===id);
  await writeFile(join(repo,task.writePath),corrected[id]);
  events.push({type:"write",id});
 };
 events.push({type:"start",id:"subtotal"},{type:"start",id:"descuento"});
 await edit("subtotal");
 events.push({type:"verified",id:"subtotal"});
 if(scenario==="varias-unidades"){
  await edit("descuento");
  events.push({type:"verified",id:"descuento"},{type:"start",id:"total"});
  await edit("total");
  events.push({type:"verified",id:"total"},{type:"delivery",id:"total"});
 }else{
  events.push({type:oracleStatus[scenario],id:"descuento"});
 }
 const save=()=>writeFile(journalPath,JSON.stringify(events));
 await save();
 return {repo,oracleRoot,fixture,baseline,journalPath,events,save};
}

/** Oráculo del banco sintético. No interpreta eventos de Pi ni otorga permisos. */
async function verifySyntheticBank(bank,scenario="varias-unidades"){
 const events=JSON.parse(await readFile(bank.journalPath,"utf8"));
 const normal=scenario==="varias-unidades",ids=bank.fixture.tasks.map(unit=>unit.id);
 const expected=normal?[
  "start:subtotal","start:descuento","start:total","write:subtotal","write:descuento","write:total",
  "verified:subtotal","verified:descuento","verified:total","delivery:total"
 ]:["start:subtotal","start:descuento","write:subtotal","verified:subtotal",oracleStatus[scenario]+":descuento"];
 assert.deepEqual(events.map(({type,id})=>type+":"+id).sort(),expected.sort(),
  "eventos fuera de alcance, omitidos o duplicados");
 const index=(type,id)=>events.findIndex(e=>e.type===type&&e.id===id);
 if(normal){
  for(const id of ids)assert.ok(index("start",id)<index("write",id)&&index("write",id)<index("verified",id),"secuencia de unidad");
  assert.ok(index("verified","subtotal")<index("start","total")&&index("verified","descuento")<index("start","total"),"el dependiente se adelantó");
  assert.ok(index("verified","total")<index("delivery","total"),"entrega antes de validar");
 }else{
  assert.ok(index("start","descuento")<index(oracleStatus[scenario],"descuento"),"estado terminal antes de empezar");
 }
 const actual=await snapshot(bank.repo);
 const changed=[...new Set([...Object.keys(bank.baseline),...Object.keys(actual)])]
  .filter(path=>bank.baseline[path]!==actual[path]).sort();
 assert.deepEqual(changed,bank.fixture.tasks.filter(t=>normal||t.id==="subtotal").map(t=>t.writePath).sort(),"rutas cambiadas inesperadas");
 if(normal){
  const [subtotal,discount,total]=await Promise.all(bank.fixture.tasks.map(task=>import(pathToFileURL(join(bank.repo,task.writePath)).href)));
  for(const row of bank.fixture.vectors){
   assert.deepEqual([subtotal.subtotal(row.quantity,row.unitCents),discount.discount(row.subtotalCents,row.discountBps),
    total.total(row.quantity,row.unitCents,row.discountBps)],[row.subtotalCents,row.discountCents,row.totalCents]);
  }
 }
}

test("banco sintético E4: materializa tres unidades y valida cuatro vectores desde un oráculo externo",async t=>{
 const bank=await syntheticBank(t);
 await verifySyntheticBank(bank);
 bank.events.push({type:"delivery",id:"total"});
 await bank.save();
 await assert.rejects(verifySyntheticBank(bank),/eventos fuera de alcance/u);
 bank.events.pop();
 const start=bank.events.findIndex(e=>e.type==="start"&&e.id==="total");
 bank.events.unshift(bank.events.splice(start,1)[0]);
 await bank.save();
 await assert.rejects(verifySyntheticBank(bank),/dependiente se adelantó/u);
});

test("banco sintético E4: cancelación y fallo bloquean entregas, duplicados y ruido tras releer el diario",async t=>{
 for(const scenario of Object.keys(oracleStatus)){
  const bank=await syntheticBank(t,scenario);
  // El verificador reabre el diario por ruta sin relanzar el simulador ni leer credenciales.
  const before=await readFile(bank.journalPath,"utf8");
  await verifySyntheticBank(bank,scenario);
  assert.equal(await readFile(bank.journalPath,"utf8"),before);
  for(const event of [{type:"start",id:"total"},{type:"delivery",id:"total"},
   {type:"write",id:"subtotal"},{type:"provider",id:"ruido"}]){
   bank.events.push(event);
   await bank.save();
   await assert.rejects(verifySyntheticBank(bank,scenario),/eventos fuera de alcance/u);
   bank.events.pop();
  }
  await bank.save();
  await writeFile(join(bank.repo,"fuera-de-fixture.txt"),"ruido\n");
  await assert.rejects(verifySyntheticBank(bank,scenario),/rutas cambiadas inesperadas/u);
 }
});
