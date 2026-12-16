import type {Theme} from "@earendil-works/pi-coding-agent";
import type {KeybindingsManager} from "@earendil-works/pi-tui";
import {truncateForTerminal,visibleWidth} from "../responsive-layout.js";
import {paintNocturnoPageChrome,renderNocturnoFullPage} from "./nocturno-full-page.js";

const prompts=[
 {id:"resume",title:"Resume este proyecto",draft:"Resume este proyecto sin modificar archivos."},
 {id:"plan",title:"Propón un plan",draft:"Propón un plan antes de modificar archivos."},
] as const;
type Choice=(typeof prompts)[number]["id"]|"back";
type ModelState="selected"|"unknown";

export function firstMessageModelState(model:unknown):ModelState {
 if(typeof model==="object"&&model!==null&&"id" in model&&"provider" in model&&
  typeof model.id==="string"&&!!model.id.trim()&&typeof model.provider==="string"&&!!model.provider.trim()&&
  !(model.id==="unknown"&&model.provider==="unknown"))return "selected";
 return "unknown";
}

/** Una opción sólo puede preparar texto en un editor vacío. No ejecuta comandos. */
export function firstMessageDraft(choice:unknown,editor:string):string|undefined {
 return editor===""?prompts.find(prompt=>prompt.id===choice)?.draft:undefined;
}

type Options={
 theme:Pick<Theme,"bg"|"fg"|"bold">;
 keys:Pick<KeybindingsManager,"matches">;
 rows:()=>number;current:()=>boolean;requestRender:()=>void;
 complete:(choice:Choice|undefined)=>void;modelState:()=>ModelState;
};
export function createNocturnoFirstMessagePage(options:Options){
 const choices=[...prompts,{id:"back",title:"Volver"}] as const;
 let selected=0,closed=false,ready=false;
 const finish=(choice?:Choice)=>{
  if(closed)return;
  closed=true;
  options.complete(options.current()?choice:undefined);
 };
 return {
  render(columns:number){
   const {theme}=options,rows=options.rows(),width=Number.isFinite(columns)?Math.max(1,Math.floor(columns)):1;
   const cell=(value:string,tone:"text"|"muted"|"accent"="text",focus=false)=>{
    const text=truncateForTerminal(value,width);
    return theme.bg(focus?"selectedBg":"customMessageBg",theme.fg(tone,focus?theme.bold(text):text)+" ".repeat(width-visibleWidth(text)));
   };
   ready=false;
   if(closed||!options.current())return renderNocturnoFullPage([cell(" Sesión cambiada","muted")],width,rows,theme);
   const header=paintNocturnoPageChrome(" Primer mensaje","[Esc · Volver]",width,theme);
   if(width<32||rows<11)return renderNocturnoFullPage([header,cell(" Amplía el terminal para elegir","muted")],width,rows,theme);
   ready=true;
   const model=options.modelState();
   const lines=[
    header,cell(""),cell(" Elige un borrador para empezar.","accent"),
    cell(" Podrás revisarlo antes de enviarlo.","muted"),cell(""),
    cell(model==="selected"?" Modelo seleccionado en Pi.":" Modelo no observado; usa /model.","muted"),
    cell(model==="selected"?" Conexión del modelo sin comprobar.":" La selección no envía nada.","muted"),cell(""),
    ...choices.map((choice,index)=>cell((index===selected?" › ":"   ")+choice.title,index===selected?"accent":"text",index===selected)),
   ];
   if(rows>lines.length){
    while(lines.length<rows-1)lines.push(cell(""));
    lines.push(cell(" ↑↓ Elegir · Intro Preparar · Esc Volver","muted"));
   }
   return renderNocturnoFullPage(lines,width,rows,theme);
  },
  handleInput(data:string){
   if(closed)return;
   if(!options.current()||data==="\u001b"||options.keys.matches(data,"tui.select.cancel")){finish();return;}
   if(!ready)return;
   if(options.keys.matches(data,"tui.select.up"))selected=Math.max(0,selected-1);
   else if(options.keys.matches(data,"tui.select.down"))selected=Math.min(choices.length-1,selected+1);
   else if(options.keys.matches(data,"tui.select.confirm")){finish(choices[selected]?.id);return;}
   else return;
   options.requestRender();
  },
  invalidate(){ready=false;},
 };
}
