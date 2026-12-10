import {paintNocturnoPageChrome} from "./nocturno-full-page.js";
import {visibleWidth} from "@earendil-works/pi-tui";
import type {KeybindingsManager,TuiMouseEvent,TuiMouseEventResult} from "@earendil-works/pi-tui";
import type {Theme} from "@earendil-works/pi-coding-agent";
import type {RuntimeProfile,Thinking} from "../lifecycle/profiles.js";
import {sanitizeTerminalText,truncateForTerminal} from "../responsive-layout.js";

const roleNames:Readonly<Record<string,string>>={orchestrator:"Conductor",explorer:"Explorador",worker:"Writer",reviewer:"Revisor",verifier:"Verificador"};

export interface ProfileCatalogEntry {value:string;efforts:readonly Thinking[]}
export interface ProfileEditorOptions {
 scope:string;profile:RuntimeProfile;roles:readonly string[];catalog:readonly ProfileCatalogEntry[];
 effective:ReadonlyMap<string,string>;sessionProfile?:string;defaultProfile?:string;availableRows:()=>number;pointer:boolean;
 theme:Pick<Theme,"fg"|"bg"|"bold">;keys:Pick<KeybindingsManager,"matches">;
 current:()=>boolean;render:()=>void;complete:(value:RuntimeProfile|undefined)=>void;
}

export function profileEditorModelLabel(value:string|undefined,catalog:ReadonlySet<string>):string {
 if(!value)return "Sin especificar";
 // No publicar rutas, URL, credenciales u otros valores encontrados en el archivo.
 return /^[a-z\d][a-z\d_.-]*(?:\/[a-z\d][a-z\d_.:@+-]*)+$/iu.test(value)&&!value.includes("..")&&catalog.has(value)
  ?value:"Identificador no mostrado";
}
/** Ficha local. Sólo entrega un borrador a su dueño; nunca activa ni escribe. */
export function createNocturnoProfileEditor(options:ProfileEditorOptions) {
 const draft=structuredClone(options.profile),roles=options.roles,theme=options.theme;
 const byId=new Map(options.catalog.map(entry=>[entry.value,entry]));
 const publicIds=new Set(byId.keys());
 const allModels=[...byId.values()].filter(entry=>profileEditorModelLabel(entry.value,publicIds)===entry.value);
 const label=(value:string|undefined)=>profileEditorModelLabel(value,publicIds);
 const original=JSON.stringify(options.profile);
 const dirty=()=>JSON.stringify(draft)!==original;
 const actions=["rol","modelo","esfuerzo","modo","guardar","cancelar"] as const;
 type Action=(typeof actions)[number];
 type Hit={y:number;from:number;to:number;select:()=>void};
 let focus=0,roleIndex=0,closed=false,query="",cursor=0,shownActions=new Set<Action>(),hits:Hit[]=[];
 let picker:"rol"|"modelo"|"esfuerzo"|undefined;
 const roleName=(name:string)=>Object.hasOwn(roleNames,name)?roleNames[name]!:sanitizeTerminalText(name);
 const routeAt=(profile:RuntimeProfile,name:string)=>Object.hasOwn(profile.routes,name)?profile.routes[name]:undefined;
 const configured=(profile:RuntimeProfile,name:string)=>label(routeAt(profile,name)?.model);
 const changedRole=(name:string)=>{
  const before=routeAt(options.profile,name),after=routeAt(draft,name);
  return before?.model!==after?.model||before?.thinking!==after?.thinking;
 };
 const roleChange=(name:string)=>{
  const before=routeAt(options.profile,name),after=routeAt(draft,name);
  if(before?.model!==after?.model)return configured(options.profile,name)+" → "+configured(draft,name)+
   (before?.thinking!==after?.thinking?" · "+(before?.thinking??"Auto")+" → "+(after?.thinking??"Auto"):"");
  return (before?.thinking??"Auto")+" → "+(after?.thinking??"Auto");
 };
 const role=()=>roles[roleIndex]!;
 const ownRoute=()=>routeAt(draft,role());
 const updateRoute=(route:NonNullable<ReturnType<typeof ownRoute>>)=>Object.defineProperty(draft.routes,role(),{value:route,enumerable:true,configurable:true,writable:true});
 const finish=(save:boolean)=>{
  if(closed)return;
  closed=true;
  options.complete(save&&dirty()&&options.current()?structuredClone(draft):undefined);
 };
 const rows=()=>{
  if(picker==="rol")return roles.map((name,index)=>({text:roleName(name)+" · "+configured(draft,name)+(changedRole(name)?" · Modificado":""),choose:()=>{roleIndex=index;}}));
  if(picker==="esfuerzo"){
   const model=ownRoute()?.model;
   const levels=model?byId.get(model)?.efforts??[]:[];
   return [undefined,...levels].map(level=>({text:level??"Predeterminado",choose:()=>{
    const old=ownRoute();if(!old)return;
    const {thinking:_,...route}=old;
    updateRoute(level===undefined?route:{...route,thinking:level});
   }}));
  }
  return allModels.filter(item=>item.value.toLowerCase().includes(query.toLowerCase())).map(item=>({
   text:item.value,choose:()=>{
    // Elegir el mismo modelo no borra el esfuerzo ya guardado.
    if(ownRoute()?.model!==item.value)updateRoute({model:item.value});
   },
  }));
 };
 const closePicker=()=>{picker=undefined;query="";cursor=0;};
 const pick=(choice:ReturnType<typeof rows>[number])=>{choice.choose();closePicker();options.render();};
 const activate=(action:Action)=>{
  if(closed)return;
  if(!options.current()){finish(false);return;}
  if(action==="guardar"){if(dirty())finish(true);return;}
  if(action==="cancelar"){finish(false);return;}
  if(action==="modo"){
   draft.mode=draft.mode==="full-delegation"?"organic":"full-delegation";
   if(draft.mode==="organic"&&options.profile.mode===undefined)delete draft.mode;
  }else{
   picker=action;query="";cursor=0;
   if(action==="rol")cursor=roleIndex;
   if(action==="esfuerzo"){
    const current=ownRoute()?.thinking;
    cursor=Math.max(0,rows().findIndex(row=>row.text===current));
   }
  }
  options.render();
 };
 const render=(columns:number)=>{
  hits=[];shownActions=new Set();
  const width=Math.max(1,Math.floor(columns));
  const height=Math.max(1,Math.floor(options.availableRows()));
  const paint=(text:string,tone:"accent"|"text"|"muted"|"warning"|"borderMuted"="text",strong=false,selected=false,span=width)=>{
   const fit=truncateForTerminal(text,span),padding=" ".repeat(Math.max(0,span-visibleWidth(fit)));
   return theme.bg(selected?"selectedBg":"customMessageBg",theme.fg(tone,strong?theme.bold(fit):fit)+padding);
  };
  if(!options.current())return [paint("Perfiles · contexto cambiado","warning")];
  const wide=width>=96&&height>=13,roomy=height>=12;
  const scope=options.scope==="Global"?"Global":"Proyecto",location=scope+" · "+sanitizeTerminalText(draft.name);
  const back=width>=38?"[Esc · Volver]":width>=24?"[Volver]":"";
  const backOffset=width-visibleWidth(back);
  const titleText=" Perfiles / Editar"+(wide?"  /  "+location:"");
  const title=paintNocturnoPageChrome(titleText,back,width,theme);
  if(back)hits.push({y:0,from:backOffset,to:width,select:()=>{
   if(picker){closePicker();options.render();}else finish(false);
  }});
  if(height<6||width<24)return [title,...(height>1?[paint(" Esc: cancelar · amplía terminal","muted")]:[])];
  if(picker){
   const choices=rows(),page=Math.max(1,height-4);
   cursor=Math.max(0,Math.min(cursor,choices.length-1));
   const start=Math.min(Math.max(0,cursor-Math.floor(page/2)),Math.max(0,choices.length-page));
   const pickerTitle=picker==="modelo"?"Modelo del catálogo":picker==="rol"?"Rol de agente":"Esfuerzo declarado";
   const body=choices.slice(start,start+page).map((choice,index)=>{
    const at=start+index,t=at===cursor;
    hits.push({y:index+3,from:0,to:width,select:()=>pick(choice)});
    return paint((t?"  › ":"    ")+choice.text,t?"accent":"text",false,t);
   });
   const result=[title,paint(" "+pickerTitle,"accent",true),
    paint(picker==="modelo"?" Buscar: "+(query||"escribe para filtrar"):" ↑↓ Seleccionar · Intro confirmar","muted"),
    ...(body.length?body:[paint(" Sin coincidencias","muted")])];
   while(result.length<height-1)result.push(paint(""));
   return [...result,paint(" Esc: volver a la ficha"+(choices.length?" · "+(cursor+1)+"/"+choices.length:""),"muted")];
  }
  const route=ownRoute();
  const fields:Record<Exclude<Action,"guardar"|"cancelar">,string>={
   rol:"Rol          "+roleName(role()),modelo:"Modelo       "+label(route?.model),
   esfuerzo:"Esfuerzo     "+(route?.thinking??"Predeterminado"),
   modo:"Delegación   "+(draft.mode==="full-delegation"?"Completa":"Orgánica"),
  };
  const effective=options.effective.get(role())??"No observada";
  const separator=paint(" "+"─".repeat(width-2),"borderMuted");
  const result=[title];
  if(roomy)result.push(separator);
  const left=wide?Math.floor(width*.49):width;
  const right=width-left-3;
  const caption=(leftText:string,rightText:string,strong=false)=>
   paint(leftText,strong?"accent":"muted",strong,false,left)+paint(" │ ","borderMuted",false,false,3)+paint(rightText,strong?"accent":"muted",strong,false,right);
  if(wide)result.push(caption("  PERFIL GUARDADO  ·  "+location," SESIÓN ACTUAL  ·  SOLO LECTURA",true));
  else{
   result.push(paint(" "+location,"accent",true));
   if(roomy)result.push(paint(" Perfil guardado","muted"));
   result.push(paint(" Ruta en sesión: "+effective,"muted"));
  }
  const modified=roles.filter(changedRole);
  const modeChanged=(options.profile.mode??"organic")!==(draft.mode??"organic");
  const footerRows=(roomy?3:2)+(dirty()&&height>=10?1:0);
  const maxFields=Math.min(4,Math.max(0,height-result.length-footerRows)),start=Math.min(Math.max(0,focus-maxFields+1),4-maxFields);
  const inspector=[" Perfil activo: "+(options.sessionProfile??"No observado"),
   " Ruta en sesión: "+effective,
   scope==="Global"?" Predeterminado: "+(options.defaultProfile??"Sin selección"):" Ámbito de edición: proyecto",
   ""];
  for(let i=start;i<start+maxFields;i++){
   const action=actions[i] as keyof typeof fields;
   shownActions.add(action);
   hits.push({y:result.length,from:0,to:left,select:()=>{focus=i;activate(action);}});
   const highlighted=focus===i;
   const field=paint((highlighted?"  › ":"    ")+fields[action],highlighted?"accent":"text",false,highlighted,left);
   result.push(wide?field+paint(" │ ","borderMuted",false,false,3)+paint(inspector[i]!,"muted",false,false,right):field);
  }
  if(wide&&result.length+2<height-footerRows){
   result.push(paint(""));
   result.push(caption("  RUTAS POR ROL"," ANTES → DESPUÉS",true));
   // Priorizar el rol enfocado y conservar el orden del catálogo de destinos.
   const first=Math.min(roleIndex,Math.max(0,roles.length-(height-footerRows-result.length)));
   for(let index=first;index<roles.length&&result.length<height-footerRows;index++){
    const name=roles[index]!,selected=index===roleIndex;
    hits.push({y:result.length,from:0,to:left,select:()=>{roleIndex=index;focus=1;options.render();}});
    result.push(caption("  "+(selected?"› ":"  ")+roleName(name)+" · "+configured(draft,name),
     changedRole(name)?" "+roleChange(name):"",selected));
   }
  }
  while(result.length<height-footerRows)result.push(paint(""));
  if(roomy)result.push(separator);
  if(dirty()&&height>=10){
   const changed=changedRole(role())?role():modified[0];
   const delta=changed?roleName(changed)+": "+roleChange(changed):
    "Delegación: "+(draft.mode==="full-delegation"?"Orgánica → Completa":"Completa → Orgánica");
   result.push(paint(" "+delta,"warning"));
  }
  const save="[Guardar]",cancel="[Cancelar]",saveText=(focus===4?"› ":"  ")+save,cancelText=(focus===5?"› ":"  ")+cancel;
  const offset=wide?width-visibleWidth(saveText+cancelText)-2:0;
  shownActions.add("guardar");shownActions.add("cancelar");
  const buttonY=result.length;
  if(dirty())hits.push({y:buttonY,from:offset+2,to:offset+2+save.length,select:()=>activate("guardar")});
  hits.push({y:buttonY,from:offset+saveText.length+2,to:offset+saveText.length+2+cancel.length,select:()=>activate("cancelar")});
  const help=offset?paint("  ↑↓ / Tab · navegar    Intro · editar", "muted",false,false,offset):"";
  result.push(help+paint(saveText,dirty()?"accent":"muted",dirty(),focus===4,visibleWidth(saveText))+
   paint(cancelText,"accent",false,focus===5,width-offset-visibleWidth(saveText)));
  const count=modified.length+Number(modeChanged);
  result.push(paint(dirty()?(width>=56?" Cambios sin guardar ("+count+") · Guardar no activa":" Cambios sin guardar · no activa"):
   width<52?" Guardar no activa el perfil":" Configuración guardada · no cambia la sesión","muted"));
  return result;
 };
 const move=(delta:number)=>{
  if(picker)cursor=Math.min(Math.max(0,rows().length-1),Math.max(0,cursor+delta));
  else focus=(focus+delta+actions.length)%actions.length;
  options.render();
 };
 const handleInput=(data:string)=>{
  if(closed)return;
  if(!options.current()){finish(false);return;}
  const matches=(action:Parameters<KeybindingsManager["matches"]>[1])=>options.keys.matches(data,action);
  if(data==="\u001b"||matches("tui.select.cancel")){
   if(picker){closePicker();options.render();}else finish(false);
   return;
  }
  if(matches("tui.select.down")||data==="\t"){move(1);return;}
  if(matches("tui.select.up")||data==="\u001b[Z"){move(-1);return;}
  if(matches("tui.select.confirm")){
   if(picker){const choice=rows()[cursor];if(choice)pick(choice);}
   else {const action=actions[focus]!;if(shownActions.has(action))activate(action);}
   return;
  }
  if(picker==="modelo"){
   if(matches("tui.editor.deleteCharBackward"))query=query.slice(0,-1);
   else if(/^[a-z0-9._:/@+-]+$/iu.test(data)&&query.length+data.length<=80)query+=data;
   else return;
   cursor=0;options.render();
  }
 };
 const handleMouse=(event:TuiMouseEvent):TuiMouseEventResult|undefined=>{
  if(!options.pointer||closed||!options.current())return;
  if(event.type==="wheel"&&picker&&Math.sign(event.wheelDelta??0)){move(Math.sign(event.wheelDelta!));return {handled:true};}
  if((event.type!=="press"&&event.type!=="click")||event.button!=="left")return;
  const hit=hits.find(item=>event.y===item.y&&event.x>=item.from&&event.x<item.to);
  if(!hit)return;
  if(event.type==="click")hit.select();
  return {handled:true,render:false};
 };
 return {render,handleInput,handleMouse,invalidate(){hits=[];shownActions.clear();}};
}
