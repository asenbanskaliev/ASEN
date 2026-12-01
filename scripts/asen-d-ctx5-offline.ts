/** CTX-5: comparación local reproducible de la guía, no de modelos ni facturación.
 * La referencia conserva la guía de plan con estado desconocido; la variante
 * usa el mismo compositor, modo y herramientas con ausencia de plan acreditada
 * por el escenario sintético. No es una comparación de dos versiones completas.
 */
import {pathToFileURL} from "node:url";
import {activeAsenRequestTools,addAsenRequestGuidance,ASEN_GUIDANCE_TODO_TOOLS,ASEN_REQUEST_GUIDANCE_SECTION,ASEN_EXPLORATION_BUDGET_SECTION} from "../src/runtime/ui/request-guidance.js";
import {ASEN_PLAN_REQUEST_TOOL} from "../src/runtime/lifecycle/natural-plan-tool.js";

const selections=[
 {name:"sin-herramientas",tools:[]},
 {name:"plan",tools:[ASEN_PLAN_REQUEST_TOOL]},
 {name:"explorer",tools:["asen_agent_start"]},
 {name:"plan-explorer",tools:[ASEN_PLAN_REQUEST_TOOL,"asen_agent_start"]},
 {name:"explorer-todo",tools:["asen_agent_start",...ASEN_GUIDANCE_TODO_TOOLS]},
 {name:"plan-explorer-todo",tools:[ASEN_PLAN_REQUEST_TOOL,"asen_agent_start",...ASEN_GUIDANCE_TODO_TOOLS]},
] as const;
const bytes=(text:string)=>Buffer.byteLength(text,"utf8");
export function compareContextOffline(){
 const pairs=[];
 for(const delegationMode of ["organic","full-delegation"] as const){
  for(const selection of selections){
   for(const overBudget of [false,true]){
    const tools=activeAsenRequestTools(selection.tools);
    const baseline:Record<string,string>={authority:"sin permiso heredado"};
    const optimized={...baseline};
    addAsenRequestGuidance({sections:baseline},tools,overBudget,{delegationMode});
    addAsenRequestGuidance({sections:optimized},tools,overBudget,{delegationMode,activePlan:false});
    const before=baseline[ASEN_REQUEST_GUIDANCE_SECTION]??"",after=optimized[ASEN_REQUEST_GUIDANCE_SECTION]??"";
    const baselineBytes=bytes(before)+bytes(baseline[ASEN_EXPLORATION_BUDGET_SECTION]??"");
    const optimizedBytes=bytes(after)+bytes(optimized[ASEN_EXPLORATION_BUDGET_SECTION]??"");
    const eligible=tools.plan&&tools.agent&&tools.todo===true;
    // Solo se retira el módulo active-plan al conocer la ausencia del plan.
    // La recuperación de tareas enlazadas debe permanecer.
    const expected=eligible?before.split("\n\n").slice(0,-1).join("\n\n"):before;
    if(after!==expected||baseline.authority!==optimized.authority||
       baseline[ASEN_EXPLORATION_BUDGET_SECTION]!==optimized[ASEN_EXPLORATION_BUDGET_SECTION]||
       (eligible&&(!after.includes("asen_todo_inspect_interrupted_write")||!after.includes("fresh plan plus a new explicit write authorization")))||
       optimizedBytes>baselineBytes)throw new Error("CTX-5: regresión de composición o autoridad");
    const restored={...optimized};
    addAsenRequestGuidance({sections:restored},tools,overBudget,{delegationMode});
    if(restored[ASEN_REQUEST_GUIDANCE_SECTION]!==baseline[ASEN_REQUEST_GUIDANCE_SECTION]||
       restored[ASEN_EXPLORATION_BUDGET_SECTION]!==baseline[ASEN_EXPLORATION_BUDGET_SECTION]||
       restored.authority!==baseline.authority)throw new Error("CTX-5: reversión incorrecta");
    pairs.push({delegationMode,selection:selection.name,overBudget,baselineBytes,optimizedBytes,savedBytes:baselineBytes-optimizedBytes,eligible});
   }
  }
 }
 return {schema:"asen.ctx5-offline/v1",measurement:"utf8-guidance-bytes-only",scenario:"confirmed-no-active-plan",pairs,
  providerCalls:0,modelTokens:null,costUsd:null,modelDurationMs:null,acceptance:"not-accepted",globalFull:false} as const;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)console.log(JSON.stringify(compareContextOffline(),null,2));
