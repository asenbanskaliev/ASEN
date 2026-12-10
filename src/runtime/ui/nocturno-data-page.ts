import type {InspectionGroup,InspectionPage} from "./nocturno-inspection-page.js";
import type {projectNocturnoSessionUsage} from "./nocturno-session-panel.js";
import type {UsageSnapshot} from "../lifecycle/usage.js";

export type NocturnoDataTab="history"|"memory"|"usage";
type SessionUsage=Pick<NonNullable<ReturnType<typeof projectNocturnoSessionUsage>>,
 "input"|"output"|"cacheRead"|"cacheWrite"|"partial"|"reportedUsd">;
export interface NocturnoDataFacts{
 /** Sólo contadores y política. El anfitrión debe comprobar el proyecto activo. */
 readonly history?:Readonly<{entries:number;retention:number;enabled:boolean}>;
 readonly memory?:Readonly<{observations:number;summaries:number}>;
 /** El almacén de contadores ASEN es local; no presupone ámbito de proyecto. */
 readonly localUsage?:Readonly<{counters:UsageSnapshot;consentEnabled?:boolean}>;
 /** Contadores de entradas Pi de la sesión activa, no de todo el historial. */
 readonly sessionUsage?:SessionUsage|undefined;
}

const count=(value:unknown):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
const unavailable="No observado";
const observed=(label:string,value:unknown)=>label+": "+(count(value)?String(value):"no observado");
const controls=(lines:readonly string[])=>({label:"Operaciones separadas",tone:"muted" as const,lines:[
 "Esta página no cambia datos.","",...lines,
]});

function history(facts:NocturnoDataFacts["history"],canSearch:boolean):InspectionGroup{
 const known=facts&&count(facts.entries);
 return {name:"Historial",summary:known?"Proyecto · "+facts.entries+(facts.entries===1?" entrada":" entradas"):"Proyecto · "+unavailable.toLowerCase(),empty:unavailable,rows:[
  {label:"Historial del proyecto",lines:[
   "Ámbito: proyecto activo.",
   observed("Entradas guardadas",facts?.entries),
   "Captura: "+(facts?.enabled===true?"habilitada":facts?.enabled===false?"deshabilitada":"no observada"),
   observed("Límite de retención",facts?.retention),
   "No se muestran textos ni vistas previas.",
  ]},
  ...(canSearch?[{label:"Buscar entradas del proyecto",lines:[],tone:"accent" as const,action:"search-history"}]:[]),
  controls(["Buscar: /asen-history search <texto>","Recuperar en el editor: /asen-history select","Borrar: /asen-history delete <id|all>"]),
 ]};
}
function memory(facts:NocturnoDataFacts["memory"],canSearch:boolean):InspectionGroup{
 const known=facts&&count(facts.observations);
 return {name:"Memoria",summary:known?"Proyecto · "+facts.observations+(facts.observations===1?" recuerdo":" recuerdos"):"Proyecto · "+unavailable.toLowerCase(),empty:unavailable,rows:[
  {label:"Memoria del proyecto",lines:[
   "Ámbito: proyecto activo.",
   observed("Recuerdos activos",facts?.observations),
   observed("Resúmenes de sesión",facts?.summaries),
   "No se muestran títulos ni contenido.",
  ]},
  ...(canSearch?[{label:"Buscar recuerdos",lines:[],tone:"accent" as const,action:"search-memory"}]:[]),
  controls(["Buscar: /asen-memory search <texto>","Abrir por ID: /asen-memory read <id>","Versiones de una nota: /asen-memory versions <id>","Sugerencias de revisión: /asen-memory review","Registrar comprobación: /asen-memory review mark <id>","Historial: /asen-memory history <AAAA-MM-DD>","Borrar con confirmación: /asen-memory forget <id>"]),
 ]};
}
function usage(facts:NocturnoDataFacts):InspectionGroup{
 const session=facts.sessionUsage,counters=facts.localUsage?.counters;
 const sessionObserved=session&&[session.input,session.output,session.cacheRead,session.cacheWrite].some(count);
 const locallyObserved=counters&&[counters.commands,counters.sessions,counters.agentRuns,counters.blockedToolAttempts].some(count);
 const cost=session?.reportedUsd;
 const validCost=session?.partial===false&&typeof cost==="number"&&Number.isFinite(cost)&&cost>=0;
 return {name:"Uso",summary:sessionObserved?"Sesión Pi · "+(session.partial?"uso parcial":"uso observado"):
  locallyObserved?"ASEN local · contadores observados":unavailable,empty:unavailable,rows:[
  {label:"Uso de esta sesión Pi",lines:[
   "Ámbito: sesión activa de Pi.",
   ...(sessionObserved&&session.partial?["Medición parcial: faltan entradas."]:[]),
   observed("Tokens de entrada",session?.input),observed("Tokens de salida",session?.output),
   observed("Tokens de caché leídos",session?.cacheRead),observed("Tokens de caché escritos",session?.cacheWrite),
   validCost?"Coste informado: "+cost+" USD; no es una factura.":"Coste informado: no observado.",
  ]},
  {label:"Cuenta del proveedor · sin verificar",tone:"muted",lines:[
   "Ámbito: cuenta del proveedor, no la sesión.",
   "Cuota: no observada.",
   "Facturación: no verificada.",
  ]},
  {label:"Contadores locales ASEN",lines:[
   "Ámbito: instalación local de ASEN.",
   observed("Sesiones",counters?.sessions),observed("Comandos",counters?.commands),
   observed("Ejecuciones de agentes",counters?.agentRuns),observed("Intentos de herramientas bloqueados",counters?.blockedToolAttempts),
   "Consentimiento de telemetría: "+(facts.localUsage?.consentEnabled===true?"registrado":
    facts.localUsage?.consentEnabled===false?"deshabilitado":"no observado"),
   "Estos contadores no son tokens ni facturación.",
  ]},
  controls(["Ver agregados de Pi: /asen-stats","Vista previa local: /asen-usage telemetry preview","Borrar contadores con confirmación: /asen-usage reset"]),
 ]};
}

/** Proyección pura: no lee archivos, no contiene texto privado ni expone acciones mutantes. */
export function projectNocturnoData(facts:NocturnoDataFacts,initial?:NocturnoDataTab,canSearch=false,canSearchHistory=false):InspectionPage{
 return {title:"Datos",groups:[history(facts.history,canSearchHistory),memory(facts.memory,canSearch),usage(facts)],initial:initial==="memory"?1:initial==="usage"?2:0};
}
