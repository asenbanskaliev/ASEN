/**
 * T11: lateral derecho real solo si el host Pi ofrece un árbol adaptable.
 * La API interna es experimental: si no está disponible, no se modifica Pi.
 * Jamás ejecuta tareas, concede permisos ni inventa datos de modelos.
 */
import {ScrollView,getKeybindings,visibleWidth,type KeybindingsManager,type Component,type TUI,type TuiMouseEvent,type TuiMouseEventResult} from "@earendil-works/pi-tui";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {ASEN_PANEL_SECTIONS,projectAsenEditorialRail,type AsenPanelSection,type AsenPanelSnapshot,type EditorialRailRow} from "./ide-panel.js";
import {truncateForTerminal} from "../responsive-layout.js";
import {layoutNocturnoPanelHeading,nocturnoSessionMarker,renderNocturnoPanelPath} from "./nocturno-panel-style.js";
import {renderNocturnoSessionRail,type NocturnoSessionFacts} from "./nocturno-session-panel.js";
import type {T11Surface} from "./t11-chrome-settings.js";
import type {AsenAppearancePreset} from "./t11-appearance.js";
import type {T11Position,T11Density} from "./t11-layout-settings.js";

export const ASEN_RAIL_BREAKPOINT=140;
export const ASEN_RAIL_WIDTH=45;
export const ASEN_RAIL_GAP=3;
const INSPECTOR_SECTIONS=["TODOS","AGENTS","JOBS","CHANGES","REVIEW","INTEGRATIONS"] as const;
const INSPECTOR_LABELS={TODOS:"Plan",AGENTS:"Agentes",JOBS:"Trabajos",CHANGES:"Cambios",REVIEW:"Revisión",INTEGRATIONS:"Integraciones"} as const;
const INSPECTOR_GROUPS:Partial<Record<AsenPanelSection,string>>={TODOS:"TRABAJO",CHANGES:"EVIDENCIA",INTEGRATIONS:"ENTORNO"};
interface InspectorRail{active:()=>boolean;needsAttention:()=>boolean;openSession:()=>void}
const NODE=Symbol.for("@earendil-works/pi-tui/layout-node");
type LayoutNode={type:string;gap?:number;align?:"stretch"|"start"|"center"|"end";entries?:unknown[]};
type Root=Component&Record<symbol,unknown>;
type Host=TUI&{mode?:string;layoutRoot?:Root};
export interface AsenRailHandle{
 readonly hostSupported:()=>boolean;
 readonly pointerAvailable:()=>boolean;
 readonly active:()=>boolean;
 readonly sync:()=>void;
 readonly refresh:()=>void;
 /** Lectura de estado visual, sin acceder al modelo ni a autorizaciones. */
 readonly selectedSection:()=>AsenPanelSection;
 readonly collapsedSections:()=>readonly AsenPanelSection[];
 readonly dispose:()=>void;
}
function supported(root:Root|undefined):root is Root{
 if(!root||typeof root[NODE]!=="function")return false;
 const descriptor=Object.getOwnPropertyDescriptor(root,NODE);
 return !descriptor||descriptor.writable===true||descriptor.configurable===true;
}
export function installAsenNativeRail(
 tui:TUI,theme:Pick<Theme,"fg"|"bold">&Partial<Pick<Theme,"bg">>,read:()=>AsenPanelSnapshot|undefined,
 readPreset:()=>AsenAppearancePreset=()=>"neutral",
 readPosition:()=>T11Position=()=>"auto",readDensity:()=>T11Density=()=>"comfortable",
 keybindings:Pick<KeybindingsManager,"matches">=getKeybindings(),
 readSurface:()=>T11Surface=()=>"transparent",
 readSession:()=>NocturnoSessionFacts|undefined=()=>undefined,
 inspector?:InspectorRail
):AsenRailHandle{
 const host=tui as Host;
 let closed=false,originalRoot:Root|undefined,originalNode:(()=>LayoutNode)|undefined;
 let ownNode:(()=>LayoutNode)|undefined,ownDescriptor:PropertyDescriptor|undefined;
 let rebindTimer:ReturnType<typeof setInterval>|undefined;

 // El lateral no crea un segundo gestor de datos. Conserva solo selección y plegado.
 const folded=new Set<AsenPanelSection>();
 const sectionOrder=():readonly AsenPanelSection[]=>inspector?.active()?INSPECTOR_SECTIONS:ASEN_PANEL_SECTIONS;
 let selected:AsenPanelSection="TODOS",sessionEntry=-1;
 let inspectorExpandedIntegration=false;

 let focusWas:Component|null=null,ownsFocus=false,renderedHeadings=new Map<number,AsenPanelSection>();
 const focusHost=tui as TUI&{getFocusedComponent?:()=>Component|null};
 const releaseFocus=()=>{
  if(!ownsFocus)return;
  ownsFocus=false;
  // Si el árbol de Pi cambió de propietario, no reactivar el editor antiguo.
  const canRestore=host.layoutRoot===originalRoot;
  try{
   if(typeof focusHost.getFocusedComponent==="function"&&focusHost.getFocusedComponent()===content)
    tui.setFocus(canRestore?focusWas:null);
  }catch{/* Un foco anterior caducado no puede bloquear la salida. */}
  focusWas=null;
 };
 const unavailable:AsenPanelSnapshot={todos:[],agents:[],jobs:[],activityUnavailable:true};
 let basis:AsenPanelSnapshot|undefined,editorial:ReturnType<typeof projectAsenEditorialRail>=[];
 const toggle=(section:AsenPanelSection)=>{
  if(section==="INTEGRATIONS"&&inspector?.active()){
   inspectorExpandedIntegration=!inspectorExpandedIntegration;return;
  }
  if(folded.has(section))folded.delete(section);else folded.add(section);
 };
 const content:Component={
  render(width:number):string[]{
   const cols=Math.max(12,Math.min(1000,Math.floor(width)-2));
   const snapshot=read()??unavailable,density=readDensity(),surface=readSurface();
   // Selección, scroll y resize reutilizan hechos ya proyectados. Una nueva
   // observación reemplaza el snapshot; no se consulta nada durante el render.
   if(snapshot!==basis){basis=snapshot;editorial=projectAsenEditorialRail(snapshot);}
   renderedHeadings=new Map<number,AsenPanelSection>();
   const rows:string[]=[];
   const paintRow=(text:string)=>{
    const line=" "+text;
    if(surface!=="tinted"||typeof theme.bg!=="function")return line;
    const widthCells=Math.max(1,Math.min(1000,Math.floor(width)));
    const padding=" ".repeat(Math.max(0,widthCells-visibleWidth(line)));
    // El tramo de relleno tiene su propio fondo: un reset de estilos en
    // una celda de texto no puede dejar en escalera la superficie derecha.
    return theme.bg("customMessageBg",line)+(padding?theme.bg("customMessageBg",padding):"");
   };
   const paintFact=(fact:EditorialRailRow)=>paintRow(theme.fg(fact.tone,truncateForTerminal("  "+fact.text,cols)));
   const editorialMode=inspector?.active()===true;
   sessionEntry=-1;
   if(density==="comfortable")rows.push(paintRow(""));
   if(editorialMode&&inspector?.needsAttention()){
    rows.push(paintRow(theme.fg("warning",theme.bold("PENDIENTE DE TI"))));
    rows.push(paintRow(theme.fg("warning","  Revisar cambio de modelo")));
   }
   for(const section of sectionOrder()){
    const group=editorial.find(entry=>entry.section===section);
    if(!group)continue;
    const collapsed=folded.has(section)||(editorialMode&&section==="INTEGRATIONS"&&!inspectorExpandedIntegration);
    const highlighted=ownsFocus&&focusHost.getFocusedComponent?.()===content&&section===selected;
    const heading=layoutNocturnoPanelHeading({section,summary:group.summary.text,width:cols,
     folded:collapsed,...(editorialMode?{label:INSPECTOR_LABELS[section]}:{}),...(highlighted?{leading:"> "}:{})});
    const groupLabel=editorialMode?INSPECTOR_GROUPS[section]:undefined;
    if(groupLabel)rows.push(paintRow(theme.fg("muted",theme.bold(groupLabel))));
    else if(!editorialMode&&group.section==="CHANGES"&&density==="comfortable")rows.push(paintRow(""));
    renderedHeadings.set(rows.length,group.section);
    rows.push(paintRow(theme.fg(editorialMode&&!highlighted?"text":"accent",theme.bold(heading.title))+
     (heading.icon?theme.fg("muted",heading.icon):"")+heading.gap+
     (heading.summary?theme.fg(group.summary.tone,heading.summary):"")));
    if(collapsed||density==="minimal")continue;
    const limit=density==="comfortable"?4:2;
    const shown=group.rows.length>limit?limit-1:limit;
    for(const fact of group.rows.slice(0,shown))rows.push(paintFact(fact));
    if(group.rows.length>shown)rows.push(paintFact({text:"… "+(group.rows.length-shown)+" más",tone:"muted"}));
   }
   const session=readSession();
   if(editorialMode){
    sessionEntry=rows.length;
    rows.push(paintRow(theme.fg("accent","  Sesión ›")));
   }else if(session){
    if(density==="comfortable")rows.push(paintRow(""));
    const heading=renderNocturnoSessionRail(session,cols,true)[0]!;
    const icon=nocturnoSessionMarker(cols,visibleWidth(heading));
    rows.push(paintRow(theme.fg("accent",theme.bold(heading))+(icon?theme.fg("muted",icon):"")));
    if(density!=="minimal")rows.push(paintRow(theme.fg("muted",renderNocturnoPanelPath(session.project,cols))));
   }
   return rows;
  },
  handleMouse(event:TuiMouseEvent):TuiMouseEventResult|undefined{
   if(!eligible()||event.button!=="left")return;
   if(inspector?.active()&&sessionEntry>=0&&event.y===sessionEntry&&event.x>=2&&event.x<13){
    if(event.type==="click")inspector.openSession();
    return event.type==="press"||event.type==="click"?{handled:true}:undefined;
   }
   if(event.type!=="press")return;
   // En Pi 1.2 la coordenada es local al hijo dentro de ScrollView; ya
   // incluye el desplazamiento del contenido. No se usa screenY absoluto.
   const section=renderedHeadings.get(event.y);
   if(section===undefined)return;
   selected=section;toggle(section);
   const focusAvailable=typeof focusHost.getFocusedComponent==="function";
   if(focusAvailable&&!ownsFocus){
    focusWas=focusHost.getFocusedComponent!();
    ownsFocus=true;
   }
   scroll.invalidate();
   try{tui.requestRender();}catch{}
   return {handled:true,...(focusAvailable?{focus:true}:{})};
  },
  handleInput(data:string):void{
   if(!ownsFocus)return;
   if(typeof focusHost.getFocusedComponent==="function"&&focusHost.getFocusedComponent()!==content){
    // Pi entregó el foco a otro componente; no interceptar sus teclas.
    ownsFocus=false;focusWas=null;return;
   }
   const matches=(action:Parameters<KeybindingsManager["matches"]>[1])=>keybindings.matches(data,action);
   if(data==="q"||matches("tui.select.cancel")){
    releaseFocus();try{tui.requestRender();}catch{}return;
   }
   const sections=sectionOrder(),index=sections.indexOf(selected);
   if(matches("tui.input.tab")||matches("tui.select.down")||data==="j")
    selected=sections[(index+1)%sections.length]!;
   else if(matches("tui.select.up")||data==="k")
    selected=sections[(index+sections.length-1)%sections.length]!;
   else if(data===" "||matches("tui.select.confirm"))toggle(selected);
   else return; // No se interpreta una orden para ejecutar agentes.
   // Si la sección seleccionada queda fuera del panel visible, hacerla visible
   // usando el desplazamiento propio de ScrollView, nunca el de la conversación.
   const row=[...renderedHeadings].find(([,section])=>section===selected)?.[0];
   if(row!==undefined&&scroll.viewportHeight>0){
    const top=scroll.scrollTop,bottom=top+scroll.viewportHeight;
    if(row<top)scroll.scrollTo(row,{disableFollow:true});
    else if(row>=bottom)scroll.scrollTo(row-scroll.viewportHeight+1,{disableFollow:true});
   }
   scroll.invalidate();
   try{tui.requestRender();}catch{}
  },
  invalidate(){renderedHeadings.clear();}
 };
 const scroll=new ScrollView(content,{follow:"none",primary:false,overscroll:"contain",scrollbar:"auto"});
 const leaf:Component&Record<symbol,unknown>={
  render:()=>[],invalidate(){},
 };
 const position=():"none"|"right"|"bottom"=>{
  if(closed||host.mode!=="fullscreen")return "none";
  const cols=tui.terminal?.columns??0,rows=tui.terminal?.rows??24,requested=readPosition();
  if(requested==="hidden")return "none";
  if(requested==="bottom")return cols>=24&&rows>=16?"bottom":"none";
  if(requested==="right")return cols>=ASEN_RAIL_BREAKPOINT?"right":"none";
  return readPreset()!=="light"&&cols>=ASEN_RAIL_BREAKPOINT?"right":"none";
 };
 const eligible=()=>position()!=="none";
 const detach=()=>{
  if(originalRoot&&originalNode&&ownNode&&originalRoot[NODE]===ownNode){
   if(ownDescriptor)Object.defineProperty(originalRoot,NODE,ownDescriptor);
   else Reflect.deleteProperty(originalRoot,NODE);
  }
  originalRoot=undefined;originalNode=undefined;ownNode=undefined;ownDescriptor=undefined;
 };
 const sync=()=>{
  if(closed)return;
  const root=host.layoutRoot;
  if(root===originalRoot&&ownNode&&root?.[NODE]===ownNode){if(!eligible())releaseFocus();return;}
  releaseFocus();detach();
  if(!supported(root))return;
  const before=root[NODE] as ()=>LayoutNode;
  const descriptor=Object.getOwnPropertyDescriptor(root,NODE);
  const left=()=>before.call(root);
  leaf[NODE]=left;
  const composed=():LayoutNode=>{
   if(!eligible()){releaseFocus();return before.call(root);}
   if(position()==="bottom")return {type:"vstack",gap:1,align:"stretch",entries:[
    {component:leaf,basis:0,grow:1,shrink:1,minSize:1},
    {component:scroll,basis:8,grow:0,shrink:0,minSize:8},
   ]};
   return {type:"hstack",gap:ASEN_RAIL_GAP,align:"stretch",entries:[
    {component:leaf,basis:0,grow:1,shrink:1,minSize:1},
    {component:scroll,basis:ASEN_RAIL_WIDTH,grow:0,shrink:0,minSize:ASEN_RAIL_WIDTH},
   ]};
  };
  try{root[NODE]=composed;}catch{return;}
  originalRoot=root;originalNode=before;ownNode=composed;ownDescriptor=descriptor;
  try{tui.requestRender();}catch{/* La composición visual es opcional. */}
 };
 const hostSupported=()=>!!(originalRoot&&ownNode&&originalRoot[NODE]===ownNode);
 const active=()=>{const enabled=hostSupported()&&eligible();if(!enabled)releaseFocus();return enabled;};
 const refresh=()=>{if(closed)return;if(!eligible())releaseFocus();scroll.invalidate();try{tui.requestRender();}catch{/* Es una vista auxiliar. */}};
 const dispose=()=>{if(closed)return;releaseFocus();closed=true;
  if(rebindTimer!==undefined)clearInterval(rebindTimer);rebindTimer=undefined;
  detach();try{tui.requestRender();}catch{/* No bloquear el cierre. */}};
 sync();
 // El host sustituye el árbol al cambiar entre regular/fullscreen. No
 // alcanza con conectar al crear la cabecera: reanudar sin invadir otros
 // propietarios y cerrar el temporizador al terminar la sesión.
 rebindTimer=setInterval(sync,100);
 rebindTimer.unref?.();
 return {hostSupported,pointerAvailable:()=>!closed&&host.mode==="fullscreen",active,sync,refresh,selectedSection:()=>selected,collapsedSections:()=>[...folded,...(inspector?.active()&&!inspectorExpandedIntegration&&!folded.has("INTEGRATIONS")?["INTEGRATIONS" as const]:[])],dispose};
}
