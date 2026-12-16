import type {Theme} from "@earendil-works/pi-coding-agent";
import {matchesKey,visibleWidth,wrapTextWithAnsi} from "@earendil-works/pi-tui";
import {sanitizeTerminalText,truncateForTerminal} from "../responsive-layout.js";
import {paintNocturnoPageChrome,renderNocturnoFullPage} from "./nocturno-full-page.js";

type Tone="text"|"accent"|"muted";
type Options={
 title:string;options:readonly {label:string;description:string;preview?:string}[];
 theme:Pick<Theme,"bg"|"fg"|"bold">; rows:()=>number;signal:AbortSignal;
 requestRender:()=>void; complete:(value:readonly number[]|undefined)=>void;
};
const extent=(size:number)=>Number.isFinite(size)?Math.max(1,Math.floor(size)):1;
const clean=(value:string)=>sanitizeTerminalText(value.replace(/\s+/gu," ").trim());

/** Foco, marcas y confirmación son estados independientes. No ejecuta acciones. */
export function createNocturnoQuestionnaire(opt:Options){
 const marks=new Set<number>(),confirm=opt.options.length;
 let focus=0,first=0,detailOffset=0,detailMax=0,detail=false,closed=false,usable=false;
 const finish=(answer?:readonly number[])=>{
  if(closed)return;
  closed=true;
  opt.signal.removeEventListener("abort",cancel);
  opt.complete(opt.signal.aborted?undefined:answer);
 };
 const cancel=()=>finish();
 opt.signal.addEventListener("abort",cancel,{once:true});
 if(opt.signal.aborted)cancel();
 const move=(delta:number)=>{
  focus=Math.max(0,Math.min(confirm,focus+delta));detailOffset=0;opt.requestRender();
 };
 return {
  render(columns:number):string[]{
   const width=extent(columns),height=extent(opt.rows());
   const row=(text:string,tone:Tone="text",active=false)=>{
    const fitted=truncateForTerminal(text,width);
    return opt.theme.bg(active?"selectedBg":"customMessageBg",opt.theme.fg(tone,active?opt.theme.bold(fitted):fitted)+
     " ".repeat(Math.max(0,width-visibleWidth(fitted))));
   };
   const header=paintNocturnoPageChrome(" Cuestionario",width>=31?"[Esc · Cancelar]":"[Esc]",width,opt.theme);
   const fit=(value:string)=>wrapTextWithAnsi(clean(value),Math.max(1,width-2)).map(line=>" "+line);
   usable=height>=8&&width>=20&&!closed&&!opt.signal.aborted;
   if(!usable)return renderNocturnoFullPage([header,row(" Amplía el terminal")],width,height,opt.theme);
   const title=fit(opt.title);
   const footer=row(detail?" ↑↓ Leer · Tab Volver · Esc Cancelar":" ↑↓ Mover · Intro Elegir · Esc Cancelar","muted");
   const body:string[]=[];
   if(detail){
    const option=opt.options[focus];
    const lines=[...title,...(option?["",...fit(option.label),"",...fit(option.description),...(option.preview?["",...fit(option.preview)]:[])]:[])];
    const slots=height-2;
    detailMax=Math.max(0,lines.length-slots);detailOffset=Math.min(detailOffset,detailMax);
    body.push(...lines.slice(detailOffset,detailOffset+slots).map(l=>row(l)));
   }else{
    const compact=height<12;
    body.push(...title.slice(0,compact?1:2).map((text,index)=>row(title.length>(compact?1:2)&&index===(compact?0:1)?text.trimEnd()+"…":text)));
    body.push(row(" "+marks.size+" marcadas · Tab Detalles","muted"));
    const slots=Math.min(confirm+1,height-body.length-(compact?2:4));
    if(focus<first)first=focus;
    if(focus>=first+slots)first=focus-slots+1;
    first=Math.max(0,Math.min(first,confirm+1-slots));
    for(let i=first;i<first+slots;i++){
     const prefix=focus===i?" › ":"   ";
     const text=i===confirm?"Confirmar selección ("+marks.size+")":
      (marks.has(i)?"[x] ":"[ ] ")+clean(opt.options[i]!.label);
     body.push(row(prefix+text,focus===i?"accent":"text",focus===i));
    }
    const option=opt.options[focus];
    if(!compact&&option){
     const description=fit(option.description);
     body.push(...description.slice(0,2).map((text,index)=>row(description.length>2&&index===1?text.trimEnd()+"…":text,"muted")));
    }
    body.push(row(" Responder no concede permisos.","muted"));
   }
   const lines=[header,...body.slice(0,height-2)];
   while(lines.length<height-1)lines.push("");
   lines.push(footer);
   return renderNocturnoFullPage(lines,width,height,opt.theme);
  },
  handleInput(data:string){
   if(closed)return;
   if(opt.signal.aborted||matchesKey(data,"escape")){cancel();return;}
   if(!usable)return;
   if(matchesKey(data,"tab")){detail=!detail;detailOffset=0;opt.requestRender();return;}
   if(detail){
    if(matchesKey(data,"up")||matchesKey(data,"down")){
     detailOffset=Math.max(0,Math.min(detailMax,detailOffset+(matchesKey(data,"up")?-1:1)));opt.requestRender();
    }
    return;
   }
   if(matchesKey(data,"up")){move(-1);return;}
   if(matchesKey(data,"down")){move(1);return;}
   if(!matchesKey(data,"enter")&&!matchesKey(data,"space"))return;
   if(focus===confirm){
    if(matchesKey(data,"enter"))finish([...marks].sort((a,b)=>a-b));
    return;
   }
   if(marks.has(focus))marks.delete(focus);else marks.add(focus);
   opt.requestRender();
  },
  invalidate(){},
  dispose:cancel,
 };
}
