import {Input,visibleWidth,wrapTextWithAnsi,type KeybindingsManager,type TuiMouseEvent,type TuiMouseEventResult} from "@earendil-works/pi-tui";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {sanitizeTerminalText,truncateForTerminal} from "../responsive-layout.js";
import {paintNocturnoPageChrome,renderNocturnoFullPage} from "./nocturno-full-page.js";

type Choice={id:string;label:string};
type Common={title:string;description:string;descriptionRequired?:boolean;theme:Pick<Theme,"bg"|"fg"|"bold">;
 keys:Pick<KeybindingsManager,"matches">;rows:()=>number;current:()=>boolean;
 redraw:()=>void;complete:(value:string|undefined)=>void};
type Options=Common&({choices:readonly Choice[];input?:never}|{input:{placeholder:string};choices?:never});

const extent=(size:number)=>Number.isFinite(size)?Math.max(1,Math.floor(size)):1;

/** Formularios sin efectos: sólo devuelven un valor al flujo original. */
export function createNocturnoProfileOperation(options:Options){
 const choices=options.choices??[];
 const input=options.input?new Input({prompt:"  › ",placeholder:options.input.placeholder,
  placeholderStyle:value=>options.theme.fg("muted",value)}):undefined;
 let selected=0,first=0,closed=false,columns=0,offset=0,inputRow=-1;
 let hits=new Map<number,Choice>();
 const finish=(value?:string)=>{
  if(closed)return;
  closed=true;hits.clear();options.complete(options.current()?value:undefined);
 };
 const move=(delta:number)=>{
  if(closed||!options.current()||!choices.length)return;
  selected=Math.max(0,Math.min(choices.length-1,selected+delta));
  hits.clear();options.redraw();
 };
 const render=(width:number)=>{
  const w=extent(width),h=extent(options.rows());
  const back=w>=22?"[Esc · Volver]":w>=6?"[Esc]":"";
  columns=w;offset=w-visibleWidth(back);hits=new Map();inputRow=-1;
  const line=(value:string,tone:"text"|"accent"|"muted"|"warning"="text",focus=false)=>{
   const fit=truncateForTerminal(value,w);
   return options.theme.bg(focus?"selectedBg":"customMessageBg",options.theme.fg(tone,fit)+" ".repeat(w-visibleWidth(fit)));
  };
  const out=[paintNocturnoPageChrome(" "+options.title,back,w,options.theme)];
  if(!options.current()){
   if(h>1)out.push(line(" El contexto cambió. Vuelve a abrir.","warning"));
   return renderNocturnoFullPage(out,w,h,options.theme);
  }
  const description=wrapTextWithAnsi(sanitizeTerminalText(options.description),Math.max(1,w-4));
  const descriptionRows=Math.max(0,Math.min(3,h-5));
  if(options.descriptionRequired&&description.length>descriptionRows){
   if(h>1)out.push(line(" Amplía el terminal para confirmar.","warning"));
   return renderNocturnoFullPage(out,w,h,options.theme);
  }
  if(h>=6){
   out.push(...description.slice(0,descriptionRows).map(row=>line("  "+row,"muted")));
   if(h>=8)out.push(line(""));
  }
  const slots=Math.max(0,h-out.length-1);
  if(input&&slots>0){
   inputRow=out.length;
   out.push(...input.render(w).slice(0,slots).map(row=>options.theme.bg("selectedBg",row)));
  }else if(slots>0){
   if(selected<first)first=selected;
   else if(selected>=first+slots)first=selected-slots+1;
   first=Math.min(Math.max(0,choices.length-slots),Math.max(0,first));
   choices.slice(first,first+slots).forEach((choice,index)=>{
    const focus=first+index===selected;
    hits.set(out.length,choice);
    out.push(line((focus?"  › ":"    ")+choice.label,focus?"accent":"text",focus));
   });
  }
  while(out.length<h-1)out.push("");
  if(h>=3)out.push(line(input?"  Intro continuar · Esc cancelar":w>=54?"  ↑↓ Seleccionar · Intro confirmar · Esc cancelar":"  ↑↓ Elegir · Intro · Esc","muted"));
  return renderNocturnoFullPage(out,w,h,options.theme);
 };
 return {
  get focused(){return input?.focused??false;},
  set focused(value:boolean){if(input)input.focused=value;},
  render,
  handleInput(data:string){
   if(closed)return;
   const matches=(a:Parameters<KeybindingsManager["matches"]>[1])=>options.keys.matches(data,a);
   if(!options.current()||data==="\u001b"||matches("tui.select.cancel")){finish();return;}
   if(matches("tui.select.confirm")){
    if(input&&inputRow>=0)finish(input.getValue());
    else if(!input&&[...hits.values()].includes(choices[selected]!))finish(choices[selected]!.id);
    return;
   }
   if(input&&inputRow>=0){input.handleInput(data);options.redraw();return;}
   if(matches("tui.select.up"))move(-1);
   if(matches("tui.select.down"))move(1);
  },
  handleMouse(event:TuiMouseEvent):TuiMouseEventResult|undefined{
   if(closed||!options.current()||event.x<0||event.x>=columns)return;
   const direction=Math.sign(event.wheelDelta??0);
   if(event.type==="wheel"&&direction&&choices.length){move(direction);return {handled:true};}
   if(input&&inputRow>=0&&event.y===inputRow)return input.handleMouse({...event,y:0});
   if((event.type!=="click"&&event.type!=="press")||event.button!=="left")return;
   const back=event.y===0&&offset<columns&&event.x>=offset,choice=hits.get(event.y);
   if(!back&&!choice)return;
   if(event.type==="click")finish(choice?.id);
   return {handled:true,render:false};
  },
  invalidate(){input?.invalidate();},
 };
}
