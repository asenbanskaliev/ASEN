import {createHash} from "node:crypto";
import type {MemoryActiveRelation} from "./read-index.js";
import {curatedRevision,parseCuratedNote} from "./curated-note.js";
import {MemoryLibrary} from "./library.js";
import {likelyMemoryCredential} from "./privacy.js";
import {redactSecrets,stripPrivateTags} from "../security/redact.js";

export const MEMORY_PAGE_BYTES=2048;
export const MEMORY_ID_PATTERN=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/u;
export const MEMORY_CURSOR_PATTERN=/^[1-9][0-9]{0,14}\.[a-f0-9]{64}$/u;

export type LocalMemoryPage=Readonly<{
 id:string; title:string; kind:string; content:string; historicalVersion?:number; supersededAt?:string; curatedVersion?:string; nextCursor?:string; relations?:readonly MemoryActiveRelation[];
}>;

export function readLocalMemoryPage(library:MemoryLibrary,id:string,cursor?:string,version?:number):LocalMemoryPage|undefined{
 if(!MEMORY_ID_PATTERN.test(id))throw new Error("Identificador de recuerdo no válido.");
 if(cursor!==undefined&&!MEMORY_CURSOR_PATTERN.test(cursor))throw new Error("cursor de memoria no válido.");
 const current=version===undefined?library.get(id):undefined;
 const historical=version!==undefined?library.version(id,version):undefined;
 // La versión histórica se obtiene por JOIN de una nota activa del proyecto.
 // Una nota vigente sin metadato de alcance tampoco amplía la exposición.
 if(!historical&&(!current||current.scope!=="project"))return undefined;
 const observed=historical??current!;
 const title=observed.title??current?.topicKey??"Recuerdo";
 const raw=title+"\n"+observed.content;
 if(likelyMemoryCredential(raw)||redactSecrets(stripPrivateTags(raw))!==raw||/<\/?private>/iu.test(raw))return undefined;
 // Mantiene saltos de línea, sin permitir secuencias de terminal o bidi.
 const normalize=(text:string)=>text.replace(/\r\n/gu,"\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu," ");
 const cleanTitle=Array.from(normalize(title).replace(/\s+/gu," ").trim()).slice(0,160).join("")||"Recuerdo";
 const bytes=Buffer.from(normalize(observed.content),"utf8");
 const revision=createHash("sha256").update(JSON.stringify([library.projectId,id,version??null,observed.kind,cleanTitle])).update(bytes).digest("hex");
 const offset=cursor===undefined?0:Number(cursor.split(".")[0]);
 if(cursor!==undefined&&(cursor!==`${offset}.${revision}`||offset>=bytes.length||(bytes[offset]!&0xc0)===0x80))
  throw new Error("cursor de memoria caducado o no válido. Abre de nuevo el recuerdo.");
 let end=Math.min(offset+MEMORY_PAGE_BYTES,bytes.length);
 while(end>offset&&end<bytes.length&&(bytes[end]!&0xc0)===0x80)end--;
 const curatedVersion=end===bytes.length&&current?.toolName==="asen_memory_save"&&parseCuratedNote(current.content)?curatedRevision(current):undefined;
 const relations=!historical&&offset===0&&id.length<=128?library.activeRelations(id):[];
 return {id,title:cleanTitle,kind:observed.kind,content:bytes.subarray(offset,end).toString("utf8"),...(historical?{historicalVersion:historical.number,supersededAt:historical.supersededAt}:{}),...(curatedVersion?{curatedVersion}:{}),...(relations.length?{relations}:{}),...(end<bytes.length?{nextCursor:`${end}.${revision}`}:{})};
}
