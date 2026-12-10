/** T11: preferencias de distribución y densidad; nunca permisos ni modelos. */
import {existsSync,lstatSync,readFileSync} from "node:fs";
import {changeT11VisualFile} from "./t11-visual-file.js";
import {join} from "node:path";
export type T11Position="auto"|"right"|"bottom"|"hidden";
export type T11Density="comfortable"|"compact"|"minimal";
export type T11Layout=Readonly<{position:T11Position;density:T11Density}>;
export type T11LayoutState=T11Layout&Readonly<{source:"default"|"saved"|"invalid"}>;
const DEFAULT:T11Layout={position:"auto",density:"comfortable"};
const location=(home:string)=>join(home,".asen","t11-layout.json");
export function validT11Position(value:unknown):value is T11Position{
 return value==="auto"||value==="right"||value==="bottom"||value==="hidden";
}
export function validT11Density(value:unknown):value is T11Density{
 return value==="comfortable"||value==="compact"||value==="minimal";
}
export function parseT11Layout(value:unknown):T11Layout|undefined{
 if(value===null||typeof value!=="object"||Array.isArray(value))return;
 const row=value as Record<string,unknown>;
 if(Object.keys(row).sort().join(",")!=="density,position,schema"||row.schema!==1)return;
 return validT11Position(row.position)&&validT11Density(row.density)?
  {position:row.position,density:row.density}:undefined;
}
/** Ante datos corruptos o enlaces vuelve a valores seguros y avisa de la anomalía. */
export function readT11Layout(home:string):T11LayoutState{
 const dir=join(home,".asen"),file=location(home);
 try{
  if(!existsSync(dir))return {...DEFAULT,source:"default"};
  const folder=lstatSync(dir);
  if(folder.isSymbolicLink()||!folder.isDirectory())return {...DEFAULT,source:"invalid"};
  if(!existsSync(file))return {...DEFAULT,source:"default"};
  const info=lstatSync(file);
  if(info.isSymbolicLink()||!info.isFile()||info.size>1024)return {...DEFAULT,source:"invalid"};
  const prefs=parseT11Layout(JSON.parse(readFileSync(file,"utf8")) as unknown);
  return prefs?{...prefs,source:"saved"}:{...DEFAULT,source:"invalid"};
 }catch{return {...DEFAULT,source:"invalid"};}
}
type T11LayoutChange=Readonly<{field:"position";value:T11Position}>|Readonly<{field:"density";value:T11Density}>;
/** Actualiza sólo la propiedad solicitada, conservando la otra bajo el mismo candado. */
export async function updateT11Layout(home:string,change:T11LayoutChange,options?:Parameters<typeof changeT11VisualFile>[3]):Promise<T11Layout>{
 if(!(change.field==="position"&&validT11Position(change.value)||change.field==="density"&&validT11Density(change.value)))
  throw Error("Preferencia visual T11 no válida");
 return changeT11VisualFile<T11Layout>(location(home),()=>readT11Layout(home),stored=>({
  position:change.field==="position"?change.value:stored.position,
  density:change.field==="density"?change.value:stored.density,
 }),options);
}
