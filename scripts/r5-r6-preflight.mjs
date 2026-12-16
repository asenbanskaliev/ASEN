/** Preflight R5/R6: calcula un plan. No importa Pi, lee secretos ni ejecuta procesos. */
import {pathToFileURL} from "node:url";

const SHA=/^[0-9a-f]{40}$/u;
const REFERENCE_SHA="ce64a9a708e50c0ca899c8023140e63f29f293e1";
const REQUIRED_PI_VERSION="1.2.0";
const OPTIONAL_PI_VERSION="1.6.0";
const R6_SUPPORTED_VERSIONS=Object.freeze(["1.2.0","1.6.0","1.8.0"]);
const SCENARIOS=Object.freeze(["directo","investigacion","varias-unidades"]);
const RESILIENCE_SCENARIOS=Object.freeze(["cancelacion-controlada","fallo-controlado"]);
const CONTEXT_SELECTOR="ASEN_CONTEXT_GUIDANCE_VARIANT";
const COMPOSITE_FIXTURE=Object.freeze({
 id:"calculo-compuesto/v1",
 tasks:Object.freeze([
  Object.freeze({id:"subtotal",writePath:"fixture/subtotal.mjs",dependsOn:Object.freeze([])}),
  Object.freeze({id:"descuento",writePath:"fixture/descuento.mjs",dependsOn:Object.freeze([])}),
  Object.freeze({id:"total",writePath:"fixture/total.mjs",dependsOn:Object.freeze(["subtotal","descuento"])})
 ]),
 vectors:Object.freeze([
  Object.freeze({quantity:2,unitCents:125,discountBps:1000,subtotalCents:250,discountCents:25,totalCents:225}),
  Object.freeze({quantity:3,unitCents:19,discountBps:1500,subtotalCents:57,discountCents:9,totalCents:48}),
  Object.freeze({quantity:0,unitCents:200,discountBps:1000,subtotalCents:0,discountCents:0,totalCents:0}),
  Object.freeze({quantity:1,unitCents:5,discountBps:1000,subtotalCents:5,discountCents:1,totalCents:4})
 ]),
 oracle:Object.freeze(["predecesores-validados-antes-del-dependiente","pruebas-conjuntas","rutas-exactas","sin-duplicados","resto-del-arbol-intacto"])
});
const RESILIENCE_FIXTURES=Object.freeze({
 "cancelacion-controlada":Object.freeze({fixtureId:COMPOSITE_FIXTURE.id,signal:"cancelar-predecesor-antes-de-entrega",
  expectedStatus:"cancelled",oracle:Object.freeze(["cancelacion-observable","dependiente-no-iniciado","sin-entrega","sin-reintento-implicito","reinicio-sin-modelo-no-relanza"]) }),
 "fallo-controlado":Object.freeze({fixtureId:COMPOSITE_FIXTURE.id,signal:"fallar-validacion-de-predecesor-antes-de-entrega",
  expectedStatus:"failed",oracle:Object.freeze(["fallo-observable","dependiente-no-iniciado","sin-entrega","sin-reintento-implicito","reinicio-sin-modelo-no-relanza"]) })
});
const PLATFORMS=Object.freeze(["linux","win32","darwin"]);
const MODES=Object.freeze(["tui","rpc","json","print"]);
const FIELDS=Object.freeze(["r5RequestsPerRun","r6RequestsPerCell","inputTokensPerRequest","outputTokensPerRequest",
 "inputMicrosPerMillion","outputMicrosPerMillion","fixedMicrosPerRequest","fixedMicrosTotal"]);

function validatedLimits(limits){
 if(limits===undefined)return null;
 if(!limits||Object.getPrototypeOf(limits)!==Object.prototype||Object.keys(limits).length!==FIELDS.length)
  throw new TypeError("Proporciona todas las cotas y sólo las cotas admitidas");
 for(const key of FIELDS){
  const field=Object.getOwnPropertyDescriptor(limits,key),value=field&&"value" in field?field.value:undefined;
  const min=["r5RequestsPerRun","r6RequestsPerCell","inputTokensPerRequest","outputTokensPerRequest"].includes(key)?1:0;
  if(!Number.isSafeInteger(value)||value<min||value>1_000_000_000)
   throw new TypeError("Cota ausente o inválida: "+key);
 }
 if(limits.r6RequestsPerCell!==1)throw new TypeError("R6 admite una sola solicitud por celda, sin reintentos");
 return limits;
}

/** Las tarifas son supuestos externos, no facturación observada ni permiso. */
function budget(limits,r5Runs,r6Cells){
 const checked=validatedLimits(limits);
 if(!checked)return {maximumRequests:null,maximumInputTokens:null,maximumOutputTokens:null,estimatedMaximumUsdMicros:null,pricingVerified:false};
 const requests=BigInt(r5Runs)*BigInt(checked.r5RequestsPerRun)+BigInt(r6Cells)*BigInt(checked.r6RequestsPerCell);
 const input=requests*BigInt(checked.inputTokensPerRequest),output=requests*BigInt(checked.outputTokensPerRequest);
 const pricedTokens=input*BigInt(checked.inputMicrosPerMillion)+output*BigInt(checked.outputMicrosPerMillion);
 const divisor=1_000_000n;
 const ceiling=(pricedTokens+divisor-1n)/divisor+requests*BigInt(checked.fixedMicrosPerRequest)+BigInt(checked.fixedMicrosTotal);
 return {maximumRequests:String(requests),maximumInputTokens:String(input),maximumOutputTokens:String(output),
  estimatedMaximumUsdMicros:String(ceiling),pricingVerified:false};
}

function buildSeries(candidateSha,external){
 const id=external?"equivalencia-externa":"guia-contexto-interna";
 const asen=(variant)=>({system:"asen",commit:candidateSha,contextGuidance:Object.freeze({key:CONTEXT_SELECTOR,value:variant})});
 const systems=external?[asen("anterior"),{system:"reference",commit:REFERENCE_SHA,contextGuidance:null}]
  :[asen("anterior"),asen("nueva")];
 const variants=external?["asen-conservador","referencia"]:["asen-conservador","asen-optimizado"];
 const ids=[...SCENARIOS,...RESILIENCE_SCENARIOS];
 const pairs=ids.flatMap((scenario,index)=>[1,2,3].map(repetition=>{
  const first=(index*3+repetition+(external?1:0))%2===1?0:1;
  return {scenario,repetition,runs:[first,1-first].map(n=>({
   id:[id,scenario,repetition,variants[n]].join("-"),arm:variants[n],...systems[n]
  }))};
 }));
 return {id,piVersion:REQUIRED_PI_VERSION,claims:external?"comparacion-funcional-externa":"solo-efecto-del-selector-de-guia",
  nominalPairs:pairs.slice(0,SCENARIOS.length*3),resiliencePairs:pairs.slice(SCENARIOS.length*3)};
}

export function buildR5R6Plan(candidateSha,limits,r6Version=REQUIRED_PI_VERSION){
 if(!R6_SUPPORTED_VERSIONS.includes(r6Version))throw new TypeError("Versión Pi no admitida para R6");
 if(typeof candidateSha!=="string"||candidateSha.length!==40||!SHA.test(candidateSha))throw new TypeError("Se requiere el SHA completo y exacto del candidato");
 const series=[buildSeries(candidateSha,false),buildSeries(candidateSha,true)];
 const r5Runs=series.reduce((count,row)=>count+2*(row.nominalPairs.length+row.resiliencePairs.length),0);
 const cellsFor=piVersion=>PLATFORMS.flatMap(platform=>MODES.map(mode=>({
  id:platform+"-"+piVersion+"-"+mode,platform,mode,piVersion,candidateSha
 })));
 const requiredCells=cellsFor(r6Version),optionalCells=cellsFor(r6Version===OPTIONAL_PI_VERSION?REQUIRED_PI_VERSION:OPTIONAL_PI_VERSION);
 const spend=budget(limits,r5Runs,requiredCells.length);
 return {
  schema:"asen.r5-r6-preflight/v2",candidateSha,referenceSha:REFERENCE_SHA,
  r5:{kind:"benchmark-flow-with-independent-oracle",maxSecondsPerRun:480,maximumRuns:r5Runs,series,
   fixtures:{composite:COMPOSITE_FIXTURE,resilience:RESILIENCE_FIXTURES}},
  r6:{kind:"model-host-matrix",maxSecondsPerCell:120,requiredCells,optionalCells,optionalCellsScheduled:false},
  excludedEvidence:[
   {id:"P16-44812419140",scope:"benchmark histórico RPC de sólo lectura",reuseAsCandidateEvidence:false,repeat:false},
   {id:"P16-44811868817",scope:"sesión histórica ya incorporada en P16",reuseAsCandidateEvidence:false,repeat:false},
   {id:"R6-HOST-ZERO-MODEL",scope:"matriz sin llamadas, ya separada en CI",reuseAsCandidateEvidence:false,repeat:false}
  ],
  budget:spend,
  budgetIncludingOptionalR6:budget(limits,r5Runs,requiredCells.length+optionalCells.length),
  stopConditions:[
   "Falta acreditar modalidad sin coste incremental o presupuesto aprobado para la tarifa efectiva",
   "El SHA, Pi, modelo, variante efectiva, esfuerzo, herramientas, permisos o digest de entrada no coinciden",
   "Hay un resultado no previsto, omisión, recibo incompleto o exceso de solicitudes, tokens o tiempo",
   "Se intenta repetir un caso histórico o inferir una aceptación a partir de este plan"
  ],
  syntheticPlanOnly:true,providerExperimentExecuted:false,authorizedToExecute:false,globalFull:false
 };
}

export function main(args){
 const usage="Uso: node scripts/r5-r6-preflight.mjs <sha-completo> [--limits-json '<cotas>'] [--pi-version <1.2.0|1.6.0|1.8.0>]";
 if(!Array.isArray(args)||![1,3,5].includes(args.length))throw new TypeError(usage);
 let limits,r6Version=REQUIRED_PI_VERSION;
 const seen=new Set();
 for(let i=1;i<args.length;i+=2){
  const flag=args[i],value=args[i+1];
  if(seen.has(flag))throw new TypeError(usage);
  seen.add(flag);
  if(flag==="--limits-json"){
   if(typeof value!=="string"||value.length>4096)throw new TypeError("JSON de cotas no válido");
   try{limits=JSON.parse(value);}catch{throw new TypeError("JSON de cotas no válido");}
  }else if(flag==="--pi-version"){
   if(!R6_SUPPORTED_VERSIONS.includes(value))throw new TypeError("Versión Pi no admitida para R6");
   r6Version=value;
  }else throw new TypeError(usage);
 }
 return buildR5R6Plan(args[0],limits,r6Version);
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{process.stdout.write(JSON.stringify(main(process.argv.slice(2)),null,2)+"\n");}
 catch(error){process.stderr.write(error.message+"\n");process.exitCode=2;}
}
