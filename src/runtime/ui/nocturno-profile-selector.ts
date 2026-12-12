import type {Theme} from "@earendil-works/pi-coding-agent";
import {visibleWidth,type KeybindingsManager,type TuiMouseEvent,type TuiMouseEventResult} from "@earendil-works/pi-tui";
import {sanitizeTerminalText,truncateForTerminal} from "../responsive-layout.js";
import {paintNocturnoPageChrome,renderNocturnoFullPage} from "./nocturno-full-page.js";

export type ProfileSelectorChoice=
 |{kind:"session"|"default"|"edit"|"orchestrator";name:string}
 |{kind:"options"};
type Options={
 names:readonly string[];session?:string;defaultName?:string;available:boolean;
 theme:Pick<Theme,"fg"|"bg"|"bold">;keys:Pick<KeybindingsManager,"matches">;
 rows:()=>number;current:()=>boolean;redraw:()=>void;
 complete:(choice:ProfileSelectorChoice|undefined)=>void;
};
const actions=[
 {kind:"session",label:"Usar en esta sesión",detail:"No modifica el predeterminado."},
 {kind:"edit",label:"Editar perfil",detail:"Guardar cambios no activa el perfil."},
 {kind:"default",label:"Hacer predeterminado",detail:"No sustituye la captura de esta sesión."},
 {kind:"orchestrator",label:"Orquestador",detail:"Modelo inicial y alternativas, aparte de los agentes."},
] as const;
const safe=(name:string)=>sanitizeTerminalText(name);
const dimension=(n:number)=>Number.isFinite(n)?Math.max(1,Math.floor(n)):1;
const clamp=(n:number,max:number)=>Math.max(0,Math.min(n,Math.max(0,max)));

/** Seleccionar o inspeccionar nunca activa el perfil. Devuelve sólo elecciones explícitas al anfitrión. */
export function createNocturnoProfileSelector(opt:Options){
 const names=opt.available?opt.names.slice(0,64):[];
 let cursor=Math.max(0,names.indexOf(opt.session??"")),start=0,detail=false,action=0,closed=false,width=0,height=0,body=0;
 let hits:{x:number;y:number;end:number;click:()=>void}[]=[];
 const finish=(choice?:ProfileSelectorChoice)=>{
  if(closed)return;
  closed=true;hits=[];opt.complete(opt.current()?choice:undefined);
 };
 const redraw=()=>{hits=[];opt.redraw();};
 // Opciones es una fila aparte; abrir una ficha no activa nada.
 const open=(index=cursor)=>{
  if(!opt.current()){finish();return;}
  if(index===names.length){finish({kind:"options"});return;}
  if(names[index]===undefined)return;
  cursor=index;detail=true;action=0;redraw();
 };
 const apply=(index=action)=>{
  if(!opt.current()){finish();return;}
  const name=names[cursor],item=actions[index];
  if(detail&&name!==undefined&&item)finish({kind:item.kind,name});
 };
 const back=()=>{if(detail){detail=false;redraw();}else finish();};
 const move=(delta:number)=>{
  if(detail)action=clamp(action+delta,actions.length-1);
  else cursor=clamp(cursor+delta,names.length);
  redraw();
 };
 const render=(columns:number)=>{
  hits=[];width=dimension(columns);height=dimension(opt.rows());body=Math.max(0,height-4);
  const paint=(value:string,n=width,tone:"text"|"muted"|"accent"="text",active=false)=>{
   const fit=truncateForTerminal(value,n);
   return opt.theme.bg(active?"selectedBg":"customMessageBg",
    opt.theme.fg(tone,active?opt.theme.bold(fit):fit)+" ".repeat(n-visibleWidth(fit)));
  };
  if(closed||!opt.current())return renderNocturnoFullPage([paint(" Perfiles · contexto cambiado")],width,height,opt.theme);
  const exit=width>=22?"[Esc · Volver]":width>=6?"[Esc]":"";
  if(exit)hits.push({x:width-visibleWidth(exit),end:width,y:0,click:back});
  const header=paintNocturnoPageChrome(" Perfiles · Grafito",exit,width,opt.theme);
  if(body<1||width<14)return renderNocturnoFullPage([header],width,height,opt.theme);
  const rows=[header,
   paint(" Esta sesión: "+(opt.session?safe(opt.session):"Sin captura"),width,"accent"),
   paint(" Predeterminado: "+(!opt.available?"No disponible":opt.defaultName?safe(opt.defaultName):"Sin selección"),width,"muted")];
  const split=!detail&&width>=88&&height>=9?Math.min(49,Math.floor(width*.47)):0;
  if(detail){
   rows.push(paint(" Perfil global · "+safe(names[cursor]??""),width,"accent"));
   const count=body-1,offset=clamp(action-Math.max(0,count-1),actions.length-count);
   for(let i=0;i<count;i++){
    const index=offset+i,item=actions[index],active=index===action;
    if(item)hits.push({x:0,end:width,y:4+i,click:()=>apply(index)});
    rows.push(paint(item?(active?" › ":"   ")+item.label+(width>=85?"  ·  "+item.detail:""):"",width,active?"accent":"text",active&&!!item));
   }
  }else{
   if(cursor<start)start=cursor;
   if(cursor>=start+body)start=cursor-body+1;
   start=clamp(start,names.length+1-body);
   const name=names[cursor],guidance=name!==undefined?[" PERFIL GLOBAL"," "+safe(name),"",
    " Seleccionar sólo abre la ficha."," Usar, editar y hacer predeterminado son acciones distintas."]:
    [opt.available?" OPCIONES ADICIONALES":" INVENTARIO NO DISPONIBLE"," Crear, restaurar herencia, editar el proyecto y más."];
   for(let i=0;i<body;i++){
    const index=start+i,row=names[index],selected=index===cursor,n=split||width;
    const label=row===undefined?(index===names.length?"Otras opciones":""):
     (row===opt.session?"Sesión · ":"")+(row===opt.defaultName?"Predet. · ":"")+safe(row);
    if(label)hits.push({x:0,end:n,y:3+i,click:()=>open(index)});
    const left=paint(label?(selected?" › ":"   ")+label:"",n,selected?"accent":"text",selected&&!!label);
    rows.push(split?left+paint("│",1,"muted")+paint(guidance[i]??"",width-split-1,i===0?"accent":"muted"):left);
   }
  }
  rows.push(paint(detail?" ↑↓ Acción · Intro confirmar · Esc Atrás":" ↑↓ Perfil · Intro abrir · Esc Salir",width,"muted"));
  return renderNocturnoFullPage(rows,width,height,opt.theme);
 };
 function handleInput(data:string){
  if(closed)return;
  if(!opt.current()){finish();return;}
  const matches=(key:Parameters<KeybindingsManager["matches"]>[1])=>opt.keys.matches(data,key);
  if(data==="\u001b"||matches("tui.select.cancel")){back();return;}
  if(body<1||width<14)return;
  if(data==="\u001b[A"||matches("tui.select.up")){move(-1);return;}
  if(data==="\u001b[B"||data==="\t"||matches("tui.select.down")){move(1);return;}
  if(data==="\r"||matches("tui.select.confirm")){
   if(detail){if(body>=2)apply();}else open();
  }
 }
 function handleMouse(event:TuiMouseEvent):TuiMouseEventResult|undefined{
  if(closed)return;
  if(!opt.current()){finish();return {handled:true};}
  if(!Number.isSafeInteger(event.x)||!Number.isSafeInteger(event.y)||event.x<0||event.x>=width||event.y<0||event.y>=height)return;
  if(event.type==="wheel"&&Number.isFinite(event.wheelDelta)&&event.wheelDelta&&body>0){
   move(Math.sign(event.wheelDelta));return {handled:true};
  }
  if(event.button!=="left"||(event.type!=="click"&&event.type!=="press"))return;
  const hit=hits.find(row=>row.y===event.y&&event.x>=row.x&&event.x<row.end);
  if(!hit)return;
  if(event.type==="click")hit.click();
  return {handled:true,render:false};
 }
 return {render,handleInput,handleMouse,invalidate(){hits=[];body=0;}};
}
