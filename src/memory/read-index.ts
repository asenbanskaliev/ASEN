import type {DatabaseSync} from "node:sqlite";
import {redactSecrets,stripPrivateTags} from "../security/redact.js";
import {likelyMemoryCredential} from "./privacy.js";

export interface MemoryIndexCursor{readonly createdAt:string;readonly id:string}
interface HistoryRow{readonly id:string;readonly created_at:string;readonly title:string|null;readonly kind:string;readonly pinned:number}
export interface MemoryHistoryEntry{readonly id:string;readonly createdAt:string;readonly title:string;readonly kind:string;readonly pinned:boolean}
export interface MemoryHistoryPage{readonly entries:readonly MemoryHistoryEntry[];readonly next?:MemoryIndexCursor}
export interface MemoryActiveRelation{readonly otherId:string;readonly title:string;readonly direction:"incoming"|"outgoing";readonly relation:"conflicts_with"|"supersedes";readonly reviewed:boolean}

const validId=(id:unknown):id is string=>typeof id==="string"&&/^[A-Za-z0-9._:-]{1,128}$/u.test(id);
const validDate=(date:unknown):date is string=>typeof date==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString()===date;
const dateOrder="created_at DESC,id DESC";
function safeTitle(value:unknown):string{
 if(typeof value!=="string"||!value||value.length>240||likelyMemoryCredential(value)||redactSecrets(stripPrivateTags(value))!==value)return "Recuerdo";
 return Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu," ").replace(/\s+/gu," ").trim()).slice(0,100).join("")||"Recuerdo";
}
function requireProject(projectId:string):void{if(typeof projectId!=="string"||!projectId.trim())throw new Error("Proyecto de memoria no verificado");}
function bounded(value:number,cap:number):number{if(!Number.isSafeInteger(value)||value<1||value>cap)throw new Error("Límite de memoria inválido");return value;}

/** Proyección explícita de notas anteriores, no de versiones ni contenido.
 * La conexión existente y la identidad se suministran por el anfitrión. */
export function readOlderMemoryPage(db:DatabaseSync,projectId:string,olderThan:string,options:{readonly limit?:number;readonly cursor?:MemoryIndexCursor}={}):MemoryHistoryPage{
 requireProject(projectId);
 const limit=bounded(options.limit??10,20),cursor=options.cursor;
 if(!validDate(olderThan)||cursor&&(!validDate(cursor.createdAt)||!validId(cursor.id)||cursor.createdAt>=olderThan))throw new Error("Fecha o cursor de memoria inválido");
 const pred=cursor?" AND (created_at,id)<(?,?)":"";
 // La subconsulta sólo ordena identidades. Los títulos se leen de las
 // pocas filas elegidas, evitando materializar columnas anchas en el orden.
 const sql=`WITH selected AS MATERIALIZED (
  SELECT rowid,created_at,id FROM memory WHERE project_id=? AND scope='project' AND deleted_at IS NULL
  AND kind IN ('decision','observation','summary') AND created_at<?${pred} ORDER BY ${dateOrder} LIMIT ?
 )
 SELECT selected.id,selected.created_at,CASE WHEN length(m.title)<=120 THEN m.title ELSE NULL END AS title,m.kind,m.pinned
 FROM selected JOIN memory m ON m.rowid=selected.rowid ORDER BY selected.created_at DESC,selected.id DESC`;
 const args=[projectId,olderThan,...(cursor?[cursor.createdAt,cursor.id]:[]),limit+1];
 const rows=db.prepare(sql).all(...args) as unknown as HistoryRow[];
 // Un ID/fecha de legado anómalos nunca cruzan la interfaz; sin continuación
 // si la frontera no es válida. No se inventan entradas ni fechas.
 const entries=rows.slice(0,limit).flatMap(r=>validId(r.id)&&validDate(r.created_at)?[{id:r.id,createdAt:r.created_at,title:safeTitle(r.title),kind:r.kind,pinned:r.pinned===1}]:[]);
 const last=rows[limit-1];
 return {entries,...(rows.length>limit&&last&&validId(last.id)&&validDate(last.created_at)?{next:{id:last.id,createdAt:last.created_at}}:{})};
}

/** Sólo relaciones registradas hacia extremos vivos del mismo proyecto.
 * No deduce autoridad, vigencia de contenido ni resultados de una revisión. */
export function readActiveMemoryRelations(db:DatabaseSync,projectId:string,observationId:string,limit=8):readonly MemoryActiveRelation[]{
 requireProject(projectId);bounded(limit,8);
 if(!validId(observationId))throw new Error("Identificador de memoria inválido");
 const rows=db.prepare(`SELECT related.id,CASE WHEN length(related.title)<=120 THEN related.title ELSE NULL END AS title,
 r.relation,r.reviewed_at,CASE WHEN r.source_id=own.id THEN 'outgoing' ELSE 'incoming' END AS direction
 FROM memory_relations r JOIN memory own ON own.id=? AND own.project_id=r.project_id
 JOIN memory related ON related.id=CASE WHEN r.source_id=own.id THEN r.target_id ELSE r.source_id END AND related.project_id=r.project_id
 WHERE r.project_id=? AND (r.source_id=own.id OR r.target_id=own.id)
 AND own.deleted_at IS NULL AND related.deleted_at IS NULL AND own.scope='project' AND related.scope='project'
 AND own.kind IN ('decision','observation','summary') AND related.kind IN ('decision','observation','summary')
 AND r.relation IN ('conflicts_with','supersedes') ORDER BY r.created_at DESC,r.id DESC LIMIT ?`).all(observationId,projectId,limit) as unknown as Array<{
  id:string;title:string|null;relation:MemoryActiveRelation["relation"];reviewed_at:string|null;direction:MemoryActiveRelation["direction"];
 }>;
 return rows.flatMap(r=>validId(r.id)?[{otherId:r.id,title:safeTitle(r.title),relation:r.relation,direction:r.direction,reviewed:r.reviewed_at!==null}]:[]);
}
