import {randomUUID} from "node:crypto";
import type {ToolDefinition} from "@earendil-works/pi-coding-agent";

export const ASEN_PLAN_REQUEST_TOOL="asen_plan_request";
const planKeys=["instruction","intent","scope","writes","riskOperations","session","testing","review","unresolvedDecisions"] as const;
const intent={type:"string",enum:["implementation","analysis","incident","verification","defect"]};
const scope={oneOf:[
 {type:"object",additionalProperties:false,required:["kind","expectedPaths"],properties:{kind:{type:"string",const:"known"},expectedPaths:{type:"array",items:{type:"string",minLength:1,maxLength:4096},maxItems:256}}},
 {type:"object",additionalProperties:false,required:["kind","reason"],properties:{kind:{type:"string",const:"unknown"},reason:{type:"string",minLength:1,maxLength:2048}}}
]};
const writes={type:"array",maxItems:256,items:{type:"object",additionalProperties:false,required:["path","changeKind"],properties:{path:{type:"string",minLength:1,maxLength:4096},changeKind:{type:"string",enum:["behavior","schema","security","configuration","migration","documentation","format","generated"]}}}};
const riskOperations={type:"array",maxItems:32,items:{type:"string",enum:["destructive_git","external_write","credential_or_auth","security_boundary","concurrent_shared_state"]}};
const namedRisks={type:"array",maxItems:6,items:{type:"object",additionalProperties:false,required:["item","reason"],properties:{item:{type:"integer",minimum:1,maximum:6},reason:{type:"string",minLength:1,maxLength:500}}}};
const session={type:"object",additionalProperties:false,required:["estimatedMinutes","continuation"],properties:{estimatedMinutes:{type:"integer",minimum:0,maximum:100000},continuation:{type:"boolean"}}};
const testing={oneOf:[
 {type:"object",additionalProperties:false,required:["kind"],properties:{kind:{type:"string",const:"required"}}},
 {type:"object",additionalProperties:false,required:["kind","reason"],properties:{kind:{type:"string",const:"n_a"},reason:{type:"string",minLength:1,maxLength:2048}}}
]};
const review={type:"object",additionalProperties:false,required:["kind","estimatedMinutes"],properties:{kind:{type:"string",enum:["none","ordinary","dual_explicit"]},estimatedMinutes:{type:"integer",minimum:0,maximum:100000}}};
const unresolvedDecisions={type:"array",maxItems:64,items:{type:"string",minLength:1,maxLength:2048}};
const taskUnits={type:"array",maxItems:32,items:{type:"object",additionalProperties:false,required:["id","objective","estimatedMinutes","dependsOn"],properties:{
 id:{type:"string",minLength:1,maxLength:100},objective:{type:"string",minLength:1,maxLength:500},
 estimatedMinutes:{type:"integer",minimum:0,maximum:100000},
 dependsOn:{type:"array",maxItems:32,items:{type:"string",minLength:1,maxLength:100}},
 writePaths:{type:"array",minItems:1,maxItems:256,items:{type:"string",minLength:1,maxLength:1024}}
}}};

function exactPlanKeys(value:unknown):readonly string[]{
 return [...planKeys,...(Object.hasOwn(value??{},"namedRisks")?["namedRisks"]:[]),...(Object.hasOwn(value??{},"taskUnits")?["taskUnits"]:[])];
}
function assertExactRequest(value:unknown):asserts value is Record<(typeof planKeys)[number],unknown>{
 const keys=exactPlanKeys(value);
 if(!value||typeof value!=="object"||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype||Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))throw new Error("ASEN plan request is incomplete; inspect the project and resolve material uncertainty before planning.");
}

function userSummary(value:unknown):string{
 if(!value||typeof value!=="object"||Array.isArray(value))return "ASEN could not prepare a readable plan.";
 const plan=value as {status?:unknown;route?:unknown;risk?:unknown;verification?:unknown;requiredAgentRoles?:unknown;executablePlan?:{tasks?:unknown};persistence?:{status?:unknown};execution?:{started?:unknown;authorized?:unknown};additionalPaths?:unknown};
 if(plan.persistence?.status==="already-planned")return "Este mismo plan ya se guardó para esta petición y este candidato. No se crearon tareas ni se lanzó otro agente. Continúa con el plan existente sin volver a solicitarlo.";
 if(plan.status==="needs-scope-approval"){
  const paths=Array.isArray(plan.additionalPaths)?plan.additionalPaths.filter((p):p is string=>typeof p==="string"):[];
  return `El plan pide modificar archivos fuera del ámbito original: ${paths.join(", ")}. No he iniciado agentes ni autorizado escrituras. Es necesaria la aprobación expresa de esos archivos y un plan nuevo.`;
 }
 if(plan.status==="needs-verified-facts")return "ASEN needs more information before it can prepare a safe plan. I will ask only about decisions that cannot be inferred from the request or project.";
 if((value as {inlineClarification?:unknown}).inlineClarification===true)return plan.risk==="high"?"La petición cruza un límite de riesgo alto. No inicies tareas ni escribas; explica brevemente en lenguaje normal qué control falta y espera la siguiente instrucción, sin pedir comandos ni datos internos.":"Falta una decisión importante. Haz un único mensaje breve en esta conversación; agrupa en él las decisiones relacionadas que necesiten respuesta y no preguntes por datos que puedas deducir del proyecto. Cuando responda, vuelve a evaluar la petición. No guardes una tarea pendiente ni pidas comandos, JSON o IDs.";
 if((value as {inlineContinuation?:unknown}).inlineContinuation===true)return "La petición es acotada: continúa en esta misma conversación de Pi. No guardes una tarea Todo, no pidas al usuario ejecutar comandos ni detalles internos de planificación. No se lanzó ningún agente.";
 if((value as {partitionExecution?:unknown}).partitionExecution==="supervised-worktrees-required"){
  const graph=Array.isArray(plan.executablePlan?.tasks)?plan.executablePlan!.tasks as Array<{title?:string;dependsOn?:unknown[];writeSurfaces?:string[]}>:[];
  const prepared=(value as {worktreePreparation?:{status?:string;reason?:string}}).worktreePreparation;
  const preparation=prepared?.status==="prepared"?"Las dos carpetas Git aisladas ya están preparadas.":
   prepared?.status==="declined"?"Se ha rechazado la preparación de carpetas; no se ha iniciado ningún Writer.":
   prepared?.status==="blocked"||prepared?.status==="blocked-needs-review"?"La preparación está bloqueada. "+(prepared.reason??"Revisar el lote antes de continuar."):
   "La preparación de carpetas requiere una sesión Pi interactiva.";
  const child=(value as {childPreparation?:{status?:string;reason?:string}}).childPreparation;
  const launch=(value as {supervisedLaunch?:{status?:string;started?:unknown[];reason?:string;reasons?:string[]}}).supervisedLaunch;
  const childMessage=child?.status==="prepared"?"Las sesiones Pi hijas nativas y sus tareas están guardadas.":
   child?.status==="partial-needs-review"?"La preparación de hijos quedó parcial; no se repite automáticamente. "+(child.reason??""):
   child?.status==="blocked"||child?.status==="blocked-needs-review"?"Preparación de hijos bloqueada. "+(child.reason??"Inspeccionar el lote.")+ " No repetir automáticamente.":
   child?.status==="declined"?"Se rechazó preparar las sesiones hijas.":"Las sesiones hijas todavía no están preparadas.";
  const launchMessage=launch?.status==="started"&&launch.started?.length===2?
   "El despachador ha admitido los dos Writers con permiso exacto. Pueden estar en cola; todavía no se ha acreditado el inicio de ambos procesos Pi.":
   launch?.status==="partial-needs-review"||plan.execution?.started==="unknown"?
   "Hay un resultado parcial o incierto de lanzamiento; revisar los registros antes de continuar. "+(launch?.reason??launch?.reasons?.join("; ")??""):
   launch?.status==="blocked"?"Supervisión bloqueada. "+(launch.reason??launch.reasons?.join("; ")??"Inspeccionar el lote."):
   launch?.status==="declined"?"Se rechazó el permiso de escritura del lote. No se iniciaron Writers.":
   "No consta un lanzamiento autorizado de Writers.";
  return ["ASEN ha dividido el trabajo en unidades ODD con ámbitos separados.",
   ...graph.map(task=>`${task.title??"Unidad"} — ${task.dependsOn?.length?"espera la integración de sus dependencias":"preparable en una carpeta Git aislada"} — archivos: ${task.writeSurfaces?.join(", ")??""}`),
   plan.persistence?.status==="saved"?"Las tareas están guardadas.":"La división aún no se ha guardado.",
   preparation,
   childMessage,launchMessage,
   "Las unidades dependientes requieren integrar los cambios y preparar un candidato nuevo."].join("\n");
 }
 const tasks=Array.isArray(plan.executablePlan?.tasks)?plan.executablePlan!.tasks as Array<{role?:unknown;title?:unknown;status?:unknown;dependsOn?:unknown;writeSurfaces?:unknown}>:[];
 const routeLabel:Record<string,string>={direct:"trabajo acotado en la sesión actual",plan:"aclaración pendiente",orchestrate:"trabajo coordinado",incident:"atención de incidencia",verify:"verificación independiente"};
 const riskLabel:Record<string,string>={low:"riesgo bajo",medium:"riesgo medio",high:"riesgo alto",unknown:"riesgo por determinar"};
 const roleLabel:Record<string,string>={primary:"Trabajo en la sesión principal",explorer:"Exploración del proyecto",worker:"Aplicación del cambio",reviewer:"Revisión del cambio",verifier:"Verificación independiente",clarifier:"Aclaración pendiente"};
 const delegatedDirect=plan.route==="direct"&&tasks.some(task=>task.role==="worker");
 const lines=[`ASEN preparó un plan de ${delegatedDirect?"cambio delegado a un agente":routeLabel[String(plan.route)]??"trabajo acotado"}${plan.risk?` (${riskLabel[String(plan.risk)]??"riesgo por determinar"})`:""}.`,...tasks.map((task,index)=>{
  const role=typeof task.role==="string"?task.role:"task",title=roleLabel[role]??(typeof task.title==="string"?task.title:"Tarea"),surfaces=Array.isArray(task.writeSurfaces)?task.writeSurfaces.filter((item):item is string=>typeof item==="string"):[];
  return `${index+1}. ${title}${surfaces.length?` — archivos propuestos: ${surfaces.join(", ")}`:""}`;
 })];
 const hasReview=tasks.some(task=>task.role==="reviewer"),hasVerifier=tasks.some(task=>task.role==="verifier");
 lines.push(hasReview&&hasVerifier?"El plan incluye revisión del cambio y verificación independiente.":hasReview?"El plan incluye revisión del cambio; no incluye verificación independiente.":hasVerifier?"El plan incluye verificación independiente; no incluye revisión del cambio.":"El plan no incluye revisión ni verificación independiente.");
 lines.push(plan.persistence?.status==="saved"?"El plan quedó guardado para esta sesión.":"No se pudo guardar el plan en las tareas de esta sesión.");
 lines.push(plan.execution?.started===false?"No se ha iniciado ningún trabajo ni se han concedido permisos; el plan espera una aclaración o una autorización.":plan.execution?.authorized===true?"El escritor se inició con autorización explícita limitada a los archivos indicados; los pasos posteriores siguen las dependencias del plan.":"Se inició una tarea de solo lectura. Las escrituras siguen necesitando autorización explícita.");
 return lines.join("\n");
}

/** Registers the model-facing intake bridge. ODD facts are generated inside Pi, not authored by the user. */
export function registerAsenPlanRequestTool(
 pi:{registerTool?:(tool:ToolDefinition<any>)=>void},
 prepare:(argumentsJson:string,context:any,signal?:AbortSignal)=>Promise<string>,
 taskIdentity:()=>string=()=>`task-${randomUUID()}`,
):void{
 pi.registerTool?.({
  name:ASEN_PLAN_REQUEST_TOOL,label:"Prepare ASEN task plan",
  description:"Turn the user's ordinary-language project request into a validated ASEN plan. Inspect the project first; derive these ODD facts yourself, never ask the user to write JSON or supply internal IDs. Cuando haya unidades funcionales sustanciales realmente independientes, incluye su objetivo, estimación y dependencias en taskUnits; no infieras independencia por la cantidad de archivos. Si conoces las rutas exactas de escritura de todas las unidades, añade writePaths en cada unidad, incluyendo sus pruebas y documentación, sin solapes ni omisiones. La partición se materializa cuando sus controles lo permiten. Bounded requests stay in chat only when the active mode permits direct work; full delegation routes every proposed write through a scoped Writer. Material clarifications are asked in chat without parking a task; coordinated work is persisted and may start dependency-ready read-only steps. ASEN never grants write permission; every writer needs fresh exact Pi approval. Review and independent verification are included only when present in the issued plan; completion requires explicit user acceptance after reviewing available results.",
  executionMode:"sequential",
  parameters:{type:"object",additionalProperties:false,required:[...planKeys],properties:{instruction:{type:"string",minLength:1,maxLength:8192},intent,scope,writes,riskOperations,namedRisks,session,testing,review,unresolvedDecisions,taskUnits}},
  execute:async(_callId,params,signal,_update,context)=>{
   if(signal?.aborted)throw Error("Planificación cancelada antes de preparar el trabajo");
   assertExactRequest(params);
   const id=taskIdentity();if(!id||id.trim()!==id)throw new Error("ASEN could not create an internal task identity.");
   const argumentsJson=JSON.stringify({...params,taskIdentity:id});
   const raw=await prepare(argumentsJson,context,signal);
   let parsed:unknown;try{parsed=JSON.parse(raw);}catch{throw new Error("ASEN returned an invalid planning result.");}
   return {content:[{type:"text",text:userSummary(parsed)}],details:parsed};
  },
 });
}

