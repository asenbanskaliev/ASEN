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
 let scroll=0,limit=0,bodyRows=1,closed=false;
 let hits:{x:number;y:number;end:number;click:()=>void}[]=[];
 const close=()=>{if(!closed){closed=true;options.close();}};
 const open=(destination:IntegrationDestination)=>{
  section=destination;selection=SECTIONS.indexOf(destination);scroll=0;options.redraw();
 };
 const back=()=>{
  if(section===undefined)close();
  else{section=undefined;scroll=0;options.redraw();}
 };
 const move=(delta:number)=>{
  if(section)scroll=Math.max(0,Math.min(limit,scroll+delta));
  else selection=Math.max(0,Math.min(SECTIONS.length-1,selection+delta));
  options.redraw();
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
   const lead=width>=len+16?truncateForTerminal(title,width-len-2):"";
   hits.push({x:width-len,end:width,y:0,click:back});
   return paint(lead+" ".repeat(Math.max(0,width-visibleWidth(lead)-len))+backLabel,"accent",true,true);
  };
  const heading=bindingLine(section?` Integraciones / ${INTEGRATION_DESTINATIONS[section]}`:" Integraciones");
  if(height<4||width<14)return [heading];
  const showGuide=height>=7;
  const pinned=(body:string[],footer:string):string[]=>{
   if(!showGuide)return body;
   return [...body,...Array.from({length:Math.max(0,height-2-body.length)},()=>""),paint("─".repeat(width),"muted"),paint(footer,"muted")];
  };
  const help=section?" ↑↓ Desplazar · Tab Cambiar sección · Esc Atrás":" ↑↓ Elegir · Intro Abrir · Esc Volver";
  if(width>=SPLIT_MIN_WIDTH&&height>=12){
   bodyRows=height-4;
   const contentWidth=width-NAV_WIDTH-1;
   const main=(s:string,tone:"text"|"accent"|"muted"="text",strong=false)=>paint(" "+s,tone,strong,false,contentWidth);
   const pane:string[]=[];
   if(section){
    const [disclaimer,...rest]=detailBySection[section];
    const detail=rest.filter(Boolean),available=Math.max(1,bodyRows-3);
    limit=Math.max(0,detail.length-available);scroll=Math.min(limit,scroll);
    pane.push(main(INTEGRATION_DESTINATIONS[section],"accent",true),main(disclaimer??"","muted"),main(""));
    pane.push(...detail.slice(scroll,scroll+available).map(row=>main(" "+row,row.startsWith("  ")?"muted":"text")));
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
    hits.push({x:0,end:NAV_WIDTH,y:index+4,click:()=>open(destination)});
   }
   const separator=paint("│","muted",false,false,1);
   const body=Array.from({length:bodyRows},(_,index)=>
    (nav[index]??side(""))+separator+(pane[index]??main("")));
   return pinned([heading,"",...body],section&&limit?`${help} · ${scroll+1} de ${limit+1}`:help);
  }
  if(!section){
   bodyRows=Math.max(1,height-(height>=7?5:3));
   const start=Math.min(Math.max(0,selection-bodyRows+1),Math.max(0,SECTIONS.length-bodyRows));
   const top=[heading,paint(" Inventario local · Conexión: sin verificar","muted")];
   if(height>=7)top.push("");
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
  const detail=rest.filter(Boolean);
  bodyRows=Math.max(1,height-(showGuide?5:3));
  limit=Math.max(0,detail.length-bodyRows);scroll=Math.min(limit,scroll);
  return pinned([heading,paint(" "+disclaimer,"muted"),"",
   ...detail.slice(scroll,scroll+bodyRows).map(row=>paint("  "+row,row.startsWith("  ")?"muted":"text"))],
   limit?`${help} · ${scroll+1}–${Math.min(detail.length,scroll+bodyRows)} de ${detail.length}`:help);
 };
 const handleInput=(data:string)=>{
  if(closed)return;
  if(!options.current()){close();return;}
  const matches=(key:Parameters<KeybindingsManager["matches"]>[1])=>options.keys.matches(data,key);
  if(data==="\u001b"||matches("tui.select.cancel")){back();return;}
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
