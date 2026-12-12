import {createHash} from "node:crypto";
import type {MemoryItem} from "./types.js";

export const CURATED_NOTE_KEYS=["what","purpose","where","verification"] as const;
export type CuratedNote=Record<(typeof CURATED_NOTE_KEYS)[number],string>;
const headings=["Qué: ","Para qué: ","Dónde aplica: ","Cómo se verificó: "] as const;
export const CURATED_SECTION_LIMIT=600;

export function formatCuratedNote(value:CuratedNote):string{
 return CURATED_NOTE_KEYS.map((key,index)=>headings[index]+value[key]).join("\n");
}

export function parseCuratedNote(content:string):CuratedNote|undefined{
 const lines=content.split("\n");
 if(lines.length!==headings.length)return undefined;
 const sections={} as CuratedNote;
 for(const [index,key] of CURATED_NOTE_KEYS.entries()){
  const line=lines[index]!,heading=headings[index]!;
  const value=line.slice(heading.length);
  if(!line.startsWith(heading)||!value||value!==value.trim()||value.length>CURATED_SECTION_LIMIT||/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(value))return undefined;
  sections[key]=value;
 }
 return sections;
}

/** Cambios en el texto, autoría o revisión invalidan el permiso de revisión. */
export function curatedRevision(item:MemoryItem):string{
 return createHash("sha256").update(JSON.stringify([
  item.id,item.projectId,item.sessionId,item.scope,item.kind,item.title,item.topic,item.topicKey,
  item.toolName,item.createdAt,item.updatedAt,item.revisionCount,item.content,
 ])).digest("hex");
}
