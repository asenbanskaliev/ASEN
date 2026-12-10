import {visibleWidth} from "../responsive-layout.js";
import {renderAsenStatusLine,type AsenPanelSnapshot} from "./ide-panel.js";
import {renderAsenT11CompactStatus,type T11StatusOptions} from "./t11-compact-status.js";

const ACCESS=["asen-panel","asen-profiles","asen-changes-view"] as const;
const DIVIDER=" · ";
type Access=(typeof ACCESS)[number];

interface NocturnoStatusOptions extends Omit<T11StatusOptions,"panelCommand">{
 /** Panel registrado por esta extensión, no depende del inventario de terceros. */
 readonly ownPanel?:boolean;
 /** La cabecera fullscreen ya muestra los hechos de proyecto y modelo. */
 readonly commandBarAtTop?:boolean;
 /** Con Mando editorial no repetir la entrada normal del panel bajo el editor. */
 readonly panelInHeader?:boolean;
 readonly readCommands?:()=>unknown;
}

/** El inventario público manda; no anunciamos capacidades que Pi no ofrece. */
function availableAccess(readCommands:NocturnoStatusOptions["readCommands"]):ReadonlySet<Access>{
 const observed=new Set<Access>();
 try{
  const rows=readCommands?.();
  if(!Array.isArray(rows))return observed;
  for(const row of rows){
   if(!row||typeof row!=="object")continue;
   for(const name of ACCESS)if(row.name===name)observed.add(name);
  }
  return observed;
 }catch{return new Set();}
}

/** Una sola línea en el estado existente. Sin atajos registrados ni clics simulados. */
export function renderNocturnoStatus(
 snapshot:AsenPanelSnapshot,columns:number,options:NocturnoStatusOptions={}
):string{
 const width=Number.isSafeInteger(columns)?Math.min(1000,Math.max(1,columns)):80;
 if(options.commandBarAtTop){
  const {hostStatus:_,changes:__,model:___,effort:____,contextPercent:_____,cost:______,subscription:_______,...attention}=snapshot;
  // Conservar avisos de actividad y el modo en la ranura de ASEN, no los
  // hechos ya dibujados arriba. No tocar el pie nativo ni estados de terceros.
  const result=renderAsenT11CompactStatus(attention,width,{...options,headerAtTop:true,
   panelCommand:!options.panelInHeader&&(options.ownPanel===true||availableAccess(options.readCommands).has("asen-panel"))});
  return options.panelInHeader&&result==="ASEN"?"":result;
 }
 const available=width<140&&options.ownPanel===true?undefined:availableAccess(options.readCommands);
 const panel=options.ownPanel===true||available?.has("asen-panel")===true;
 // El render compacto conserva la prioridad de alertas y su límite inferior.
 // En ancho, se reserva únicamente el acceso principal; los demás no desplazan estado.
 const panelAccess=panel?"/asen-panel":"";
 let line=width<140
  ?renderAsenT11CompactStatus(snapshot,width,{...options,panelCommand:panel})
  :renderAsenStatusLine(snapshot,width-(panel?visibleWidth(DIVIDER+panelAccess):0))+
   (panel?DIVIDER+panelAccess:"");
 // No confundir el diff de consulta con el comando que puede corregir conflictos.
 if(width<140)return line;
 for(const name of ACCESS.slice(1)){
  if(!available?.has(name))continue;
  const candidate=line+DIVIDER+"/"+name;
  if(visibleWidth(candidate)<=width)line=candidate;
 }
 return line;
}
