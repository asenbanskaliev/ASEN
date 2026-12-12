import type {Theme} from "@earendil-works/pi-coding-agent";
import {visibleWidth,wrapTextWithAnsi,type KeybindingsManager,type TuiMouseEvent,type TuiMouseEventResult} from "@earendil-works/pi-tui";
import {truncateForTerminal} from "../responsive-layout.js";
import {paintNocturnoPageChrome,renderNocturnoFullPage} from "./nocturno-full-page.js";

type Tone="text"|"accent"|"muted"|"warning";
export type InspectionRow=Readonly<{label:string;lines:readonly string[];tone?:Tone;action?:string}>;
export type InspectionGroup=Readonly<{name:string;summary:string;empty:string;rows:readonly InspectionRow[];previewSelected?:boolean}>;
export type InspectionPage=Readonly<{title:string;groups:readonly [InspectionGroup,...InspectionGroup[]];initial?:number}>;
type Options={
 theme:Pick<Theme,"fg"|"bg"|"bold">;keys?:Pick<KeybindingsManager,"matches">;
 rows:()=>number;current:()=>boolean;redraw:()=>void;close:()=>void;
 startInDetail?:boolean;nextAction?:string;nextLabel?:string;activate?:(action:string)=>void;
};
const clamp=(n:number,max:number)=>Math.max(0,Math.min(n,Math.max(0,max)));
const size=(n:number)=>Number.isFinite(n)?Math.max(1,Math.floor(n)):1;

/** Visor sin lecturas durante el renderizado. Sólo gestos explícitos eligen una acción. */
export function createNocturnoInspectionPage(page:InspectionPage,opt:Options){
 const panes=page.groups.map(()=>({cursor:0,first:0,offset:0,detail:false}));
 let tab=clamp(page.initial??0,page.groups.length-1),closed=false,width=0,height=0,body=0,split=0,limit=0;
 let hits:{x:number;y:number;end:number;click:()=>void}[]=[];
 if(opt.startInDetail&&page.groups[tab]?.rows[0])panes[tab]!.detail=true;
 const pane=()=>panes[tab]!;
 const group=()=>page.groups[tab]!;
 const redraw=()=>{hits=[];opt.redraw();};
 const close=()=>{if(!closed){closed=true;hits=[];opt.close();}};
 const back=()=>{if(pane().detail&&!opt.startInDetail){pane().detail=false;redraw();}else close();};
 const activate=(action:string)=>{if(!closed&&opt.current()&&opt.activate){closed=true;hits=[];opt.activate(action);}};
 const open=(index=pane().cursor)=>{
  const row=group().rows[index];
  if(!row||!opt.current())return;
  if(row.action&&opt.activate){activate(row.action);return;}
  const state=pane();
  if(state.cursor!==index)state.offset=0;
  state.cursor=index;state.detail=true;redraw();
 };
 const changeTab=(index:number)=>{
  if(index!==tab&&page.groups[index]){tab=index;redraw();}
 };
 const move=(delta:number,detail=pane().detail)=>{
  const state=pane(),rows=group().rows;
  if(detail)state.offset=clamp(state.offset+delta,limit);
  else{
   const next=clamp(state.cursor+delta,rows.length-1);
   if(next!==state.cursor){state.cursor=next;state.offset=0;state.detail=false;}
  }
  redraw();
 };
 const render=(columns:number)=>{
  hits=[];width=size(columns);height=size(opt.rows());body=Math.max(0,height-4);
  split=!opt.startInDetail&&width>=100&&height>=9?Math.min(42,Math.floor(width*.38)):0;
  const paint=(value:string,n:number,tone:Tone="text",active=false)=>{
   const fit=truncateForTerminal(value,n);
   return opt.theme.bg(active?"selectedBg":"customMessageBg",opt.theme.fg(tone,active?opt.theme.bold(fit):fit)+" ".repeat(n-visibleWidth(fit)));
  };
  if(closed||!opt.current())return renderNocturnoFullPage([paint(" Contexto cambiado",width,"muted")],width,height,opt.theme);
  const title=" "+page.title+" · solo lectura",exit=width>=22?"[Esc · Volver]":width>=6?"[Esc]":"";
  const right=width-visibleWidth(exit);
  if(exit)hits.push({x:right,end:width,y:0,click:back});
  const header=paintNocturnoPageChrome(title,exit,width,opt.theme);
  if(body<1||width<12)return renderNocturnoFullPage([header],width,height,opt.theme);
  const state=pane(),data=group(),item=data.rows[state.cursor];
  const extent=split?width-split-1:width,activeDetail=state.detail&&!!item;
  const indices=data.rows;
  if(state.cursor<state.first)state.first=state.cursor;
  else if(state.cursor>=state.first+body)state.first=state.cursor-body+1;
  state.first=clamp(state.first,indices.length-body);
  const wrap=(rows:readonly string[])=>rows.flatMap(row=>row?wrapTextWithAnsi(row,extent-2).map(text=>" "+text):[""]);
  const preview=!!(split&&data.previewSelected&&item);
  const source=(activeDetail||preview)&&item?item.lines:indices.length?["Elige una fila con Intro o clic."]:[data.empty];
  const main=wrap(source);
  limit=Math.max(0,main.length-body);state.offset=clamp(state.offset,limit);
  let tabs="";
  for(const [index,entry] of page.groups.entries()){
   if(page.groups.length===1)break;
   const name=index===tab?" ["+entry.name+"] ":" "+entry.name+" ";
   const start=visibleWidth(tabs),end=start+visibleWidth(name);
   if(end>width)break;
   hits.push({x:start,end,y:1,click:()=>changeTab(index)});
   tabs+=paint(name,end-start,index===tab?"accent":"muted",index===tab);
  }
  const lines=[header,tabs||paint(" "+data.name,width,"accent"),paint(" "+(activeDetail&&!split?item.label:data.summary),width,"muted")];
  const drawIndex=(i:number,n:number)=>{
   const index=state.first+i,row=indices[index],chosen=state.cursor===index;
   if(!row)return paint("",n);
   hits.push({x:0,end:n,y:i+3,click:()=>open(index)});
   return paint((chosen?" › ":"   ")+row.label,n,row.tone??(chosen?"accent":"text"),chosen);
  };
  const drawDetail=(i:number)=>paint(main[state.offset+i]??"",extent,activeDetail&&i===0?item.tone??"accent":"text");
  for(let i=0;i<body;i++)lines.push(split?drawIndex(i,split)+paint("│",1,"muted")+drawDetail(i):
   activeDetail||!indices.length?drawDetail(i):drawIndex(i,width));
  const help=activeDetail?" ↑↓ Desplazar · Esc Atrás":indices.length?" ↑↓ Elegir · Intro Abrir · Esc Salir":" Esc Salir";
  const tabHelp=page.groups.length>1?" · Tab Sección":"",progress=limit&&activeDetail?" · "+(state.offset+1)+"/"+(limit+1):"";
  const compactHelp=width<=58&&tabHelp?" Tab Sección · "+(activeDetail?"↑↓ Leer · Esc Atrás":
   indices.length?"↑↓ · Intro Abrir · Esc":"Esc Salir"):undefined;
  if(activeDetail&&opt.nextAction&&opt.activate&&width>=14){
   const label=opt.nextLabel??"Siguiente";
   const next=truncateForTerminal(width>=42?" [Intro · "+label+"] ":" ["+label+"] ",width);
   const right=width-visibleWidth(next);
   hits.push({x:right,end:width,y:height-1,click:()=>activate(opt.nextAction!)});
   lines.push((right>0?paint(help+progress,right,"muted"):"")+paint(next,visibleWidth(next),"accent",true));
  }else lines.push(paint((compactHelp??help+tabHelp)+progress,width,"muted"));
  return renderNocturnoFullPage(lines,width,height,opt.theme);
 };
 function handleInput(data:string){
  if(closed)return;
  if(!opt.current()){close();return;}
  const keys=opt.keys;
  const matches=(key:Parameters<KeybindingsManager["matches"]>[1],...fallback:string[])=>
   typeof keys?.matches==="function"?keys.matches(data,key):fallback.includes(data);
  if(data==="\u001b"||data==="q"||matches("tui.select.cancel")){back();return;}
  if(data==="\u001b[Z"){
   changeTab((tab-1+page.groups.length)%page.groups.length);return;
  }
  if(matches("tui.input.tab","\t")){changeTab((tab+1)%page.groups.length);return;}
  if(matches("tui.select.up","\u001b[A")){move(-1);return;}
  if(matches("tui.select.down","\u001b[B")){move(1);return;}
  if(matches("tui.select.confirm","\r","\n")){
   if(pane().detail&&opt.nextAction&&body>0&&width>=14)activate(opt.nextAction);
   else if(!pane().detail&&body>0&&width>=12)open();
   return;
  }
  if(data==="\u001b[5~"||data==="\u001b[6~")move(data==="\u001b[5~"?-body:body);
 }
 function handleMouse(event:TuiMouseEvent):TuiMouseEventResult|undefined{
  if(closed)return;
  if(!opt.current()){close();return {handled:true};}
  if(!Number.isSafeInteger(event.x)||!Number.isSafeInteger(event.y)||event.x<0||event.x>=width||event.y<0||event.y>=height)return;
  if(event.type==="wheel"&&Number.isFinite(event.wheelDelta)&&event.wheelDelta&&body>0){
   move(Math.sign(event.wheelDelta),split?event.x>split:pane().detail);return {handled:true};
  }
  if(event.button!=="left"||(event.type!=="click"&&event.type!=="press"))return;
  const target=hits.find(row=>row.y===event.y&&event.x>=row.x&&event.x<row.end);
  if(!target)return;
  if(event.type==="click")target.click();
  return {handled:true,render:false};
 }
 return {render,handleInput,handleMouse,invalidate(){hits=[];}};
}
