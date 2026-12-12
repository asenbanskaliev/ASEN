import {sanitizeTerminalText,truncateForTerminal,truncateStartForTerminal,visibleWidth} from "../responsive-layout.js";
import type {AsenPanelSection} from "./ide-panel.js";

/** Marcas geométricas sin codificar disponibilidad ni aprobación.
 * El triángulo siempre expresa plegado; las acciones pertenecen al título. */
const markers:Readonly<Record<AsenPanelSection|"SESIÓN",string>>=Object.freeze({
 TODOS:"≡",JOBS:"⌁",AGENTS:"◇",CHANGES:"±",REVIEW:"◎",INTEGRATIONS:"∷","SESIÓN":"◈",
});
export const NOCTURNO_PANEL_ICON_MIN_COLUMNS=42;

export function layoutNocturnoPanelHeading(input:Readonly<{
 section:AsenPanelSection|"SESIÓN";summary:string;width:number;
 folded?:boolean;leading?:string;label?:string;
}>):Readonly<{title:string;icon:string;gap:string;summary:string}>{
 const width=Number.isSafeInteger(input.width)?Math.max(1,input.width):1;
 const prefix=input.section==="SESIÓN"?"":input.folded?"▸ ":"▾ ";
 const title=truncateForTerminal((input.leading??"")+prefix+(input.label??input.section),width);
 const left=visibleWidth(title),marker=markers[input.section];
 // Dejar sitio útil para los hechos. Nunca truncar primero el título ni
 // emitir un glifo de ancho dudoso en un terminal muy estrecho.
 const minSummary=Math.min(12,visibleWidth(input.summary));
 const icon=width>=NOCTURNO_PANEL_ICON_MIN_COLUMNS&&visibleWidth(marker)===1&&width-left>=minSummary+3
  ?" "+marker:"";
 const room=width-left-visibleWidth(icon);
 const summary=room>=2&&input.summary?truncateForTerminal(input.summary,room-1):"";
 return {title,icon,gap:summary?" ".repeat(room-visibleWidth(summary)):"",summary};
}

/** Ruta más distintiva que el nombre del proyecto del encabezado, sin
 * repetir los campos de modelo/contexto. La ruta completa vive en Sesión. */
export function renderNocturnoPanelPath(project:string,width:number):string{
 const segments=sanitizeTerminalText(project).split(/[\\/]+/u).filter(Boolean);
 const short=segments.slice(-2).join("/");
 const prefix="  Ruta ";
 const path=short?(segments.length>2?"…/":"")+short:"?";
 return width>visibleWidth(prefix)?prefix+truncateStartForTerminal(path,width-visibleWidth(prefix)):
  truncateForTerminal(prefix.trim(),width);
}

export function nocturnoSessionMarker(width:number,titleWidth:number):string{
 return width>=NOCTURNO_PANEL_ICON_MIN_COLUMNS&&titleWidth+2<=width?" "+markers["SESIÓN"]:"";
}
