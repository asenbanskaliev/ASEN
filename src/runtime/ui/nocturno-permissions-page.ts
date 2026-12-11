import type {Theme} from "@earendil-works/pi-coding-agent";
import {visibleWidth,wrapTextWithAnsi,type KeybindingsManager,type TuiMouseEvent,type TuiMouseEventResult} from "@earendil-works/pi-tui";
import type {AsenPermissionMode} from "../../security/permission-mode-policy.js";
import {truncateForTerminal} from "../responsive-layout.js";
import {paintNocturnoPageChrome,renderNocturnoFullPage} from "./nocturno-full-page.js";

const modes=[
 {id:"normal",name:"Normal",label:"Confirma acciones protegidas",detail:"Pi pide confirmación antes de realizar acciones protegidas."},
 {id:"auto",name:"Auto",label:"Revisión independiente",detail:"Un revisor independiente evalúa los casos permitidos. Puede consultar otro modelo y consumir recursos."},
 {id:"yolo",name:"YOLO",label:"Entregas rutinarias acotadas",detail:"Omite avisos de entregas rutinarias dentro del ámbito. No omite los de acciones destructivas."},
 {id:"super-yolo",name:"Super YOLO",label:"Menos avisos del shell",detail:"Omite confirmaciones de shell protegidas. Mantiene los bloqueos críticos y los consentimientos independientes."},
] as const satisfies readonly {id:AsenPermissionMode;name:string;label:string;detail:string}[];
const boundary="Los permisos del Writer, las rutas privadas y los consentimientos obligatorios no cambian.";
type Options=Readonly<{
 active:AsenPermissionMode;saved:AsenPermissionMode;malformedDefault:boolean;auto:boolean;theme:Pick<Theme,"bg"|"fg"|"bold">;
 keys?:Pick<KeybindingsManager,"matches">;rows:()=>number;columns:()=>number;current:()=>boolean;redraw:()=>void;complete:(mode?:AsenPermissionMode)=>void;
}>;
const extent=(size:number)=>Number.isFinite(size)?Math.max(1,Math.floor(size)):1;
const clamp=(value:number,max:number)=>Math.max(0,Math.min(max,value));

/** Vista sin efectos: devuelve un modo sólo tras una confirmación aparte y visible. */
export function createNocturnoPermissionsPage(options:Options){
 let width=1,height=1,selected=Math.max(0,modes.findIndex(row=>row.id===options.active)),confirm=false,action=0,closed=false;
 let hits:{x:number;y:number;end:number;run:()=>void}[]=[],canConfirm=false,canBrowse=false;
 const active=modes.find(row=>row.id===options.active)!.name,saved=modes.find(row=>row.id===options.saved)!.name;
 const row=()=>modes[selected]!;
 const supported=()=>row().id!=="auto"||options.auto;
 const finish=(mode?:AsenPermissionMode)=>{if(!closed){closed=true;options.complete(options.current()?mode:undefined);}};
 const redraw=()=>{hits=[];canBrowse=false;canConfirm=false;options.redraw();};
 const currentFrame=()=>{
  // Pi procesa el resize antes de componer la siguiente imagen. Durante
  // ese intervalo los atajos y las coordenadas del frame previo caducan.
  if(options.columns()===width&&options.rows()===height)return true;
  action=0;redraw();return false;
 };
 const open=(index=selected)=>{
  if(!canBrowse)return;
  selected=index;
  if(row().id===options.active||!supported()){redraw();return;}
  confirm=true;action=0;redraw();
 };
 const choose=(index=action)=>{
  if(!confirm||!canConfirm)return;
  finish(index===1&&supported()?row().id:undefined);
 };
 const move=(delta:number)=>{
  if(confirm){if(canConfirm)action=clamp(action+delta,1);}
  else if(canBrowse)selected=clamp(selected+delta,modes.length-1);
  // Pi vuelve a renderizar antes de aceptar otra selección; el foco no cambia la vista activa.
  options.redraw();
 };
 const paint=(text:string,n:number,tone:"text"|"accent"|"muted"|"warning"="text",focus=false,section=false)=>{
  const fit=truncateForTerminal(text,n);
  return options.theme.bg(focus?"selectedBg":"customMessageBg",
   options.theme.fg(tone,focus||section?options.theme.bold(fit):fit)+" ".repeat(Math.max(0,n-visibleWidth(fit))));
 };
 const wrap=(text:string,n:number)=>wrapTextWithAnsi(text,Math.max(1,n-2)).map(line=>" "+line);
 const render=(columns:number)=>{
  width=extent(columns);height=extent(options.rows());hits=[];canBrowse=false;canConfirm=false;
  const title=" Permisos · "+(confirm?"Confirmar":"Sesión"),longExit="[Esc · Volver]";
  // Medir celdas, no píxeles: reducir la ayuda antes de recortar el título.
  const exit=width>=visibleWidth(title)+visibleWidth(longExit)+1?longExit:width>=6?"[Esc]":"";
  const header=paintNocturnoPageChrome(title,exit,width,options.theme);
  if(exit)hits.push({x:width-visibleWidth(exit),end:width,y:0,run:()=>finish()});
  const result=(lines:string[])=>renderNocturnoFullPage(lines,width,height,options.theme);
  if(!options.current())return result([header,paint(" La sesión cambió. Vuelve a abrir Permisos.",width,"warning")]);
  if(width<32||height<8){action=0;return result([header,paint(" Amplía el terminal",width,"warning")]);}
  const lead=confirm?` ${active} → ${row().name}`:` Actual: ${active}`;
  if(confirm){
   const details=[
    paint(" Cambiar sólo esta sesión",width,"accent",false,true),
    ...wrap(row().detail,width).map(s=>paint(s,width)),
    ...wrap(boundary,width).map(s=>paint(s,width,"muted")),
   ];
   if(2+details.length+3>height){
    // Cuando el aviso desaparece, la intención visual ya no es vigente.
    // Al volver a caber, Intro debe cancelar salvo que se elija Aplicar de nuevo.
    action=0;
    return result([header,paint(lead,width,"muted"),paint(" Amplía para leer y confirmar",width,"warning")]);
   }
   canConfirm=true;
   const body=[header,paint(lead,width,"muted"),...details];
   for(const [i,label] of ["Cancelar","Aplicar a esta sesión"].entries()){
    hits.push({x:0,end:width,y:body.length,run:()=>choose(i)});
    body.push(paint((i===action?" › ":"   ")+label,width,i===action?"accent":"text",i===action));
   }
   while(body.length<height-1)body.push("");
   body.push(paint(" ↑↓ Elegir · Intro · Esc Cancelar",width,"muted"));
   return result(body);
  }
  canBrowse=true;
  const split=width>=96?Math.min(53,Math.floor(width/2)):0;
  const detailWidth=split?width-split-1:width;
  const state=!supported()?"Sin revisor · no se puede activar":row().id===options.active?"Activo en esta sesión":"Disponible para esta sesión";
  const defaults=options.malformedDefault?"Predeterminado no válido":`Predeterminado: ${saved}`;
  const detail=[` ${row().name} · ${state}`,...wrap(row().detail,detailWidth),...wrap(boundary,detailWidth)];
  const lines=[header,split?paint(lead,split,"accent")+paint("│",1,"muted")+paint(" "+defaults,detailWidth,"muted"):
   paint(lead,width,"accent")];
  if(!split)lines.push(paint(" "+defaults,width,"muted"));
  for(const [index,item] of modes.entries()){
   const n=split||width,hitLine=lines.length,focus=index===selected;
   const caption=item.id==="auto"&&!options.auto?"Sin revisor":item.label;
   hits.push({x:0,end:n,y:hitLine,run:()=>open(index)});
   lines.push(paint((focus?" › ":"   ")+item.name+" · "+caption,n,focus?"accent":"text",focus)+
    (split?paint("│",1,"muted")+paint(detail[index]??"",detailWidth,index===0?"accent":"text"):""));
  }
  while(lines.length<height-1){
   const i=lines.length-(split?2:7);
   lines.push(split?(i<detail.length?paint("",split)+paint("│",1,"muted")+paint(detail[i]??"",detailWidth):""):
    paint(detail[i]??"",width,i===0?"accent":"muted"));
  }
  lines.push(paint(" ↑↓ Elegir · Intro Revisar · Esc Salir",width,"muted"));
  return result(lines);
 };
 return {render,invalidate(){},handleInput(data:string){
  if(closed)return;
  const key=(action:Parameters<KeybindingsManager["matches"]>[1],fallback:string)=>options.keys?.matches(data,action)??data===fallback;
  if(!options.current()||data==="\x1b"||key("tui.select.cancel","\x1b")){finish();return;}
  if(key("tui.select.up","\x1b[A")){move(-1);return;}
  if(key("tui.select.down","\x1b[B")){move(1);return;}
  if(key("tui.select.confirm","\r")&&currentFrame()){if(confirm)choose();else open();}
 },handleMouse(event:TuiMouseEvent):TuiMouseEventResult|undefined{
  if(closed)return;
  if(!options.current()){finish();return {handled:true};}
  if(!currentFrame())return {handled:true};
  if(!Number.isSafeInteger(event.x)||!Number.isSafeInteger(event.y)||event.x<0||event.x>=width||event.y<0||event.y>=height)return;
  if((event.type!=="press"&&event.type!=="click")||event.button!=="left")return;
  const hit=hits.find(entry=>entry.y===event.y&&event.x>=entry.x&&event.x<entry.end);
  if(!hit)return;
  if(event.type==="click")hit.run();
  return {handled:true,render:false};
 }};
}
