import {layoutNocturnoPanelHeading} from "./nocturno-panel-style.js";
import {ASEN_PANEL_SECTIONS,renderAsenPanelSection,renderAsenPanelWithLayout,type AsenPanelSection,type AsenPanelSnapshot} from "./ide-panel.js";
import {truncateForTerminal,visibleWidth} from "../responsive-layout.js";
import type {Theme} from "@earendil-works/pi-coding-agent";
import type {KeybindingsManager,TuiMouseEvent,TuiMouseEventResult} from "@earendil-works/pi-tui";

export type WorkPageSection="TODOS"|"JOBS"|"AGENTS";
export const isWorkPageSection=(section:AsenPanelSection|undefined):section is WorkPageSection=>
 section==="TODOS"||section==="JOBS"||section==="AGENTS";

export interface NativePanelControls{
 readonly requestRender:()=>void;
 readonly close:()=>void;
 /** Lectura fresca del mismo diario/Todo/AgentRuntime. Nunca ejecuta agentes. */
 readonly refresh?:()=>Promise<AsenPanelSnapshot>;
 /** La ventana visible es la única propietaria de este temporizador. */
 readonly autoRefreshMs?:number;
 /** Solo tras aplicar una observación nueva del mismo contexto. */
 readonly onRefreshed?:(snapshot:AsenPanelSnapshot)=>void;
 /** Una lectura antigua no sustituye los datos que ya están dibujados. */
 readonly acceptSnapshot?:(snapshot:AsenPanelSnapshot)=>boolean;
 /** Una lectura superada no debe provocar un falso estado indisponible. */
 readonly ignoreReadFailure?:(error:unknown)=>boolean;
 /** Si falla la lectura, retirar también los datos compartidos del lateral.
  * No equivale a cero agentes ni cambia permisos. */
 readonly onUnavailable?:(snapshot:AsenPanelSnapshot)=>void;
 /** Only returns a selection to the host; never runs Git inside the modal. */
 readonly openChanges?:()=>void;
 readonly openIntegrations?:()=>void;
 readonly openReview?:()=>void;
 readonly openWorkPage?:(section:WorkPageSection)=>void;
 /** Devuelve al host una consulta, sin abrir ni modificar configuraciones. */
 readonly openProfiles?:()=>void;
 /** Solicita el editor explícito; selección de perfil y guardado viven fuera del panel. */
 readonly editProfiles?:()=>void;
 readonly openSession?:()=>void;
 readonly pointer?:boolean;
 readonly surface?:"transparent"|"tinted";
 readonly terminalRows:()=>number;
 /** Actual overlay cap; absent callers use 90% of terminalRows. */
 readonly availableRows?:()=>number;
 readonly theme?:Pick<Theme,"fg"|"bg"|"bold">;
 readonly stillCurrent?:()=>boolean;
 readonly keybindings?:Pick<KeybindingsManager,"matches">|undefined;
}
export interface NativePanelComponent{
 render(width:number):string[];
 handleInput(data:string):void;
 handleMouse?(event:TuiMouseEvent):TuiMouseEventResult|undefined;
 invalidate():void;
 refreshNow():Promise<void>;
 dispose():void;
}
/** Keyboard-native read-only overlay on Pi's documented ui.custom component API. */
export function createNativeWorkPanel(snapshot:AsenPanelSnapshot,controls:NativePanelControls):NativePanelComponent & {handleMouse:(event:TuiMouseEvent)=>TuiMouseEventResult|undefined}{
 let active=0,scrollTop=0,selectedOnly=false,closeOnly=false,activationRequested=false,revealActive=false;
 let disposed=false,refreshing=false,refreshTimer:ReturnType<typeof setTimeout>|undefined;
 const dispose=()=>{disposed=true;if(refreshTimer!==undefined)clearTimeout(refreshTimer);refreshTimer=undefined;};
 const close=()=>{dispose();controls.close();};
 const refreshNow=async():Promise<void>=>{
  if(disposed||refreshing||!controls.refresh)return;
  if(controls.stillCurrent&&!controls.stillCurrent()){close();return;}
  refreshing=true;
  try{
   const next=await controls.refresh();
   if(disposed)return;
   if(controls.stillCurrent&&!controls.stillCurrent()){close();return;}
   if(controls.acceptSnapshot&&!controls.acceptSnapshot(next))return;
   snapshot=next;
   try{controls.onRefreshed?.(next);}catch{/* La presentación no modifica la observación. */}
   controls.requestRender();
  }catch(error){
   if(disposed)return;
   // El cambio de sesión cierra la ventana incluso cuando el fallo queda superado.
   if(controls.stillCurrent&&!controls.stillCurrent()){close();return;}
   if(controls.ignoreReadFailure?.(error))return;
   // Ante lectura fallida no conservar estados hijos activos obsoletos.
   // La lectura falló: no reutilizar listas, revisión, Git o integraciones
   // anteriores como si fueran observaciones vivas del mismo momento.
   snapshot={todos:[],agents:[],jobs:[],activityUnavailable:true,agentFlowUnavailable:true};
   // Evitar que la barra o el lateral reutilicen datos mientras el modal
   // ya muestra la pérdida de observación. No se divulga el error original.
   try{controls.onUnavailable?.(snapshot);}catch{/* Solo presentación. */}
   controls.requestRender();
  }finally{refreshing=false;}
 };
 const period=controls.autoRefreshMs;
 if(controls.refresh&&typeof period==="number"&&Number.isFinite(period)&&period>=1000){
  const ms=Math.min(30000,Math.floor(period));
  const schedule=()=>{
   if(disposed)return;
   refreshTimer=setTimeout(()=>{void refreshNow().finally(schedule);},ms);
   refreshTimer.unref?.();
  };
  schedule();
 }
 const collapsed=new Set<AsenPanelSection>();
 const sections=[...ASEN_PANEL_SECTIONS];
 const activeName=()=>sections[active]!;
 type Row={text:string;section?:AsenPanelSection;heading?:ReturnType<typeof layoutNocturnoPanelHeading>;openPage?:"integrations"|"review"|WorkPageSection};
 let displayedRows:Row[]=[];
 type Hit={from:number;to:number};
 let profileHit:Hit|undefined,editProfileHit:Hit|undefined,sessionHit:Hit|undefined,closeHit:Hit|undefined,renderedWidth=0;
 // Fit plain text first. Theme escapes must never pass back through sanitization.
 const fitLine=(left:string,right:string,width:number)=>{
  const tail=visibleWidth(right)+2<width?right:"";
  const head=truncateForTerminal(left,Math.max(1,width-visibleWidth(tail)-(tail?1:0)));
  return head+" ".repeat(Math.max(0,width-visibleWidth(head)-visibleWidth(tail)))+tail;
 };
 const navigationActions=["tui.select.cancel","tui.select.down","tui.select.up","tui.input.tab",
  "tui.select.confirm","tui.editor.deleteCharBackward"] as const;
 const ownsLetter=(letter:string)=>!navigationActions.some(action=>controls.keybindings?.matches(letter,action));
 const rowsFor=(width:number,headingWidth:number):Row[]=>{
  const layout=renderAsenPanelWithLayout(snapshot,width,[...collapsed]);
  const trustedFlow=snapshot.agentFlowUnavailable?undefined:snapshot.agentFlow;
  const rows:Row[]=[];
  const noWork=!snapshot.activityUnavailable&&!snapshot.agentFlowUnavailable&&!snapshot.todos.length&&!snapshot.jobs.length&&!snapshot.agents.length&&
   !(trustedFlow?.overview.totalTasks);
  for(const group of layout.groups){
   const section=group.section;
   if(selectedOnly&&section!==activeName())continue;
   const open=selectedOnly||!collapsed.has(section);
   const header=layout.lines[group.start]??section;
   const summary=header.split(" · ").slice(1).join(" · ");
   const heading=layoutNocturnoPanelHeading({section,summary,width:Math.min(width,headingWidth),folded:!open,leading:section===activeName()?"> ":"  "});
   rows.push({text:heading.title+heading.icon+heading.gap+heading.summary,section,heading});
   if(!selectedOnly&&section==="AGENTS"&&noWork&&!snapshot.agentFlowUnavailable)rows.push({text:"  No work in this session"});
   if(!open)continue;
   if(controls.openWorkPage&&isWorkPageSection(section))rows.push({
    text:section==="TODOS"?"  Abrir Plan ›":section==="AGENTS"?"  Abrir Agentes ›":"  Abrir Trabajos ›",
    section,openPage:section,
   });
   let source:readonly string[]=[];
   if(snapshot.activityUnavailable)source=layout.lines.slice(group.start+1,group.end);
   else if(selectedOnly)source=renderAsenPanelSection(snapshot,section,width,true);
   else if(section==="INTEGRATIONS")source=layout.lines.slice(group.start+1,group.end);
   else if(section==="TODOS"?snapshot.todos.length||!!trustedFlow?.overview.totalTasks||!!snapshot.agentFlowUnavailable:
    section==="JOBS"?snapshot.jobs.length:
    section==="AGENTS"?snapshot.agents.length||!!trustedFlow?.overview.totalTasks||!!snapshot.agentFlowUnavailable:
    section==="CHANGES"?(snapshot.changes&&snapshot.changes.files>0)||!!trustedFlow?.overview.totalTasks||!!snapshot.agentFlowUnavailable:
    section==="REVIEW"?!/no pending results|unverified/u.test(summary):false){
    source=layout.lines.slice(group.start+1,group.end);
   }
   rows.push(...source.map(text=>section==="INTEGRATIONS"&&controls.openIntegrations&&text.includes("/asen-integrations")
    ?{text:text.startsWith("  ")?"  Abrir Integraciones ›":"Abrir Integraciones ›",section,openPage:"integrations" as const}
    :{text,section}));
   if(section==="REVIEW"&&controls.openReview)rows.push({text:"  Abrir Revisión ›",section,openPage:"review"});
  }
  return rows;
 };
 const render=(width:number):string[]=>{
  displayedRows=[];profileHit=undefined;editProfileHit=undefined;sessionHit=undefined;closeHit=undefined;
  const cols=Number.isFinite(width)?Math.max(1,Math.min(1000,Math.floor(width))):1;
  renderedWidth=cols;
  const requested=controls.availableRows?controls.availableRows():controls.terminalRows()*.9;
  const height=Number.isFinite(requested)?Math.max(1,Math.min(1000,Math.floor(requested))):1;
  closeOnly=cols<12||height<3;
  const paint=(text:string,role:"text"|"accent"|"muted"="text",bold=false)=>{
   const plain=fitLine(text,"",cols);
   const theme=controls.theme;
   if(!theme)return plain.trimEnd();
   const color=theme.fg(role,bold?theme.bold(plain):plain);
   return controls.surface==="transparent"?color:theme.bg("customMessageBg",color);
  };
  const defaultCancel=controls.keybindings?.matches("\u001b","tui.select.cancel")??true;
  const closeLabel=cols<6?"q":cols<22?"Volver":defaultCancel?"[Esc · Volver]":"[q · Volver]";
  const closeWidth=visibleWidth(closeLabel);
  const titleLine=(name:string)=>{
   const room=cols-closeWidth-1;
   const head=room>0?truncateForTerminal(name,room):"";
   closeHit={from:cols-closeWidth,to:cols};
   return head+" ".repeat(cols-visibleWidth(head)-closeWidth)+closeLabel;
  };
  if(controls.stillCurrent&&!controls.stillCurrent())return [paint(titleLine("ASEN panel scope changed"),"muted")];
  // La única acción visible sigue siendo el retorno en geometrías extremas.
  if(cols<12){closeHit={from:0,to:closeWidth};return [paint(closeLabel,"accent",true)];}
  if(height<3)return [paint(titleLine("Panel"),"accent",true)];
  let titleText=cols<34?"Panel":"Panel · "+activeName();
  const addButton=(label:string):Hit|undefined=>{
   const from=visibleWidth(titleText)+2,to=from+visibleWidth(label);
   if(to+closeWidth+2>cols)return undefined;
   titleText+="  "+label;
   return {from,to};
  };
  if(controls.openProfiles)profileHit=addButton(ownsLetter("p")?"[p Perfiles]":"[Perfiles]");
  if(controls.openSession)sessionHit=addButton(ownsLetter("s")?"[s Sesión]":"[Sesión]");
  if(controls.editProfiles)editProfileHit=addButton(ownsLetter("e")?"[e Editar perfiles]":"[Editar perfiles]");
  const title=titleLine(titleText);
  const content=rowsFor(Math.max(12,cols-2),cols-1);
  const usable=height-2,max=Math.max(0,content.length-usable);
  if(revealActive){
   const index=content.findIndex(row=>row.heading&&row.section===activeName());
   if(index<scrollTop||index>=scrollTop+usable)scrollTop=Math.max(0,index);
   revealActive=false;
  }
  scrollTop=Math.min(max,Math.max(0,scrollTop));
  displayedRows=content.slice(scrollTop,scrollTop+usable);
  const visible=displayedRows.map(row=>{
   const focused=row.heading&&row.section===activeName();
   if(row.heading&&controls.theme){
    const theme=controls.theme,h=row.heading;
    const styled=" "+theme.fg(focused?"accent":"text",theme.bold(h.title))+
     (h.icon?theme.fg("muted",h.icon):"")+h.gap+(h.summary?theme.fg("muted",h.summary):"");
    return controls.surface==="transparent"?styled:theme.bg("customMessageBg",styled+" ".repeat(Math.max(0,cols-1-visibleWidth(row.text))));
   }
   const muted=/unknown|unavailable|unverified|No work/u.test(row.text);
   return paint(" "+row.text,muted?"muted":focused?"accent":"text",!!row.heading);
  });
  const indicator=max>0?(scrollTop>0?"↑ ":"")+(scrollTop<max?"↓ "+(content.length-scrollTop-usable)+" more":"end")+" · ":"";
  const bound=(key:Parameters<KeybindingsManager["matches"]>[1],value:string)=>controls.keybindings?.matches(value,key)??true;
  const scrollKeys=bound("tui.select.up","\u001b[A")&&bound("tui.select.down","\u001b[B")?"↑/↓ o j/k":"j/k";
  const hints=[scrollKeys+" desplazar",
   ...(controls.refresh&&ownsLetter("r")?["r refrescar"]:[]),
   ...(bound("tui.input.tab","\t")?["Tab: sección"]:[]),
   ...(cols>=60&&bound("tui.select.confirm","\r")?["Intro: detalle"]:[]),
   ...(cols>=60&&selectedOnly&&bound("tui.editor.deleteCharBackward","\u007f")?["Borrar: todos"]:[]),
  ].join(" · ");
  return [paint(title,"accent",true),...visible,paint(indicator+hints,"muted")];
 };
 const handleInput=(data:string)=>{
  if(activationRequested||disposed)return;
  if(controls.stillCurrent&&!controls.stillCurrent()){close();return;}
  // Use this interaction's manager, not a global registry or a second keymap.
  const matches=(action:Parameters<KeybindingsManager["matches"]>[1],...fallback:string[])=>
   typeof controls.keybindings?.matches==="function"
    ?controls.keybindings.matches(data,action):fallback.includes(data);
  if(data==="q"||matches("tui.select.cancel","\u001b","\u0003")){close();return;}
  if(closeOnly)return;
  if(data==="e"&&ownsLetter("e")&&editProfileHit&&controls.editProfiles){activationRequested=true;dispose();controls.editProfiles();return;}
  if(data==="p"&&ownsLetter("p")&&controls.openProfiles){activationRequested=true;dispose();controls.openProfiles();return;}
  if(data==="s"&&ownsLetter("s")&&controls.openSession){activationRequested=true;dispose();controls.openSession();return;}
  if(data==="r"&&ownsLetter("r")&&controls.refresh){void refreshNow();return;}
  if(data==="j"||matches("tui.select.down","\u001b[B")){scrollTop++;controls.requestRender();return;}
  if(data==="k"||matches("tui.select.up","\u001b[A")){scrollTop=Math.max(0,scrollTop-1);controls.requestRender();return;}
  if(matches("tui.input.tab","\t")){active=(active+1)%sections.length;scrollTop=0;revealActive=true;controls.requestRender();return;}
  if(data===" "){if(collapsed.has(activeName()))collapsed.delete(activeName());else collapsed.add(activeName());controls.requestRender();return;}
  if(matches("tui.select.confirm","\r","\n")){
   if(activeName()==="CHANGES"&&controls.openChanges){activationRequested=true;dispose();controls.openChanges();return;}
   if(activeName()==="INTEGRATIONS"&&controls.openIntegrations){activationRequested=true;dispose();controls.openIntegrations();return;}
   if(activeName()==="REVIEW"&&controls.openReview){activationRequested=true;dispose();controls.openReview();return;}
   const section=activeName();
   if(isWorkPageSection(section)&&controls.openWorkPage){activationRequested=true;dispose();controls.openWorkPage(section);return;}
   selectedOnly=true;scrollTop=0;controls.requestRender();return;
  }
  if(matches("tui.editor.deleteCharBackward","\u007f","\b")){selectedOnly=false;scrollTop=0;controls.requestRender();}
 };
 const handleMouse=(event:TuiMouseEvent):TuiMouseEventResult|undefined=>{
  if(!controls.pointer||activationRequested||disposed||
     !Number.isSafeInteger(event.x)||event.x<0||event.x>=renderedWidth||!Number.isSafeInteger(event.y))return undefined;
  const titleHit=(hit:Hit|undefined)=>event.y===0&&hit&&event.x>=hit.from&&event.x<hit.to;
  if((event.type==="press"||event.type==="click")&&event.button==="left"&&titleHit(closeHit)){
   if(event.type==="click")close();
   return {handled:true,render:false};
  }
  if(closeOnly)return undefined;
  if(controls.stillCurrent&&!controls.stillCurrent()){close();return {handled:true};}
  if(event.type==="wheel"){
   const delta=event.wheelDelta;
   if(typeof delta!=="number"||!Number.isFinite(delta)||delta===0)return undefined;
   scrollTop=Math.max(0,scrollTop+Math.max(-12,Math.min(12,Math.trunc(delta))));
   controls.requestRender();return {handled:true};
  }
  if((event.type!=="press"&&event.type!=="click")||event.button!=="left")return undefined;
  const action=titleHit(profileHit)?controls.openProfiles:titleHit(sessionHit)?controls.openSession:titleHit(editProfileHit)?controls.editProfiles:undefined;
  if(action){
   // Pi sólo sintetiza el clic si la pulsación y liberación no arrastran.
   if(event.type==="click"){activationRequested=true;dispose();action();}
   return {handled:true,render:false};
  }
  // Sólo cabeceras realmente dibujadas, independientemente de scroll y plegado.
  const target=event.y>0?displayedRows[event.y-1]:undefined;
  const targetPage=target?.openPage;
  const openPage=targetPage==="review"?controls.openReview:targetPage==="integrations"?controls.openIntegrations:
   controls.openWorkPage&&isWorkPageSection(targetPage)?()=>controls.openWorkPage!(targetPage):undefined;
  if(target&&openPage&&event.x>=1&&event.x<Math.min(renderedWidth,visibleWidth(target.text)+1)){
   if(event.type==="click"){activationRequested=true;dispose();openPage();}
   return {handled:true,render:false};
  }
  if(!target?.heading||!target.section)return undefined;
  if(event.type==="press")return {handled:true,render:false};
  active=sections.indexOf(target.section);
  if(active<0)return undefined;
  scrollTop=0;revealActive=true;
  if(collapsed.has(target.section))collapsed.delete(target.section);
  else collapsed.add(target.section);
  controls.requestRender();return {handled:true};
 };
 return {render,handleInput,handleMouse,invalidate(){scrollTop=0;},refreshNow,dispose};
}
