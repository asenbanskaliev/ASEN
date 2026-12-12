import {stripTerminalSequences} from "@earendil-works/pi-tui";
import {sanitizeTerminalText,truncateForTerminal} from "../responsive-layout.js";
import type {AsenPanelSnapshot} from "./ide-panel.js";
import type {HostStatusProjection} from "./host-status-projection.js";
import {compactionPressureLabel} from "./compaction-pressure.js";
import {formatContextTokens} from "./context-window-label.js";

export interface NocturnoSessionFacts{
 readonly project:string;
 readonly name?:string;
 readonly branch?:string;
 readonly host?:HostStatusProjection;
 readonly contextWindow?:number;
 readonly permission?:string;
 readonly entries?:readonly unknown[];
}

const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&!Array.isArray(value);
const count=(value:unknown):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
const clean=(value:string)=>sanitizeTerminalText(stripTerminalSequences(value
 .replace(/[\u0090\u0098\u009b-\u009f]/gu,c=>"\u001b"+String.fromCharCode(c.charCodeAt(0)-0x40)))).replace(/\s+/gu," ").trim();
const model=(value:HostStatusProjection["selectedModel"]|undefined)=>value?clean(value.provider)+"/"+clean(value.model):"?";
const ctxLabel=(host:HostStatusProjection|undefined)=>typeof host?.context.percent==="number"&&Number.isFinite(host.context.percent)
 ?Math.round(host.context.percent)+"%":"?";

/** Lee únicamente campos de uso de entradas ya presentes en la sesión. No
 * recorre archivos ni se usa en cada fotograma. Facturación ≠ coste informado. */
export function projectNocturnoSessionUsage(entries:readonly unknown[]|undefined){
 if(!entries||entries.length>20_000)return undefined;
 const totals={input:0,output:0,cacheRead:0,cacheWrite:0,reportedUsd:0};
 let any=false,incomplete=false,costUnknown=false,latestCacheHit:number|undefined;
 for(const entry of entries){
  if(!record(entry))continue;
  const message=entry.type==="message"&&record(entry.message)?entry.message:undefined;
  const summary=entry.type==="branch_summary"||entry.type==="compaction";
  const raw=entry.type==="usage"||summary?entry.usage:
   message?.role==="assistant"||message?.role==="toolResult"?message.usage:undefined;
  if(raw===undefined){if(summary||message?.role==="assistant")incomplete=true;continue;}
  if(!record(raw)){incomplete=true;continue;}
  const {input,output,cacheRead,cacheWrite}=raw;
  if(!count(input)||!count(output)||!count(cacheRead)||!count(cacheWrite)){incomplete=true;continue;}
  const add=[totals.input+input,totals.output+output,totals.cacheRead+cacheRead,totals.cacheWrite+cacheWrite];
  if(!add.every(count)){incomplete=true;continue;}
  totals.input+=input;totals.output+=output;totals.cacheRead+=cacheRead;totals.cacheWrite+=cacheWrite;any=true;
  const cost=record(raw.cost)?raw.cost.total:undefined;
  if(typeof cost==="number"&&Number.isFinite(cost)&&cost>=0&&Number.isFinite(totals.reportedUsd+cost))
   totals.reportedUsd+=cost;
  else costUnknown=true;
  if(message?.role==="assistant"){
   const prompt=input+cacheRead+cacheWrite;
   latestCacheHit=prompt>0?100*cacheRead/prompt:undefined;
  }
 }
 if(!any)return undefined;
 return {input:totals.input,output:totals.output,cacheRead:totals.cacheRead,cacheWrite:totals.cacheWrite,
  partial:incomplete,reportedUsd:incomplete||costUnknown?null:totals.reportedUsd,latestCacheHit};
}

/** Resumen fijo del lateral. El detalle conserva ruta y contadores de sesión. */
export function renderNocturnoSessionRail(facts:NocturnoSessionFacts,width:number,minimal=false):readonly string[]{
 const branch=facts.branch?clean(facts.branch):"?";
 const rows=["SESIÓN · "+branch];
 if(!minimal)rows.push("  "+model(facts.host?.selectedModel)+" · Ctx "+ctxLabel(facts.host));
 return rows.map(text=>truncateForTerminal(text,width));
}

export function renderNocturnoSessionDetail(facts:NocturnoSessionFacts,width:number):readonly string[]{
 const host=facts.host,pressure=host?.compactionPressure,usage=projectNocturnoSessionUsage(facts.entries);
 const window=host?.contextWindowUsage;
 const counts=window?" · "+formatContextTokens(window.usedTokens)+"/"+formatContextTokens(window.windowTokens):
  count(facts.contextWindow)&&facts.contextWindow>0?"/"+formatContextTokens(facts.contextWindow):"";
 const rows=[
  "Sesión ASEN · solo lectura",
  ...(facts.name?["Nombre: "+clean(facts.name)]:[]),
  "Proyecto: "+clean(facts.project),
  "Rama: "+(facts.branch?clean(facts.branch):"?"),
  ...(facts.permission?["Modo de permisos: "+clean(facts.permission)]:[]),
  "Modelo elegido: "+model(host?.selectedModel),
  "Respuesta observada: "+model(host?.respondingModel),
  "Esfuerzo: "+(host?.effectiveThinking?clean(host.effectiveThinking):"?"),
  "Contexto: "+ctxLabel(host)+counts,
  ...(pressure?[compactionPressureLabel(pressure)]:[]),
  ...(usage?[(usage.partial?"Uso observado (parcial): ":"Uso de sesión: ")+"↑"+usage.input+" ↓"+usage.output,
   "Caché: "+usage.cacheRead+" leídos · "+usage.cacheWrite+" escritos",
   ...(usage.latestCacheHit!==undefined&&(usage.cacheRead>0||usage.cacheWrite>0)?
    ["Acierto de la última caché observada: "+usage.latestCacheHit.toFixed(1)+"%"]:[]),
   ...(usage.reportedUsd!==null?["Coste informado USD "+usage.reportedUsd.toFixed(3)+" (no factura)"]:[])]:
   ["Uso de sesión: no observado"]),
 ];
 return rows.map(text=>truncateForTerminal(text,width));
}

/** Sólo advertencias accionables. Que una fuente opcional aún no se haya
 * leído pertenece a Sesión/Agentes, no al pie persistente de un chat nuevo. */
export function projectNocturnoFooterAttention(
 snapshot:AsenPanelSnapshot|undefined,observations:Readonly<{activityUnavailable?:boolean;childUnavailable?:boolean;
  childBlocked?:number;permission?:string}>={}
):string{
 const parts:string[]=[],permission=(observations.permission??snapshot?.permission)?.toLowerCase();
 if(permission==="auto"||permission==="yolo"||permission==="super-yolo")
  parts.push("modo "+permission.toUpperCase());
 if(!snapshot)return parts.join(" · ");
 if(!observations.activityUnavailable&&!snapshot.activityUnavailable){
  const blocks=snapshot.todos.filter(row=>row.current.state==="blocked").length+
   snapshot.agents.filter(agent=>agent.state==="failed"||agent.state==="interrupted").length;
  if(blocks)parts.push("! "+blocks+" bloqueos");
  const jobs=snapshot.jobs.filter(job=>!("recoveredAt" in job)&&
   (job.state==="failed"||job.state==="interrupted"||job.state==="timed_out"||job.state==="flooded")).length;
  if(jobs)parts.push("! "+jobs+" incid. de procesos");
  const review=snapshot.review?.pending;
  if(count(review)&&review>0)parts.push("! "+review+" por revisar");
 }
 if(!observations.activityUnavailable&&!snapshot.activityUnavailable&&!observations.childUnavailable&&!snapshot.agentFlowUnavailable&&
  count(observations.childBlocked)&&observations.childBlocked>0)
  parts.push("! "+observations.childBlocked+" hijos bloqueados");
 return parts.join(" · ");
}

/** Conserva las señales ajenas: el proveedor expone su texto, no su widget. */
export function renderNocturnoFooterSignals(own:string,statuses:ReadonlyMap<string,string>,width:number):readonly string[]{
 if(width<1)return [];
 const safe=(text:string)=>truncateForTerminal(clean(text),width);
 const ownSignal=safe(own);
 const foreign=[...statuses].filter(([key,text])=>!["asen:host","asen:workspace"].includes(key)&&typeof text==="string")
  .sort(([a],[b])=>a.localeCompare(b)).map(([,text])=>safe(text)).filter(Boolean);
 return [ownSignal,...foreign].filter(Boolean);
}
