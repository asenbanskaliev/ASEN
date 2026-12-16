/** T11: cabecera y superficie, solo preferencias visuales del usuario. */
import {existsSync,lstatSync,readFileSync} from "node:fs";
import {changeT11VisualFile} from "./t11-visual-file.js";
import {join} from "node:path";

export type T11HeaderPlacement="top"|"below-input"|"split";
export type T11Surface="transparent"|"tinted";
export type T11FooterPlacement="native"|"panel";
export type T11Chrome=Readonly<{header:T11HeaderPlacement;surface:T11Surface;footer?:T11FooterPlacement}>;
export type T11ChromeState=T11Chrome&Readonly<{source:"default"|"saved"|"invalid"}>;
const DEFAULT:T11Chrome=Object.freeze({header:"top",surface:"transparent"});
const file=(home:string)=>join(home,".asen","t11-chrome.json");

export function validT11Header(value:unknown):value is T11HeaderPlacement{
 return value==="top"||value==="below-input"||value==="split";
}
export function validT11Surface(value:unknown):value is T11Surface{
 return value==="transparent"||value==="tinted";
}
export function validT11Footer(value:unknown):value is T11FooterPlacement{
 return value==="native"||value==="panel";
}
export function parseT11Chrome(raw:unknown):T11Chrome|undefined{
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return;
 const obj=raw as Record<string,unknown>;
 const keys=Object.keys(obj).sort().join(",");
 if(keys!=="header,schema,surface"&&keys!=="footer,header,schema,surface"||obj.schema!==1)return;
 if(!validT11Header(obj.header)||!validT11Surface(obj.surface)||
  (Object.hasOwn(obj,"footer")&&!validT11Footer(obj.footer)))return;
 return {header:obj.header,surface:obj.surface,...(validT11Footer(obj.footer)?{footer:obj.footer}:{})};
}
export function readT11Chrome(home:string):T11ChromeState{
 const dir=join(home,".asen"),target=file(home);
 try{
  if(!existsSync(dir))return {...DEFAULT,source:"default"};
  const folder=lstatSync(dir);
  if(folder.isSymbolicLink()||!folder.isDirectory())return {...DEFAULT,source:"invalid"};
  if(!existsSync(target))return {...DEFAULT,source:"default"};
  const stat=lstatSync(target);
  if(stat.isSymbolicLink()||!stat.isFile()||stat.size>1024)return {...DEFAULT,source:"invalid"};
  const result=parseT11Chrome(JSON.parse(readFileSync(target,"utf8")) as unknown);
  return result?{...result,source:"saved"}:{...DEFAULT,source:"invalid"};
 }catch{return {...DEFAULT,source:"invalid"};}
}
type T11ChromeChange=
 |Readonly<{field:"header";value:T11HeaderPlacement}>
 |Readonly<{field:"surface";value:T11Surface}>
 |Readonly<{field:"footer";value:T11FooterPlacement|"auto"}>;

export async function updateT11Chrome(home:string,change:T11ChromeChange,options?:Parameters<typeof changeT11VisualFile>[3]):Promise<T11Chrome>{
 if(!(change.field==="header"&&validT11Header(change.value)||change.field==="surface"&&validT11Surface(change.value)||
  change.field==="footer"&&(change.value==="auto"||validT11Footer(change.value))))throw Error("Preferencias visuales T11 no válidas");
 return changeT11VisualFile<T11Chrome>(file(home),()=>readT11Chrome(home),stored=>{
  const footer=change.field==="footer"?(change.value==="auto"?undefined:change.value):stored.footer;
  return {header:change.field==="header"?change.value:stored.header,
   surface:change.field==="surface"?change.value:stored.surface,...(footer?{footer}:{})};
 },options);
}
