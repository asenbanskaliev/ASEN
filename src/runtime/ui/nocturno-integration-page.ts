import {paintNocturnoPageChrome} from "./nocturno-full-page.js";
import type {Theme} from "@earendil-works/pi-coding-agent";
import {visibleWidth,type KeybindingsManager,type TuiMouseEvent,type TuiMouseEventResult} from "@earendil-works/pi-tui";
import {truncateForTerminal} from "../responsive-layout.js";
import type {IntegrationProfileInspection} from "./integration-profile-inspection.js";
import {INTEGRATION_DESTINATIONS,integrationDetail,integrationSummaries,type IntegrationDestination} from "./integrations-panel.js";

type IntegrationPageOptions={
 theme:Pick<Theme,"fg"|"bg"|"bold">;
 keys:Pick<KeybindingsManager,"matches">;
 rows:()=>number;
 current:()=>boolean;
 redraw:()=>void;
 close:()=>void;
 initial?:IntegrationDestination;
};
const SECTIONS=["comandos","herramientas","perfiles"] as const;
const SPLIT_MIN_WIDTH=96;
const NAV_WIDTH=24;

/** Navigation over a detached inventory; no reads, writes or provider calls from the page. */
export function createNocturnoIntegrationPage(inspection:IntegrationProfileInspection,options:IntegrationPageOptions){
 const result=integrationSummaries(inspection);
 const detailBySection=Object.fromEntries(SECTIONS.map(section=>[section,integrationDetail(inspection,section)])) as Record<IntegrationDestination,string[]>;
 let section=options.initial,selection=section===undefined?0:SECTIONS.indexOf(section);
 let scroll=0,limit=0,bodyRows=1,closed=false,searching=false,query="";
 const canSearch=()=>section==="comandos"||section==="herramientas";
 const normalized=(value:string)=>value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
 const sectionRows=(rows:string[])=>{
  const detail=rows.filter(Boolean);
  if(!searching&&!query)return detail;
  const term=normalized(query.trim());
  const source=detail.slice(1),selected:string[]=[];
  for(let i=0;i<source.length;i+=2){
   const label=source[i]??"",metadata=source[i+1]??"";
   if(normalized(label+" "+metadata).includes(term))selected.push(label,metadata);
  }
  return selected.length?selected:["Sin coincidencias."];
 };
 let hits:{x:number;y:number;end:number;click:()=>void}[]=[];
 const close=()=>{if(!closed){closed=true;options.close();}};
 const open=(destination:IntegrationDestination)=>{
  section=destination;selection=SECTIONS.indexOf(destination);scroll=0;searching=false;query="";hits=[];options.redraw();
 };
 const back=()=>{
  if(section===undefined)close();
  else if(searching||query){searching=false;query="";scroll=0;hits=[];options.redraw();}
  else{section=undefined;scroll=0;hits=[];options.redraw();}
 };
 const move=(delta:number)=>{
  if(section)scroll=Math.max(0,Math.min(limit,scroll+delta));
  else selection=Math.max(0,Math.min(SECTIONS.length-1,selection+delta));
  hits=[];options.redraw();
 };
 const render=(columns:number)=>{
  hits=[];
  const width=Math.max(1,Math.floor(columns)),height=Math.max(1,Math.floor(options.rows()));
  const paint=(s:string,tone:"text"|"accent"|"muted"="text",strong=false,active=false,extent=width)=>{
   const line=truncateForTerminal(s,extent),text=options.theme.fg(tone,strong?options.theme.bold(line):line);
   return options.theme.bg(active?"selectedBg":"customMessageBg",text+" ".repeat(Math.max(0,extent-visibleWidth(line))));
  };
  if(!options.current())return [paint(" Integraciones · contexto cambiado","muted")];
  const backLabel=width>=19?"[Esc · Volver]":width>=7?"Volver":"Esc";
  const bindingLine=(title:string)=>{
   const len=visibleWidth(backLabel);
   if(len>width)return paint(backLabel,"accent",true,true);
   hits.push({x:width-len,end:width,y:0,click:back});
   return paintNocturnoPageChrome(title,backLabel,width,options.theme);
  };
  const heading=bindingLine(section?
   (width>=46?" Integraciones / ":" ")+INTEGRATION_DESTINATIONS[section]:" Integraciones");
  if(height<4||width<14)return [heading];
  const showGuide=height>=7;
  const pinned=(body:string[],footer:string):string[]=>{
   if(!showGuide)return body;
   return [...body,...Array.from({length:Math.max(0,height-1-body.length)},()=>""),paint(footer,"muted")];
  };
  const help=section?(canSearch()?" / Buscar · ":" ")+(width<=42?"↑↓ · Tab sección · Esc Atrás":
   width<=58?"↑↓ · Tab Cambiar sección · Esc Atrás":"↑↓ Desplazar · Tab Cambiar sección · Esc Atrás"):
   " ↑↓ Elegir · Intro Abrir · Esc Volver";
  const filter=searching||query?"Buscar › "+query:undefined;
  const listFooter=(total:number)=>{
   if(!limit)return help;
   const suffix=` · ${scroll+1}–${Math.min(total,scroll+bodyRows)} de ${total}`;
   return visibleWidth(help+suffix)<=width?help+suffix:help;
  };
  if(width>=SPLIT_MIN_WIDTH&&height>=12){
   const wideRows=height-2;
   const contentWidth=width-NAV_WIDTH-1;
   const main=(s:string,tone:"text"|"accent"|"muted"="text",strong=false)=>paint(" "+s,tone,strong,false,contentWidth);
   const pane:string[]=[];
   let footer=help;
   if(section){
    const [disclaimer,...rest]=detailBySection[section];
    const detail=sectionRows(rest);
    bodyRows=Math.max(1,wideRows-3);limit=Math.max(0,detail.length-bodyRows);scroll=Math.min(limit,scroll);
    pane.push(main(INTEGRATION_DESTINATIONS[section],"accent",true),main(disclaimer??"","muted"),main(filter??"",filter?"accent":"text"));
    pane.push(...detail.slice(scroll,scroll+bodyRows).map(row=>main(" "+row,row.startsWith("  ")?"muted":"text")));
    footer=listFooter(detail.length);
   }else{
    pane.push(main("Resumen del inventario","accent",true),main("Conexión: sin verificar","muted"),main(""));
    for(const entry of SECTIONS)pane.push(main(" "+INTEGRATION_DESTINATIONS[entry].padEnd(18)+result[entry]));
    pane.push(main(""),main("Los registros no demuestran que un servicio esté conectado.","muted"));
   }
   const side=(s:string,active=false)=>paint(" "+s,active?"accent":"muted",true,active,NAV_WIDTH);
   const nav=[side("EXPLORAR"),side("")];
   for(const [index,destination] of SECTIONS.entries()){
    const active=index===selection;
    nav.push(side((active?"› ":"  ")+INTEGRATION_DESTINATIONS[destination],active));
    hits.push({x:0,end:NAV_WIDTH,y:index+3,click:()=>open(destination)});
   }
   const separator=paint("│","muted",false,false,1);
   const body=Array.from({length:wideRows},(_,index)=>
    (nav[index]??side(""))+separator+(pane[index]??main("")));
   return pinned([heading,...body],footer);
  }
  if(!section){
   bodyRows=Math.max(1,height-(height>=7?3:2));
   const start=Math.min(Math.max(0,selection-bodyRows+1),Math.max(0,SECTIONS.length-bodyRows));
   const top=[heading,paint(width>=46?" Inventario local · Conexión: sin verificar":" Conexión: sin verificar","muted")];
   for(const [index,destination] of SECTIONS.entries()){
    if(index<start||index>=start+bodyRows)continue;
    const active=index===selection,label=INTEGRATION_DESTINATIONS[destination];
    hits.push({x:0,end:width,y:top.length,click:()=>open(destination)});
    const spaced=width>=48?" ".repeat(18-label.length):"  ";
    top.push(paint((active?"  › ":"    ")+label+spaced+result[destination],
     active?"accent":"text",active,active));
   }
   return pinned(top,help);
  }
  const [disclaimer,...rest]=detailBySection[section];
  const detail=sectionRows(rest);
  bodyRows=Math.max(1,height-(showGuide?3:2)-Number(filter!==undefined));
  limit=Math.max(0,detail.length-bodyRows);scroll=Math.min(limit,scroll);
  return pinned([heading,paint(" "+disclaimer,"muted"),...(filter?[paint(" "+filter,"accent")]:[]),
   ...detail.slice(scroll,scroll+bodyRows).map(row=>paint("  "+row,row.startsWith("  ")?"muted":"text"))],
   listFooter(detail.length));
 };
 const handleInput=(data:string)=>{
  if(closed)return;
  if(!options.current()){close();return;}
  const matches=(key:Parameters<KeybindingsManager["matches"]>[1])=>options.keys.matches(data,key);
  if(data==="\u001b"||matches("tui.select.cancel")){back();return;}
  if(canSearch()&&data==="/"&&!searching){searching=true;scroll=0;hits=[];options.redraw();return;}
  if(searching&&canSearch()){
   let next=query;
   if(matches("tui.editor.deleteCharBackward")||data==="\x7f")next=[...query].slice(0,-1).join("");
   else if(query.length+data.length<=60&&data.length<=2&&[...data].length===1&&!/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(data))next+=data;
   if(next!==query){query=next;scroll=0;hits=[];options.redraw();return;}
  }
  if(section&&(data==="\t"||data==="\u001b[Z")){
   const step=data==="\t"?1:-1;open(SECTIONS[(selection+step+SECTIONS.length)%SECTIONS.length]!);return;
  }
  if(matches("tui.select.up")||data==="\u001b[Z"){move(-1);return;}
  if(matches("tui.select.down")||data==="\t"){move(1);return;}
  if(section&&data==="\u001b[5~"){move(-bodyRows);return;}
  if(section&&data==="\u001b[6~"){move(bodyRows);return;}
  if(!section&&matches("tui.select.confirm"))open(SECTIONS[selection]!);
 };
 const handleMouse=(event:TuiMouseEvent):TuiMouseEventResult|undefined=>{
  if(closed)return;
  if(!options.current()){close();return {handled:true};}
  if(event.type==="wheel"&&Number.isFinite(event.wheelDelta)&&event.wheelDelta){move(Math.sign(event.wheelDelta));return {handled:true};}
  if(event.button!=="left"||(event.type!=="click"&&event.type!=="press"))return;
  const hit=hits.find(item=>item.y===event.y&&event.x>=item.x&&event.x<item.end);
  if(!hit)return;
  if(event.type==="click")hit.click();
  return {handled:true,render:false};
 };
 return {render,handleInput,handleMouse,invalidate(){hits=[];}};
}
