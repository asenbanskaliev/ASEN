import {stripTerminalSequences} from "@earendil-works/pi-tui";
import {sanitizeTerminalText} from "../responsive-layout.js";
import {sameWorkspaceIdentityPath} from "../workspace-store.js";
import {isObservedActiveJob,projectJobMetadata} from "../agents/job-inspect.js";
import type {AsenPanelSnapshot} from "./ide-panel.js";
import type {InspectionPage,InspectionRow} from "./nocturno-inspection-page.js";

type Scope=Readonly<{sessionId:string;projectId:string}>;
const same=(record:Scope,scope:Scope)=>record.sessionId===scope.sessionId&&sameWorkspaceIdentityPath(record.projectId,scope.projectId);
const text=(value:string,limit=220)=>sanitizeTerminalText(stripTerminalSequences(value
 .replace(/[\u0090\u0098\u009b-\u009f]/gu,c=>"\u001b"+String.fromCharCode(c.charCodeAt(0)-0x40)))).replace(/\s+/gu," ").trim().slice(0,limit);
const taskNames={blocked:"Bloqueada",running:"En ejecución",planned:"Planificada",succeeded:"Pendiente de revisión",done:"Terminada",cancelled:"Cancelada"};
const taskPriority={blocked:0,running:1,planned:3,succeeded:2,done:4,cancelled:5};
const roleNames:Readonly<Record<string,string>>={primary:"Principal",explorer:"Explorador",worker:"Writer",reviewer:"Revisor",verifier:"Verificador",clarifier:"Aclaración"};
const roleText=(role:string)=>Object.hasOwn(roleNames,role)?roleNames[role]!:text(role,60);
const logLimit=10,limit=40;
const countLabel=(n:number,singular:string,plural=singular+"s")=>n+" "+(n===1?singular:plural);
const listed=(size:number,total:number)=>size<total?" · listado "+size+"/"+total:"";
const timestamp=(value:string)=>/^\d{4}-\d\d-\d\dT/u.test(value)&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():"no observado";
const tone=(state:string):InspectionRow["tone"]=>["blocked","failed","interrupted","timed_out","flooded"].includes(state)?"warning":
 ["done","cancelled","stopped","completed"].includes(state)?"muted":"text";

export function projectNocturnoPlan(snapshot:AsenPanelSnapshot,scope:Scope):InspectionPage{
 const known=!snapshot.activityUnavailable&&snapshot.todosObserved===true;
 const items=known?snapshot.todos.filter(row=>same(row.current,scope)):[];
 const owned=new Map(items.map(row=>[row.taskId,row]));
 const ordered=[...items].sort((a,b)=>taskPriority[a.current.state]-taskPriority[b.current.state]);
 const rows=ordered.slice(0,limit).map((row):InspectionRow=>{
  const state=row.current.state,deps=row.dependsOn??[],depRows=deps.slice(0,16).map(id=>{
   const dependency=owned.get(id);
   return dependency?"  · "+text(dependency.title)+" · "+taskNames[dependency.current.state]:"  · Dependencia sin estado observado";
  });
  const surfaces=row.plan?.writeSurfaces??[],title=text(row.title)||"Tarea sin título",status=taskNames[state];
  const missing=deps.some(id=>!owned.has(id));
  const pending=deps.some(id=>{
   const dependency=owned.get(id);
   return dependency&&dependency.current.state!=="done"&&dependency.current.state!=="succeeded";
  });
  const dependencySummary=state!=="planned"?"":(pending?" · dependencias pendientes":"")+(missing?" · estado parcial":"");
  const blockedReason=state==="blocked"?row.current.reason:undefined;
  const lines=[
   title,status+dependencySummary,"",
   ...(blockedReason?["Motivo registrado: "+text(blockedReason,360),""]:[]),
   deps.length?"Dependencias registradas · "+deps.length:"No hay dependencias registradas",
   ...depRows,...(deps.length>depRows.length?["  · "+(deps.length-depRows.length)+" adicionales omitidas"]:[]),
   "",
   "Todo: "+text(row.taskId,120),
   ...(row.plan?["Rol planificado: "+roleText(row.plan.role)]:[]),
   ...(surfaces.length?["Ámbito declarado del plan (no autorización):",...surfaces.slice(0,8).map(s=>"  · "+text(s)),
    ...(surfaces.length>8?["  · "+(surfaces.length-8)+" rutas adicionales omitidas"]:[])]:[]),
   "La consulta no despacha ni autoriza.",
  ];
  return {label:status+" · "+title,lines,tone:tone(state)??"text"};
 });
 const blocked=items.filter(row=>row.current.state==="blocked").length,running=items.filter(row=>row.current.state==="running").length;
 const closed=items.filter(row=>row.current.state==="done"||row.current.state==="cancelled").length;
 const summary=known?[countLabel(blocked,"bloqueada"),countLabel(running,"activa"),
  countLabel(items.length-blocked-running-closed,"pendiente"),countLabel(closed,"cerrada")].join(" · ")+listed(rows.length,items.length):
  "Tareas locales: observación no disponible";
 return {title:"Plan",groups:[{name:"Tareas locales",summary,rows,empty:known?"No se observaron tareas de esta sesión.":"No se pudo observar la fuente de tareas."}]};
}

const activityNames:Readonly<Record<string,string>>={running:"En ejecución",queued:"En espera",completed:"Terminado",failed:"Fallido",
 interrupted:"Interrumpido",cancelled:"Cancelado",stopped:"Detenido",timed_out:"Tiempo agotado",flooded:"Límite excedido",unknown:"Sin verificar"};
const activityName=(state:string)=>Object.hasOwn(activityNames,state)?activityNames[state]!:"Sin verificar";
const activityPriority=(state:string)=>state==="running"?0:state==="queued"?1:
 ["failed","interrupted","timed_out","flooded"].includes(state)?2:3;

export function projectNocturnoActivity(snapshot:AsenPanelSnapshot,scope:Scope,initial:"agents"|"jobs",agentsObserved:boolean):InspectionPage{
 // El panel del host siempre usa su registro local de trabajos (también sin
 // proveedores). Si falla la lectura manual, el host marca activityUnavailable.
 const jobsKnown=!snapshot.activityUnavailable,agentsKnown=jobsKnown&&agentsObserved;
 const agents=agentsKnown?snapshot.agents.filter(agent=>same(agent,scope)).sort((a,b)=>activityPriority(a.state)-activityPriority(b.state)):[];
 const jobs=jobsKnown?snapshot.jobs.filter(job=>same(job,scope)).sort((a,b)=>
  Number(isObservedActiveJob(b))-Number(isObservedActiveJob(a))||activityPriority(a.state)-activityPriority(b.state)):[];
 const children=jobsKnown&&!snapshot.agentFlowUnavailable?snapshot.agentFlow:undefined;
 const childInfo=children?"Hijos enlazados: "+(children.limited?"≥":"")+children.overview.totalTasks+" tareas · consulta separada":
  "Hijos enlazados: sin observación";
 const agentRows=agents.slice(0,limit).map((agent):InspectionRow=>{
  const id=text(agent.id,120),role=roleText(agent.role),status=activityName(agent.state);
  return {label:status+" · "+role+" · "+id,lines:[role+" · "+status,"","Registro: "+id,"Inicio observado: "+timestamp(agent.createdAt),
   "Actualización: "+timestamp(agent.updatedAt),"","Registro local de la sesión; no incluye hijos ni mensajes.",childInfo],
   tone:tone(agent.state)??"text"};
 });
 const jobRows=jobs.slice(0,limit).map((raw):InspectionRow=>{
  const job=projectJobMetadata(raw),status=activityName(job.state),label=job.provenance==="journal-historical"?"Histórico · ":"";
  const logs=job.tail.slice(-logLimit).map(line=>"  "+text(line,240));
  return {label:label+status+" · "+job.id,lines:[status+" · "+job.id,
   job.provenance==="journal-historical"?"Diario histórico: la ejecución actual no se afirma.":"Registro observado al abrir la página.",
   "Modalidad: "+(job.mode==="monitor"?"Monitor":job.mode==="background"?"Segundo plano":"no observada"),
   "Actualización: "+(job.updatedAt==="unknown"?"no observada":job.updatedAt),
   "Salida observada: "+(job.exitCode??"no observada"),"",
   ...(logs.length?["Salida retenida · últimas "+logs.length+" de "+job.retainedLineCount+" líneas",...logs]:["No se observaron líneas retenidas."])],
   tone:tone(job.state)??"text"};
 });
 const agentSummary=agentsKnown?countLabel(agents.length,"local","locales")+" · "+agents.filter(row=>row.state==="running").length+" en ejecución"+listed(agentRows.length,agents.length):
  "Agentes locales: observación no disponible";
 const jobsSummary=jobsKnown?countLabel(jobs.length,"local","locales")+" · "+countLabel(jobs.filter(isObservedActiveJob).length,"activo","activos")+" o en espera"+listed(jobRows.length,jobs.length):
  "Trabajos locales: observación no disponible";
 return {title:"Actividad",initial:initial==="jobs"?1:0,groups:[
  {name:"Agentes",summary:agentSummary+" · "+childInfo,rows:agentRows,empty:(agentsKnown?"No se observaron agentes locales. ":"No se pudo observar el registro de agentes. ")+childInfo+"."},
  {name:"Trabajos",summary:jobsSummary,rows:jobRows,empty:jobsKnown?"No se observaron trabajos de esta sesión.":"No se pudo observar la fuente de trabajos."},
 ]};
}
