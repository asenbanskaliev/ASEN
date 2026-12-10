import type {DatabaseSync} from "node:sqlite";
import {redactSecrets,stripPrivateTags} from "../security/redact.js";
import {likelyMemoryCredential} from "./privacy.js";

export type MemoryReviewCandidate=Readonly<{
 id:string;title:string;kind:"decision"|"observation";createdAt:string;reviewAfter:string;pinned:boolean;
}>;

const dayMs=86_400_000;
const reviewDays=Object.freeze({decision:180,observation:90});
const validId=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/u;
function safeTitle(value:string|null):string{
 if(!value||likelyMemoryCredential(value)||redactSecrets(stripPrivateTags(value))!==value||/<\/?private>/iu.test(value))return "Recuerdo";
 return Array.from(value.replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu," ").replace(/\s+/gu," ").trim()).slice(0,100).join("")||"Recuerdo";
}
type CandidateRow={id:string;title:string|null;kind:MemoryReviewCandidate["kind"];created_at:string;pinned:number;review_base:string};

/**
 * Consulta manual, no expiración. Usa creación verificable o comprobación explícita, no
 * último acceso ni contador de duplicados. No selecciona cuerpos ni modifica
 * el estado. El anfitrión debe suministrar conexión y proyecto ya verificados.
 */
export function readMemoryReviewCandidates(
 db:DatabaseSync,projectId:string,options:Readonly<{now?:Date;limit?:number}>={},
):readonly MemoryReviewCandidate[]{
 if(typeof projectId!=="string"||!projectId.trim())throw new Error("Proyecto de memoria no verificado.");
 const limit=options.limit??10;
 if(!Number.isSafeInteger(limit)||limit<1||limit>20)throw new Error("Límite de revisión fuera de rango (1–20).");
 const now=options.now??new Date(),ms=now.getTime();
 if(!Number.isFinite(ms)||now.getUTCFullYear()<1||now.getUTCFullYear()>9999)throw new Error("Fecha de revisión inválida.");
 const decisionCutoff=new Date(ms-reviewDays.decision*dayMs).toISOString();
 const observationCutoff=new Date(ms-reviewDays.observation*dayMs).toISOString();
 // Filtra y ordena metadatos primero; sólo lee los títulos de las filas elegidas.
 const rows=db.prepare(`WITH candidates AS (
  SELECT m.rowid,m.id,m.kind,m.created_at,m.pinned,COALESCE(r.checked_at,m.created_at) AS review_base
  FROM memory m LEFT JOIN memory_review_receipts r ON r.observation_id=m.id AND r.project_id=m.project_id
  WHERE m.project_id=? AND m.scope='project' AND m.deleted_at IS NULL
    AND ((m.kind='decision' AND m.created_at<=?) OR (m.kind='observation' AND m.created_at<=?))
    AND length(m.created_at)=24
    AND substr(m.created_at,1,4) BETWEEN '0001' AND '9999'
    AND strftime('%Y-%m-%dT%H:%M:%fZ',m.created_at)=m.created_at
    AND length(m.id) BETWEEN 1 AND 160 AND substr(m.id,1,1) GLOB '[A-Za-z0-9]'
    AND m.id NOT GLOB '*[^A-Za-z0-9_.:-]*'
 ), chosen AS MATERIALIZED(
  SELECT *,julianday(review_base)+CASE kind WHEN 'decision' THEN ${reviewDays.decision} ELSE ${reviewDays.observation} END AS due
  FROM candidates WHERE (kind='decision' AND review_base<=?) OR (kind='observation' AND review_base<=?)
  ORDER BY due,id LIMIT ?
 )
 SELECT chosen.id,chosen.kind,chosen.created_at,chosen.review_base,chosen.pinned,
   CASE WHEN length(CAST(m.title AS BLOB))<=640 THEN m.title ELSE NULL END AS title
 FROM chosen JOIN memory m ON m.rowid=chosen.rowid ORDER BY chosen.due,chosen.id`).all(projectId,decisionCutoff,observationCutoff,decisionCutoff,observationCutoff,limit) as unknown as CandidateRow[];
 return rows.flatMap(row=>{
  const createdMs=Date.parse(row.created_at);
  if(!validId.test(row.id)||!Number.isFinite(createdMs)||new Date(createdMs).toISOString()!==row.created_at)return [];
  const baseMs=Date.parse(row.review_base);if(!Number.isFinite(baseMs))return [];
  return [{id:row.id,title:safeTitle(row.title),kind:row.kind,createdAt:row.created_at,
   reviewAfter:new Date(baseMs+reviewDays[row.kind]*dayMs).toISOString(),pinned:row.pinned===1}];
 });
}
