import type {Theme} from "@earendil-works/pi-coding-agent";
import {visibleWidth,wrapTextWithAnsi,type KeybindingsManager,type TuiMouseEvent,type TuiMouseEventResult} from "@earendil-works/pi-tui";
import type {DoctorCheck} from "../lifecycle/doctor.js";
import {truncateForTerminal} from "../responsive-layout.js";
import {paintNocturnoPageChrome,renderNocturnoFullPage} from "./nocturno-full-page.js";

const fields=[
 {id:"appearance",label:"Apariencia",help:"Elige cuánta información muestra el espacio de trabajo.",values:[["light","Ligera"],["neutral","Neutra"],["power","Completa"]]},
 {id:"position",label:"Posición del panel",help:"Coloca el panel lateral según el ancho; los accesos siguen disponibles.",values:[["auto","Automática"],["right","Derecha"],["bottom","Inferior"],["hidden","Oculto"]]},
 {id:"density",label:"Densidad del panel",help:"Ajusta el espacio entre los estados y las secciones del panel.",values:[["comfortable","Cómoda"],["compact","Compacta"],["minimal","Mínima"]]},
 {id:"header",label:"Barra de contexto",help:"Sitúa la identidad, el modelo y el contexto sin duplicar la barra.",values:[["top","Superior"],["below-input","Bajo el editor"],["split","Dividida"]]},
 {id:"surface",label:"Fondo del panel",help:"Separa el panel mediante un fondo suave o conserva la superficie del terminal.",values:[["transparent","Transparente"],["tinted","Con contraste"]]},
 {id:"footer",label:"Pie informativo",help:"Conserva el pie de Pi o lleva sus datos habituales a Sesión. Los avisos se conservan.",values:[["auto","Automático"],["native","Nativo de Pi"],["panel","En Sesión"]]},
 {id:"language",label:"Idioma",help:"Preferencia de idioma de ASEN. No traduce Pi ni fuerza el idioma de cada respuesta.",values:[["es","Español"],["en","Inglés"]]},
 {id:"presentation",label:"Presentación",help:"Preferencia guardada de presentación. No cambia la apariencia Nocturno ni reordena las páginas.",values:[["compact","Compacta"],["complete","Completa"]]},
 {id:"persona",label:"Estilo de respuesta",help:"Pautas para las próximas respuestas. Sencillo empieza por lo importante y evita la jerga.",values:[["professional","Profesional"],["neutral","Neutro"],["simple","Sencillo"]]},
] as const;
export type NocturnoSetting=typeof fields[number]["id"];
type SupplementalSetting="language"|"presentation"|"persona";
type Fact=Readonly<{value:string;source:"saved"|"default"|"invalid"|"observed";locked?:string}>;
export type NocturnoSettingsFacts=Readonly<Record<Exclude<NocturnoSetting,SupplementalSetting>,Fact>&Partial<Record<SupplementalSetting,Fact>>>;
export function isNocturnoSettingChoice(setting:NocturnoSetting,value:string):boolean{
 return fields.some(field=>field.id===setting&&field.values.some(choice=>choice[0]===value));
}
type Options=Readonly<{
 facts:NocturnoSettingsFacts;theme:Pick<Theme,"bg"|"fg"|"bold">;keys?:Pick<KeybindingsManager,"matches">;
 rows:()=>number;current:()=>boolean;redraw:()=>void;close:()=>void;
 save:(setting:NocturnoSetting,value:string)=>Promise<NocturnoSettingsFacts>;
 diagnose?:()=>Promise<readonly DoctorCheck[]>;
 openKeymaps?:()=>void;
 openPermissions?:()=>void;
}>;
const extent=(n:number)=>Number.isFinite(n)?Math.max(1,Math.floor(n)):1;
const clamp=(n:number,max:number)=>Math.max(0,Math.min(n,Math.max(0,max)));
type Stage="settings"|"values"|"confirm"|"saving"|"diagnostic";
const actionLabel="Diagnosticar",actionIndex=fields.length,keymapsLabel="Atajos de teclado",keymapsIndex=actionIndex+1;
const permissionsLabel="Permisos de la sesión",permissionsIndex=keymapsIndex+1;
const diagnosticFields=[
 ["pi-version","Identificación de Pi"],["home","Carpeta de ASEN"],["skill-registry","Registro de skills observado"],
 ["profiles","Perfiles"],["history-privacy","Archivo de historial"],["telemetry-consent","Formato de consentimiento"],
 ["dist-freshness","Compilación"],
] as const;
type Tone="accent"|"muted"|"text"|"warning";
const fieldValue=(field:typeof fields[number],value:string)=>field.values.find(entry=>entry[0]===value)?.[1]??"Sin observar";

/** Navegar o seleccionar no escribe. Guardar devuelve una sola preferencia
 * visual al anfitrión, que conserva la autoridad sobre ámbito y archivo. */
export function createNocturnoSettingsPage(options:Options){
 let facts=options.facts,stage:Stage="settings",fieldIndex=0,choiceIndex=0,buttonIndex=0,first=0;
 const all=fields.flatMap((entry,i)=>facts[entry.id]?[i]:[]);
 if(options.diagnose)all.push(actionIndex);
 if(options.openKeymaps)all.push(keymapsIndex);
 if(options.openPermissions)all.push(permissionsIndex);
 let searching=false,query="",shown=all;
 let diagnostic:readonly DoctorCheck[]|undefined,diagnosticError=false,diagnosticGeneration=0,diagnosticOffset=0;
 const comparable=(value:string)=>value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
 let width=0,height=0,closed=false,notice="",failed=false,visible=0;
 let hits:{x:number;y:number;end:number;click:()=>void}[]=[];
 const field=()=>fields[fieldIndex]??fields[0];
 const currentValue=():Fact=>facts[field().id]??{value:"",source:"invalid"};
 const reset=()=>{first=0;hits=[];options.redraw();};
 const redraw=()=>{hits=[];options.redraw();};
 const close=()=>{if(!closed){closed=true;hits=[];options.close();}};
 const back=()=>{
  if(stage==="saving")return;
  if(stage==="diagnostic"){diagnosticGeneration++;stage="settings";reset();return;}
  if(stage==="confirm"){stage="values";reset();return;}
  if(stage==="values"){stage="settings";reset();return;}
  if(searching||query){searching=false;query="";shown=all;reset();return;}
  close();
 };
 const open=(index=fieldIndex)=>{
  fieldIndex=index;
  const locked=currentValue().locked;if(locked){notice=locked;redraw();return;}
  choiceIndex=Math.max(0,field().values.findIndex(entry=>entry[0]===currentValue().value));
  stage="values";notice="";failed=false;reset();
 };
 const choose=(index=choiceIndex)=>{
  if(!field().values[index])return;
  choiceIndex=index;buttonIndex=0;stage="confirm";reset();
 };
 const save=()=>{
  if(stage!=="confirm"||!options.current())return;
  const {id,label}=field(),value=field().values[choiceIndex]?.[0];
  if(value===undefined||currentValue().locked||value===currentValue().value&&currentValue().source==="saved"){back();return;}
  stage="saving";redraw();
  void (async()=>{
   try{facts=await options.save(id,value);notice=label+": guardado.";failed=false;}
   catch{notice="No se pudo confirmar el guardado. Cierra y vuelve a abrir para comprobar el valor.";failed=true;}
   if(closed)return;
   if(!options.current()){close();return;}
   stage="settings";reset();
  })();
 };
 const diagnose=()=>{
  const read=options.diagnose;
  if(!read||!options.current()||stage!=="settings")return;
  stage="diagnostic";diagnostic=undefined;diagnosticError=false;diagnosticOffset=0;
  const generation=++diagnosticGeneration;
  void (async()=>{
   try{const result=await read();if(generation===diagnosticGeneration)diagnostic=result;}
   catch{if(generation===diagnosticGeneration)diagnosticError=true;}
   if(closed||generation!==diagnosticGeneration)return;
   if(!options.current()){close();return;}
   redraw();
  })();
  reset();
 };
 const activate=(i:number)=>{
  if(stage==="settings"&&shown[i]!==undefined){searching=false;if(shown[i]===actionIndex)diagnose();else if(shown[i]===keymapsIndex){if(options.current())options.openKeymaps?.();}else if(shown[i]===permissionsIndex){if(options.current())options.openPermissions?.();}else open(shown[i]);}
  else if(stage==="values")choose(i);
  else if(stage==="confirm"){if(i===0)save();else back();}
 };
 const active=()=>stage==="settings"?Math.max(0,shown.indexOf(fieldIndex)):stage==="values"?choiceIndex:buttonIndex;
 const move=(d:number)=>{
  if(stage==="settings")fieldIndex=shown[clamp(active()+d,shown.length-1)]??fieldIndex;
  if(stage==="values")choiceIndex=clamp(choiceIndex+d,field().values.length-1);
  if(stage==="confirm")buttonIndex=clamp(buttonIndex+d,1);
  if(stage==="diagnostic")diagnosticOffset=clamp(diagnosticOffset+d,diagnosticFields.length-Math.max(1,height-3));
  redraw();
 };
 const render=(columns:number)=>{
  hits=[];visible=0;width=extent(columns);height=extent(options.rows());
  const paint=(value:string,n:number,tone:Tone="text",on=false)=>{
   const fit=truncateForTerminal(value,n);
   return options.theme.bg(on?"selectedBg":"customMessageBg",options.theme.fg(tone,on?options.theme.bold(fit):fit)+" ".repeat(n-visibleWidth(fit)));
  };
  if(closed||!options.current())return renderNocturnoFullPage([paint(" Ajustes · contexto cambiado",width,"muted")],width,height,options.theme);
  const isSmall=width<12||height<5;
  const split=width>=100&&height>=12?Math.min(49,Math.floor(width*.46)):0;
  const exit=stage==="saving"?"":width>=22?"[Esc · Volver]":width>=6?"[Esc]":"";
  const right=width-visibleWidth(exit);
  if(exit)hits.push({x:right,end:width,y:0,click:back});
  const settingId=field().id;
  const section=stage==="diagnostic"?"Diagnóstico":stage!=="settings"&&["language","presentation","persona"].includes(settingId)?field().label:"Apariencia";
  const header=paintNocturnoPageChrome(" Ajustes · "+section,exit,width,options.theme);
  if(isSmall)return renderNocturnoFullPage([header],width,height,options.theme);
  if(stage==="diagnostic"){
   const status=diagnosticError?" No se pudo obtener el diagnóstico.":diagnostic?" Comprobaciones locales · Sólo lectura":" Comprobando…";
   const body=Math.max(1,height-3);
   diagnosticOffset=clamp(diagnosticOffset,diagnosticFields.length-body);
   const statuses=diagnosticFields.map(([name,label])=>{
    const state=diagnostic?.find(check=>check.name===name)?.state;
    return paint(" "+label+": "+(state==="pass"?"Correcto":state==="warn"?"Aviso":state==="fail"?"Fallo":"Sin comprobar"),
     width,state==="fail"||state==="warn"?"warning":"text");
   });
   return renderNocturnoFullPage([header,paint(status,width,diagnosticError?"warning":"muted"),
    ...(diagnostic?statuses.slice(diagnosticOffset,diagnosticOffset+body):[]),
    paint(diagnostic&&body<statuses.length?" ↑↓ Ver más · Esc Atrás":" Esc Atrás",width,"accent")],width,height,options.theme);
  }
  const {label,values,help}=field(),setting=currentValue();
  const saved=fieldValue(field(),setting.value);
  const selected=fieldValue(field(),values[choiceIndex]?.[0]??"");
  const sub=stage==="settings"?(searching||query?" Buscar › "+query:" Preferencias de ASEN · / Buscar"):stage==="values"?" "+label+" · valor actual: "+saved:
   stage==="confirm"?" "+label+" · "+saved+" → "+selected:" Guardando…";
  const source=setting.source==="invalid"?"Archivo no válido · se muestra el valor seguro":setting.source==="default"?"Predeterminado":setting.source==="observed"?"Actual":"Guardado";
  const lines=stage==="settings"?shown.map(index=>{const item=fields[index];return item?item.label+": "+fieldValue(item,facts[item.id]?.value??""):(index===keymapsIndex?keymapsLabel:index===permissionsIndex?permissionsLabel:actionLabel);}):
   stage==="values"?values.map(row=>row[1]+(settingId==="persona"?row[0]==="professional"?" · Claro y respetuoso":row[0]==="neutral"?" · Directo y breve":" · Lo esencial sin jerga":"")+(row[0]===setting.value?" · actual":"")):
   stage==="confirm"?["Guardar cambio","Cancelar"]:["Espera a que termine el guardado."];
  const body=height-4,idx=active();
  if(idx<first)first=idx;
  else if(idx>=first+body)first=idx-body+1;
  first=clamp(first,lines.length-body);
  visible=Math.min(body,lines.length-first);
  const details=stage==="settings"&&fieldIndex===permissionsIndex&&shown.length?[permissionsLabel,"","Abre el selector para ver el modo activo.","No cambia nada al abrirlo."]:stage==="settings"&&fieldIndex===keymapsIndex&&shown.length?[keymapsLabel,"","Consulta o modifica una combinación.","Algunos cambios requieren recargar Pi."]:stage==="settings"&&fieldIndex===actionIndex&&shown.length?[actionLabel,"","Comprueba el estado local sin corregir ni cambiar nada."]:stage==="settings"&&!shown.length?["No hay ajustes que coincidan."]:stage==="settings"||stage==="values"?[
   label,source+": "+saved,"",help,"",setting.locked??"No cambia permisos, agentes ni modelos.",
  ]:stage==="confirm"?["Confirmar preferencia",saved+" → "+selected,"","Sólo cambia "+label.toLowerCase()+"."]:
   ["Guardando la preferencia…"];
  const extentDetail=split?width-split-1:width;
  const wrapped=details.flatMap(row=>row?wrapTextWithAnsi(row,extentDetail-2).map(text=>" "+text):[""]);
  const drawIndex=(i:number,n:number)=>{
   const row=lines[first+i];
   if(row===undefined)return paint(i===0&&stage==="settings"&&!shown.length?" Sin coincidencias":"",n,"muted");
   const index=first+i,focused=index===idx&&stage!=="saving";
   if(stage!=="saving")hits.push({x:0,end:n,y:i+2,click:()=>activate(index)});
   return paint((focused?" › ":"   ")+row,n,focused?"accent":"text",focused);
  };
  const page=[header,paint(sub,width,"muted")];
  for(let i=0;i<body;i++){
   if(split)page.push(drawIndex(i,split)+paint("│",1,"muted")+paint(wrapped[i]??"",extentDetail,i===0?"accent":"text"));
   else page.push(drawIndex(i,width));
  }
  page.push(paint(notice?" "+notice:stage==="settings"?" Preferencias · No cambia permisos ni modelos":
   stage==="values"?" La selección aún no guarda cambios":stage==="confirm"?" Guarda sólo si quieres aplicar este valor":" No cierres el programa mientras guarda",
  width,failed?"warning":"muted"));
  page.push(paint(stage==="settings"?" ↑↓ Elegir · Intro Abrir · Esc Salir":stage==="values"?" ↑↓ Elegir · Intro Revisar · Esc Atrás":
   stage==="confirm"?" Intro Confirmar · Esc Cancelar":" Guardando…",width,"accent"));
  return renderNocturnoFullPage(page,width,height,options.theme);
 };
 function handleInput(data:string){
  if(closed)return;
  if(!options.current()){close();return;}
  if(stage==="saving")return;
  const keys=options.keys;
  const matches=(key:Parameters<KeybindingsManager["matches"]>[1],...fallback:string[])=>
   typeof keys?.matches==="function"?keys.matches(data,key):fallback.includes(data);
  if(data==="\u001b"||(!searching&&data==="q")||matches("tui.select.cancel")){back();return;}
  if(stage==="settings"&&data==="/"&&!searching){searching=true;redraw();return;}
  if(stage==="settings"&&searching){
   let next=query;
   if(matches("tui.editor.deleteCharBackward","\x7f","\b"))next=[...query].slice(0,-1).join("");
   else if(query.length+data.length<=48&&data.length<=2&&[...data].length===1&&!/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(data))next+=data;
   if(next!==query){
    query=next;shown=all.filter(i=>{const f=fields[i];return comparable(f?f.label+" "+f.help:i===keymapsIndex?keymapsLabel:i===permissionsIndex?permissionsLabel:actionLabel).includes(comparable(query.trim()));});
    if(!shown.includes(fieldIndex))fieldIndex=shown[0]??0;
    reset();return;
   }
  }
  if(matches("tui.select.up","\u001b[A")){move(-1);return;}
  if(matches("tui.select.down","\u001b[B")){move(1);return;}
  if(stage!=="diagnostic"&&matches("tui.select.confirm","\r","\n")&&active()>=first&&active()<first+visible)activate(active());
 }
 function handleMouse(event:TuiMouseEvent):TuiMouseEventResult|undefined{
  if(closed)return;
  if(!options.current()){close();return {handled:true};}
  if(!Number.isSafeInteger(event.x)||!Number.isSafeInteger(event.y)||event.x<0||event.x>=width||event.y<0||event.y>=height)return;
  if(stage==="saving")return {handled:true};
  if(event.type==="wheel"&&Number.isFinite(event.wheelDelta)&&event.wheelDelta){move(Math.sign(event.wheelDelta));return {handled:true};}
  if(event.button!=="left"||(event.type!=="click"&&event.type!=="press"))return;
  const target=hits.find(row=>row.y===event.y&&event.x>=row.x&&event.x<row.end);
  if(!target)return;
  if(event.type==="click")target.click();
  return {handled:true,render:false};
 }
 return {render,handleInput,handleMouse,invalidate(){hits=[];}};
}
