import {compactionPressureLabel} from "./compaction-pressure.js";
import type {PublicAgentRecord} from "../agents/agent-lifecycle.js";
import type {TodoItem} from "../lifecycle/todo-store.js";
import type {TaskEvent} from "../task-replay.js";
import type {BackgroundJobSnapshot} from "../agents/background-jobs.js";
import {projectJobMetadata,jobInspectionLabel,isObservedActiveJob} from "../agents/job-inspect.js";
import {sanitizeTerminalText,truncateForTerminal,visibleWidth} from "../responsive-layout.js";
import type {HostStatusProjection} from "./host-status-projection.js";
import type {IntegrationProfileInspection} from "./integration-profile-inspection.js";
import type {AgentFlowPanelObservation} from "./agent-flow-panel-source.js";

/** Read-only Pi UI projection: never grants a role, launches an agent, or replays a message. */
export const ASEN_PANEL_SECTIONS=["TODOS","JOBS","AGENTS","CHANGES","REVIEW","INTEGRATIONS"] as const;
export type AsenPanelSection=(typeof ASEN_PANEL_SECTIONS)[number];
export interface AsenPanelSnapshot{
 readonly todos:readonly (TodoItem&{current:TaskEvent})[];
 readonly todosObserved?:boolean;
 /** La lectura viva falló: nunca representar listas vacías como cero confirmado. */
 readonly activityUnavailable?:boolean;
 readonly agents:readonly PublicAgentRecord[];
 readonly jobs:readonly BackgroundJobSnapshot[];
 readonly changes?:{readonly branch:string;readonly files:number;readonly lastInspected?:true};
 readonly profile?:string;
 readonly permission?:string;
 readonly model?:string;
 readonly effort?:string;
 readonly contextPercent?:number;
 /** Explicit observation state is additive; legacy snapshots retain omission semantics. */
 readonly hostStatus?:HostStatusProjection;
 readonly integrationInspection?:IntegrationProfileInspection;
 readonly cost?:number;
 readonly subscription?:boolean;
 readonly integrationStates?:readonly string[];
 readonly review?:{readonly pending:number;readonly label?:string};
 /** Optional bounded observation, absent is not evidence of zero work. */
 readonly agentFlow?:AgentFlowPanelObservation;
 readonly agentFlowUnavailable?:boolean;
}
const clean=(value:string,max=200)=>sanitizeTerminalText(value).replace(/\s+/gu," ").trim().slice(0,max);
const fit=(value:string,width:number)=>truncateForTerminal(value,Math.max(1,width));
const glyph=(state:string):string=>({
 planned:"○",running:"◐",succeeded:"◇",blocked:"⊘",done:"✓",cancelled:"✕",
 queued:"○",completed:"✓",failed:"✗",interrupted:"!",stopped:"■",timed_out:"⌛",
} as Record<string,string>)[state]??"·";
const unfinishedTodo=new Set(["planned","running","succeeded","blocked"]);
/** What an elevated mode means; stated once in Integrations while the status bar owns the mode banner. */
export const ASEN_PERMISSION_MODE_MEANINGS:Readonly<Record<string,string>>=Object.freeze({
 normal:"",
 auto:"independent classifier checks each action · extra inference cost · hard safety and consent remain",
 yolo:"standing permission for ordinary primary work · destructive confirmations remain",
 "super-yolo":"no routine permission prompts · sensitive-path and critical guards remain",
});
export function derivePanelReview(snapshot:AsenPanelSnapshot):{pending:number;known:boolean}{
 // Un recibo de revisión anterior no demuestra que la lectura presente siga viva.
 if(snapshot.activityUnavailable)return {pending:0,known:false};
 const explicit=snapshot.review?.pending;
 if(typeof explicit==="number"&&Number.isSafeInteger(explicit)&&explicit>=0)return {pending:explicit,known:true};
 if(snapshot.todosObserved!==true)return {pending:0,known:false};
 return {pending:snapshot.todos.filter(todo=>todo.current.state==="succeeded"||
  todo.current.state==="blocked"&&todo.current.reason==="Linked review result requires explicit user acceptance").length,known:true};
}
function count(snapshot:AsenPanelSnapshot,section:AsenPanelSection):string{
 if(snapshot.activityUnavailable&&(section==="TODOS"||section==="JOBS"||section==="AGENTS"))return "unavailable";
 const trustedFlow=snapshot.agentFlowUnavailable?undefined:snapshot.agentFlow;
 const linked=trustedFlow?.overview.totalTasks??0;
 const childRunning=trustedFlow?.overview.tasks.filter(t=>t.workerObserved==="active").length??0;
 // Desconocer el estado de los hijos no equivale a observar cero hijos.
 const childUnknown=snapshot.agentFlowUnavailable===true;
 switch(section){
  case "TODOS":return snapshot.todos.filter(t=>t.current.state==="done").length+"/"+snapshot.todos.length+
   (childUnknown?" local · hijos no disponibles":linked?" local · "+linked+" linked":"");
  case "JOBS":return snapshot.jobs.filter(isObservedActiveJob).length+" running";
  case "AGENTS":return snapshot.agents.filter(a=>a.state==="running").length+
   (childUnknown?" local activos · hijos no disponibles":linked?" local running · "+childRunning+" child observed":" running");
  case "CHANGES":return (snapshot.changes?(snapshot.changes.lastInspected?"última consulta · ":"")+snapshot.changes.files+" files":"unavailable")+
   (childUnknown?" · cambios hijos no disponibles":linked?" · "+linked+" linked worktree tasks":"");
  case "REVIEW":{
   const review=derivePanelReview(snapshot),children=trustedFlow?.overview.stages["manual-review-required"]??0;
   const local=review.known?review.pending+" local":"unverified local";
   if(childUnknown)return local+" · hijos no disponibles";
   if(children)return (trustedFlow?.limited?"parcial · ":"")+local+" · "+children+" child needs review";
   if(trustedFlow?.limited)return "parcial · "+local+" · revisión hijos parcial";
   return review.known?(review.pending?review.pending+" needs review":"no pending results"):"unverified";
  }
  case "INTEGRATIONS":return snapshot.integrationInspection?"observed":snapshot.integrationStates?.length?snapshot.integrationStates.length+" reported":"unknown";
 }
}
/**
 * Summary views stay deliberately compact.  A caller that has entered one
 * section may request the bounded detail projection; it is still read-only
 * and never changes the underlying session state.
 */
export function renderAsenPanelSection(snapshot:AsenPanelSnapshot,section:AsenPanelSection,width=72,detail=false):readonly string[]{
 if(!Number.isSafeInteger(width)||width<12||width>1000)throw new Error("Invalid ASEN panel width");
 const out:string[]=[];
 // No combinar un error fresco de origen con observaciones anteriores de hijos.
 const trustedFlow=snapshot.agentFlowUnavailable?undefined:snapshot.agentFlow;
 if(snapshot.activityUnavailable&&(section==="TODOS"||section==="JOBS"||section==="AGENTS"||section==="REVIEW"))
  return Object.freeze([fit("  Actividad no disponible · datos pendientes de nueva lectura",width)]);
 const itemLimit=detail?100:12,secondaryLimit=detail?100:8;
 switch(section){
  case "TODOS":{
   const open=snapshot.todos.filter(t=>unfinishedTodo.has(t.current.state));
   if(!snapshot.todos.length)out.push(snapshot.agentFlowUnavailable?
    "No hay tareas locales · estado de tareas hijas no disponible":trustedFlow?.overview.totalTasks?
    "No local Todos · linked worktree tasks observed":"No tasks in this session");
   for(const item of open.slice(0,itemLimit)){
    const state=item.current.state==="succeeded"?"awaiting independent review":item.current.state;
    out.push(glyph(item.current.state)+" "+clean(item.title,240)+" ["+state+"]");
    if(item.current.state==="blocked"||item.current.state==="succeeded")
     out.push("  └ "+clean(item.current.reason||"Review required",200));
    if(item.current.state==="succeeded"&&item.plan?.role==="worker")
     out.push("  ↳ /asen-review todo "+clean(item.taskId,100)+" adaptive · consent required");
   }
   const done=snapshot.todos.filter(t=>t.current.state==="done").length;
   const cancelled=snapshot.todos.filter(t=>t.current.state==="cancelled").length;
   if(done)out.push("✓ "+done+" done");
   if(cancelled)out.push("✕ "+cancelled+" cancelled");
   if(open.length>itemLimit)out.push("… "+(open.length-itemLimit)+" more · /asen-todos");
   const flow=trustedFlow;
   if(flow?.overview.totalTasks){
    out.push("Linked source Todos: "+flow.overview.totalTasks+
     (flow.limited?" (latest worktree batches only)":""));
    for(const task of flow.overview.tasks.slice(0,detail?12:3))
     out.push("  ↳ "+clean(task.taskId,56)+" · "+task.stage+" · next "+task.nextAction);
    out.push("Read-only source worktree flow · /asen-worktrees status");
   }
   break;
  }
  case "JOBS":{
   const jobs=[...snapshot.jobs].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
   if(!jobs.length)out.push("No owned jobs");
   for(const job of jobs.slice(0,secondaryLimit)){
    const metadata=projectJobMetadata(job);
    out.push(glyph(metadata.state)+" "+jobInspectionLabel(metadata)+(metadata.provenance==="journal-historical"?" · historical":" · observed"));
   }
   out.push("Read-only tail · /asen-job-inspect [id] · bounded metadata and log tail");
   if(jobs.length>secondaryLimit)out.push("… "+(jobs.length-secondaryLimit)+" more");
   break;
  }
  case "AGENTS":{
   const priority:Record<string,number>={interrupted:0,running:1,queued:2,failed:3,cancelled:4,completed:5};
   const agents=[...snapshot.agents].sort((a,b)=>(priority[a.state]??9)-(priority[b.state]??9)||b.updatedAt.localeCompare(a.updatedAt));
   if(!agents.length)out.push(snapshot.agentFlowUnavailable?
    "Sin agentes locales · estado de agentes hijos no disponible":trustedFlow?.overview.totalTasks?
    "Sin agentes locales · tareas hijas vinculadas (ejecución sin acreditar)":"No agents · /asen-agents");
   for(const agent of agents.slice(0,secondaryLimit))out.push(glyph(agent.state)+" "+clean(agent.role,30)+" · "+agent.state+(agent.state==="interrupted"?" · inspect first":""));
   if(agents.length>secondaryLimit)out.push("… "+(agents.length-secondaryLimit)+" more · /asen-agents");
   // No real tokens/prices/model on the durable public agent record: never fabricate.
   if(trustedFlow?.overview.totalTasks){
    const flow=trustedFlow!.overview;
    out.push("Worktree Workers: "+flow.tasks.filter(task=>task.workerObserved==="active").length+" active observed · "+
     flow.stages["manual-review-required"]+" awaiting human review · "+
     flow.stages.blocked+" blocked");
    const queued=flow.tasks.filter(task=>task.workerObserved==="queued").length;
    if(queued)out.push("Agentes hijos observados en cola: "+queued);
    if(flow.stages["launch-unverified"])
     out.push("Lanzamientos sin verificar: "+flow.stages["launch-unverified"]+
      " · revisar registros e hijos · sin reintentos");
    const pinned=flow.tasks.filter(task=>task.modelRequested!=="unknown");
    if(pinned.length){
     out.push("Requested child models: "+pinned.length+" · actual still unknown");
     for(const task of pinned.slice(0,detail?6:2))
      out.push("  ↳ "+clean(task.taskId,48)+" · requested "+clean(task.modelRequested,85)+" · actual unknown");
    }
    const attempts=flow.tasks.filter(task=>task.supervisorClaimed===true).length;
    const collected=flow.tasks.filter(task=>task.receiptRecorded===true).length;
    if(attempts)out.push("Supervisor attempts recorded: "+attempts+" tasks · no automatic retry");
    if(collected)out.push("Collected Worker receipts: "+collected+" · human review required");
    out.push("Worktree actual model: unknown (no authenticated model receipt)");
   }
   break;
  }
  case "CHANGES":{
   const status=snapshot.changes;
   out.push(status?("Git "+(status.lastInspected?"última consulta (puede haber cambiado) · ":"")+
    clean(status.branch,48)+" · "+(status.files?status.files+" files":"clean")):"Git state unavailable");
   out.push(status&&status.files>0?"Panel: CHANGES + Enter to pick a file and preview its diff · /asen-changes-view":"Inspect read-only diffs with /asen-changes-view");
   if(snapshot.agentFlowUnavailable)out.push("Cambios de worktrees hijos: no disponibles · refrescar antes de revisar");
   if(trustedFlow?.overview.totalTasks){
    const flow=trustedFlow!.overview;
    const changed=flow.tasks.filter(task=>task.changeEvidence!=="clean").length;
    out.push("Linked worktrees: "+changed+"/"+flow.totalTasks+" with unverified changes or provenance");
    out.push("Inspect and reconcile manually · /asen-worktrees review · no auto-merge");
   }
   break;
  }
  case "REVIEW":{
   // The panel snapshot's Todos come from the scoped SessionTodoStore.  A
   // succeeded or blocked Todo is the only stored panel state that says its
   // result still needs review; no request, candidate, acknowledgement or
   // human-read state is inferred here.
   const {pending,known}=derivePanelReview(snapshot);
   const childReviews=trustedFlow?.overview.stages["manual-review-required"]??0;
   const partial=trustedFlow?.limited===true;
   out.push(!known?"Review state unverified · /asen-review":pending?"Results awaiting review · "+pending:
    childReviews||partial||snapshot.agentFlowUnavailable?"No pending local review results observed":"No pending review results observed");
   if(childReviews)out.push("Linked child results awaiting human review: "+childReviews+" · /asen-worktrees review · no auto-merge");
   if(partial)out.push("Linked child reviews: partial, latest batches only · /asen-worktrees review");
   else if(snapshot.agentFlowUnavailable)out.push("Linked child reviews: unavailable · refresh before deciding");
   out.push("Fix proposals: /asen-review fixes · read-only, no Writer authority");
   if(snapshot.review?.label)out.push(clean(snapshot.review.label,140));
   else if(pending)out.push(`${pending} stored Todo result${pending===1?"":"s"} awaiting review`);
   const oddWorkers=snapshot.todos.filter(todo=>todo.current.state==="succeeded"&&todo.plan?.role==="worker");
   if(oddWorkers.length){
    out.push("ODD Workers awaiting inspection: "+oddWorkers.length+" · actual model unknown");
    for(const todo of oddWorkers.slice(0,detail?8:3)){
     out.push("  /asen-review todo "+clean(todo.taskId,100)+" adaptive · needs consent");
     if(detail)out.push("  /asen-review todo "+clean(todo.taskId,100)+" 4r | judgment-day · new consent");
    }
    out.push("4R/JD: /asen-review workspace adaptive | judgment-day");
    out.push("Fix findings require new /asen-plan and fresh Writer consent");
   }
   break;
  }
  case "INTEGRATIONS":{
   if(trustedFlow?.overview.totalTasks)
    out.push("Cross-session ODD: linked flow observed · actual child model unknown");
   else if(snapshot.agentFlowUnavailable)
    out.push("Cross-session ODD: unavailable (no verified journal projection)");
   const inspection=snapshot.integrationInspection;
   if(inspection){
    const profiles=inspection.profiles,frozen=profiles.snapshot;
    out.push("Agent profile: "+(profiles.state==="unavailable"?"unavailable":frozen?`${frozen.active} (${frozen.source}; frozen in-process)`:"unknown"));
    out.push("Actual routing: unknown · connection: unknown");
    for(const route of profiles.routes)out.push(`${route.role}: ${route.source} · model ${route.model}`+(route.thinking?` · thinking ${route.thinking}`:"")+" · actual unknown");
    if(profiles.limited)out.push("Profile routes limited; not a complete inventory");
    const meaning=snapshot.permission?ASEN_PERMISSION_MODE_MEANINGS[snapshot.permission]:undefined;
    if(meaning)out.push(`permissions ${meaning}`);
    for(const [label,inventory] of [["Commands",inspection.commands],["Tools",inspection.tools]] as const){
     out.push(label+": "+(inventory.state==="empty"?"empty (no entries reported)":inventory.state));
     for(const entry of inventory.entries){
      const provenance=entry.provenance.source+(entry.provenance.scope?"/"+entry.provenance.scope:"");
      out.push(entry.name+(entry.namespace?` [${entry.namespace}]`:"")+` · ${entry.status} · ${provenance} · connection unknown`);
     }
     if(inventory.limited)out.push(label+" limited; not a complete inventory");
    }
    break;
   }
   out.push("Agent profile: "+(snapshot.profile?clean(snapshot.profile,80):"unknown"));
   out.push("Permission: "+(snapshot.permission?clean(snapshot.permission,40):"unknown"));
   if(snapshot.integrationStates?.length)out.push(...snapshot.integrationStates.slice(0,6).map(value=>clean(value,120)));
   else out.push("MCP and extension connections: unknown");
   break;
  }
 }
 return Object.freeze(out.map(value=>fit("  "+value,width)));
}
/** Resumen del lateral: inventario observado, no prueba de conexión. */
function renderIntegrationPanelSummary(snapshot:AsenPanelSnapshot,width:number):readonly string[]{
 const inspection=snapshot.integrationInspection;
 const summarize=(inventory:NonNullable<AsenPanelSnapshot["integrationInspection"]>["commands"])=>{
  if(inventory.state==="unavailable")return "?";
  if(inventory.state==="empty")return "0";
  if(inventory.limited&&!inventory.entries.length)return "parcial";
  return (inventory.limited?"≥":"")+inventory.entries.length;
 };
 const summary=inspection
  ?`Comandos: ${summarize(inspection.commands)} · Herram.: ${summarize(inspection.tools)}`
  :snapshot.integrationStates?.length?"Integraciones reportadas":"Inventario sin observar";
 const detail=width>=32?"Ver detalle · /asen-integrations":"/asen-integrations";
 return Object.freeze([fit("  "+summary,width),fit(width>=20?"  "+detail:detail,width)]);
}
function renderPanelOverviewSection(snapshot:AsenPanelSnapshot,section:AsenPanelSection,width:number,detail:boolean){
 return section==="INTEGRATIONS"?renderIntegrationPanelSummary(snapshot,width):renderAsenPanelSection(snapshot,section,width,detail);
}
export function renderAsenPanel(snapshot:AsenPanelSnapshot,width=72,collapsed:readonly AsenPanelSection[]=[],detail=false):readonly string[]{
 if(!Number.isSafeInteger(width)||width<12||width>1000)throw new Error("Invalid ASEN panel width");
 const lines:string[]=[];
 for(const section of ASEN_PANEL_SECTIONS){
  const open=!collapsed.includes(section);
  lines.push(fit((open?"▾ ":"▸ ")+section+" · "+count(snapshot,section),width));
  if(open)lines.push(...renderPanelOverviewSection(snapshot,section,width,detail));
 }
 return Object.freeze(lines);
}
export interface PanelSectionGroup{
 section:AsenPanelSection;
 start:number;
 end:number;
}
export interface PanelLayoutResult{
 lines:readonly string[];
 groups:readonly PanelSectionGroup[];
 loose:readonly number[];
}
export function renderAsenPanelWithLayout(snapshot:AsenPanelSnapshot,width=72,collapsed:readonly AsenPanelSection[]=[],detail=false):PanelLayoutResult{
 if(!Number.isSafeInteger(width)||width<12||width>1000)throw new Error("Invalid ASEN panel width");
 const lines:string[]=[],groups:PanelSectionGroup[]=[],loose:number[]=[];
 for(const section of ASEN_PANEL_SECTIONS){
  const open=!collapsed.includes(section);
  const start=lines.length;
  lines.push(fit((open?"▾ ":"▸ ")+section+" · "+count(snapshot,section),width));
  if(open)lines.push(...renderPanelOverviewSection(snapshot,section,width,detail));
  groups.push({section,start,end:lines.length});
 }
 return Object.freeze({lines:Object.freeze(lines),groups:Object.freeze(groups),loose:Object.freeze(loose)});
}
export interface EditorialRailRow{
 readonly text:string;
 readonly tone:"text"|"muted"|"warning";
}
export interface EditorialRailSection{
 readonly section:AsenPanelSection;
 readonly summary:EditorialRailRow;
 readonly rows:readonly EditorialRailRow[];
}
/** El lateral diario no es un volcado del inspector. Las seis secciones
 * conservan su detalle en el panel; aquí sólo entra actividad accionable. */
export function projectAsenEditorialRail(snapshot:AsenPanelSnapshot):readonly EditorialRailSection[]{
 const localMissing=snapshot.activityUnavailable===true;
 const childMissing=localMissing||snapshot.agentFlowUnavailable===true;
 const flow=childMissing?undefined:snapshot.agentFlow?.overview;
 const partial=!childMissing&&snapshot.agentFlow?.limited===true;
 const row=(text:string,tone:EditorialRailRow["tone"]="text"):EditorialRailRow=>({text,tone});
 const label=(text:string,max=100)=>fit(sanitizeTerminalText(text).replace(/\s+/gu," ").trim(),max);
 const section=(name:AsenPanelSection,summary:EditorialRailRow,rows:readonly EditorialRailRow[]=[]):EditorialRailSection=>({section:name,summary,rows});
 const childBadge=childMissing?" · hijos ?":partial?" · hijos parcial":"";
 const priority=(state:string)=>({
  blocked:0,failed:0,interrupted:0,timed_out:0,flooded:0,succeeded:1,running:2,queued:3,planned:4,
 } as Record<string,number>)[state]??9;
 const stateLabel=(state:string)=>({
  interrupted:"interrumpido",failed:"falló",timed_out:"agotó plazo",flooded:"salida limitada",
  running:"en marcha",queued:"en cola",
 } as Record<string,string>)[state]??"estado ?";
 const ordered=<T,>(items:readonly T[],state:(item:T)=>string)=>[...items].sort((a,b)=>priority(state(a))-priority(state(b)));

 // Se muestran primero bloqueos y resultados pendientes, después trabajo vivo.
 const todoKnown=!localMissing&&(snapshot.todosObserved===true||snapshot.todos.length>0);
 const todos=todoKnown?snapshot.todos:[];
 const open=ordered(todos.filter(todo=>unfinishedTodo.has(todo.current.state)),todo=>todo.current.state);
 const done=todos.filter(todo=>todo.current.state==="done").length;
 const todoBlocked=open.filter(todo=>todo.current.state==="blocked").length;
 const todoText=todoKnown?(todoBlocked?"! "+todoBlocked+" bloq. · ":"")+done+"/"+todos.length+
  (childMissing||flow?.totalTasks?" locales":""):"tareas ?";
 const todoRows=open.map(todo=>{
  const state=todo.current.state;
  const prefix=state==="blocked"?"! ":state==="succeeded"?"◇ ":glyph(state)+" ";
  return row(prefix+label(todo.title,240),state==="blocked"||state==="succeeded"?"warning":"text");
 });
 if(localMissing)todoRows.push(row("Actividad no disponible","muted"));
 if(flow?.totalTasks)todoRows.push(row("↳ "+(partial?"≥":"")+flow.totalTasks+" tareas hijas vinculadas","muted"));

 const jobs=localMissing?[]:snapshot.jobs;
 const jobRows=ordered(jobs.filter(job=>isObservedActiveJob(job)||priority(job.state)===0),job=>job.state)
  .map(job=>row((priority(job.state)===0?"! ":job.state==="running"?"◐ ":"○ ")+label(job.id)+" · "+stateLabel(job.state)+
   ("recoveredAt" in job?" (hist.)":""),priority(job.state)===0?"warning":"text"));
 const failedJobs=jobs.filter(job=>priority(job.state)===0).length;
 const activeJobs=jobs.filter(isObservedActiveJob).length;

 const agents=localMissing?[]:snapshot.agents;
 const agentRows=ordered(agents.filter(agent=>priority(agent.state)<=3),agent=>agent.state)
  .map(agent=>row((priority(agent.state)===0?"! ":agent.state==="running"?"◐ ":"○ ")+label(agent.role)+" · "+stateLabel(agent.state),
   priority(agent.state)===0?"warning":"text"));
 const failedAgents=agents.filter(agent=>priority(agent.state)===0).length;
 const activeAgents=agents.filter(agent=>agent.state==="running").length;
 const blockedChildren=flow?.stages.blocked??0;
 const agentAttentions=failedAgents+blockedChildren+(flow?.stages["launch-unverified"]??0);
 const childAgents=flow?.tasks.filter(task=>task.workerObserved==="active"||task.workerObserved==="queued").length??0;
 const childAgentRows:EditorialRailRow[]=[];
 for(const task of flow?.tasks??[]){
  if(task.stage==="blocked"||task.stage==="launch-unverified")
   childAgentRows.push(row("! Hijo "+label(task.taskId)+" · "+(task.stage==="blocked"?"bloqueado":"inicio sin verificar"),"warning"));
 }
 if(childAgents)agentRows.push(row("↳ "+(partial?"≥":"")+childAgents+" hijos observados activos o en cola","muted"));

 const changes=snapshot.changes,files=changes?.files;
 const gitKnown=typeof files==="number"&&Number.isSafeInteger(files)&&files>=0;
 const gitText=gitKnown
  ?(files===0?"Sin cambios":files+" archivos")+(changes?.lastInspected?" (últ.)":""):"Git ?";
 const unsafeChanges=flow?.tasks.filter(task=>task.changeEvidence==="out-of-scope"||task.changeEvidence==="head-diverged").length??0;
 const review=derivePanelReview(snapshot),childReviews=flow?.stages["manual-review-required"]??0;
 const localReview=childMissing||partial||childReviews>0;
 const reviewText=(review.known?(review.pending?review.pending+" por revisar"+(localReview?" aquí":""):
  "Sin pendientes"+(localReview?" locales":"")):"Sin verificar")+
  (childReviews?" · "+(partial?"≥":"")+childReviews+" hijas":"");
 const inspection=snapshot.integrationInspection;
 const inventoryStates=inspection?[inspection.commands.state,inspection.tools.state]:[];
 const observedInventory=inventoryStates.some(state=>state!=="unavailable");
 const inventory=inspection?
  !observedInventory?"Sin observar":inventoryStates.includes("unavailable")||
   inspection.commands.limited||inspection.tools.limited?"Parcial":"Inventario":
  snapshot.integrationStates?.length?snapshot.integrationStates.length+" reportadas":"Sin observar";
 // La proyección compartida conserva mínimos (≥) y fuentes desconocidas (?).
 // Aquí sólo se toma su contador, nunca la indicación del comando de detalle.
 const inventoryRows=observedInventory?[row(renderIntegrationPanelSummary(snapshot,1000)[0]!.trim(),"muted")]:[];
 return [
  section("TODOS",row(todoText,todoBlocked?"warning":"muted"),todoRows),
  section("JOBS",row(localMissing?"procesos ?":(failedJobs?"! "+failedJobs+" incid. · ":"")+activeJobs+" activos",
   failedJobs?"warning":"muted"),jobRows),
  section("AGENTS",row((localMissing?"local ?":(agentAttentions?"! "+(partial?"≥":"")+agentAttentions+" incid. · ":"")+
   activeAgents+((flow?.totalTasks??0)>0||childMissing?" local":" activos"))+childBadge,agentAttentions?"warning":"muted"),
   [...childAgentRows,...agentRows]),
  section("CHANGES",row(gitText,"muted"),unsafeChanges?
   [row("! "+(partial?"≥":"")+unsafeChanges+" worktrees con desviaciones","warning")]:[]),
  section("REVIEW",row(reviewText,review.pending||childReviews?"warning":"muted")),
  section("INTEGRATIONS",row(inventory,"muted"),inventoryRows),
 ];
}

export function renderAsenWorkRow(snapshot:AsenPanelSnapshot,width=80):string|undefined{
 // No reutilizar cuentas antiguas tras una lectura fallida de la sesión.
 if(snapshot.activityUnavailable)return fit("! actividad no disponible · /asen-panel",width);
 const trustedFlow=snapshot.agentFlowUnavailable?undefined:snapshot.agentFlow;
 const childUnknown=snapshot.agentFlowUnavailable===true;
 const open=snapshot.todos.filter(t=>unfinishedTodo.has(t.current.state));
 const running=snapshot.agents.filter(a=>a.state==="running").length;
 const attention=snapshot.agents.filter(a=>a.state==="interrupted"||a.state==="failed").length;
 const jobs=snapshot.jobs.filter(isObservedActiveJob).length;
 const childActive=trustedFlow?.overview.tasks.filter(t=>t.workerObserved==="active").length??0;
 const childQueued=trustedFlow?.overview.tasks.filter(t=>t.workerObserved==="queued").length??0;
 const childLaunchUnverified=trustedFlow?.overview.stages["launch-unverified"]??0;
 const childReview=trustedFlow?.overview.stages["manual-review-required"]??0;
 const childBlocked=trustedFlow?.overview.stages.blocked??0;
 if(!open.length&&!running&&!attention&&!jobs&&!childActive&&!childQueued&&
  !childLaunchUnverified&&!childReview&&!childBlocked&&!childUnknown)return undefined;
 const parts:string[]=[];
 if(childUnknown)parts.push("! hijos no disponibles");
 // T11/T07: el estado más crítico debe quedar visible en ancho estrecho.
 // Un Worker bloqueado no puede quedar detrás de uno activo o en cola.
 if(childBlocked)parts.push("! "+childBlocked+" child tasks blocked");
 if(childLaunchUnverified)parts.push("! "+childLaunchUnverified+" lanzamientos sin verificar");
 if(attention)parts.push("! "+attention+" inspect");
 if(childReview)parts.push("◇ "+childReview+" child review pending");
 if(running)parts.push("◐ "+running+" agents");
 if(jobs)parts.push("⧗ "+jobs+" jobs");
 if(childActive)parts.push("◐ "+childActive+" child Workers observed");
 if(childQueued)parts.push("○ "+childQueued+" hijos en cola");
 if(snapshot.todos.length)parts.push(snapshot.todos.filter(t=>t.current.state==="done").length+"/"+snapshot.todos.length+" todos");
 if(childUnknown){
  // Ante pérdida de hijos, conservar el aviso y el acceso al detalle aunque
  // una terminal estrecha deba retirar los indicadores locales secundarios.
  const candidate=()=> "▸ "+parts.join(" · ")+" · /asen-panel";
  while(parts.length>1&&visibleWidth(candidate())>width)parts.pop();
  if(visibleWidth(candidate())<=width)return candidate();
  return fit(width>=24?"! hijos ? · /asen-panel":"! /asen-panel",width);
 }
 return fit("▸ "+parts.join(" · ")+" · /asen-panel",width);
}
/** No unsupported runtime model, context, pricing or quota claims. */
export function renderAsenStatusLine(snapshot:AsenPanelSnapshot,width=80):string{
 if(!Number.isSafeInteger(width)||width<12||width>1000)throw new Error("Invalid ASEN status width");
 const parts:string[]=["ASEN"];
 if(snapshot.changes)parts.push(clean(snapshot.changes.branch,45)+" "+(snapshot.changes.files?"±"+snapshot.changes.files:"clean"));
 if(snapshot.permission&&snapshot.permission!=="normal")parts.push(clean(snapshot.permission,25));
 const host=snapshot.hostStatus;
 if(host){
  const identity=(value:HostStatusProjection["selectedModel"])=>value?clean(value.provider+"/"+value.model,55):"?";
  parts.push("selected "+identity(host.selectedModel)+(host.effectiveThinking?" · "+clean(host.effectiveThinking,20):""));
  parts.push("responding "+identity(host.respondingModel));
  parts.push("ctx "+(host.context.percent===null?"?":Math.round(host.context.percent)+"%")+
   (host.context.state==="warning"||host.context.state==="error"?" "+host.context.state:""));
  if(host.compactionPressure)parts.push(compactionPressureLabel(host.compactionPressure));
  // UI-08 cost/sub truthful unknown: the public projection publishes only "unavailable"
  // for cost/subscription/quota today (host-status-projection.ts:20-22,67), so the host
  // path states the unknown instead of omitting the segment entirely.
  parts.push("cost/sub ?");
 }else{
 if(snapshot.model)parts.push(clean(snapshot.model,55)+(snapshot.effort?" · "+clean(snapshot.effort,20):""));
 if(typeof snapshot.contextPercent==="number"&&Number.isFinite(snapshot.contextPercent)&&snapshot.contextPercent>=0&&snapshot.contextPercent<=100)
  parts.push("ctx "+Math.round(snapshot.contextPercent)+"%");
 }
 // UI-07 integration presence, stated only from the observed inventory enum; an absent
 // inspection keeps the shipped omission and no wording here ever implies a connection.
 if(snapshot.integrationInspection){
  const observed=[snapshot.integrationInspection.commands.state,snapshot.integrationInspection.tools.state];
  parts.push("integrations "+(observed.includes("unavailable")?"unavailable"
   :observed.every(s=>s==="empty")?"empty":"reported"));
 }
 if(!host&&typeof snapshot.cost==="number"&&Number.isFinite(snapshot.cost)&&snapshot.cost>=0)
  parts.push("$"+snapshot.cost.toFixed(2)+(snapshot.subscription?" sub":""));
 // The observed host-only eight-cell gauge is added ONLY when the entire row fits.
 // Unknown/legacy/narrow rows remain exactly byte-compatible; font approval is separate.
 if(host&&host.context.percent!==null){
  const displayed=Math.max(0,Math.min(100,Math.round(host.context.percent)));
  const filled=Math.max(0,Math.min(8,Math.round(displayed*8/100)));
  const gauge="▰".repeat(filled)+"▱".repeat(8-filled);
  const candidate=[...parts];const index=candidate.findIndex(part=>part.startsWith("ctx "));
  if(index>=0){candidate[index]+=" "+gauge;const row=candidate.join(" │ ");if(visibleWidth(row)<=width)return fit(row,width);}
 }
 if(host?.compactionPressure?.state==="available"&&host.compactionPressure.atOrAboveThreshold){
  const urgent=compactionPressureLabel(host.compactionPressure);
  const retained=["ASEN",urgent];
  for(const part of parts.slice(1).filter(value=>value!==urgent)){
   const candidate=[...retained,part].join(" │ ");
   if(visibleWidth(candidate)<=width)retained.push(part);
  }
  return fit(retained.join(" │ "),width);
 }
 return fit(parts.join(" │ "),width);
}
