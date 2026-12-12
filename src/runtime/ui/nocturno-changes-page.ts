import type {Theme} from "@earendil-works/pi-coding-agent";
import {sliceByColumn,visibleWidth,type KeybindingsManager,type TuiMouseEvent,type TuiMouseEventResult} from "@earendil-works/pi-tui";
import {truncateForTerminal} from "../responsive-layout.js";
import {parseNumberedDiff,printNumberedDiffRow} from "./nocturno-numbered-diff.js";
import {paintNocturnoPageChrome,renderNocturnoFullPage} from "./nocturno-full-page.js";

type Options={
 theme:Pick<Theme,"fg"|"bg"|"bold">;keys:Pick<KeybindingsManager,"matches">;
 rows:()=>number;current:()=>boolean;read:(index:number)=>readonly string[];
 redraw:()=>void;close:()=>void;total:number;
 roots?:readonly Readonly<{id:number;label:string}>[];
};
const size=(n:number)=>Number.isFinite(n)?Math.max(1,Math.floor(n)):1;
const clamp=(n:number,max:number)=>Math.max(0,Math.min(n,max));

// La marca ordinal nunca se reconstruye desde la ruta visible. Protege
// contra filas idénticas si dos worktrees comparten nombres o el ancho recorta.
function fileLabel(label:string,root:Readonly<{id:number;label:string}>|undefined,columns:number):string{
 if(!root)return truncateForTerminal(label,columns);
 const prefix="#"+root.id+" ";
 const available=columns-visibleWidth(prefix);
 if(available<2)return truncateForTerminal(prefix,columns);
 const aliasSpace=Math.min(15,Math.max(0,available-8));
 const suffix=aliasSpace>3?" ["+truncateForTerminal(root.label,aliasSpace-3)+"]":"";
 const budget=available-visibleWidth(suffix);
 if(visibleWidth(label)<=budget)return prefix+label+suffix;
 const status=/^\S+ /u.exec(label)?.[0]??"";
 const head=visibleWidth(status)+3<budget?status:"";
 const tail=budget-visibleWidth(head)-1;
 return prefix+head+"…"+sliceByColumn(label,Math.max(0,visibleWidth(label)-tail),tail,true)+suffix;
}

/** Vista sin autoridad. Sólo un Intro/clic real solicita la vista previa del
 * índice ya observado; no interpreta rutas, lee en segundo plano ni muta Git. */
export function createNocturnoChangesPage(labels:readonly string[],opt:Options){
 let selected=0,first=0,scroll=0,body=0,split=0,width=0,closed=false,detail=false;
 let preview:readonly string[]|undefined,numbered:ReturnType<typeof parseNumberedDiff>|undefined;
 let showNumbers=false,anchor:number|undefined;
 const maxScroll=()=>Math.max(0,(preview?.length??0)-body,anchor??0);
 let hits:{x:number;end:number;y:number;run:()=>void}[]=[];
 const close=()=>{if(!closed){closed=true;hits=[];opt.close();}};
 const redraw=()=>{hits=[];opt.redraw();};
 const open=(index=selected)=>{
  if(closed)return;
  if(!opt.current()){close();return;}
  if(labels[index]===undefined)return;
  selected=index;scroll=0;anchor=undefined;detail=true;
  try{preview=opt.read(index);}
  catch{preview=["Vista previa no disponible o ámbito cambiado."];}
  numbered=parseNumberedDiff(preview);
  redraw();
 };
 const back=()=>{if(!split&&detail){detail=false;redraw();}else close();};
 const move=(d:number,previewPane=detail)=>{
  if(previewPane){
   const naturalLimit=Math.max(0,(preview?.length??0)-body);
   scroll=clamp(scroll+d,Math.max(naturalLimit,scroll));
   anchor=scroll>naturalLimit?scroll:undefined;
  }
  else{
   const next=clamp(selected+d,labels.length-1);
   if(next!==selected){selected=next;preview=undefined;numbered=undefined;scroll=0;anchor=undefined;detail=false;}
  }
  redraw();
 };
 const render=(columns:number)=>{
  hits=[];width=size(columns);
  const height=size(opt.rows()),wide=width>=110;
  split=wide?Math.min(42,Math.floor(width*.3)):0;
  body=Math.max(0,height-3);
  const cell=(text:string,columns:number,tone:"text"|"accent"|"muted"|"toolDiffAdded"|"toolDiffRemoved"="text",active=false)=>{
   const fit=truncateForTerminal(text,columns);
   return opt.theme.bg(active?"selectedBg":"customMessageBg",opt.theme.fg(tone,fit)+" ".repeat(columns-visibleWidth(fit)));
  };
  if(closed||!opt.current())return renderNocturnoFullPage([cell(" Cambios · contexto cambiado",width,"muted")],width,height,opt.theme);
  const backLabel=width>=20?"[Esc · Volver]":width>=6?"[Esc]":"";
  const right=width-visibleWidth(backLabel);

  if(backLabel)hits.push({x:right,end:width,y:0,run:back});
  const header=paintNocturnoPageChrome(" Cambios · solo lectura",backLabel,width,opt.theme);
  if(height<4||width<12)return renderNocturnoFullPage([header],width,height,opt.theme);
  if(selected<first)first=selected;
  else if(selected>=first+body)first=selected-body+1;
  first=clamp(first,Math.max(0,labels.length-body));
  scroll=clamp(scroll,maxScroll());
  const subtitle=opt.total>labels.length?` Archivos ${labels.length}/${opt.total} · índice parcial`:` Archivos ${labels.length}`;
  const name=labels[selected]??"";
  const content=[header,cell(wide?subtitle:detail?" "+fileLabel(name,opt.roots?.[selected],width-1):subtitle,width,"muted")];
  const drawIndex=(i:number,columns:number)=>{
   const index=first+i,label=labels[index];
   if(label===undefined)return cell(i===0&&!labels.length?" Sin cambios observados":"",columns,"muted");
   hits.push({x:0,end:columns,y:i+2,run:()=>open(index)});
   const active=index===selected;
   return cell((active?" › ":"   ")+fileLabel(label,opt.roots?.[index],columns-3),columns,active?"accent":"text",active);
  };
  const drawDiff=(i:number,columns:number)=>{
   const line=preview?.[scroll+i]??(i===0&&!preview?(labels.length?" Elige un archivo con Intro o clic.":" Sin diff"): "");
   const parsed=numbered?.rows[scroll+i],mark=parsed?.mark;
   const tone=mark==="+"||line.startsWith("+")&&!line.startsWith("+++")?"toolDiffAdded":
    mark==="-"||line.startsWith("-")&&!line.startsWith("---")?"toolDiffRemoved":
    line.startsWith("@@")?"accent":"text";
   return cell(showNumbers&&parsed&&numbered?printNumberedDiffRow(parsed,numbered.digits,columns):line,columns,tone);
  };
  for(let i=0;i<body;i++){
   if(wide)content.push(drawIndex(i,split)+cell("│",1,"muted")+drawDiff(i,width-split-1));
   else content.push(detail?drawDiff(i,width):drawIndex(i,width));
  }
  const position=preview&&preview.length>body?` · ${scroll+1}–${Math.min(preview.length,scroll+body)}/${preview.length}`:"";
  const shortcuts=detail&&numbered?.hunks.length?" [] Bloques · l Líneas"+(showNumbers?" ✓":"")+" ·":"";
  const narrowHelp=width>=63?" ↑↓ Desplazar · Esc volver al índice":
   " Esc Índice · ↑↓ Diff"+(shortcuts?" · [] Bloques · l #":"");
  content.push(cell(wide?shortcuts+" ↑↓ "+(detail?"Desplazar diff":"Elegir archivo")+" · Intro ver · Tab cambiar foco"+position:
   detail?(width>=63?shortcuts:"")+narrowHelp+position:" ↑↓ Elegir · Intro ver · Esc salir",width,"muted"));
  return renderNocturnoFullPage(content,width,height,opt.theme);
 };
 const handleInput=(input:string)=>{
  if(closed)return;
  if(!opt.current()){close();return;}
  const matches=(key:Parameters<KeybindingsManager["matches"]>[1])=>opt.keys.matches(input,key);
  if(input==="\x1b"||matches("tui.select.cancel")){back();return;}
  if(split&&(input==="\t"||input==="\x1b[Z")){detail=!!preview&&!detail;redraw();return;}
  if(detail&&numbered?.hunks.length){
   if(input==="l"){showNumbers=!showNumbers;redraw();return;}
   if(input==="["||input==="]"){
    const hunks=numbered.hunks;
    let next:number|undefined;
    if(input==="]")next=hunks.find(i=>i>scroll);
    else for(let j=hunks.length-1;j>=0;j--){
     const i=hunks[j]!;
     if(i<scroll){next=i;break;}
    }
    if(next!==undefined){anchor=next;scroll=next;redraw();}
    return;
   }
  }
  if(matches("tui.select.up")||input==="\x1b[A"){move(-1);return;}
  if(matches("tui.select.down")||input==="\x1b[B"){move(1);return;}
  if(input==="\x1b[5~"||input==="\x1b[6~"){move(input==="\x1b[5~"?-body:body);return;}
  if(matches("tui.select.confirm")&&(!detail||split&&!preview))open();
 };
 const handleMouse=(event:TuiMouseEvent):TuiMouseEventResult|undefined=>{
  if(closed)return;
  if(!opt.current()){close();return {handled:true};}
  if(event.x<0||event.x>=width||event.y<0||event.y>=size(opt.rows()))return;
  if(event.type==="wheel"&&Number.isFinite(event.wheelDelta)&&event.wheelDelta){
   move(Math.sign(event.wheelDelta),split?event.x>split:detail);return {handled:true};
  }
  if(event.button!=="left"||(event.type!=="click"&&event.type!=="press"))return;
  const hit=hits.find(item=>item.y===event.y&&event.x>=item.x&&event.x<item.end);
  if(!hit)return;
  if(event.type==="click")hit.run();
  return {handled:true,render:false};
 };
 return {render,handleInput,handleMouse,invalidate(){hits=[];}};
}
