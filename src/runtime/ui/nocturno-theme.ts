import {readFileSync} from "node:fs";
import {Theme,type ThemeBg,type ThemeToken} from "@earendil-works/pi-coding-agent";

export const ASEN_NOCTURNO="ASEN-Nocturno";
const backgrounds:ReadonlySet<string>=new Set([
 "selectedBg","searchMatchBg","userMessageBg","customMessageBg","toolPendingBg","toolSuccessBg","toolErrorBg"
]);
const isRecord=(value:unknown):value is Record<string,unknown>=>
 typeof value==="object"&&value!==null&&!Array.isArray(value);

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
  if(argv.some(arg=>arg==="--use-theme"||arg.startsWith("--use-theme=")))return false;
  if(!isRecord(settings)||"theme" in settings||!isRecord(currentTheme)||
   currentTheme.name!=="system"||typeof currentTheme.getColorMode!=="function")return false;
  const theme=createAsenNocturnoTheme(currentTheme as unknown as Pick<Theme,"getColorMode">);
  return setTheme(theme).success===true;
 }catch{
  // La estética es opcional: un fallo no debe colgar ni ocultar Pi.
  return false;
 }
}

