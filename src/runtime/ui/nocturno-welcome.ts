import {truncateForTerminal,visibleWidth} from "../responsive-layout.js";

export const NOCTURNO_WELCOME_WIDGET="asen:nocturno-welcome";

// Letras propias de seis medias filas, con una inclinación suave. Un terminal
// estrecho conserva ambos nombres sin dibujar ni recortar el logotipo.
const wordmarkPixels=[
 [".###.","#...#","#...#","#####","#...#","#...#"],
 [".####","#....","#....",".###.","....#","####."],
 ["#####","#....","#....","####.","#....","#####"],
 ["#...#","##..#","#.#.#","#..##","#...#","#...#"],
] as const;
const pixel=" ▄▀█";
const bitmap=Array.from({length:6},(_,row)=>((row<3?" ":"")+wordmarkPixels.map(letter=>letter[row]).join("  ")).padEnd(27));
const wordmark=Array.from({length:3},(_,row)=>Array.from({length:27},(_,col)=>
 pixel[2*Number(bitmap[row*2]?.[col]==="#")+Number(bitmap[row*2+1]?.[col]==="#")]
).join("").trimEnd());
const startupMark="PI Shell";
const compactMark="ASEN · PI Shell";
export function renderNocturnoMark(columns:number,maxRows:number):readonly string[]{
 if(!Number.isSafeInteger(columns)||columns<24||columns>1000||
    !Number.isSafeInteger(maxRows)||maxRows<1)return [];
 return columns>=52&&maxRows>=3
  ?wordmark.map((line,index)=>index===1?line.padEnd(29)+startupMark:line)
  :[compactMark];
}

export interface NocturnoWelcomeSession{
 readonly mode?:unknown;
 readonly hasUI?:unknown;
 readonly isChild?:unknown;
 readonly sessionId?:unknown;
 readonly reason?:unknown;
 /** El anfitrión debe demostrar que abrió una sesión nueva, no que la cargó. */
 readonly freshStartup?:boolean;
 readonly readEntries?:(()=>unknown)|undefined;
}

/** Una sesión vacía restaurada no equivale a una nueva. Sin prueba, no mostramos nada. */
export function canShowNocturnoWelcome(session:NocturnoWelcomeSession):boolean{
 if(session.mode!=="tui"||session.hasUI!==true||session.isChild!==false||
  typeof session.sessionId!=="string"||!session.sessionId.trim()||
  (session.reason!=="new"&&(session.reason!=="startup"||session.freshStartup!==true)))return false;
 try{
  const entries=session.readEntries?.();
  if(!Array.isArray(entries))return false;
  // Pi conserva la selección inicial antes de emitir session_start.
  // Cualquier otro registro impide afirmar que la conversación está vacía.
  for(const entry of entries){
   if(!entry||typeof entry!=="object"||Array.isArray(entry)||
    (entry.type!=="model_change"&&entry.type!=="thinking_level_change"))return false;
  }
  return true;
 }catch{return false;}
}

export interface NocturnoWelcomeLayout{
 readonly columns:number;
 /** Filas disponibles para el widget, no la altura total de Pi. */
 readonly maxRows?:number;
 /** Nombres exactos, sin barra inicial, observados en el inventario del anfitrión. */
 readonly availableCommands?:readonly string[];
 /** La marca cae al formato compacto antes de ocupar el espacio de los accesos. */
 readonly paintMark?:(line:string)=>string;
}

const suggestions=Object.freeze([
 "Explora el proyecto sin cambiar archivos.",
 "Propón un plan antes de editar.",
 "Resume los cambios pendientes.",
]);
const shortcuts=Object.freeze(["asen-panel","asen-profiles","asen-commands"]);

/** Filas de presentación exclusivamente: no inicia agentes ni modifica la conversación. */
export function renderNocturnoWelcome(session:NocturnoWelcomeSession,layout:NocturnoWelcomeLayout):string[]{
 const {columns,maxRows=6}=layout;
 if(!Number.isSafeInteger(columns)||columns<24||columns>1000||
  !Number.isSafeInteger(maxRows)||maxRows<2||!canShowNocturnoWelcome(session))return [];
 const limit=Math.min(maxRows,6);
 // En el arranque ambiguo no entra aquí. Si es nuevo y está comprobado,
 // mostrar la firma sin simular una bienvenida de /new.
 const paint=layout.paintMark??((line:string)=>line);
 const firstMessage=layout.availableCommands?.includes("asen-help")?"Primer mensaje · /asen-help inicio":undefined;
 if(session.reason==="startup"){
  const showGuide=!!firstMessage&&visibleWidth(firstMessage)<=columns&&limit>=3;
  const mark=renderNocturnoMark(columns,showGuide?limit-1:limit).map(paint);
  return showGuide?[...mark,firstMessage]:mark;
 }
 const rows: string[]=[];
 const commands=shortcuts.filter(name=>layout.availableCommands?.includes(name)).map(name=>"/"+name);
 const commandRows:string[]=[];
 for(const command of commands){
  const previous=commandRows.at(-1),combined=previous?previous+" · "+command:command;
  if(previous&&visibleWidth(combined)<=columns)commandRows[commandRows.length-1]=combined;
  else if(visibleWidth(command)<=columns)commandRows.push(command);
 }
 // Conservar los accesos antes que ejemplos repetibles; ninguna fila desplaza el editor.
 const accessRows=[...(firstMessage&&visibleWidth(firstMessage)<=columns?[firstMessage]:[]),...commandRows].slice(0,limit-1);
 const available=limit-1-accessRows.length;
 if(columns>=48&&available>=2){
  rows.push(...renderNocturnoMark(columns,Math.min(3,available-1)).map(paint));
 }
 rows.push("¿Qué quieres hacer?");
 const suggestionLimit=limit-accessRows.length;
 if(columns>=48&&suggestionLimit-rows.length>=2)rows.push("Escribe tu petición o prueba un ejemplo:");
 for(const prompt of suggestions){
  if(rows.length>=suggestionLimit)break;
  rows.push(truncateForTerminal("› "+prompt,columns));
 }
 rows.push(...accessRows);
 return rows;
}
