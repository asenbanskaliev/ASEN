import {readFileSync} from "node:fs";
import {Theme,type ThemeBg,type ThemeToken} from "@earendil-works/pi-coding-agent";

export const ASEN_NOCTURNO="ASEN-Nocturno";
const backgrounds:ReadonlySet<string>=new Set([
 "selectedBg","searchMatchBg","userMessageBg","customMessageBg","toolPendingBg","toolSuccessBg","toolErrorBg"
]);
const isRecord=(value:unknown):value is Record<string,unknown>=>
 typeof value==="object"&&value!==null&&!Array.isArray(value);

const isImplicitPreference=(settings:unknown,argv:readonly string[])=>isRecord(settings)&&!("theme" in settings)&&
 !argv.some(arg=>arg==="--use-theme"||arg.startsWith("--use-theme="));

/** Misma paleta empaquetada que ofrece el selector de Pi. Sólo se lee un
 * recurso estático de ASEN, no se leen ni se escriben ajustes del usuario. */
export function createAsenNocturnoTheme(base:Pick<Theme,"getColorMode">,asset:unknown=
 JSON.parse(readFileSync(new URL("../../../themes/ASEN-Nocturno.json",import.meta.url),"utf8"))):Theme{
 if(!isRecord(asset)||asset.name!==ASEN_NOCTURNO||asset.appearance!=="dark"||
  !isRecord(asset.vars)||!isRecord(asset.colors))
  throw new Error("Tema ASEN Nocturno no válido");
 const fg:Partial<Record<Exclude<ThemeToken,ThemeBg>,string>>={},bg:Partial<Record<ThemeBg,string>>={};
 for(const [token,role] of Object.entries(asset.colors)){
  const value=typeof role==="string"&&Object.hasOwn(asset.vars,role)?asset.vars[role]:undefined;
  if(typeof value!=="string"||!/^#[\da-fA-F]{6}$/u.test(value))throw new Error("Color ASEN Nocturno no válido");
  if(backgrounds.has(token))bg[token as ThemeBg]=value;
  else fg[token as Exclude<ThemeToken,ThemeBg>]=value;
 }
 return new Theme(fg as Record<Exclude<ThemeToken,ThemeBg>,string>,bg as Record<ThemeBg,string>,
  base.getColorMode(),{name:ASEN_NOCTURNO,appearance:"dark"});
}

/** Aplicación sólo en memoria: el objeto Theme no escribe preferencias.
 * Se aplica al sistema implícito, nunca a una elección ni a un anfitrión
 * que no pueda confirmar qué preferencias ha cargado. */
export function applyAsenNocturnoDefault(settings:unknown,currentTheme:unknown,
 setTheme:(theme:Theme)=>{success:boolean},argv:readonly string[]=[]):boolean{
 try{
  if(!isImplicitPreference(settings,argv)||!isRecord(currentTheme)||
   currentTheme.name!=="system"||typeof currentTheme.getColorMode!=="function")return false;
  const theme=createAsenNocturnoTheme(currentTheme as unknown as Pick<Theme,"getColorMode">);
  return setTheme(theme).success===true;
 }catch{
  // La estética es opcional: un fallo no debe colgar ni ocultar Pi.
  return false;
 }
}


/** Pi 1.8 aplica el tema de sus ajustes *después* de los hooks del rebind.
 * Aprovechar la invalidación pública de la cabecera para reparar una sola
 * vez la vuelta real de Nocturno al Sistema implícito, nunca un tema elegido. */
export function prepareAsenNocturnoRebindRepair({
 reason,version,argv,isCurrent,readTheme,readSettings,setTheme,
}:{
 reason:unknown;version:string;argv:readonly string[];isCurrent:()=>boolean;
 readTheme:()=>unknown;readSettings:()=>unknown;setTheme:(theme:Theme)=>{success:boolean};
}):()=>void{
 const noop=()=>{};
 if(!/^1\.8\.\d+$/u.test(version)||!(reason==="new"||reason==="resume"||reason==="fork"||reason==="reload"))return noop;
 try{
  const theme=readTheme();
  if(!isImplicitPreference(readSettings(),argv)||!isRecord(theme)||theme.name!==ASEN_NOCTURNO)return noop;
 }catch{return noop;}
 let consumed=false;
 return ()=>{
  if(consumed)return;
  try{
   if(!isCurrent()){consumed=true;return;}
   const theme=readTheme();
   if(!isRecord(theme)||!isImplicitPreference(readSettings(),argv)){consumed=true;return;}
   if(theme.name===ASEN_NOCTURNO)return;
   consumed=true;
   if(theme.name!=="system")return;
   // No cambiar el tema dentro de la invalidación: setTheme invalida también.
   queueMicrotask(()=>{
    try{if(isCurrent())applyAsenNocturnoDefault(readSettings(),readTheme(),setTheme,argv);}
    catch{/* El estado de la sesión puede desaparecer antes de la microtarea. */}
   });
  }catch{consumed=true;}
 };
}
