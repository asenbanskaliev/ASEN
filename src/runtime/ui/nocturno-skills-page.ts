import path from "node:path";
import type {Theme} from "@earendil-works/pi-coding-agent";
import type {KeybindingsManager,TuiMouseEvent,TuiMouseEventResult} from "@earendil-works/pi-tui";
import type {RefreshSkillRegistryResult} from "../../skills/generated-registry.js";
import {sanitizeTerminalText,truncateForTerminal} from "../responsive-layout.js";
import {renderNocturnoFullPage} from "./nocturno-full-page.js";

type RegistryView=Pick<RefreshSkillRegistryResult,"entries"|"skipped"|"manualOnlyPaths">;
const limit=512;
const namePattern=/^[a-z0-9][a-z0-9-]{0,63}$/u;
const clean=(value:unknown,max:number)=>typeof value==="string"
 ?sanitizeTerminalText(value.slice(0,max)).replace(/[\p{Cc}\p{Cf}\p{Cs}\s]+/gu," ").trim():"";
const exactPath=(value:unknown)=>typeof value==="string"&&value.length<=2048&&path.isAbsolute(value)&&
 !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value)&&path.normalize(value)===value?value:undefined;
export interface SkillPageRow {
 name:string; description:string;
 native?:{path:string|undefined;origin:string};
 catalog?:{path:string|undefined;origin:string};
 duplicate:boolean;manualOnly:boolean;
}
export interface SkillPageView {rows:SkillPageRow[];nativeObserved:boolean;nativeLimited:boolean;catalogObserved:boolean;limited:boolean}

/** Inventarios observados; no cargar el cuerpo de una skill ni ampliar permisos. */
export function projectSkillPage(readCommands:(()=>unknown)|undefined,registry:RegistryView|undefined):SkillPageView{
 const rows=new Map<string,SkillPageRow>(),ambiguous=new Set<string>();
 let nativeObserved=false,limited=false;
 try{
  const commands=readCommands?.();
  if(Array.isArray(commands)){
   nativeObserved=true;limited=commands.length>limit;
   for(const cmd of commands.slice(0,limit)){
    if(cmd?.source!=="skill"||typeof cmd.name!=="string"||!cmd.name.startsWith("skill:"))continue;
    const name=cmd.name.slice(6);if(!namePattern.test(name)){limited=true;continue;}
    if(rows.has(name)||ambiguous.has(name)){rows.delete(name);ambiguous.add(name);limited=true;continue;}
    const source=cmd.sourceInfo,scope=source?.scope;
    const origin=source?.origin==="package"?"Paquete":scope==="project"?"Proyecto":scope==="user"?"Usuario":scope==="temporary"?"Explícita":"Origen desconocido";
    rows.set(name,{name,description:clean(cmd.description,512),native:{path:exactPath(source?.path),origin},duplicate:false,manualOnly:false});
   }
  }
 }catch{nativeObserved=false;rows.clear();ambiguous.clear();limited=true;}
 const nativeLimited=limited;
 if(registry){
  const manual=new Set(registry.manualOnlyPaths?.slice(0,limit).map(exactPath));
  const duplicates=new Set(registry.skipped.slice(0,limit).flatMap(d=>d.reason==="duplicate-name"?[d.name]:[]));
  limited ||= registry.entries.length>limit||registry.skipped.length>limit||(registry.manualOnlyPaths?.length??0)>limit;
  for(const entry of registry.entries.slice(0,limit)){
   if(!namePattern.test(entry.name))continue;
   const catalog={path:exactPath(entry.path),origin:entry.scope==="project"?"Proyecto":entry.scope==="user"?"Usuario":"Paquete"};
   const row=rows.get(entry.name)??{name:entry.name,description:clean(entry.description,512),duplicate:false,manualOnly:false};
   row.catalog=catalog;
   row.duplicate=duplicates.has(entry.name)||ambiguous.has(entry.name)||
    Boolean(row.native?.path&&catalog.path&&row.native.path!==catalog.path);
   rows.set(entry.name,row);
  }
  for(const row of rows.values()){
   if(row.native?.path&&manual.has(row.native.path))row.manualOnly=true;
   row.duplicate ||= duplicates.has(row.name);
  }
 }
 return {rows:[...rows.values()].sort((a,b)=>a.name.localeCompare(b.name,"en")),nativeObserved,nativeLimited,catalogObserved:!!registry,limited};
}

export function skillDraftCommand(selected:SkillPageRow,live:SkillPageView,draft:unknown):string|undefined{
 if(draft!==""||!selected.native?.path||!namePattern.test(selected.name)||!live.nativeObserved||live.nativeLimited)return;
 const row=live.rows.find(item=>item.name===selected.name);
 if(row?.native?.path!==selected.native.path)return;
 return "/skill:"+selected.name+" ";
}

type Options={
 theme:Pick<Theme,"bg"|"fg"|"bold">;keys:Pick<KeybindingsManager,"matches">;
 rows:()=>number;current:()=>boolean;redraw:()=>void;
 complete:(selection:SkillPageRow|undefined)=>void;query?:string;
};
export function createNocturnoSkillsPage(view:SkillPageView,o:Options){
 let query=clean(o.query,80),filtered:SkillPageRow[]=[],selected=0,start=0,closed=false;
 let frame:{width:number;height:number;hits:Map<number,SkillPageRow>}|undefined;
 const filter=()=>{
  const term=query.toLowerCase();
  filtered=view.rows.filter(row=>[row.name,row.description,row.native?.origin,row.catalog?.origin].some(t=>t?.toLowerCase().includes(term)));
 };
 filter();
 const move=(delta:number)=>{selected=Math.max(0,Math.min(filtered.length-1,selected+delta));frame=undefined;o.redraw();};
 const finish=(row?:SkillPageRow)=>{if(!closed){closed=true;frame=undefined;o.complete(o.current()?row:undefined);}};
 const canDraft=(row:SkillPageRow)=>view.nativeObserved&&!view.nativeLimited&&!!row.native?.path;
 const status=(row:SkillPageRow)=>row.manualOnly?"Sólo manual":row.native?"Cargada por Pi":view.nativeObserved&&!view.nativeLimited?"Sólo catálogo":"Catálogo · Pi no verificado";
 return {
  render(columns:number){
   const width=Math.max(1,Math.floor(columns)),height=Math.max(1,Math.floor(o.rows()));
   const lines:string[]=[],hits=new Map<number,SkillPageRow>();
   frame={width,height,hits};
   const add=(line:string,tone:"text"|"accent"|"muted"="text",focus=false)=>{
    if(lines.length>=height)return;
    const text=o.theme.fg(tone,truncateForTerminal(line,width));
    lines.push(focus?o.theme.bg("selectedBg",text):text);
   };
   const heading=" Skills · Pi",back=" [Esc Volver]";
   add(width>=31?heading+" ".repeat(width-heading.length-back.length)+back:heading,"accent");
   if(!o.current()){add(" La sesión ha cambiado.","muted");return renderNocturnoFullPage(lines,width,height,o.theme);}
   add(" Buscar › "+query,"accent");
   if(height>=8)add(" Pi: "+(view.nativeObserved?"observado":"sin lectura")+" · Catálogo: "+(view.catalogObserved?"última lectura":"sin lectura")+(view.limited?" · parcial":""),"muted");
   const reserved=height>=10?5:height>=6?2:1,body=Math.max(0,height-lines.length-reserved);
   start=Math.max(0,Math.min(start,selected),selected-body+1);
   const item=filtered[selected];
   for(const row of filtered.slice(start,start+body)){
    hits.set(lines.length,row);
    const origin=row.native?.origin??row.catalog?.origin;
    add((row===item?" › ":"   ")+row.name+" · "+status(row)+(origin?" · "+origin:"")+(row.duplicate?" · Duplicado":""),row===item?"accent":"text",row===item);
   }
   if(!item)add(" No hay skills que coincidan.","muted");
   if(item&&height>=10){
    add(" ─────────────────────────────────────","muted");
    add(" "+(item.native?"Ruta Pi: ":"Catálogo: ")+(item.native?.path??(!item.native?item.catalog?.path:undefined)??"desconocida"),"muted");
    add(" "+(item.duplicate&&item.catalog?.path&&item.native?.path!==item.catalog.path?"Ruta catálogo: "+item.catalog.path:item.description||"Sin descripción"),"muted");
    add(canDraft(item)?" Intro/clic deja /skill:… en el borrador.":view.nativeLimited?" Inventario Pi parcial: sólo consultar.":" Sin ruta Pi observada: sólo consultar.","accent");
   }
   add(" ↑↓ Elegir · Esc Volver · "+filtered.length+" resultados","muted");
   return renderNocturnoFullPage(lines,width,height,o.theme);
  },
  handleInput(data:string){
   if(closed)return;
   if(!o.current()||data==="\x1b"||o.keys.matches(data,"tui.select.cancel")){finish();return;}
   if(o.keys.matches(data,"tui.select.up")){move(-1);return;}
   if(o.keys.matches(data,"tui.select.down")){move(1);return;}
   if(o.keys.matches(data,"tui.select.confirm")){
    const row=filtered[selected];if(frame&&row&&canDraft(row)&&[...frame.hits.values()].includes(row))finish(row);return;
   }
   let next=query;
   if(o.keys.matches(data,"tui.editor.deleteCharBackward"))next=[...query].slice(0,-1).join("");
   else if(query.length+data.length<=80&&data.length<=2&&[...data].length===1&&!/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(data))next=query+data;
   if(next!==query){query=next;selected=0;start=0;filter();frame=undefined;o.redraw();}
  },
  handleMouse(event:TuiMouseEvent):TuiMouseEventResult|undefined{
   if(closed||!o.current()||!frame||frame.width!==event.width||frame.height!==Math.floor(o.rows())||!Number.isSafeInteger(event.x)||!Number.isSafeInteger(event.y)||event.x<0||event.x>=frame.width||event.y<0||event.y>=frame.height)return;
   if(event.type==="wheel"&&Number.isFinite(event.wheelDelta)&&event.wheelDelta){move(Math.sign(event.wheelDelta));return {handled:true};}
   if(event.y===0&&event.x>=frame.width-13&&frame.width>=31&&event.button==="left"&&(event.type==="press"||event.type==="click")){if(event.type==="click")finish();return {handled:true,render:false};}
   const row=frame.hits.get(event.y);
   if(!row||event.button!=="left"||(event.type!=="click"&&event.type!=="press"))return;
   if(event.type==="click"){
    if(canDraft(row))finish(row);else{selected=filtered.indexOf(row);move(0);}
   }
   return {handled:true,render:false};
  },
  invalidate(){frame=undefined;},
 };
}
