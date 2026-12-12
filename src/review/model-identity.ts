import {isProxy} from "node:util/types";
export type PiModelIdentity=Readonly<{id:string;provider:string}>;
export const reviewProvider=/^[a-z0-9][a-z0-9._-]{0,63}$/u;
export const reviewModelId=/^[A-Za-z0-9][A-Za-z0-9_./:@-]{0,190}$/u;
/** Equivalencia conservadora respaldada por los recibos NVIDIA del ensayo E3.
 * No se equiparan familias, versiones, proveedores ni alias desconocidos. */
export function reviewModelIdentityKey(model:PiModelIdentity):string{
 let id=model.id;
 if(model.provider==="nvidia"){
  while(id.startsWith("nvidia/")&&id.length>7)id=id.slice(7);
 }
 return JSON.stringify([model.provider,id]);
}
/** Fabricante que respalda un proveedor declarado. Dos identificadores de
 * proveedor del mismo fabricante (por ejemplo `openai` y `openai-codex`) no
 * acreditan independencia entre fabricantes. Un proveedor desconocido es su
 * propio fabricante: no se adivina parentesco. */
export function reviewModelVendor(model:PiModelIdentity):string{
 const provider=model.provider.toLowerCase();
 if(provider.startsWith("openai"))return "openai";
 if(provider.startsWith("qwen"))return "alibaba";
 if(provider.startsWith("google")||provider.startsWith("gemini"))return "google";
 if(provider.startsWith("anthropic"))return "anthropic";
 if(provider.startsWith("nvidia"))return "nvidia";
 return provider;
}
/** Seleccionar la ruta configurada con equivalencia conservadora; un catálogo ambiguo se bloquea. */
export function exactReviewModel<T extends PiModelIdentity>(models:readonly T[],route:string|undefined):T|undefined{
 const requested=splitPiModelIdentity(route);if(!requested)return;
 const matching=models.filter(model=>reviewModelIdentityKey(model)===reviewModelIdentityKey(requested));
 return matching.length===1?matching[0]:undefined;
}
export function reviewIdentityEvidence(identity:PiReviewIdentity|undefined):"provider-response-match"|"requested-descriptor-only"|"unknown"{
 return identity?.status==="declared-match"?(identity.responseModel===undefined?"requested-descriptor-only":"provider-response-match"):"unknown";
}
export type PiReviewIdentity=Readonly<{
 requested:string;selected:string;declaredModel?:string;responseModel?:string;
 status:"declared-match"|"unknown";
}>;
/** Identificadores de despliegue observados en la respuesta NVIDIA de E3.
 * Sólo se elimina un UUID v4 cuando precede al nombre NVIDIA completo.
 * La ruta solicitada y el descriptor del catálogo no admiten esta variante. */
export function reviewResponseIdentityMatches(selected:PiModelIdentity,id:string):boolean{
 let raw=id;
 if(selected.provider==="nvidia"){
  const deployment=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/(nvidia\/[A-Za-z0-9._-]+)$/u.exec(id);
  if(deployment)raw=deployment[1]!;
  else if(id.startsWith("private/"))raw=id.slice(8);
 }
 return reviewModelIdentityKey({provider:selected.provider,id:raw})===reviewModelIdentityKey(selected);
}
export function inspectReviewIdentity(requested:PiModelIdentity,selected:PiModelIdentity,message:unknown):PiReviewIdentity{
 if(typeof message!=="object"||message===null||isProxy(message))throw Error("Independent review message is invalid");
 const read=(key:string):string|undefined=>{
  const d=Object.getOwnPropertyDescriptor(message,key);
  if(!d)return undefined;
  if(!("value" in d))throw Error("Independent reviewer identity is invalid");
  if(d.value===undefined)return undefined;
  if(typeof d.value!=="string"||!reviewModelId.test(d.value)||d.value.split("/").some((part:string)=>!part||part==="."||part===".."))
   throw Error("Independent reviewer identity is invalid");
  return d.value;
 };
 const provider=read("provider"),model=read("model"),responseModel=read("responseModel");
 const expected=reviewModelIdentityKey(selected);
 if(reviewModelIdentityKey(requested)!==expected)throw Error("Independent reviewer selected model differs from requested model");
 const matches=(id:string,isResponse:boolean)=>isResponse
  ?reviewResponseIdentityMatches(selected,id)
  :reviewModelIdentityKey({provider:selected.provider,id})===expected;
 if(provider!==undefined&&provider!==selected.provider||model!==undefined&&!matches(model,false)||
  responseModel!==undefined&&!matches(responseModel,true))throw Error("Independent reviewer model identity mismatch");
 return Object.freeze({requested:requested.provider+"/"+requested.id,selected:selected.provider+"/"+selected.id,
  ...(model!==undefined?{declaredModel:model}:{}),...(responseModel!==undefined?{responseModel}:{}),
  status:provider!==undefined&&model!==undefined?"declared-match":"unknown"});
}


/** Identidad de una ruta aprobada, sin equiparar proveedores ni inventar alias. */
export function splitPiModelIdentity(route:string|undefined):PiModelIdentity|undefined{
 if(typeof route!=="string")return;
 const slash=route.indexOf("/"),provider=route.slice(0,slash),id=route.slice(slash+1);
 if(slash<=0||!reviewProvider.test(provider)||!reviewModelId.test(id)||
  id.split("/").some(part=>!part||part==="."||part===".."))return;
 return Object.freeze({provider,id});
}
export type PiChildIdentityObservation=Readonly<{
 requested:string;selected?:string;status:"declared-match"|"unknown"|"incompatible";
 declaredModel?:string;responseModel?:string;
}>;
const childEvidence=new WeakMap<object,readonly PiChildIdentityObservation[]>();
export function bindPiChildIdentityEvidence(result:object,observations:readonly PiChildIdentityObservation[]):void{
 childEvidence.set(result,Object.freeze(observations.map(item=>Object.freeze({...item}))));
}
export function readPiChildIdentityEvidence(result:object):readonly PiChildIdentityObservation[]{
 return childEvidence.get(result)??Object.freeze([]);
}

