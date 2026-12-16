import type {TuiMouseEvent} from "@earendil-works/pi-tui";
/** M1: a native Pi editor widget summarizing six read-only panels, not a screen sidebar. */
import {ASEN_PANEL_SECTIONS,renderAsenPanel,renderAsenWorkRow,type AsenPanelSnapshot} from "./ide-panel.js";
import {truncateForTerminal,visibleWidth} from "../responsive-layout.js";
export type M1Mode="rail"|"compact"|"minimum";
export interface M1Surface {readonly mode:M1Mode;readonly lines:readonly string[]}
export function renderM1Surface(snapshot:AsenPanelSnapshot,width:number):M1Surface{
 if(!Number.isSafeInteger(width)||width<12||width>1000)throw Error("Invalid M1 width");
 if(width<140){
  const line=renderAsenWorkRow(snapshot,width);
  return {mode:width<50?"minimum":"compact",lines:line?[line]:[]};
 }
 const headings=renderAsenPanel(snapshot,width-3).filter(line=>line.startsWith("▾ "));
 if(headings.length!==ASEN_PANEL_SECTIONS.length)throw Error("M1 section inventory incomplete");
 const lines=["✿ ASEN │ active Pi session · /asen-panel",
  ...headings.map(line=>"│ "+line)].map(line=>truncateForTerminal(line,width-1));
 if(lines.some(line=>visibleWidth(line)>width))throw Error("M1 width overflow");
 return {mode:"rail",lines};
}
/** T11: degradación compacta cuando Pi no admite el árbol lateral auténtico.
 * No presenta una lista aboveEditor como un falso lateral; no infiere trabajo. */
export function renderT11CompactFallback(snapshot:AsenPanelSnapshot,width:number):string{
 if(!Number.isSafeInteger(width)||width<1||width>1000)throw Error("Invalid T11 fallback width");
 const command="/asen-panel",separator=" · ";
 if(width<12)return truncateForTerminal(command,width);
 const summary=renderAsenWorkRow(snapshot,width);
 if(summary?.endsWith(command))return summary;
 // El comando de acceso es funcional: jamás acortarlo para preservar contadores.
 if(width<visibleWidth(command)+visibleWidth(separator)+3)return command;
 const base=(summary??"▸ Panel ASEN").replace(/\s*·\s*\/asen-panel.*$/u,"");
 const head=truncateForTerminal(base,width-visibleWidth(command)-visibleWidth(separator)).trimEnd();
 return head+separator+command;
}
/** Control estrecho sin captura de foco ni activación al pulsar/arrastrar. */
export function createPanelEntry(
 snapshot:AsenPanelSnapshot,visible:()=>boolean,open:()=>void,
 style:(text:string)=>string=text=>text
){
 const label="[Panel]",separator=" · ";
 let shown=false;
 return {
  render(width:number){
   shown=visible()&&width>=visibleWidth(label);
   if(!shown)return [];
   const summary=renderT11CompactFallback(snapshot,width)
    .replace(/\s*·\s*\/asen-panel\s*$/u,"");
   const room=width-visibleWidth(label)-visibleWidth(separator);
   const detail=room>0&&summary!=="/asen-panel"?truncateForTerminal(summary,room).trimEnd():"";
   return [style(label)+(detail?separator+detail:"")];
  },
  handleMouse(event:TuiMouseEvent){
   if(!shown||!visible()||event.type!=="click"||event.button!=="left"||
    event.y!==0||event.x<0||event.x>=visibleWidth(label))return;
   open();
   return {handled:true};
  },
  invalidate(){shown=false;},
  dispose(){shown=false;}
 };
}
export function createM1SurfaceCache(){
 let last="";
 return {
  next(snapshot:AsenPanelSnapshot,width:number,identity:string):M1Surface|undefined{
   const surface=renderM1Surface(snapshot,width),key=JSON.stringify([identity,width,surface]);
   if(key===last)return;
   last=key;return surface;
  },
  reset(){last="";}
 };
}
