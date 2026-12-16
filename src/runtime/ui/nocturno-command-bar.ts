import type {Theme} from "@earendil-works/pi-coding-agent";
import {stripTerminalSequences,visibleWidth} from "@earendil-works/pi-tui";
import {truncateForTerminal,truncateStartForTerminal} from "../responsive-layout.js";
import type {HostStatusProjection} from "./host-status-projection.js";
import type {AsenPanelSnapshot} from "./ide-panel.js";
import type {T11Surface} from "./t11-chrome-settings.js";
import {formatContextTokens} from "./context-window-label.js";

export interface NocturnoCommandBarFacts{
 /** Etiqueta o ruta del proyecto activo: sólo se dibuja su último segmento. */
 readonly project?:string|null;
 readonly changes?:Readonly<
  Omit<NonNullable<AsenPanelSnapshot["changes"]>,"files">&{files?:number}
 >;
 readonly hostStatus?:HostStatusProjection;
 /** Sólo si el anfitrión conoce el perfil y modo efectivos, no el predeterminado. */
 readonly profile?:string|null;
 readonly permission?:string|null;
}
export interface NocturnoCommandBarOptions{
 readonly theme?:Pick<Theme,"fg"|"bold">&Partial<Pick<Theme,"bg">>;
 readonly surface?:T11Surface;
}
type Role="accent"|"text"|"muted"|"warning"|"error";
interface Part{
 readonly order:number;
 readonly priority:number;
 readonly short:string;
 readonly full:string;
 readonly role:Role;
}
const separator=" · ";
const groupSeparator=" │ ";
const group=(order:number):number=>order<=3?0:order<=7?1:2;
// Símbolos de una celda en Pi, sin emoji, fuentes de iconos ni dependencia de color.
const glyphs=new Map<number,string>([[1,"◆"],[3,"↳"],[4,"◈"],[8,"◔"],[5,"↪"]]);
const glyphOrder=[4,8,3,1,5] as const;
const separatorWidth=visibleWidth(separator);

function clean(value:string|null|undefined):string{
 if(!value)return "";
 // Neutraliza CSI/OSC de ocho bits antes de retirar secuencias. Conserva
 // grafemas legítimos (marcas, selectores de variación y ZWJ), no cambios bidi.
 const sevenBit=value.replace(/[\u0090\u0098\u009b-\u009f]/gu,c=>"\u001b"+String.fromCharCode(c.charCodeAt(0)-0x40));
 return stripTerminalSequences(sevenBit).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu,c=>c==="\u200d"?c:" ")
  .replace(/\s+/gu," ").trim();
}

function shortenModel(value:string,width:number):string{
 if(visibleWidth(value)<=width)return value;
 if(width<4)return truncateForTerminal(value,width);
 const left=Math.round((width-1)/2),right=width-left-1;
 const start=truncateForTerminal(value,left+1),end=truncateStartForTerminal(value,right+1);
 if(!start.endsWith("…")||!end.startsWith("…"))return truncateForTerminal(value,width);
 return start.slice(0,-1)+"…"+end.slice(1);
}

function modelText(model:HostStatusProjection["selectedModel"]|undefined,limit:number):string{
 const provider=clean(model?.provider),id=clean(model?.model);
 if(!provider||!id)return "?";
 // Un proveedor largo nunca borra el identificador de modelo.
 const providerShare=Math.min(14,Math.max(3,Math.floor(limit/3)));
 const head=truncateForTerminal(provider,providerShare);
 return head+"/"+shortenModel(id,limit-visibleWidth(head)-1);
}

function percentage(value:number|null|undefined):string{
 return typeof value==="number"&&Number.isFinite(value)&&value>=0&&value<=100?Math.round(value)+"%":"?";
}

const finiteCount=(value:unknown):value is number=>
 typeof value==="number"&&Number.isSafeInteger(value)&&value>=0;
const bounded=(value:string,width:number)=>truncateForTerminal(value,width);

/**
 * Una fila de hechos observados, sin E/S ni efectos. El estado de la tarea
 * (espera, trabajo, bloqueo) pertenece al editor, no a esta barra.
 */
export function renderNocturnoCommandBar(
 facts:NocturnoCommandBarFacts,columns:number,options:NocturnoCommandBarOptions={}
):string{
 const width=Number.isSafeInteger(columns)?Math.min(1000,Math.max(1,columns)):80;
 const parts:Part[]=[];
 const add=(order:number,priority:number,short:string,full=short,role:Role="text")=>
  parts.push({order,priority,short,full,role});

 // La admisión prioriza señales operativas; el orden visual conserva
 // proyecto > modelo > contexto y no cambia al abreviar una etiqueta.
 const mode=facts.permission;
 if(mode==="yolo"||mode==="super-yolo")
  add(0,-5,mode==="yolo"?"! YOLO":"! SUPER-YOLO",undefined,"error");
 else if(mode==="auto")add(0,5,"Auto","Modo Auto","warning");
 const project=clean(facts.project).split(/[\\/]+/u).filter(Boolean).at(-1);
 const brandIsProject=project?.toLowerCase()==="asen";
 add(1,brandIsProject?2:6,"ASEN",undefined,"accent");
 if(project&&!brandIsProject)add(2,2,bounded(project,13),bounded(project,24),"accent");

 const branch=clean(facts.changes?.branch);
 if(branch){
  const inspected=facts.changes?.lastInspected===true;
  const prefix=inspected?"rama~ ":"rama ";
  const files=facts.changes?.files;
  const observed=finiteCount(files)?" ±"+files:"";
  add(3,4,prefix+bounded(branch,9),(inspected?"Últ. rama ":"rama ")+bounded(branch,19)+observed,"muted");
 }

 const host=facts.hostStatus,chosen=host?.selectedModel,response=host?.respondingModel;
 const refWidth=width>=105?20:width<40?8:12;
 const chosenShort=modelText(chosen,refWidth),chosenFull=modelText(chosen,37);
 add(4,1,(width<40?"Mod. ":"Modelo ")+chosenShort,"Modelo "+chosenFull,chosen?"text":"muted");
 if(response&&(response.provider!==chosen?.provider||response.model!==chosen?.model)){
  const responseShort=modelText(response,refWidth),responseFull=modelText(response,30);
  // Etiquetas recortadas pueden coincidir aunque los datos realmente no
  // coincidan. Antes que mostrar la misma identidad, señalar la diferencia.
  add(5,3,"Resp. "+(responseShort===chosenShort?"distinta":responseShort),
   "Respuesta "+(responseFull===chosenFull||responseFull===chosenShort?"distinta":responseFull));
 }else if(!response&&!chosen&&width>=105)add(5,10,"Resp. ?","Respuesta ?","muted");
 // La igualdad observada no repite el mismo modelo. Un esfuerzo sólo se dibuja
 // si el anfitrión lo ha verificado; no se traduce un null a «off».
 const effort=clean(host?.effectiveThinking);
 if(effort)add(6,7,"Esf. "+bounded(effort,6),"Esfuerzo "+bounded(effort,8),"muted");
 const profile=clean(facts.profile);
 if(profile)add(7,8,"Perfil "+bounded(profile,8),"Perfil "+bounded(profile,18),"muted");

 const context=host?.context,percent=percentage(context?.percent);
 const level=context?.state,high=level==="warning"||level==="error";
 const prefix=level==="error"?"!! ":high?"! ":"";
 add(8,high?-4:1.5,prefix+"Ctx "+percent,prefix+"Contexto "+percent,level==="error"?"error":high?"warning":percent==="?"?"muted":"text");
 const pressure=host?.compactionPressure;
 if(pressure?.state==="available"){
  const near=pressure.atOrAboveThreshold===true;
  const value=percentage(pressure.percent),lead=near?"! ":"";
  add(9,near?-3:9,lead+"Comp. "+value,lead+"Compact. "+value,near?"warning":"muted");
 }else if(pressure?.state==="off")add(9,9,"Comp. off","Compact. desact.","muted");
 const observedWindow=host?.contextWindowUsage;
 if(observedWindow){
  const tokens=formatContextTokens(observedWindow.usedTokens)+"/"+formatContextTokens(observedWindow.windowTokens);
  add(10,9.5,"Vent. "+tokens,"Ventana "+tokens,"muted");
 }
 // Sin factura/cuota verificadas se omite el coste de esta superficie.
 // La ventana de contexto no representa el consumo de la cuenta.

 const candidates=[...parts].sort((a,b)=>a.priority-b.priority||a.order-b.order);
 const taken:{part:Part;text:string;glyph?:string}[]=[];
 let remaining=width;
 const admit=(part:Part):void=>{
  const extra=taken.length?separatorWidth:0,size=visibleWidth(part.short);
  if(size+extra>remaining)return;
  taken.push({part,text:part.short});
  remaining-=size+extra;
 };
 for(const part of candidates)if(part.priority<7)admit(part);
 // Si ni la versión corta de una señal crítica entra, la señal no se
 // sustituye por una métrica menor; el prefijo visible sigue avisando.
 const first=candidates[0]!;
 if(!taken.length||(first.priority<0&&taken[0]?.part!==first)){
  const fallback=first.priority<0&&width===1?"!":bounded(first.short,width);
  taken.splice(0,taken.length,{part:first,text:fallback});
  remaining=0;
 }
 if(remaining>0)for(const part of candidates)if(part.priority>=7)admit(part);
 // Los pictogramas acompañan etiquetas, nunca sustituyen texto ni
 // expulsan datos, y ceden el sitio en terminales estrechas.
 if(width>=50)for(const order of glyphOrder){
  const item=taken.find(row=>row.part.order===order);
  const glyph=glyphs.get(order);
  if(!item||!glyph||item.text.startsWith("!"))continue;
  const extra=visibleWidth(glyph)+1;
  if(extra<=remaining){item.glyph=glyph;remaining-=extra;}
 }

 for(const item of taken){
  const extra=visibleWidth(item.part.full)-visibleWidth(item.text);
  if(extra<=remaining){item.text=item.part.full;remaining-=extra;}
 }


 taken.sort((a,b)=>a.part.order-b.part.order);
 const theme=options.theme;
 const rendered=taken.map(({part,text,glyph},index)=>{
  const prior=taken[index-1];
  const delimiter=!prior?"":group(prior.part.order)===group(part.order)?separator:groupSeparator;
  const divider=theme?theme.fg(delimiter===groupSeparator?"dim":"muted",delimiter):delimiter;
  const sign=glyph?glyph+" ":"";
  if(!theme)return delimiter+sign+text;
  const tinted=theme.fg(part.role,text);
  const icon=sign?theme.fg(part.role==="muted"?"muted":"accent",sign):"";
  return divider+icon+(part.role==="accent"||part.role==="error"?theme.bold(tinted):tinted);
 }).join("");
 // A partir de aquí sólo se aplican secuencias propias de Theme; no se
 // truncan escapes ni se mezclan los estilos con datos de repositorio.
 return theme?.bg&&options.surface==="tinted"
  ?theme.bg("customMessageBg",rendered+" ".repeat(Math.max(0,width-visibleWidth(rendered))))
  :rendered;
}

export type NocturnoEditorialAction="profiles"|"panel";
export type NocturnoEditorialActivity="ready"|"working"|"editing"|"approval";
export interface NocturnoEditorialFacts extends NocturnoCommandBarFacts{
 readonly activity:NocturnoEditorialActivity;
 readonly profilesAvailable:boolean;
 readonly panelAvailable:boolean;
 readonly profileBusy?:boolean;
}
interface EditorialCell{
 readonly text:string;
 readonly tone:Role;
 readonly action?:NocturnoEditorialAction;
 readonly bold?:boolean;
}
interface EditorialHit{readonly action:NocturnoEditorialAction;readonly from:number;readonly to:number}
export interface NocturnoEditorialLayout{
 readonly width:number;
 readonly cells:readonly EditorialCell[];
 readonly hits:readonly EditorialHit[];
}

/** Una fila de navegación, no una copia del inventario de la sesión.
 * Celda y zona pulsable comparten geometría, sin contar escapes ni UTF-16. */
export function layoutNocturnoEditorialBar(facts:NocturnoEditorialFacts,columns:number):NocturnoEditorialLayout{
 const width=Number.isSafeInteger(columns)?Math.min(1000,Math.max(1,columns)):80;
 const cell=(text:string,tone:Role="text",action?:NocturnoEditorialAction,bold=false):EditorialCell=>
  ({text,tone,...(action?{action}:{}),...(bold?{bold}:{})});
 const span=(cells:readonly EditorialCell[])=>cells.reduce((sum,c)=>sum+visibleWidth(c.text),0);
 const groupOf=(...cells:EditorialCell[])=>cells.flatMap((c,i)=>!i?[c]:[cell(" "),c]);
 const project=clean(facts.project).split(/[\\/]+/u).filter(Boolean).at(-1)||"ASEN";
 const branch=clean(facts.changes?.branch),compact=width<65;
 const projectCell=(w:number)=>cell((compact?"":"◆ ")+bounded(project,w),"accent",undefined,true);
 const context=facts.hostStatus?.context,percent=percentage(context?.percent);
 const contextAlert=context?.state==="error"||context?.state==="warning";
 const compaction=facts.hostStatus?.compactionPressure;
 const near=compaction?.state==="available"&&compaction.atOrAboveThreshold===true;
 const dangerous=facts.permission==="super-yolo"||facts.permission==="yolo";
 const activity=facts.activity==="approval"?"Requiere aprobación":facts.activity==="editing"?"Editando":
  facts.activity==="working"?"En curso":"Listo";
 const status=cell((facts.activity==="approval"?"! ":facts.activity==="ready"||compact?"":"◐ ")+activity,
  facts.activity==="approval"?"warning":facts.activity==="ready"?"muted":"accent");
 const panel=facts.panelAvailable?cell(compact?" Panel ":" Panel › ","accent","panel"):undefined;
 const profiles=facts.profilesAvailable?facts.profileBusy?cell("Orquestador","muted"):
  cell(compact?" Orquestador ":" Orquestador ▾ ","accent","profiles",true):undefined;
 const activeAlerts:EditorialCell[]=[];
 if(dangerous)activeAlerts.push(cell("! "+facts.permission!.toUpperCase(),"error",undefined,true));
 if(facts.activity==="approval")activeAlerts.push(status);
 if(contextAlert)activeAlerts.push(cell("! Ctx "+percent,context.state==="error"?"error":"warning"));
 if(near)activeAlerts.push(cell("! Compactar","warning"));
 const pressure=activeAlerts.length>0;
 const model=facts.hostStatus?.selectedModel,response=facts.hostStatus?.respondingModel;
 const alternative=response&&(response.provider!==model?.provider||response.model!==model?.model);
 const modelLimit=width>=105?32:19;
 const chosen=modelText(model,modelLimit),reply=modelText(response,modelLimit);
 // Si el recorte hace coincidir dos rutas, señalar el cambio sin afirmar igualdad.
 const route=cell(alternative?"↪ "+(reply===chosen?"Otro modelo":reply):chosen,alternative?"warning":"text");
 const left=[projectCell(width>=105?22:14)];
 if(branch&&!compact){
  const prefix=facts.changes?.lastInspected?"↳ ~":"↳ ";
  left.push(cell(prefix+bounded(branch,width>=105?22:12),"muted"));
 }
 const middle:EditorialCell[]=[];
 if(profiles)middle.push(profiles);
 if(!compact&&model&&(chosen!=="?"||alternative))middle.push(route);
 const right:EditorialCell[]=[...(pressure?activeAlerts:[status])];
 const window=facts.hostStatus?.contextWindowUsage;
 const windowLabel=width>=105&&!pressure&&percent!=="?"&&window?
  cell(formatContextTokens(window.usedTokens)+"/"+formatContextTokens(window.windowTokens),"muted"):undefined;
 if(!compact&&!contextAlert&&percent!=="?")right.push(cell(percent+" ctx","muted"));
 if(windowLabel)right.push(windowLabel);
 if(panel)right.push(panel);
 const gap=compact&&width<=46?1:2;
 const size=()=>[left,middle,right].filter(g=>g.length).reduce((n,g,i)=>n+(i?gap:0)+span(groupOf(...g)),0);
 // Primero pierde sitio el contexto rutinario, luego rama/modelo y adornos;
 // ningún aviso pasa a indicar «Listo» al estrechar la terminal.
 const remove=(group:EditorialCell[],target:EditorialCell|undefined)=>{
  const at=target?group.indexOf(target):-1;if(at>=0)group.splice(at,1);
 };
 if(size()>width)remove(right,windowLabel);
 if(size()>width)remove(right,right.find(c=>c.text.endsWith(" ctx")));
 if(size()>width&&left.length>1)left.pop();
 if(size()>width)remove(middle,route);
 if(size()>width)left[0]=cell(bounded(project,8),"accent",undefined,true);
 if(size()>width)remove(middle,profiles);
 if(size()>width)left.length=0;
 if(size()>width)remove(right,panel);
 if(size()>width){
  const load=right.find(c=>c.text.startsWith("! Ctx"));
  const approval=right.find(c=>c===status&&facts.activity==="approval");
  if(approval)right[right.indexOf(approval)]=cell("! Aprobación","warning");
  if(size()>width&&load&&right.length>1)remove(right,load);
  if(size()>width&&right.length>1)remove(right,right.find(c=>c.text==="! Compactar"));
 }
 if(size()>width){
  const critical=right[0]??status;
  right.splice(0,right.length,cell(width===1&&pressure?"!":bounded(critical.text,width),critical.tone,undefined,critical.bold));
 }
 const groups=[left,middle,right].filter(g=>g.length).map(g=>groupOf(...g));
 const available=Math.max(0,width-size());
 const cells:EditorialCell[]=[];
 for(let i=0;i<groups.length;i++){
  if(i){
   // Mantener el panel en el extremo derecho. Con tres grupos el selector
   // queda entre ambos mediante un reparto sencillo, sin solapar los textos.
   const extra=groups.length===3?(i===1?Math.floor(available/2):Math.ceil(available/2)):available;
   cells.push(cell(" ".repeat(gap+extra)));
  }
  cells.push(...groups[i]!);
 }
 const trailing=width-span(cells);
 if(trailing>0)cells.push(cell(" ".repeat(trailing)));
 let offset=0;
 const hits:EditorialHit[]=[];
 for(const item of cells){
  const to=offset+visibleWidth(item.text);
  if(item.action&&item.text.trim())hits.push({action:item.action,from:offset,to});
  offset=to;
 }
 return {width,cells,hits};
}

export function paintNocturnoEditorialBar(layout:NocturnoEditorialLayout,options:NocturnoCommandBarOptions={}):string{
 const theme=options.theme;
 return layout.cells.map(({text,tone,action,bold})=>{
  if(!theme)return text;
  const content=tone==="text"?text:theme.fg(tone,text);
  const label=bold?theme.bold(content):content;
  if(action&&theme.bg)return theme.bg("selectedBg",label);
  return options.surface==="tinted"&&theme.bg?theme.bg("customMessageBg",label):label;
 }).join("");
}
