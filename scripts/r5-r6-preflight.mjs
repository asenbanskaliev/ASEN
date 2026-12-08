/** Preflight R5/R6: calcula un plan. No importa Pi, lee secretos ni ejecuta procesos. */
import {pathToFileURL} from "node:url";

const SHA=/^[0-9a-f]{40}$/u;
const REFERENCE_SHA="ce64a9a708e50c0ca899c8023140e63f29f293e1";
const PI_VERSION="1.6.0";
const SCENARIOS=Object.freeze(["directo","investigacion","varias-unidades"]);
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

export function buildR5R6Plan(candidateSha,limits){
 if(typeof candidateSha!=="string"||!SHA.test(candidateSha))throw new TypeError("Se requiere el SHA completo y exacto del candidato");
 const r5=SCENARIOS.flatMap((scenario,index)=>[1,2,3].map(repetition=>{
  const systems=(index*3+repetition)%2===1?["asen","reference"]:["reference","asen"];
  return {scenario,repetition,runs:systems.map(system=>({
   id:scenario+"-"+repetition+"-"+system,system,commit:system==="asen"?candidateSha:REFERENCE_SHA
  }))};
 }));
 const r6=PLATFORMS.flatMap(platform=>MODES.map(mode=>({
  id:platform+"-"+PI_VERSION+"-"+mode,platform,mode,piVersion:PI_VERSION,candidateSha
 })));
 const spend=budget(limits,r5.reduce((count,pair)=>count+pair.runs.length,0),r6.length);
 return {
  schema:"asen.r5-r6-preflight/v1",candidateSha,referenceSha:REFERENCE_SHA,piVersion:PI_VERSION,
  r5:{kind:"benchmark-flow-with-independent-oracle",maxSecondsPerRun:480,pairs:r5},
  r6:{kind:"model-host-matrix",maxSecondsPerCell:120,cells:r6},
  excludedEvidence:[
   {id:"P16-44812419140",scope:"benchmark histórico RPC de sólo lectura",reuseAsCandidateEvidence:false,repeat:false},
   {id:"P16-44811868817",scope:"sesión histórica ya incorporada en P16",reuseAsCandidateEvidence:false,repeat:false},
   {id:"R6-HOST-ZERO-MODEL",scope:"matriz sin llamadas, ya separada en CI",reuseAsCandidateEvidence:false,repeat:false}
  ],
  budget:spend,
  stopConditions:[
   "Falta acreditar modalidad sin coste incremental o presupuesto aprobado para la tarifa efectiva",
   "El SHA, Pi, modelo, esfuerzo, herramientas, permisos o digest de entrada no coinciden",
   "Hay un fallo, omisión, recibo incompleto o exceso de solicitudes, tokens o tiempo",
   "Se intenta repetir un caso histórico o inferir una aceptación a partir de este plan"
  ],
  syntheticPlanOnly:true,providerExperimentExecuted:false,authorizedToExecute:false,globalFull:false
 };
}

export function main(args){
 if(!Array.isArray(args)||!(args.length===1||args.length===3&&args[1]==="--limits-json"))
  throw new TypeError("Uso: node scripts/r5-r6-preflight.mjs <sha-completo> [--limits-json '<cotas>']");
 let limits;
 if(args.length===3){
  if(typeof args[2]!=="string"||args[2].length>4096)throw new TypeError("JSON de cotas no válido");
  try{limits=JSON.parse(args[2]);}catch{throw new TypeError("JSON de cotas no válido");}
 }
 return buildR5R6Plan(args[0],limits);
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{process.stdout.write(JSON.stringify(main(process.argv.slice(2)),null,2)+"\n");}
 catch(error){process.stderr.write(error.message+"\n");process.exitCode=2;}
}
