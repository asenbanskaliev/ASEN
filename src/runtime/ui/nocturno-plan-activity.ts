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
const isClosed=(state:keyof typeof taskNames)=>state==="done"||state==="cancelled";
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
 // Sólo una lectura ODD observada en marcha puede identificarse como espera.
 // La ausencia de una arista no demuestra independencia semántica.
 const activeRead=(row:typeof items[number]|undefined)=>row?.current.state==="running"&&
  row.requestId?.startsWith("asen-plan:")===true&&
  (row.plan?.role==="explorer"||row.plan?.role==="reviewer"||row.plan?.role==="verifier");
 const entries=items.map(row=>{
  const deps=row.dependsOn??[],state=row.current.state;
  const missing=deps.some(id=>!owned.has(id));
  const pending=deps.some(id=>{
   const dependency=owned.get(id);
   return dependency&&dependency.current.state!=="done"&&dependency.current.state!=="succeeded";
  });
  const title=text(row.title)||"Tarea sin título";
  const priority=state==="blocked"?0:state==="running"?1:state==="succeeded"?2:
   state==="planned"?(pending?4:missing?5:3):6;
  return {row,deps,state,missing,pending,title,priority};
 });
 // El almacén registra prerrequisitos, no parentesco. Este índice inverso
 // sólo enlaza filas observadas de la misma sesión y proyecto.
 type Entry=typeof entries[number];
 const successors=new Map<string,{count:number;waiting:number;sample:Entry[]}>();
 for(const entry of entries)for(const id of entry.deps){
  if(id===entry.row.taskId||!owned.has(id))continue;
  const observed=successors.get(id)??{count:0,waiting:0,sample:[]};
  observed.count++;
  if(entry.state==="planned")observed.waiting++;
  if(observed.sample.length<8)observed.sample.push(entry);
  successors.set(id,observed);
 }
 const next=entries.find(entry=>entry.priority===3);
 const renderRow=(entry:typeof entries[number]):InspectionRow=>{
  const {row,deps,state,missing,pending,title}=entry;
  const depRows=deps.slice(0,16).map(id=>{
   const dependency=owned.get(id);
   return dependency?"  · "+text(dependency.title)+" · "+taskNames[dependency.current.state]:"  · Dependencia sin estado observado";
  });
  const status=taskNames[state],surfaces=row.plan?.writeSurfaces??[];
  const label=state!=="planned"?status:pending?"En espera":missing?"Por verificar":entry===next?"Siguiente":status;
  const dependencySummary=state!=="planned"?"":(pending?" · dependencias pendientes":"")+(missing?" · estado parcial":"");
  const reason=state==="blocked"||state==="cancelled"?text(row.current.reason??"",360):"";
  const dependents=successors.get(row.taskId);
  const waiting=dependents?.waiting??0;
  const activeReads=state==="planned"?deps.filter(id=>id!==row.taskId&&activeRead(owned.get(id))).length:0;
  const readerStatus=activeRead(row)?[
   waiting===0?"Ninguna tarea planificada espera esta lectura.":
    waiting===1?"1 tarea planificada espera esta lectura.":waiting+" tareas planificadas esperan esta lectura.",
   // El corredor Pi renueva los límites por fase; no se publica un ETA integral.
   "Plazo sin confirmar.",
  ]:[];
  const lines=[
   title,status+dependencySummary,...readerStatus,
   ...(activeReads?[activeReads===1?"Espera 1 lectura en ejecución.":"Espera "+activeReads+" lecturas en ejecución."]:[]),
   ...(entry===next?["Sugerencia según el orden del plan; no concede permiso."]:[]),
   "",
   ...(reason?["Motivo registrado: "+reason,""]:state==="blocked"?["Motivo no registrado.",""]:[]),
   ...(depRows.length?["Dependencias registradas · "+deps.length,...depRows,
    ...(deps.length>depRows.length?["  · "+(deps.length-depRows.length)+" adicionales omitidas"]:[]),""]:[]),
   ...(dependents?["Dependen de esta tarea · "+dependents.count,
    ...dependents.sample.map(other=>"  · "+other.title+" · "+taskNames[other.state]),
    ...(dependents.count>dependents.sample.length?["  · "+(dependents.count-dependents.sample.length)+" adicionales omitidas"]:[]),""]:[]),
   ...(!depRows.length&&!dependents?["No hay dependencias registradas",""]:[]),
   "Detalles técnicos",
   "Todo: "+text(row.taskId,120),
   ...(row.plan?["Rol planificado: "+roleText(row.plan.role)]:[]),
   ...(surfaces.length?["Ámbito declarado del plan (no autorización):",...surfaces.slice(0,8).map(s=>"  · "+text(s)),
    ...(surfaces.length>8?["  · "+(surfaces.length-8)+" rutas adicionales omitidas"]:[])]:[]),
   "La consulta no despacha ni autoriza.",
  ];
  return {label:label+" · "+title,lines,tone:entry===next?"accent":tone(state)??"text"};
 };
 const open=entries.filter(entry=>!isClosed(entry.state)).sort((a,b)=>a.priority-b.priority);
 const closed=entries.filter(entry=>isClosed(entry.state));
 const rows=open.slice(0,limit).map(renderRow),closedRows=closed.slice(0,limit).map(renderRow);
 const countState=(state:Entry["state"])=>entries.filter(entry=>entry.state===state).length;
 const counts=([
  [countState("blocked"),"bloqueada","bloqueadas"],[countState("running"),"activa","activas"],
  [countState("succeeded"),"por revisar","por revisar"],[countState("planned"),"planificada","planificadas"],
 ] as const).filter(([n])=>n>0).map(([n,singular,plural])=>countLabel(n,singular,plural)).join(" · ")||"0 abiertas";
 const summary=known?counts+listed(rows.length,open.length)+(next?" · Siguiente: "+next.title:""):"Tareas locales: observación no disponible";
 const closedCounts=countLabel(countState("done"),"terminada")+" · "+countLabel(countState("cancelled"),"cancelada");
 return {title:"Plan",groups:[
  {name:"Tareas locales",summary,rows,empty:known?"No hay tareas abiertas en esta sesión.":"No se pudo observar la fuente de tareas."},
  {name:"Cerradas",summary:known?closedCounts+listed(closedRows.length,closed.length):
   "Tareas cerradas: observación no disponible",rows:closedRows,empty:known?"No hay tareas cerradas en esta sesión.":"No se pudo observar la fuente de tareas."},
 ]};
}

const activityNames:Readonly<Record<string,string>>={running:"En ejecución",queued:"En espera",completed:"Terminado",failed:"Fallido",
 interrupted:"Interrumpido",cancelled:"Cancelado",stopped:"Parada solicitada",timed_out:"Tiempo agotado",flooded:"Límite excedido",unknown:"Sin verificar"};
const activityName=(state:string)=>Object.hasOwn(activityNames,state)?activityNames[state]!:"Sin verificar";
const needsAttention=(state:string)=>["failed","interrupted","timed_out","flooded"].includes(state);
const activityPriority=(state:string)=>needsAttention(state)?0:state==="running"?1:state==="queued"?2:3;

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
  const logs=job.tail.slice(-logLimit).reverse().map(line=>"  "+text(line,240));
  return {label:label+status+" · "+job.id,lines:[status+" · "+job.id,
   job.provenance==="journal-historical"?"Diario histórico: la ejecución actual no se afirma.":"Registro observado al abrir la página.",
   ...(logs.length?["Salida retenida · reciente primero",...logs,"","Líneas visibles: "+logs.length+" de "+job.retainedLineCount+" retenidas"]
    :["No se observaron líneas retenidas."]),
   "Modalidad: "+(job.mode==="monitor"?"Monitor":job.mode==="background"?"Segundo plano":"no observada"),
   "Actualización: "+(job.updatedAt==="unknown"?"no observada":job.updatedAt),
   "Código de salida: "+(job.exitCode??"no observado")],
   tone:tone(job.state)??"text"};
 });
 const agentSummary=agentsKnown?agents.filter(row=>needsAttention(row.state)).length+" con incidencias · "+
  agents.filter(row=>row.state==="running").length+" en ejecución · "+agents.length+" locales"+listed(agentRows.length,agents.length):
  "Agentes locales: observación no disponible";
 const jobsSummary=jobsKnown?countLabel(jobs.length,"local","locales")+" · "+countLabel(jobs.filter(isObservedActiveJob).length,"activo","activos")+" o en espera"+listed(jobRows.length,jobs.length):
  "Trabajos locales: observación no disponible";
 return {title:"Actividad",initial:initial==="jobs"?1:0,groups:[
  {name:"Agentes",summary:agentSummary+" · "+childInfo,rows:agentRows,empty:(agentsKnown?"No se observaron agentes locales. ":"No se pudo observar el registro de agentes. ")+childInfo+"."},
  {name:"Trabajos",summary:jobsSummary,previewSelected:true,rows:jobRows,empty:jobsKnown?"No se observaron trabajos de esta sesión.":"No se pudo observar la fuente de trabajos."},
 ]};
}
