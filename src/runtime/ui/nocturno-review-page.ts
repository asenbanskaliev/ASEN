import type {Theme} from "@earendil-works/pi-coding-agent";
import {stripTerminalSequences,visibleWidth,wrapTextWithAnsi,type KeybindingsManager,type TuiMouseEvent,type TuiMouseEventResult} from "@earendil-works/pi-tui";
import {parseReviewVerdict} from "../lifecycle/review-acceptance.js";
import {sameWorkspaceIdentityPath} from "../workspace-store.js";
import {sanitizeTerminalText,truncateForTerminal} from "../responsive-layout.js";
import type {TaskAgentLink} from "../agents/task-agent-link-store.js";
import {derivePanelReview,type AsenPanelSnapshot} from "./ide-panel.js";
import {paintNocturnoPageChrome,renderNocturnoFullPage} from "./nocturno-full-page.js";

type Result=Readonly<{title:string;id:string;waitingAcceptance:boolean;candidate?:string;role?:string;verdict?:"pass"|"fail";evidence?:readonly string[]}>;
type CandidateSummary=Readonly<{pass:number;fail:number;missing:number}>;
type Review=Readonly<{items:readonly Result[];candidates:ReadonlyMap<string,CandidateSummary>;partial:boolean;pending?:number;childPending?:number;childPartial:boolean}>;
type Scope=Readonly<Pick<TaskAgentLink,"sessionId"|"projectId">>;
const clean=(value:string)=>sanitizeTerminalText(stripTerminalSequences(value.replace(/[\x00-\x1f\x7f-\x9f\p{Cf}]/gu," "))).replace(/\s+/gu," ").trim();
const same=(record:Scope,scope:Scope)=>record.sessionId===scope.sessionId&&sameWorkspaceIdentityPath(record.projectId,scope.projectId);
const waitingAcceptance=(row:AsenPanelSnapshot["todos"][number])=>
 row.current.state==="blocked"&&row.current.reason==="Linked review result requires explicit user acceptance";
const pendingTodo=(row:AsenPanelSnapshot["todos"][number])=>row.current.state==="succeeded"||waitingAcceptance(row);

/** Observar un dictamen guardado no autentica un recibo ni concede autoridad.
 * La proyección sólo vincula un único resultado completo de la misma sesión, proyecto y rol. */
export function projectNocturnoReview(snapshot:AsenPanelSnapshot,scope:Scope,links?:readonly TaskAgentLink[]):Review{
 const review=derivePanelReview(snapshot),observed=review.known&&!snapshot.activityUnavailable;
 const flow=snapshot.agentFlowUnavailable||snapshot.activityUnavailable?undefined:snapshot.agentFlow;
 const pending=observed?snapshot.todos.filter(row=>same(row.current,scope)&&pendingTodo(row)):[];
 const byTask=new Map<string,TaskAgentLink|null>(),linkedAgents=new Set<string>(),ambiguousAgents=new Set<string>();
 for(const link of links??[])if(same(link,scope)){
  byTask.set(link.taskId,byTask.has(link.taskId)?null:link);
  if(linkedAgents.has(link.agentId))ambiguousAgents.add(link.agentId);
  linkedAgents.add(link.agentId);
 }
 const agents=new Map<string,AsenPanelSnapshot["agents"][number]|null>();
 for(const agent of snapshot.agents)if(same(agent,scope))agents.set(agent.id,agents.has(agent.id)?null:agent);
 const candidates=new Map<string,{pass:number;fail:number;missing:number}>();
 const items=pending.slice(0,40).map((row):Result=>{
  const role=row.plan?.role,revision=row.plan?.candidateRevision;
  const candidate=revision&&/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u.test(revision)?revision:undefined;
  const link=byTask.get(row.taskId),agent=link&&!ambiguousAgents.has(link.agentId)?agents.get(link.agentId):undefined;
  const report=(role==="reviewer"||role==="verifier")&&candidate&&agent?.state==="completed"&&agent.role===role
   ?parseReviewVerdict(agent.summary):undefined;
  if(candidate){
   const summary=candidates.get(candidate)??{pass:0,fail:0,missing:0};
   summary[report?.verdict??"missing"]++;
   candidates.set(candidate,summary);
  }
  return {title:clean(row.title)||"Resultado",id:clean(row.taskId),waitingAcceptance:waitingAcceptance(row),
   ...(role?{role}:{}),...(candidate?{candidate}:{}),
   ...(report?{verdict:report.verdict,evidence:report.evidence.map(clean)}:{})};
 });
 return {items,candidates,partial:pending.length>items.length||observed&&review.pending>pending.length,
  ...(observed?{pending:review.pending}:{}),
  ...(flow?{childPending:flow.overview.stages["manual-review-required"]}:{}),
  childPartial:flow?.limited===true};
}

type Options={
 theme:Pick<Theme,"fg"|"bg"|"bold">;keys:Pick<KeybindingsManager,"matches">;
 rows:()=>number;current:()=>boolean;redraw:()=>void;close:()=>void;
};
const clamp=(value:number,max:number)=>Math.min(Math.max(0,value),Math.max(0,max));
const size=(n:number)=>Number.isFinite(n)?Math.max(1,Math.floor(n)):1;
const role=(name:string|undefined)=>name==="reviewer"?"Revisor":name==="verifier"?"Verificador":name==="worker"?"Writer":"No observado";
const verdict=(value:Result["verdict"])=>value==="pass"?"favorable":value==="fail"?"desfavorable":"no observado";

function summaryFor(candidate:CandidateSummary|undefined,partial:boolean):string{
 if(!candidate)return "Candidato no observado";
 if(candidate.pass&&candidate.fail)return "Desacuerdo declarado";
 if(candidate.missing)return "Falta evidencia vinculada";
 if(candidate.fail)return "Dictamen desfavorable declarado";
 return partial?"Resumen no concluyente":"Dictamen favorable declarado";
}

export function createNocturnoReviewPage(review:Review,opt:Options){
 let cursor=0,first=0,scroll=0,maxScroll=0,detail=false,closed=false,body=0,split=0,width=0,height=0;
 let hits:{x:number;end:number;y:number;click:()=>void}[]=[];
 const close=()=>{if(!closed){closed=true;hits=[];opt.close();}};
 const redraw=()=>{hits=[];opt.redraw();};
 const open=(index=cursor)=>{
  if(review.items[index]===undefined)return;
  cursor=index;scroll=0;detail=true;redraw();
 };
 const back=()=>{if(detail){detail=false;redraw();}else close();};
 const move=(delta:number,inDetail=detail)=>{
  if(inDetail)scroll=clamp(scroll+delta,maxScroll);
  else{
   const next=clamp(cursor+delta,review.items.length-1);
   if(next!==cursor){cursor=next;scroll=0;detail=false;}
  }
  redraw();
 };
 const render=(columns:number)=>{
  hits=[];width=size(columns);height=size(opt.rows());body=Math.max(0,height-3);
  split=width>=100&&height>=9?Math.min(46,Math.floor(width*.34)):0;
  const cell=(value:string,extent:number,tone:"text"|"accent"|"muted"|"warning"="text",active=false)=>{
   const fit=truncateForTerminal(value,extent);
   return opt.theme.bg(active?"selectedBg":"customMessageBg",opt.theme.fg(tone,active?opt.theme.bold(fit):fit)+
    " ".repeat(extent-visibleWidth(fit)));
  };
  if(closed||!opt.current())return renderNocturnoFullPage([cell(" Revisión · contexto cambiado",width,"muted")],width,height,opt.theme);
  const exit=width>=22?"[Esc · Volver]":width>=6?"[Esc]":"";
  const right=width-visibleWidth(exit);
  if(exit)hits.push({x:right,end:width,y:0,click:back});
  const header=paintNocturnoPageChrome(" Revisión · solo lectura",exit,width,opt.theme);
  if(body<1||width<12)return renderNocturnoFullPage([header],width,height,opt.theme);
  if(cursor<first)first=cursor;
  else if(cursor>=first+body)first=cursor-body+1;
  first=clamp(first,review.items.length-body);
  const selected=review.items[cursor],item=detail?selected:undefined;
  const local=review.pending===undefined?"sin verificar":String(review.pending);
  const candidate=selected?.candidate?review.candidates.get(selected.candidate):undefined;
  const headline=selected?summaryFor(candidate,review.partial):"Pendientes locales: "+local;
  const subtitle=" "+headline+(review.partial?" · lista parcial":"");
  const child=review.childPending===undefined?"sin observar":(review.childPartial?"≥":"")+review.childPending;
  const detailWidth=split?width-split-1:width;
  const shaLines=selected?.candidate?["Candidato registrado:",selected.candidate]:["Candidato no observado."];
  const cohort=candidate?[
   candidate.pass+(candidate.pass===1?" favorable":" favorables")+" · "+
    candidate.fail+(candidate.fail===1?" desfavorable":" desfavorables"),
   candidate.missing+(candidate.missing===1?" resultado":" resultados")+" sin evidencia vinculada",
  ]:[];
  const info=item?[
   "Dictamen declarado: "+verdict(item.verdict),
   ...(!split?[item.title]:[]),
   ...shaLines,...cohort,
   ...(item.evidence?["Hallazgos declarados:",...item.evidence.map((line,i)=>"  "+(i+1)+". "+line)]
    :["No se observó evidencia vinculada válida."]),
   "",
   "Recibo y aceptación: no verificados aquí.",
   ...(item.waitingAcceptance?["Pendiente de aceptación explícita."]:[]),
   ...(item.role==="reviewer"?["Finalidad: revisar el candidato."]:item.role==="verifier"?["Finalidad: verificar el candidato."]:[]),
   "Todo: "+item.id,"Rol: "+role(item.role),
  ]:[
   ...(selected?[...shaLines,...cohort,"","Los dictámenes no autentican recibos.",""]:[]),
   "Pendientes locales: "+local,
   "Resultados hijos por revisar: "+child,
   ...(review.childPartial?["Observación parcial de los hijos."]:[]),
   "",
   "Consulta un resultado sin autorizar cambios.",
   "Aceptar o corregir requiere acciones separadas.",
   "",
   "Hijos: /asen-worktrees review",
   "Propuestas: /asen-review fixes",
  ];
  const detailLines=info.flatMap(line=>line?wrapTextWithAnsi(line,detailWidth-2).map(row=>" "+row):[""]);
  maxScroll=Math.max(0,detailLines.length-body);
  scroll=clamp(scroll,maxScroll);
  const drawIndex=(i:number,extent:number)=>{
   const row=review.items[first+i],selected=first+i===cursor;
   if(!row)return cell("",extent);
   hits.push({x:0,end:extent,y:i+2,click:()=>open(first+i)});
   return cell((selected?" › ":"   ")+row.title,extent,selected?"accent":"text",selected);
  };
  const main=(i:number)=>cell(detailLines[scroll+i]??"",detailWidth,
   detailLines[scroll+i]?.startsWith(" Dictamen declarado: desfavorable")?"warning":
   detailLines[scroll+i]?.startsWith(" Hallazgos declarados:")?"accent":"text");
  const content=[header,cell(subtitle,width,
   candidate?.fail||candidate?.missing?"warning":"muted")];
  for(let i=0;i<body;i++){
   if(split)content.push(drawIndex(i,split)+cell("│",1,"muted")+main(i));
   else content.push(item||!review.items.length?main(i):drawIndex(i,width));
  }
  const position=maxScroll&&detail?" · "+(scroll+1)+"–"+Math.min(detailLines.length,scroll+body)+"/"+detailLines.length:"";
  content.push(cell(detail?" ↑↓ Desplazar · Esc Atrás"+position:
    review.items.length?" ↑↓ Elegir · Intro Abrir · Esc Salir":" Esc Salir",width,"muted"));
  return renderNocturnoFullPage(content,width,height,opt.theme);
 };
 const handleInput=(data:string)=>{
  if(closed)return;
  if(!opt.current()){close();return;}
  const matches=(key:Parameters<KeybindingsManager["matches"]>[1])=>opt.keys.matches(data,key);
  if(data==="\u001b"||data==="q"||matches("tui.select.cancel")){back();return;}
  if(data==="\u001b[A"||matches("tui.select.up")){move(-1,detail||!review.items.length);return;}
  if(data==="\u001b[B"||matches("tui.select.down")){move(1,detail||!review.items.length);return;}
  if(data==="\u001b[5~"||data==="\u001b[6~"){move(data==="\u001b[5~"?-body:body,detail||!review.items.length);return;}
  if(!detail&&body>0&&width>=12&&matches("tui.select.confirm"))open();
 };
 const handleMouse=(event:TuiMouseEvent):TuiMouseEventResult|undefined=>{
  if(closed)return;
  if(!opt.current()){close();return {handled:true};}
  if(event.x<0||event.x>=width||event.y<0||event.y>=height)return;
  if(event.type==="wheel"&&Number.isFinite(event.wheelDelta)&&event.wheelDelta&&body>0){
   move(Math.sign(event.wheelDelta),!review.items.length||(split?event.x>split:detail));return {handled:true};
  }
  if(event.button!=="left"||(event.type!=="click"&&event.type!=="press"))return;
  const hit=hits.find(row=>row.y===event.y&&event.x>=row.x&&event.x<row.end);
  if(!hit)return;
  if(event.type==="click")hit.click();
  return {handled:true,render:false};
 };
 return {render,handleInput,handleMouse,invalidate(){hits=[];}};
}
