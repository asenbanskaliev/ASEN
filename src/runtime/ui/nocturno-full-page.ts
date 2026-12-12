import {sliceByColumn,visibleWidth,type KeybindingsManager,type TuiMouseEvent,type TuiMouseEventResult} from "@earendil-works/pi-tui";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {truncateForTerminal} from "../responsive-layout.js";

export const NOCTURNO_FULL_PAGE_OVERLAY={anchor:"top-left",width:"100%",maxHeight:"100%"} as const;
type PageTheme=Pick<Theme,"bg"|"fg"|"bold">;
const extent=(size:number)=>Number.isFinite(size)?Math.max(1,Math.floor(size)):1;

/** Cabecera baja: una fila, título neutro y solo el control de retorno
 * resaltado. Recibe límites ya usados por las zonas de clic de cada página. */
export function paintNocturnoPageChrome(title:string,exit:string,width:number,theme:PageTheme):string{
 const columns=extent(width),back=visibleWidth(exit)<=columns?exit:"";
 const offset=columns-visibleWidth(back),lead=offset>1?truncateForTerminal(title,offset-1):"";
 return theme.bg("customMessageBg",theme.fg("text",theme.bold(lead))+" ".repeat(offset-visibleWidth(lead)))+
  (back?theme.bg("selectedBg",theme.fg("accent",back)):"");
}

/** Pi compone la capa sobre el viewport. Las filas vacías también deben ser
 * opacas: maxHeight es sólo un límite, no completa la página por sí mismo. */
export function renderNocturnoFullPage(lines:readonly string[],columns:number,rows:number,theme:Pick<Theme,"bg">):string[]{
 const width=extent(columns),height=extent(rows),blank=theme.bg("customMessageBg"," ".repeat(width));
 return Array.from({length:height},(_,y)=>{
  const line=lines[y];
  if(!line)return blank;
  const fitted=visibleWidth(line)>width?sliceByColumn(line,0,width,true):line;
  const padding=width-visibleWidth(fitted);
  return fitted+(padding>0?theme.bg("customMessageBg"," ".repeat(padding)):"");
 });
}

interface ChoicePageOptions {
 title:string;choices:readonly string[];theme:PageTheme;
 rows:()=>number;current:()=>boolean;requestRender:()=>void;
 keys:Pick<KeybindingsManager,"matches">;complete:(value:string|undefined)=>void;
}
/** Selección sin lectura ni escritura: sólo devuelve una opción observada. */
export function createNocturnoFullPageChoice(options:ChoicePageOptions){
 let selected=0,closed=false,first=0,visible=0,renderedWidth=0,backOffset=0;
 const finish=(value?:string)=>{
  if(closed)return;
  closed=true;
  options.complete(options.current()?value:undefined);
 };
 const move=(delta:number)=>{
  if(!options.choices.length)return;
  selected=Math.max(0,Math.min(options.choices.length-1,selected+delta));
  options.requestRender();
 };
 return {
  render(columns:number){
   const height=extent(options.rows()),width=extent(columns);
   renderedWidth=width;visible=0;
   const cell=(text:string,tone:"text"|"accent"|"muted",strong=false,focus=false)=>
    options.theme.bg(focus?"selectedBg":"customMessageBg",options.theme.fg(tone,strong?options.theme.bold(text):text)+
     " ".repeat(Math.max(0,width-visibleWidth(text))));
   if(!options.current())return renderNocturnoFullPage([cell(truncateForTerminal(" Contexto cambiado",width),"muted")],width,height,options.theme);
   const exit=width>=22?"[Esc · Volver]":width>=7?"[Salir]":"";
   backOffset=width-visibleWidth(exit);
   const header=paintNocturnoPageChrome(" "+options.title,exit,width,options.theme);
   const page=Math.max(0,height-2);
   if(selected<first)first=selected;
   else if(selected>=first+page)first=selected-page+1;
   first=Math.min(Math.max(0,options.choices.length-page),Math.max(0,first));
   const list=options.choices.slice(first,first+page);
   visible=list.length;
   return renderNocturnoFullPage([header,
    ...list.map((choice,index)=>{
     const focus=first+index===selected;
     return cell(truncateForTerminal((focus?"  › ":"    ")+choice,width),focus?"accent":"text",false,focus);
    }),
    ...(height>1?[cell(truncateForTerminal(" ↑↓ Seleccionar · Intro confirmar",width),"muted")]:[]),
   ],width,height,options.theme);
  },
  handleInput(data:string){
   if(closed)return;
   if(!options.current()||data==="\u001b"||options.keys.matches(data,"tui.select.cancel")){finish();return;}
   if(options.keys.matches(data,"tui.select.up"))move(-1);
   if(options.keys.matches(data,"tui.select.down"))move(1);
   if(options.keys.matches(data,"tui.select.confirm")&&selected>=first&&selected<first+visible)finish(options.choices[selected]);
  },
  handleMouse(event:TuiMouseEvent):TuiMouseEventResult|undefined {
   if(closed||!options.current()||event.x<0||event.x>=renderedWidth)return;
   if(event.type==="wheel"&&Math.sign(event.wheelDelta??0)){move(Math.sign(event.wheelDelta!));return {handled:true};}
   if((event.type!=="press"&&event.type!=="click")||event.button!=="left")return;
   const back=event.y===0&&event.x>=backOffset;
   const choice=event.y>0&&event.y<=visible?options.choices[first+event.y-1]:undefined;
   if(!back&&choice===undefined)return;
   if(event.type==="click")finish(choice);
   return {handled:true,render:false};
  },
  invalidate(){},
 };
}
