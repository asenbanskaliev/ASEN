import type {Theme} from "@earendil-works/pi-coding-agent";
import {wrapTextWithAnsi,type KeybindingsManager,type TuiMouseEvent,type TuiMouseEventResult} from "@earendil-works/pi-tui";
import type {RegisteredCommand} from "./command-palette.js";
import {CURATED_PALETTE_GROUPS,COMMAND_SHORTCUT_HINTS} from "./command-catalog.js";
import {sanitizeTerminalText,truncateForTerminal,visibleWidth} from "../responsive-layout.js";

import {paintNocturnoPageChrome,renderNocturnoFullPage} from "./nocturno-full-page.js";

export interface NativeCommandPaletteControls{
 readonly availableRows:()=>number;
 readonly fullScreen?:boolean;
 readonly theme?:Pick<Theme,"fg"|"bg"|"bold">;
 readonly keybindings?:Pick<KeybindingsManager,"matches">&Partial<Pick<KeybindingsManager,"getKeys">>;
 readonly requestRender:()=>void;
 /** Manual guidance only: return the original discovery label, never execute it. */
 readonly complete:(label:string|undefined)=>void;
 readonly stillCurrent?:()=>boolean;
 readonly notice?:string;
}
export interface NativeCommandPaletteComponent{
 render(width:number):string[];
 handleInput(data:string):void;
 handleMouse(event:TuiMouseEvent):TuiMouseEventResult|undefined;
 invalidate():void;
 dispose():void;
}
type Entry=Readonly<RegisteredCommand>;
type Row={heading:string}|{entry:Entry;index:number};
const size=(n:number)=>Number.isFinite(n)?Math.max(1,Math.min(1000,Math.floor(n))):1;
// Source-observed reference ordering; no reference catalog, bindings or execution.
function rank(entry:Entry,query:string):number|undefined{
 const label=entry.label.toLowerCase();
 if(label.startsWith(query))return 0;
 if(label.includes(query))return 1;
 let cursor=0;
 for(const char of label)if(char===query[cursor])cursor++;
 if(cursor===query.length)return 2;
 if(entry.name.toLowerCase().includes(query))return 3;
 if(entry.description.toLowerCase().includes(query))return 4;
 return undefined;
}
/** Pure interaction-local ui.custom component; the host owns snapshot/cap/overlay. */
export function createNativeCommandPalette(entries:readonly Entry[],controls:NativeCommandPaletteControls):NativeCommandPaletteComponent{
 // Build curated-then-dynamic ordering with shortcut hints
 const curatedNames=new Set(CURATED_PALETTE_GROUPS.flatMap(g=>g.commands));
 const byName=new Map(entries.map(e=>[e.name,e]));
 const orderedEntries:Entry[]=[];
 for(const group of CURATED_PALETTE_GROUPS){
  for(const name of group.commands){
   const entry=byName.get(name);
   if(entry)orderedEntries.push(entry);
  }
 }
 for(const entry of entries)if(!curatedNames.has(entry.name))orderedEntries.push(entry);
 const groups=new Map<string,Entry[]>();
 for(const entry of orderedEntries){
  if(!groups.has(entry.group))groups.set(entry.group,[]);
  groups.get(entry.group)!.push(entry);
 }
 let query="",selected=0,top=0,finished=false,disposed=false;
 let items:Entry[]=[],rows:Row[]=[],lastWidth:number|undefined,visibleSelection=false;
 type Hit={y:number;index:number};
 let frame:{width:number;height:number;budget:number;model:Entry[];selected:number;hits:Hit[]}|undefined;
 let cache:{width:number;height:number;theme:typeof controls.theme;lines:string[];hits:Hit[]}|undefined;
 const current=()=>!finished&&!disposed&&(!controls.stillCurrent||controls.stillCurrent());
 const rebuild=()=>{
  items=[];rows=[];
  const term=query.trim().toLowerCase();
  for(const [heading,group] of groups){
   const matches=group.map(entry=>({entry,rank:term?rank(entry,term):0}))
    .filter((value):value is {entry:Entry;rank:number}=>value.rank!==undefined)
    .sort((a,b)=>a.rank-b.rank);
   if(!matches.length)continue;
   rows.push({heading});
   for(const {entry} of matches){rows.push({entry,index:items.length});items.push(entry);}
  }
 };
 rebuild();
 const invalidate=()=>{frame=undefined;if(current()){cache=undefined;controls.requestRender();}};
 const finish=(label:string|undefined)=>{
  // Expiry revokes selection authority, not the ability to dismiss the dialog.
  if(finished||disposed||(label!==undefined&&!current()))return;
  finished=true;frame=undefined;cache=undefined;visibleSelection=false;controls.complete(label);
 };
 const listWidth=(width:number,height:number)=>controls.fullScreen&&width>=100&&height>=9?Math.floor(width*.53):width;
 const render=(width:number):string[]=>{
  const cols=size(width),height=size(controls.availableRows());
  lastWidth=cols;visibleSelection=false;frame=undefined;
  if(disposed||finished)return [];
  const full=controls.fullScreen===true,nav=listWidth(cols,height),split=nav<cols;
  const theme=controls.theme;
  const plainTheme={bg:(_role:unknown,text:string)=>text,fg:(_role:unknown,text:string)=>text,bold:(text:string)=>text};
  const paint=(text:string,role:"text"|"accent"|"muted"="text",bold=false,focus=false,limit=cols)=>{
   const plain=truncateForTerminal(text,limit);
   const fit=full?plain+" ".repeat(limit-visibleWidth(plain)):plain;
   if(!theme)return fit;
   const styled=theme.fg(role,bold?theme.bold(fit):fit);
   return focus?theme.bg("selectedBg",styled):full?theme.bg("customMessageBg",styled):styled;
  };
  const page=(lines:string[])=>full?renderNocturnoFullPage(lines,cols,height,theme??plainTheme):lines;
  const heading=full?paintNocturnoPageChrome(" Paleta de comandos",cols>=34?"[Esc · Volver]":"",cols,theme??plainTheme):
   paint(controls.notice?`Commands · ${controls.notice}`:"Commands","accent",true);
  if(!current())return page([paint(full?" La sesión cambió. Vuelve a abrir la Paleta.":"Commands scope changed","muted")]);
  if(cols<4||height<4)return page([paint(full?" Esc Volver":"Esc close","muted")]);
  if(cache?.width===cols&&cache.height===height&&cache.theme===controls.theme){
   visibleSelection=items.length>0;
   frame={width:cols,height:cache.lines.length,budget:height,model:items,selected,hits:cache.hits};
   return [...cache.lines];
  }
  const preview=(split||!full&&height>=7&&cols>=80)?items[selected]:undefined;
  const budget=height-3-(preview&&!full?1:0);
  const selectedRow=rows.findIndex(row=>"entry" in row&&row.index===selected);
  // Reserve both indicators only when they leave at least one actual row.
  const scrolling=rows.length>budget,indicators=scrolling&&budget>=3;
  const windowSize=budget-(indicators?2:0);
  top=Math.max(0,Math.min(top,Math.max(0,rows.length-windowSize)));
  if(selectedRow<top)top=selectedRow;
  if(selectedRow>=top+windowSize)top=selectedRow-windowSize+1;
  top=Math.max(0,top);
  const end=Math.min(rows.length,top+windowSize);
  const body:string[]=[],hits:Hit[]=[];
  if(indicators&&top>0)body.push(paint(full?` ↑ ${top} anteriores`:`↑ ${top} more`,"muted",false,false,nav));
  for(const row of rows.slice(top,end)){
   if("heading" in row)body.push(paint(row.heading,"accent",true,false,nav));
   else{
    const focus=row.index===selected;
    const shortcut=COMMAND_SHORTCUT_HINTS.get(row.entry.name);
    const item=split?"/"+row.entry.name:row.entry.label;
    const displayLabel=shortcut?`${item}  [${shortcut}]`:item;
    if(visibleWidth(truncateForTerminal("  "+displayLabel,nav))>2)hits.push({y:2+body.length,index:row.index});
    body.push(paint((focus?"> ":"  ")+displayLabel,focus?"accent":"text",false,focus,nav));
    if(focus)visibleSelection=visibleWidth(truncateForTerminal("> "+displayLabel,nav))>2;
   }
  }
  if(!items.length)body.push(paint(full?" No hay coincidencias":"No commands match","muted",false,false,nav));
  if(indicators&&end<rows.length)body.push(paint(full?` ↓ ${rows.length-end} más`:`↓ ${rows.length-end} more`,"muted",false,false,nav));
  const host=controls.keybindings;
  const confirm=host?host.getKeys?.("tui.select.confirm")[0]:"enter";
  const cancel=host?host.getKeys?.("tui.select.cancel")[0]:"escape";
  const name=(key:string)=>key==="enter"?"Intro":key==="escape"?"Esc":key;
  const label=confirm?name(confirm)+": ver uso":"Ver uso";
  const withCancel=label+" · No ejecuta"+(cancel?" · "+name(cancel):"");
  const arrows=!host||(host.getKeys?.("tui.select.up").includes("up")&&host.getKeys?.("tui.select.down").includes("down"));
  const navigation=arrows?"↑↓":"Ctrl J/K";
  const fullHint=navigation+" · "+withCancel;
  const hint=visibleWidth(fullHint)<=cols?fullHint:visibleWidth(withCancel)<=cols?withCancel:"Ver uso · No ejecuta";
  const more=scrolling&&!indicators?`${top>0?"↑ ":""}${end<rows.length?"↓ ":""}more · `:"";
  const footer=visibleWidth(more+hint)<=cols?more+hint:hint;
  const bodyLines=full?Array.from({length:budget},(_,i)=>body[i]??paint("","text",false,false,nav)):body;
  if(split){
   const extent=cols-nav-1;
   const description=sanitizeTerminalText(preview?.description||"Sin descripción pública.");
   const info=[" No ejecuta",...(preview?[" /"+preview.name,"",...wrapTextWithAnsi(description,extent-2).map(line=>" "+line)]:[" Nada seleccionado."])];
   for(let i=0;i<bodyLines.length;i++)
    bodyLines[i]+=paint("│","muted",false,false,1)+paint(info[i]??"",i===0?"accent":"text",i===0,false,extent);
  }
  const lines=page([heading,paint(query?`› ${query}`:full?"› Buscar":"› Search","muted"),...bodyLines,
   ...(preview&&!full?[paint("Vista previa · No ejecuta · "+(preview.description||"/"+preview.name),"muted")]:[]),paint(footer,"muted")]);
  cache={width:cols,height,theme:controls.theme,lines,hits};
  frame={width:cols,height:lines.length,budget:height,model:items,selected,hits};
  return [...lines];
 };
 const handleInput=(data:string)=>{
  frame=undefined;
  if(finished||disposed)return;
  const matches=(action:Parameters<KeybindingsManager["matches"]>[1],...defaults:string[])=>
   controls.keybindings?controls.keybindings.matches(data,action):defaults.includes(data);
  // Mouse/paste/escape payloads are never query text or actions by themselves.
  if(data.startsWith("\x1b[<")||data.startsWith("\x1b[M")||data.startsWith("\x1b[200~"))return;
  if(matches("tui.select.cancel","\x1b","\x03")){finish(undefined);return;}
  if(!current())return;
  if(data==="\n"||data==="\x0b"||matches("tui.select.down","\x1b[B")||matches("tui.select.up","\x1b[A")){
   const down=data==="\n"||matches("tui.select.down","\x1b[B");
   selected=Math.max(0,Math.min(items.length-1,selected+(down?1:-1)));invalidate();return;
  }
  if(matches("tui.select.confirm","\r")){
   if(lastWidth!==undefined)render(lastWidth);
   if(visibleSelection&&items[selected])finish(items[selected]!.label);
   return;
  }
  let next=query;
  if(matches("tui.editor.deleteCharBackward","\x7f","\b"))next=query.slice(0,-1);
  else if(matches("tui.editor.deleteToLineStart","\x15"))next="";
  else if(data.length===1&&!/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(data))next+=data;
  if(next!==query){query=next;selected=0;top=0;rebuild();invalidate();}
 };
 const handleMouse=(event:TuiMouseEvent):TuiMouseEventResult|undefined=>{
  const painted=frame;
  if(!current()||!painted||painted.width!==event.width||painted.height!==event.height||
   painted.budget!==size(controls.availableRows())||painted.model!==items||painted.selected!==selected){frame=undefined;return;}
  if(!Number.isInteger(event.x)||!Number.isInteger(event.y)||event.x<0||event.x>=listWidth(painted.width,painted.budget))return;
  const hit=painted.hits.find(hit=>hit.y===event.y);
  if(!hit)return;
  if(event.type==="move"&&event.button==="none"){
   const changed=selected!==hit.index;
   if(changed){selected=hit.index;invalidate();}
   return {handled:true,render:changed};
  }
  if(event.type==="wheel"&&Number.isFinite(event.wheelDelta)&&event.wheelDelta){
   const next=Math.max(0,Math.min(items.length-1,selected+Math.sign(event.wheelDelta)));
   const changed=selected!==next;
   if(changed){selected=next;invalidate();}
   return {handled:true,render:changed};
  }
  if(event.button!=="left")return;
  if(event.type==="press")return {handled:true,render:false};
  if(event.type==="click"){
   finish(items[hit.index]?.label);return {handled:true,render:true};
  }
  return;
 };
 return {render,handleInput,handleMouse,invalidate,dispose:()=>{disposed=true;frame=undefined;cache=undefined;visibleSelection=false;}};
}
