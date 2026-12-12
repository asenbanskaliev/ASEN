import {Buffer} from "node:buffer";
import {isDeepStrictEqual} from "node:util";
import { DatabaseSync } from "node:sqlite";
import {createHash,randomUUID} from "node:crypto";
import { redactSecrets , stripPrivateTags } from "../security/redact.js";
import {existsSync,rmSync} from "node:fs";
import {withExclusiveFileLockSync} from "../io/exclusive-file-lock.js";
import {hasPrivateMemoryText,isSafeProjectMemory,likelyMemoryCredential} from "./privacy.js";
import {readActiveMemoryRelations,readOlderMemoryPage,type MemoryIndexCursor} from "./read-index.js";
import {CURATED_VERSION_LIMIT,type CuratedVersion,type CuratedVersionLabel} from "./curated-versions.js";
import {readMemoryReviewCandidates} from "./review-queue.js";
import {curatedRevision,parseCuratedNote} from "./curated-note.js";
import {validateMemoryImport} from "./export-validation.js";
import type { MemoryItem, MemoryObservationInput, MemoryObservationStore, MemoryObservationUpdate, MemoryContextOptions, MemoryExport, MemoryRelation, MemoryRelationInput, MemorySessionState, MemorySessionSummary, MemorySearchOptions, MemorySearchPreview, MemorySearchPreviewOptions, MemorySessionRegistry, MemoryStore } from "./types.js";

const CURRENT_SCHEMA_VERSION=11;
const SQLITE_STARTUP_LOCK_TIMEOUT_MS=30_000;
const MAX_OBSERVATION_LENGTH_BYTES=50_000;
const DEFAULT_DEDUPE_WINDOW_MS=15*60_000;
type Migration={readonly version:number;apply(db:DatabaseSync):void};
const migrations:readonly Migration[]=[
 {version:1,apply(db){db.exec(`
   CREATE TABLE IF NOT EXISTS memory(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,session_id TEXT NOT NULL,kind TEXT NOT NULL,topic TEXT,content TEXT NOT NULL,created_at TEXT NOT NULL);
   CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(id UNINDEXED,project_id UNINDEXED,content);
   CREATE TRIGGER IF NOT EXISTS memory_ai AFTER INSERT ON memory BEGIN INSERT INTO memory_fts(id,project_id,content) VALUES(new.id,new.project_id, new.content); END;
   CREATE TRIGGER IF NOT EXISTS memory_ad AFTER DELETE ON memory BEGIN DELETE FROM memory_fts WHERE id=old.id; END;
   CREATE TRIGGER IF NOT EXISTS memory_au AFTER UPDATE ON memory BEGIN DELETE FROM memory_fts WHERE id=old.id; INSERT INTO memory_fts(id,project_id,content) VALUES(new.id,new.project_id,new.content); END;
  `);
  const columns=new Set((db.prepare("PRAGMA table_info(memory)").all() as Array<{name:string}>).map(column=>column.name));
  if(["id","project_id","session_id","kind","topic","content","created_at"].some(name=>!columns.has(name)))throw new Error("Legacy memory schema is incompatible");
 }},
 {version:2,apply(db){db.exec(`
   CREATE TABLE IF NOT EXISTS memory_sessions(session_id TEXT PRIMARY KEY,project_id TEXT NOT NULL,root_session_id TEXT NOT NULL,parent_session_id TEXT REFERENCES memory_sessions(session_id),status TEXT NOT NULL CHECK(status IN ('live','ended')));
   CREATE UNIQUE INDEX IF NOT EXISTS memory_one_live_continuation ON memory_sessions(parent_session_id) WHERE parent_session_id IS NOT NULL AND status='live';
  `);}},
 {version:3,apply(db){db.exec(`
   ALTER TABLE memory ADD COLUMN deleted_at TEXT;
   ALTER TABLE memory ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0 CHECK(pinned IN (0,1));
  `);}},
 {version:4,apply(db){db.exec(`
   CREATE TABLE memory_tombstones(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,deleted_at TEXT NOT NULL);
  `);}},
 {version:5,apply(db){db.exec(`
   ALTER TABLE memory ADD COLUMN title TEXT;
   ALTER TABLE memory ADD COLUMN tool_name TEXT;
   ALTER TABLE memory ADD COLUMN scope TEXT NOT NULL DEFAULT 'project';
   ALTER TABLE memory ADD COLUMN topic_key TEXT;
   ALTER TABLE memory ADD COLUMN normalized_hash TEXT;
   ALTER TABLE memory ADD COLUMN revision_count INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE memory ADD COLUMN duplicate_count INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE memory ADD COLUMN last_seen_at TEXT;
   ALTER TABLE memory ADD COLUMN updated_at TEXT;
   UPDATE memory SET last_seen_at=created_at,updated_at=created_at;
  `);}},
 {version:6,apply(db){db.exec(`
   CREATE TABLE memory_relations(id TEXT PRIMARY KEY,source_id TEXT NOT NULL,target_id TEXT NOT NULL,relation TEXT NOT NULL,project_id TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(source_id,target_id,relation));
   CREATE INDEX memory_relations_project ON memory_relations(project_id,created_at);
  `);}},
 {version:7,apply(db){db.exec(`
   CREATE TABLE memory_session_summaries(project_id TEXT NOT NULL,session_id TEXT NOT NULL,content TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(project_id,session_id));
  `);}},
 {version:8,apply(db){db.exec(`
   ALTER TABLE memory_relations ADD COLUMN reviewed_at TEXT;
  `);}},
 {version:9,apply(db){
  db.exec(`DROP TRIGGER IF EXISTS memory_ai;DROP TRIGGER IF EXISTS memory_ad;DROP TRIGGER IF EXISTS memory_au;`);
  db.exec(`CREATE VIRTUAL TABLE memory_fts_new USING fts5(id UNINDEXED,project_id UNINDEXED,content,content='memory',content_rowid='rowid');`);
  db.exec("INSERT INTO memory_fts_new(rowid,id,project_id,content) SELECT rowid,id,project_id,content FROM memory;");
  db.exec(`DROP TABLE memory_fts;`);
  db.exec(`ALTER TABLE memory_fts_new RENAME TO memory_fts;`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS memory_ai AFTER INSERT ON memory BEGIN INSERT INTO memory_fts(rowid,id,project_id,content) VALUES(new.rowid,new.id,new.project_id,new.content); END;`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS memory_ad AFTER DELETE ON memory BEGIN INSERT INTO memory_fts(memory_fts,rowid,id,project_id,content) VALUES('delete',old.rowid,old.id,old.project_id,old.content); END;`);
  db.exec(`CREATE TRIGGER IF NOT EXISTS memory_au AFTER UPDATE ON memory BEGIN INSERT INTO memory_fts(memory_fts,rowid,id,project_id,content) VALUES('delete',old.rowid,old.id,old.project_id,old.content); INSERT INTO memory_fts(rowid,id,project_id,content) VALUES(new.rowid,new.id,new.project_id,new.content); END;`);
 }},
 {version:10,apply(db){db.exec(`
   CREATE TABLE memory_summary_sources(
    project_id TEXT NOT NULL, session_id TEXT NOT NULL, position INTEGER NOT NULL,
    observation_id TEXT NOT NULL,
    PRIMARY KEY(project_id,session_id,position),
    UNIQUE(project_id,session_id,observation_id),
    FOREIGN KEY(project_id,session_id) REFERENCES memory_session_summaries(project_id,session_id) ON DELETE CASCADE
   );
   CREATE INDEX memory_summary_sources_observation ON memory_summary_sources(observation_id,project_id,session_id);
   CREATE TRIGGER memory_summary_source_update AFTER UPDATE OF project_id,session_id,kind,title,content,scope,tool_name,topic,topic_key,deleted_at ON memory
    WHEN old.project_id IS NOT new.project_id OR old.session_id IS NOT new.session_id
      OR old.kind IS NOT new.kind OR old.title IS NOT new.title OR old.content IS NOT new.content
      OR old.scope IS NOT new.scope OR old.tool_name IS NOT new.tool_name OR old.topic IS NOT new.topic
      OR old.topic_key IS NOT new.topic_key OR old.deleted_at IS NOT new.deleted_at
    BEGIN
     DELETE FROM memory_session_summaries WHERE (project_id,session_id) IN
      (SELECT project_id,session_id FROM memory_summary_sources WHERE observation_id=old.id AND project_id=old.project_id);
    END;
   CREATE TRIGGER memory_summary_source_delete AFTER DELETE ON memory BEGIN
     DELETE FROM memory_session_summaries WHERE (project_id,session_id) IN
      (SELECT project_id,session_id FROM memory_summary_sources WHERE observation_id=old.id AND project_id=old.project_id);
    END;
  `);}},
 {version:11,apply(db){db.exec(`
   CREATE TABLE memory_review_receipts(
    observation_id TEXT PRIMARY KEY NOT NULL, project_id TEXT NOT NULL, checked_at TEXT NOT NULL,
    FOREIGN KEY(observation_id) REFERENCES memory(id) ON DELETE CASCADE
   );
   CREATE TRIGGER memory_review_receipt_invalidate AFTER UPDATE OF project_id,scope,session_id,deleted_at,content,title,kind ON memory
    WHEN old.project_id IS NOT new.project_id OR old.scope IS NOT new.scope OR old.session_id IS NOT new.session_id
      OR old.deleted_at IS NOT new.deleted_at OR old.content IS NOT new.content OR old.title IS NOT new.title OR old.kind IS NOT new.kind
    BEGIN
     DELETE FROM memory_review_receipts WHERE observation_id=old.id;
    END;
   CREATE TABLE memory_curated_versions(
    project_id TEXT NOT NULL, observation_id TEXT NOT NULL, number INTEGER NOT NULL CHECK(number>0),
    title TEXT NOT NULL, kind TEXT NOT NULL, content TEXT NOT NULL, superseded_at TEXT NOT NULL,
    PRIMARY KEY(project_id,observation_id,number),
    FOREIGN KEY(observation_id) REFERENCES memory(id) ON DELETE CASCADE
   );
   CREATE INDEX memory_curated_versions_observation ON memory_curated_versions(observation_id);
   CREATE TRIGGER memory_curated_versions_delete BEFORE DELETE ON memory BEGIN
     DELETE FROM memory_curated_versions WHERE observation_id=old.id;
     DELETE FROM memory_review_receipts WHERE observation_id=old.id;
   END;
   CREATE TRIGGER memory_curated_versions_invalidate AFTER UPDATE OF project_id,scope,session_id,tool_name,deleted_at ON memory
    WHEN old.project_id IS NOT new.project_id OR old.scope IS NOT new.scope OR old.session_id IS NOT new.session_id
      OR old.tool_name IS NOT new.tool_name OR old.deleted_at IS NOT new.deleted_at
    BEGIN
     DELETE FROM memory_curated_versions WHERE observation_id=old.id;
    END;
  `);}}

];
function schemaVersion(db:DatabaseSync):number{
 const value=(db.prepare("PRAGMA user_version").get() as {user_version?:unknown}|undefined)?.user_version;
 if(!Number.isSafeInteger(value)||Number(value)<0)throw new Error("Memory schema version is malformed");
 return Number(value);
}
function backupBeforeMigration(db:DatabaseSync,path:string,from:number,to:number):string{
 const backup=`${path}.pre-migration-v${from}-to-v${to}-${randomUUID()}.sqlite`;
 db.prepare("VACUUM INTO ?").run(backup);
 return backup;
}
function migrate(db:DatabaseSync,path:string,existingFile:boolean):void{
 let version=schemaVersion(db);
 if(version>CURRENT_SCHEMA_VERSION)throw new Error(`Memory database uses future schema version ${version}`);
 for(const migration of migrations){
  if(migration.version<=version)continue;
  if(migration.version!==version+1)throw new Error(`Memory schema migration gap after version ${version}`);
  const backup=existingFile?backupBeforeMigration(db,path,version,migration.version):undefined;
  db.exec("BEGIN IMMEDIATE");
  let applied=false;
  try{
   version=schemaVersion(db);
   if(version>CURRENT_SCHEMA_VERSION)throw new Error(`Memory database uses future schema version ${version}`);
   if(version>=migration.version){db.exec("COMMIT");}
   else{
    if(version!==migration.version-1)throw new Error(`Memory schema migration gap after version ${version}`);
    migration.apply(db);
    db.exec(`PRAGMA user_version=${migration.version}`);
    db.exec("COMMIT");applied=true;
   }
  }catch(error){try{db.exec("ROLLBACK");}catch{/* Keep the migration failure as primary. */}throw error;}
  if(!applied&&backup)try{rmSync(backup,{force:true});}catch{/* A redundant preflight snapshot is harmless. */}
  version=schemaVersion(db);
 }
 if(version!==CURRENT_SCHEMA_VERSION)throw new Error(`Memory schema version ${version} is unsupported`);
}
function repairFts(db:DatabaseSync):void{
 db.exec("BEGIN IMMEDIATE");
 try{db.exec("DELETE FROM memory_fts; INSERT INTO memory_fts(id,project_id,content) SELECT id,project_id,content FROM memory; COMMIT");}
 catch(error){try{db.exec("ROLLBACK");}catch{/* Preserve the repair failure. */}throw error;}
}

export class SqliteMemoryStore implements MemoryStore,MemoryObservationStore,MemorySessionRegistry {
 readonly #db:DatabaseSync;
 readonly #dedupeWindowMs:number;
 constructor(path:string,dedupeWindowMs=DEFAULT_DEDUPE_WINDOW_MS){
  if(!Number.isFinite(dedupeWindowMs))throw new Error("Memory dedupe window must be finite");
  this.#dedupeWindowMs=dedupeWindowMs;
  const initialize=()=>{
   const existingFile=existsSync(path),db=new DatabaseSync(path);
   try{
    db.exec("PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;");
    migrate(db,path,existingFile);
    db.exec("PRAGMA journal_mode=WAL;");
    repairFts(db);
    return db;
   }catch(error){try{db.close();}catch{/* Preserve the startup failure. */}throw error;}
  };
  this.#db=path===":memory:"||path===""?initialize():withExclusiveFileLockSync(path,initialize,SQLITE_STARTUP_LOCK_TIMEOUT_MS);
 }
 #repairFts():void{repairFts(this.#db);}
 #transaction<T>(operation:()=>T,mode:"IMMEDIATE"|"DEFERRED"="IMMEDIATE"):T{
  this.#db.exec(mode==="DEFERRED"?"BEGIN DEFERRED":"BEGIN IMMEDIATE");
  try{const result=operation();this.#db.exec("COMMIT");return result;}
  catch(error){try{this.#db.exec("ROLLBACK");}catch{/* Preserve the session-operation failure. */}throw error;}
 }
 registerSession(projectId:string,sessionId:string):void{
  this.#requireIdentity(projectId,sessionId);
  this.#transaction(()=>{
   const existing=this.#db.prepare("SELECT project_id,parent_session_id,status FROM memory_sessions WHERE session_id=?").get(sessionId) as {project_id:string;parent_session_id:string|null;status:string}|undefined;
   if(existing){if(existing.project_id!==projectId||existing.parent_session_id!==null)throw new Error("Memory session identity conflict");if(existing.status!=="live")throw new Error("Memory session is ended");return;}
   this.#db.prepare("INSERT INTO memory_sessions(session_id,project_id,root_session_id,parent_session_id,status) VALUES(?,?,?,NULL,'live')").run(sessionId,projectId,sessionId);
  });
 }
 endSession(projectId:string,sessionId:string,summary?:string):void{
  this.#requireIdentity(projectId,sessionId);
  const prepared=summary===undefined?undefined:prepareStoredContent(summary);
  if(summary!==undefined&&!prepared?.trim())throw new Error("Memory session summary is required");
  this.#transaction(()=>{
   const existing=this.#db.prepare("SELECT project_id,status FROM memory_sessions WHERE session_id=?").get(sessionId) as {project_id:string;status:string}|undefined;
   if(!existing||existing.project_id!==projectId)throw new Error("Memory session identity conflict");
   if(existing.status==="ended"){
    if(prepared!==undefined)this.#persistSessionSummary(projectId,sessionId,prepared);
    return;
   }
   this.#db.prepare("UPDATE memory_sessions SET status='ended' WHERE session_id=?").run(sessionId);
   if(prepared!==undefined)this.#persistSessionSummary(projectId,sessionId,prepared);
  });
 }
 /** Cierra y resume solamente las notas vigentes de la sesión verificadas bajo el mismo bloqueo de escritura. */
 endSessionFromObservations(projectId:string,sessionId:string,observationIds:readonly string[]):void{
  this.#requireIdentity(projectId,sessionId);
  this.#transaction(()=>{
   const session=this.#db.prepare("SELECT project_id,status FROM memory_sessions WHERE session_id=?").get(sessionId);
   if(!session||session.project_id!==projectId)throw new Error("Memory session identity conflict");
   if(session.status==="ended")return;
   const {content,sourceObservationIds}=this.#deriveSessionSummary(projectId,sessionId,observationIds);
   this.#db.prepare("UPDATE memory_sessions SET status='ended' WHERE session_id=?").run(sessionId);
   if(content.trim()){
    this.#persistSessionSummary(projectId,sessionId,content);
    this.#persistSummarySources(projectId,sessionId,sourceObservationIds);
   }
  });
 }
 #deriveSessionSummary(projectId:string,sessionId:string,observationIds:readonly string[]):{content:string;sourceObservationIds:string[]}{
   const lookup=this.#db.prepare(`SELECT title,content FROM memory WHERE id=? AND project_id=? AND session_id=?
    AND deleted_at IS NULL AND scope='project' AND tool_name='asen_memory_save'`);
   const sourceObservationIds:string[]=[];
   let content="",left=4000;
   for(const id of new Set(observationIds)){
    const item=lookup.get(id,projectId,sessionId) as {title:string|null;content:string}|undefined;
    if(!item||likelyMemoryCredential(`${item.title??""}\n${item.content}`))continue;
    const line=stripPrivateTags(redactSecrets(`${content?"\n":""}- ${item.title??"Recuerdo"}: ${item.content}`));
    const rendered=truncateUtf8Bytes(line,left);
    if(!rendered)break;
    content+=rendered;sourceObservationIds.push(id);
    left-=Buffer.byteLength(rendered,"utf8");
    if(rendered!==line||left<=0)break;
   }
   return {content,sourceObservationIds};
 }
 #persistSummarySources(projectId:string,sessionId:string,observationIds:readonly string[]):void{
  const insert=this.#db.prepare("INSERT INTO memory_summary_sources(project_id,session_id,position,observation_id) VALUES(?,?,?,?)");
  for(const [position,id] of observationIds.entries())insert.run(projectId,sessionId,position,id);
 }
 #summarySources(projectId:string,sessionId:string):string[]{
  return this.#db.prepare("SELECT observation_id FROM memory_summary_sources WHERE project_id=? AND session_id=? ORDER BY position")
   .all(projectId,sessionId).map(r=>String(r.observation_id));
 }
 #persistSessionSummary(projectId:string,sessionId:string,prepared:string):MemorySessionSummary{
  const existing=this.#db.prepare("SELECT * FROM memory_session_summaries WHERE project_id=? AND session_id=?").get(projectId,sessionId) as {project_id:string;session_id:string;content:string;created_at:string}|undefined;
  if(existing){
   if(existing.content!==prepared)throw new Error("Memory session summary already persisted");
   return {projectId:existing.project_id,sessionId:existing.session_id,content:existing.content,createdAt:existing.created_at};
  }
  const createdAt=new Date().toISOString();
  this.#db.prepare("INSERT INTO memory_session_summaries(project_id,session_id,content,created_at) VALUES(?,?,?,?)").run(projectId,sessionId,prepared,createdAt);
  return {projectId,sessionId,content:prepared,createdAt};
 }
 continueSession(projectId:string,endedSessionId:string,proposedSessionId:string):string{
  this.#requireIdentity(projectId,endedSessionId);this.#requireIdentity(projectId,proposedSessionId);
  return this.#transaction(()=>{
   const parent=this.#db.prepare("SELECT project_id,root_session_id,status FROM memory_sessions WHERE session_id=?").get(endedSessionId) as {project_id:string;root_session_id:string;status:string}|undefined;
   if(!parent||parent.project_id!==projectId)throw new Error("Memory session identity conflict");
   if(parent.status!=="ended")throw new Error("Memory session must be ended before continuation");
   const current=this.#db.prepare("SELECT session_id,project_id FROM memory_sessions WHERE parent_session_id=? AND status='live'").get(endedSessionId) as {session_id:string;project_id:string}|undefined;
   if(current){if(current.project_id!==projectId)throw new Error("Memory session identity conflict");return current.session_id;}
   const collision=this.#db.prepare("SELECT project_id,parent_session_id FROM memory_sessions WHERE session_id=?").get(proposedSessionId) as {project_id:string;parent_session_id:string|null}|undefined;
   if(collision)throw new Error("Memory session identity conflict");
   this.#db.prepare("INSERT INTO memory_sessions(session_id,project_id,root_session_id,parent_session_id,status) VALUES(?,?,?,?, 'live')").run(proposedSessionId,projectId,parent.root_session_id,endedSessionId);
   return proposedSessionId;
  });
 }
 #requireIdentity(projectId:string,sessionId:string):void{if(!projectId.trim()||!sessionId.trim())throw new Error("Memory project and session IDs must be nonblank");}
 save(item:MemoryItem):void{this.#save(item);}
 createIfAbsent(item:MemoryItem):void{this.#save(item,undefined,true);}
 saveIfUnchanged(item:MemoryItem,expected:MemoryItem):void{
  if(item.id!==expected.id||item.projectId!==expected.projectId||item.sessionId!==expected.sessionId)throw new Error("Memory conditional-write identity mismatch");
  this.#save(item,expected);
 }
 #save(item:MemoryItem,expected?:MemoryItem,createOnly=false):void{
  this.#requireIdentity(item.projectId,item.sessionId);
  const content=stripPrivateTags(redactSecrets(item.content));
  if(!content.trim())throw new Error("Memory content is empty");
  this.#transaction(()=>{
   const session=this.#db.prepare("SELECT project_id,status FROM memory_sessions WHERE session_id=?").get(item.sessionId) as {project_id:string;status:string}|undefined;
   if(!session||session.project_id!==item.projectId)throw new Error("Memory session identity conflict");
   if(session.status!=="live")throw new Error("Memory session is ended");
   if(expected){
    const current=this.get(item.id),keys=["id","projectId","sessionId","kind","topic","content","createdAt","pinned","title","scope","toolName","topicKey","revisionCount","duplicateCount","lastSeenAt","updatedAt"] as const;
    if(!current||keys.some(key=>current[key]!==expected[key]))throw new Error("Memory revision conflict; record changed before persistence");
   }
   const existing=this.#db.prepare("SELECT project_id FROM memory WHERE id=?").get(item.id) as {project_id?:string}|undefined;
   if(createOnly&&this.#db.prepare("SELECT id FROM memory_tombstones WHERE id=?").get(item.id))throw new Error("Memory task record was deleted; use a fresh task identity");
   if(createOnly&&existing)throw new Error("Memory task record already exists; resume the saved task instead");
   if(existing&&existing.project_id!==item.projectId) throw new Error("Memory ownership mismatch");
   this.#db.prepare(`INSERT INTO memory(id,project_id,session_id,kind,topic,content,created_at) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET session_id=excluded.session_id,kind=excluded.kind,topic=excluded.topic,content=excluded.content,created_at=excluded.created_at`)
    .run(item.id,item.projectId,item.sessionId,item.kind,item.topic??null,content,item.createdAt);
  });
 }
 addObservation(item:MemoryObservationInput):string{return this.#addObservation(item).id;}
 createCuratedObservation(item:MemoryObservationInput):{id:string;created:boolean}{
  if(item.scope!=="project"||item.toolName!=="asen_memory_save"||!normalizeTopicKey(item.topic??""))
   throw new Error("Ámbito o tema de memoria no válido.");
  return this.#addObservation(item,true);
 }
 #addObservation(item:MemoryObservationInput,explicit=false):{id:string;created:boolean}{
  this.#requireIdentity(item.projectId,item.sessionId);
  const title=stripPrivateTags(redactSecrets(item.title));
  if(!title.trim())throw new Error("Memory observation title is required");
  const content=prepareStoredContent(item.content);
  if(!content.trim())throw new Error("Memory observation content is required");
  let id:string=randomUUID(),created=false;
  const scope=normalizeScope(item.scope),topicKey=normalizeTopicKey(item.topic??"");
  const normalizedHash=hashNormalizedContent(content);
  const now=new Date().toISOString();
  this.#transaction(()=>{
   const session=this.#db.prepare("SELECT project_id,status FROM memory_sessions WHERE session_id=?").get(item.sessionId) as {project_id:string;status:string}|undefined;
   if(!session||session.project_id!==item.projectId)throw new Error("Memory session identity conflict");
   if(session.status!=="live")throw new Error("Memory session is ended");
   if(topicKey){
    const rows=this.#db.prepare(`SELECT ${explicit?"id,kind,title,content":"id"} FROM memory WHERE topic_key=? AND project_id=? AND scope=? AND deleted_at IS NULL
     ORDER BY updated_at DESC,created_at DESC LIMIT ${explicit?2:1}`).all(topicKey,item.projectId,scope) as Array<{id:string;kind?:string;title?:string;content?:string}>;
    const existing=rows[0];
    if(existing){
     id=existing.id;
     if(explicit){
      if(rows.length===1&&existing.kind===item.kind&&existing.title===title&&existing.content===content)return;
      throw new Error("El tema ya existe o es ambiguo. Busca y abre la nota vigente antes de revisarla.");
     }
     this.#db.prepare(`UPDATE memory SET session_id=?,kind=?,topic=?,content=?,title=?,tool_name=?,topic_key=?,normalized_hash=?,
      revision_count=revision_count+1,last_seen_at=?,updated_at=? WHERE id=?`)
      .run(item.sessionId,item.kind,item.topic??null,content,title,item.toolName??null,topicKey,normalizedHash,now,now,id);
     return;
    }
   }
   const duplicate=this.#db.prepare(`SELECT id FROM memory WHERE normalized_hash=? AND project_id=? AND scope=? AND kind=? AND title=? AND deleted_at IS NULL
    AND datetime(created_at)>=datetime('now',?) ORDER BY created_at DESC LIMIT 1`)
    .get(normalizedHash,item.projectId,scope,item.kind,title,dedupeWindowExpression(this.#dedupeWindowMs)) as {id:string}|undefined;
   if(duplicate){
    if(explicit)throw new Error("Hay una nota equivalente con otro tema. Busca antes de guardar.");
    id=duplicate.id;
    this.#db.prepare("UPDATE memory SET duplicate_count=duplicate_count+1,last_seen_at=?,updated_at=? WHERE id=?").run(now,now,id);
    return;
   }
   this.#db.prepare(`INSERT INTO memory(id,project_id,session_id,kind,topic,content,created_at,title,tool_name,scope,topic_key,normalized_hash,revision_count,duplicate_count,last_seen_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,1,?,?)`)
    .run(id,item.projectId,item.sessionId,item.kind,item.topic??null,content,now,title,item.toolName??null,scope,topicKey||null,normalizedHash,now,now);
   created=true;
  });
  return {id,created};
 }
 reviseCuratedObservation(projectId:string,sessionId:string,id:string,expected:string,content:string):boolean{
  this.#requireIdentity(projectId,sessionId);
  const next=prepareStoredContent(content);
  if(!parseCuratedNote(next)||next!==content||likelyMemoryCredential(next)||redactSecrets(next)!==next)
   throw new Error("Revisión con formato o contenido no válido.");
  return this.#transaction(()=>{
   const actor=this.#db.prepare("SELECT 1 FROM memory_sessions WHERE project_id=? AND session_id=? AND status='live'").get(projectId,sessionId);
   const item=this.get(id);
   if(!actor||!item||item.projectId!==projectId||item.scope!=="project"||item.toolName!=="asen_memory_save"||
    !parseCuratedNote(item.content)||curatedRevision(item)!==expected)throw new Error("La revisión exige una lectura vigente de la nota.");
   if(item.content===next)return false;
   const now=new Date().toISOString(),title=item.title??"Recuerdo",previous=`${title}\n${item.content}`;
   if(item.revisionCount!==undefined&&!likelyMemoryCredential(previous)&&redactSecrets(stripPrivateTags(previous))===previous&&!/<\/?private>/iu.test(previous)){
    this.#db.prepare(`INSERT INTO memory_curated_versions(project_id,observation_id,number,title,kind,content,superseded_at) VALUES(?,?,?,?,?,?,?)`)
     .run(projectId,id,item.revisionCount,title,item.kind,item.content,now);
    this.#db.prepare(`DELETE FROM memory_curated_versions WHERE project_id=? AND observation_id=? AND number NOT IN
     (SELECT number FROM memory_curated_versions WHERE project_id=? AND observation_id=? ORDER BY number DESC LIMIT ?)`)
     .run(projectId,id,projectId,id,CURATED_VERSION_LIMIT);
   }
   this.#db.prepare("UPDATE memory SET content=?,normalized_hash=?,revision_count=revision_count+1,updated_at=? WHERE id=?")
    .run(next,hashNormalizedContent(next),now,id);
   return true;
  });
 }
 markMemoryReviewed(projectId:string,sessionId:string,id:string,expected:string):void{
  this.#requireIdentity(projectId,sessionId);
  this.#transaction(()=>{
   const actor=this.#db.prepare("SELECT 1 FROM memory_sessions WHERE project_id=? AND session_id=? AND status='live'").get(projectId,sessionId);
   const item=this.get(id);
   if(!actor||!item||item.projectId!==projectId||item.scope!=="project"||
    (item.kind!=="decision"&&item.kind!=="observation")||curatedRevision(item)!==expected)
    throw new Error("La nota cambió o ya no pertenece al proyecto; vuelve a abrirla.");
   this.#db.prepare(`INSERT INTO memory_review_receipts(observation_id,project_id,checked_at) VALUES(?,?,?)
    ON CONFLICT(observation_id) DO UPDATE SET checked_at=excluded.checked_at WHERE project_id=excluded.project_id`)
    .run(id,projectId,new Date().toISOString());
  });
 }
 reviewCandidates(projectId:string){return readMemoryReviewCandidates(this.#db,projectId);}
 listCuratedVersions(projectId:string,id:string):readonly CuratedVersionLabel[]|undefined{
  const rows=this.#db.prepare(`SELECT v.number AS number,v.superseded_at AS superseded_at FROM memory m
   LEFT JOIN memory_curated_versions v ON v.observation_id=m.id AND v.project_id=m.project_id
   WHERE m.project_id=? AND m.id=? AND m.scope='project' AND m.tool_name='asen_memory_save' AND m.deleted_at IS NULL
   ORDER BY v.number DESC LIMIT ?`).all(projectId,id,CURATED_VERSION_LIMIT) as Array<{number:number|null;superseded_at:string|null}>;
  if(!rows.length)return undefined;
  return rows.flatMap(r=>r.number===null||r.superseded_at===null?[]:[{number:r.number,supersededAt:r.superseded_at}]);
 }
 readCuratedVersion(projectId:string,id:string,number:number):CuratedVersion|undefined{
  if(!Number.isSafeInteger(number)||number<1)throw new Error("Número de versión de memoria no válido.");
  const found=this.#db.prepare(`SELECT v.number,v.title,v.kind,v.content,v.superseded_at FROM memory_curated_versions v
   JOIN memory m ON m.id=v.observation_id AND m.project_id=v.project_id
   WHERE m.project_id=? AND m.id=? AND m.scope='project' AND m.tool_name='asen_memory_save' AND m.deleted_at IS NULL AND v.number=?`)
   .get(projectId,id,number) as {number:number;title:string;kind:string;content:string;superseded_at:string}|undefined;
  return found?{number:found.number,title:found.title,kind:found.kind,content:found.content,supersededAt:found.superseded_at}:undefined;
 }
 updateObservation(input:MemoryObservationUpdate):MemoryItem{
  if(!input.expectedProject.trim())throw new Error("Expected memory project must be nonblank");
  const hasKind=input.kind!==undefined,hasTitle=input.title!==undefined,hasContent=input.content!==undefined,hasProjectId=input.projectId!==undefined;
  const hasScope=input.scope!==undefined,hasTopicKey=input.topicKey!==undefined;
  const hasFind=input.find!==undefined,hasReplace=input.replace!==undefined;
  if(hasFind!==hasReplace||hasContent&&(hasFind||hasReplace))throw new Error("Find and replace must be paired and cannot be combined with content");
  if(!hasKind&&!hasTitle&&!hasContent&&!hasProjectId&&!hasScope&&!hasTopicKey&&!hasFind)throw new Error("Memory observation update requires a field");
  const title=hasTitle?stripPrivateTags(input.title!):undefined;
  if(title!==undefined&&!title.trim())throw new Error("Memory observation title is required");
  if(hasFind&&(Buffer.byteLength(input.find!,"utf8")>MAX_OBSERVATION_LENGTH_BYTES||Buffer.byteLength(input.replace!,"utf8")>MAX_OBSERVATION_LENGTH_BYTES))throw new Error("Find and replace values exceed the observation byte limit");
  const directContent=hasContent?prepareStoredContent(input.content!):undefined;
  if(directContent!==undefined&&!directContent)throw new Error("Memory observation content is required");
  return this.#transaction(()=>{
   const existing=this.#db.prepare("SELECT * FROM memory WHERE id=?").get(input.id) as Record<string,unknown>|undefined;
   if(!existing||existing.deleted_at!==null||existing.title===null)throw new Error("Memory observation not found");
   if(String(existing.project_id)!==input.expectedProject)throw new Error("Memory ownership mismatch");
   if(hasProjectId&&input.projectId!==String(existing.project_id))throw new Error("Memory project is immutable");
   const kind=hasKind?input.kind!:String(existing.kind);
   let content=directContent??String(existing.content);
   const hasMetadata=hasKind||hasTitle||hasProjectId||hasScope||hasTopicKey;
   if(hasFind){
    const replaced=replaceObservationContent(content,input.find!,input.replace!);
    if(replaced.noop&&!hasMetadata)return row(existing);
    content=replaced.content;
   }
   const nextTitle=title??String(existing.title??"");
   const scope=hasScope?normalizeScope(input.scope):String(existing.scope);
   const topicKey=hasTopicKey?normalizeTopicKey(input.topicKey!):(existing.topic_key==null?null:String(existing.topic_key));
   const hash=hashNormalizedContent(content);
   const now=new Date().toISOString();
   this.#db.prepare("UPDATE memory SET kind=?,title=?,content=?,scope=?,topic_key=?,normalized_hash=?,revision_count=revision_count+1,updated_at=? WHERE id=?")
    .run(kind,nextTitle,content,scope,topicKey||null,hash,now,input.id);
   const updated=this.#db.prepare("SELECT * FROM memory WHERE id=?").get(input.id) as Record<string,unknown>;
   return row(updated);
  });
 }
 setPinned(id:string,pinned:boolean):void{
  this.#transaction(()=>{
   const result=this.#db.prepare("UPDATE memory SET pinned=? WHERE id=? AND deleted_at IS NULL").run(pinned?1:0,id);
   if(Number(result.changes)===0)throw new Error("Memory observation not found");
  });
 }
 deleteObservation(id:string,expectedProject:string,hardDelete=false):void{
  this.#deleteObservation(id,expectedProject,hardDelete);
 }
 deleteObservedMemory(projectId:string,sessionId:string,id:string,expectedRevision:string):boolean{
  this.#requireIdentity(projectId,sessionId);
  return this.#deleteObservation(id,projectId,false,{sessionId,expectedRevision});
 }
 #deleteObservation(id:string,expectedProject:string,hardDelete:boolean,guard?:{sessionId:string;expectedRevision:string}):boolean{
  if(!expectedProject.trim())throw new Error("Expected memory project must be nonblank");
  return this.#transaction(()=>{
   if(guard){
    const live=this.#db.prepare("SELECT 1 FROM memory_sessions WHERE project_id=? AND session_id=? AND status='live'").get(expectedProject,guard.sessionId);
    const item=this.get(id);
    if(!live||!item||item.projectId!==expectedProject||item.scope!=="project"||curatedRevision(item)!==guard.expectedRevision)return false;
   }
   const existing=this.#db.prepare("SELECT project_id,session_id FROM memory WHERE id=?").get(id) as {project_id:string;session_id:string}|undefined;
   if(!existing)throw new Error("Memory observation not found");
   if(existing.project_id!==expectedProject)throw new Error("Memory ownership mismatch");
   // Compatibilidad: se conserva la invalidación anterior para resúmenes sin procedencia.
   // Los nuevos sólo se invalidan cuando los triggers prueban que se modificó uno de sus orígenes.
   this.#db.prepare(`DELETE FROM memory_session_summaries WHERE project_id=? AND session_id=?
    AND NOT EXISTS(SELECT 1 FROM memory_summary_sources d WHERE d.project_id=memory_session_summaries.project_id AND d.session_id=memory_session_summaries.session_id)`)
    .run(expectedProject,existing.session_id);
   const deletedAt=new Date().toISOString();
   if(hardDelete){
    this.#db.prepare("INSERT INTO memory_tombstones(id,project_id,deleted_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id,deleted_at=excluded.deleted_at").run(id,expectedProject,deletedAt);
    this.#db.prepare("DELETE FROM memory WHERE id=?").run(id);
   }else{
    this.#db.prepare("UPDATE memory SET deleted_at=? WHERE id=? AND deleted_at IS NULL").run(deletedAt,id);
   }
   return true;
  });
 }
 addRelation(input:MemoryRelationInput):MemoryRelation{
  const valid=new Set(["related","compatible","scoped","conflicts_with","supersedes","not_conflict"]);
  if(!input.id.trim()||!input.expectedProject.trim()||!valid.has(input.relation))throw new Error("Invalid memory relation");
  if(input.sourceId===input.targetId)throw new Error("Memory relation endpoints must differ");
  return this.#transaction(()=>{
   const rows=this.#db.prepare("SELECT id,project_id,deleted_at FROM memory WHERE id IN (?,?)").all(input.sourceId,input.targetId) as Array<{id:string;project_id:string;deleted_at:string|null}>;
   if(rows.length!==2||rows.some(r=>r.deleted_at!==null))throw new Error("Memory relation endpoint not found");
   if(rows.some(r=>r.project_id!==input.expectedProject))throw new Error("Memory ownership mismatch");
   const createdAt=new Date().toISOString();
   this.#db.prepare("INSERT INTO memory_relations(id,source_id,target_id,relation,project_id,created_at) VALUES(?,?,?,?,?,?)").run(input.id,input.sourceId,input.targetId,input.relation,input.expectedProject,createdAt);
   return {id:input.id,sourceId:input.sourceId,targetId:input.targetId,relation:input.relation,projectId:input.expectedProject,createdAt};
  });
 }
 readActiveRelations(projectId:string,id:string){return readActiveMemoryRelations(this.#db,projectId,id);}
 readOlderNotes(projectId:string,before:string,cursor?:MemoryIndexCursor){return readOlderMemoryPage(this.#db,projectId,before,cursor?{cursor}:{});}
 listRelations(projectId:string,observationId?:string):MemoryRelation[]{
  const sql=observationId?"SELECT * FROM memory_relations WHERE project_id=? AND (source_id=? OR target_id=?) ORDER BY created_at,id":"SELECT * FROM memory_relations WHERE project_id=? ORDER BY created_at,id";
  const rows=(observationId?this.#db.prepare(sql).all(projectId,observationId,observationId):this.#db.prepare(sql).all(projectId)) as Array<Record<string,unknown>>;
  return rows.map(r=>relationRow(r));
 }
 markRelationReviewed(id:string,expectedProject:string):MemoryRelation{
  if(!id.trim()||!expectedProject.trim())throw new Error("Memory relation identity is required");
  return this.#transaction(()=>{
   const current=this.#db.prepare("SELECT * FROM memory_relations WHERE id=?").get(id) as Record<string,unknown>|undefined;
   if(!current)throw new Error("Memory relation not found");if(String(current.project_id)!==expectedProject)throw new Error("Memory ownership mismatch");
   if(current.reviewed_at==null)this.#db.prepare("UPDATE memory_relations SET reviewed_at=? WHERE id=?").run(new Date().toISOString(),id);
   return relationRow(this.#db.prepare("SELECT * FROM memory_relations WHERE id=?").get(id) as Record<string,unknown>);
  });
 }
 saveSessionSummary(projectId:string,sessionId:string,content:string):MemorySessionSummary{
  this.#requireIdentity(projectId,sessionId);const prepared=prepareStoredContent(content);if(!prepared)throw new Error("Memory session summary is required");
  return this.#transaction(()=>{
   const session=this.#db.prepare("SELECT project_id,status FROM memory_sessions WHERE session_id=?").get(sessionId) as {project_id:string;status:string}|undefined;
   if(!session||session.project_id!==projectId)throw new Error("Memory session identity conflict");
   if(session.status!=="ended")throw new Error("Memory session must be ended before summary");
   return this.#persistSessionSummary(projectId,sessionId,prepared);
  });
 }
 getSessionSummary(projectId:string,sessionId:string):MemorySessionSummary|undefined{
  // Una misma sentencia mantiene resumen y procedencia en la misma instantánea.
  const r=this.#db.prepare(`SELECT s.*,(SELECT json_group_array(observation_id ORDER BY position)
   FROM memory_summary_sources WHERE project_id=s.project_id AND session_id=s.session_id) AS source_ids
   FROM memory_session_summaries s WHERE s.project_id=? AND s.session_id=?`).get(projectId,sessionId) as
   {project_id:string;session_id:string;content:string;created_at:string;source_ids:string}|undefined;
  if(!r)return;
  const sourceObservationIds=JSON.parse(r.source_ids) as string[];
  return {projectId:r.project_id,sessionId:r.session_id,content:r.content,createdAt:r.created_at,...(sourceObservationIds.length?{sourceObservationIds}:{})};
 }
 repairIndexesWithBackup(backupPath:string):{backupPath:string;integrity:{ok:boolean;detail:string}}{
  if(!backupPath.trim()||backupPath===":memory:"||existsSync(backupPath))throw new Error("Memory repair requires a new backup path");
  this.#db.prepare("VACUUM INTO ?").run(backupPath);
  if(!existsSync(backupPath))throw new Error("Memory repair backup was not created");
  this.#repairFts();
  return {backupPath,integrity:this.integrityCheck()};
 }
 integrityCheck():{ok:boolean;detail:string}{
  const result=this.#db.prepare("PRAGMA integrity_check").get() as Record<string,unknown>|undefined,value=String(result?Object.values(result)[0]:"missing");
  return {ok:value==="ok",detail:value};
 }
 /** Consulta sólo dos contadores del proyecto en la conexión ya abierta. */
 countProject(projectId:string):{observations:number;summaries:number}{
  if(!projectId.trim())throw new Error("Memory project is required");
  const counts=this.#db.prepare(`SELECT
   (SELECT COUNT(*) FROM memory WHERE project_id=? AND deleted_at IS NULL) AS observations,
   (SELECT COUNT(*) FROM memory_session_summaries WHERE project_id=?) AS summaries`).get(projectId,projectId);
  const observations=counts?.observations,summaries=counts?.summaries;
  if(typeof observations!=="number"||!Number.isSafeInteger(observations)||observations<0||
     typeof summaries!=="number"||!Number.isSafeInteger(summaries)||summaries<0)throw new Error("Invalid memory counts");
  return {observations,summaries};
 }
 exportProject(projectId:string):MemoryExport{
  if(!projectId.trim())throw new Error("Memory project is required");
  return this.#transaction(()=>{
   const observations=(this.#db.prepare("SELECT * FROM memory WHERE project_id=? AND deleted_at IS NULL ORDER BY created_at,id").all(projectId) as Record<string,unknown>[]).map(row);
   const relations=this.listRelations(projectId);
   const summaries=(this.#db.prepare(`SELECT s.*,(SELECT json_group_array(observation_id ORDER BY position)
    FROM memory_summary_sources WHERE project_id=s.project_id AND session_id=s.session_id) AS source_ids
    FROM memory_session_summaries s WHERE s.project_id=? ORDER BY s.created_at,s.session_id`)
    .all(projectId) as Array<{project_id:string;session_id:string;content:string;created_at:string;source_ids:string}>).map(r=>{
     const sourceObservationIds=JSON.parse(r.source_ids) as string[];
     return {projectId:r.project_id,sessionId:r.session_id,content:r.content,createdAt:r.created_at,...(sourceObservationIds.length?{sourceObservationIds}:{})};
    });
   const sessions=(this.#db.prepare("SELECT * FROM memory_sessions WHERE project_id=? ORDER BY session_id").all(projectId) as Array<{project_id:string;session_id:string;root_session_id:string;parent_session_id:string|null;status:"live"|"ended"}>).map(r=>({projectId:r.project_id,sessionId:r.session_id,rootSessionId:r.root_session_id,...(r.parent_session_id?{parentSessionId:r.parent_session_id}:{}),status:r.status} satisfies MemorySessionState));
   const soft=(this.#db.prepare("SELECT * FROM memory WHERE project_id=? AND deleted_at IS NOT NULL").all(projectId) as Record<string,unknown>[]).map(r=>({id:String(r.id),projectId:String(r.project_id),deletedAt:String(r.deleted_at),mode:"soft" as const,item:row(r)}));
   const hard=(this.#db.prepare("SELECT id,project_id,deleted_at FROM memory_tombstones WHERE project_id=?").all(projectId) as Array<{id:string;project_id:string;deleted_at:string}>).map(r=>({id:r.id,projectId:r.project_id,deletedAt:r.deleted_at,mode:"hard" as const}));
   const deletions=[...soft,...hard].sort((a,b)=>a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
   return {version:summaries.some(s=>s.sourceObservationIds)?2:1,projectId,observations,relations,summaries,sessions,deletions};
  },"DEFERRED");
 }
 importProject(data:MemoryExport):void{
  if((data.version!==1&&data.version!==2)||!data.projectId.trim())throw new Error("Unsupported memory export");
  const sessions=data.sessions??inferExportSessions(data);
  validateMemoryImport(data,sessions);
  this.#transaction(()=>{
   for(const session of orderImportSessions(sessions)){
    const existing=this.#db.prepare("SELECT project_id,root_session_id,parent_session_id,status FROM memory_sessions WHERE session_id=?").get(session.sessionId) as {project_id:string;root_session_id:string;parent_session_id:string|null;status:string}|undefined;
    if(existing){
     if(existing.project_id!==session.projectId||existing.root_session_id!==session.rootSessionId||(existing.parent_session_id??undefined)!==session.parentSessionId||existing.status!==session.status)throw new Error("Memory import session conflict");
    }else this.#db.prepare("INSERT INTO memory_sessions(session_id,project_id,root_session_id,parent_session_id,status) VALUES(?,?,?,?,?)").run(session.sessionId,session.projectId,session.rootSessionId,session.parentSessionId??null,session.status);
   }
   for(const item of data.observations){
    const existing=this.#db.prepare("SELECT * FROM memory WHERE id=?").get(item.id) as Record<string,unknown>|undefined;
    if(existing){const current=row(existing);if(!isDeepStrictEqual(current,item))throw new Error("Memory import observation conflict");continue;}
    this.#db.prepare(`INSERT INTO memory(id,project_id,session_id,kind,topic,content,created_at,pinned,title,tool_name,scope,topic_key,normalized_hash,revision_count,duplicate_count,last_seen_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(item.id,item.projectId,item.sessionId,item.kind,item.topic??null,item.content,item.createdAt,item.pinned?1:0,item.title??null,item.toolName??null,item.scope??"project",item.topicKey??null,hashNormalizedContent(item.content),item.revisionCount??1,item.duplicateCount??1,item.lastSeenAt??item.createdAt,item.updatedAt??item.createdAt);
   }
   for(const relation of data.relations){
    const existing=this.#db.prepare("SELECT * FROM memory_relations WHERE id=?").get(relation.id) as Record<string,unknown>|undefined;
    if(existing){if(JSON.stringify(relationRow(existing))!==JSON.stringify(relation))throw new Error("Memory import relation conflict");continue;}
    this.#db.prepare("INSERT INTO memory_relations(id,source_id,target_id,relation,project_id,created_at,reviewed_at) VALUES(?,?,?,?,?,?,?)").run(relation.id,relation.sourceId,relation.targetId,relation.relation,relation.projectId,relation.createdAt,relation.reviewedAt??null);
   }
   for(const summary of data.summaries){
    const existing=this.#db.prepare("SELECT content,created_at FROM memory_session_summaries WHERE project_id=? AND session_id=?").get(summary.projectId,summary.sessionId) as {content:string;created_at:string}|undefined;
    if(summary.sourceObservationIds){
     const verified=this.#deriveSessionSummary(summary.projectId,summary.sessionId,summary.sourceObservationIds);
     if(verified.content!==summary.content||JSON.stringify(verified.sourceObservationIds)!==JSON.stringify(summary.sourceObservationIds))
      throw new Error("Memory import summary provenance conflict");
    }
    if(existing){
     if(existing.content!==summary.content||existing.created_at!==summary.createdAt||
       JSON.stringify(this.#summarySources(summary.projectId,summary.sessionId))!==JSON.stringify(summary.sourceObservationIds??[]))
      throw new Error("Memory import summary conflict");
     continue;
    }
    this.#db.prepare("INSERT INTO memory_session_summaries(project_id,session_id,content,created_at) VALUES(?,?,?,?)").run(summary.projectId,summary.sessionId,summary.content,summary.createdAt);
    if(summary.sourceObservationIds)this.#persistSummarySources(summary.projectId,summary.sessionId,summary.sourceObservationIds);
   }
   for(const deletion of data.deletions??[]){
    const live=this.#db.prepare("SELECT project_id FROM memory WHERE id=? AND deleted_at IS NULL").get(deletion.id) as {project_id:string}|undefined;
    if(live)throw new Error("Memory import deletion conflict");
    if(deletion.mode==="soft"&&deletion.item){const item=deletion.item;const existing=this.#db.prepare("SELECT * FROM memory WHERE id=?").get(item.id) as Record<string,unknown>|undefined;if(existing){const current=row(existing);if(String(existing.deleted_at)!==deletion.deletedAt||!isDeepStrictEqual(current,item))throw new Error("Memory import deletion conflict");continue;}this.#db.prepare(`INSERT INTO memory(id,project_id,session_id,kind,topic,content,created_at,pinned,title,tool_name,scope,topic_key,normalized_hash,revision_count,duplicate_count,last_seen_at,updated_at,deleted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(item.id,item.projectId,item.sessionId,item.kind,item.topic??null,item.content,item.createdAt,item.pinned?1:0,item.title??null,item.toolName??null,item.scope??"project",item.topicKey??null,hashNormalizedContent(item.content),item.revisionCount??1,item.duplicateCount??1,item.lastSeenAt??item.createdAt,item.updatedAt??item.createdAt,deletion.deletedAt);continue;}
    this.#db.prepare("INSERT INTO memory_tombstones(id,project_id,deleted_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id,deleted_at=excluded.deleted_at").run(deletion.id,deletion.projectId,deletion.deletedAt);
   }

  });
 }
 get(id:string):MemoryItem|undefined{const r=this.#db.prepare("SELECT * FROM memory WHERE id=? AND deleted_at IS NULL").get(id) as Record<string,unknown>|undefined;return r?row(r):undefined;}
 #queryMemory(projectId:string,fts:string,limit:number,preferMatch=false,projectNotesOnly=false):Record<string,unknown>[]{
  const match=preferMatch?", CASE WHEN m.scope='project' AND length(m.content)>300 THEN snippet(memory_fts,2,'','','…',20) END AS match_excerpt":"";
  return this.#db.prepare(`SELECT m.*, bm25(memory_fts,0,0,8,4,1) AS memory_rank${match} FROM memory_fts f JOIN memory m ON m.rowid=f.rowid WHERE f.project_id=? AND m.deleted_at IS NULL${projectNotesOnly?" AND m.scope='project' AND m.kind IN ('observation','decision','summary')":""} AND memory_fts MATCH ? ORDER BY rank LIMIT ?`).all(projectId,fts,limit) as Record<string,unknown>[];
 }
 search(projectId:string,query:string):MemoryItem[]{return this.searchWithOptions(projectId,query);}
 searchWithOptions(projectId:string,query:string,options:MemorySearchOptions={}):MemoryItem[]{
  const matchMode=options.matchMode??"all";if(matchMode!=="all"&&matchMode!=="any")throw new Error("Invalid memory search match mode");
  const limit=Math.min(Math.max(Math.trunc(options.limit??10),1),20);
  if(options.projectNotesOnly||process.env.ASEN_MEMORY_RANKING!=="v2"||matchMode==="any"){
   const fts=memoryFtsQuery(query,matchMode);
   if(!fts)return [];
   return this.#queryMemory(projectId,fts,limit,false,options.projectNotesOnly).map(row);
  }
  const terms=query.trim().split(/\s+/u).map(term=>term.replace(/"/g,'""')).filter(Boolean);
  if(!terms.length)return [];
  const candidateLimit=Math.min(limit*3,50);
  const queries:string[]=[];
  const exact=terms.map(term=>`"${term}"`).join(" AND ");
  if(exact)queries.push(exact);
  const prefix=terms.map(term=>term.length>=3?`"${term}*"`:`"${term}"`).join(" AND ");
  if(prefix!==exact&&prefix)queries.push(prefix);
  const broad=terms.map(term=>`"${term}"`).join(" OR ");
  if(broad!==exact&&broad)queries.push(broad);
  const seen=new Set<string>();
  const candidates:Array<Record<string,unknown>>=[];
  for(const fts of queries){
   const rows=this.#db.prepare(`SELECT m.*, bm25(memory_fts,0,0,8,4,1) AS memory_rank FROM memory_fts f JOIN memory m ON m.rowid=f.rowid WHERE f.project_id=? AND m.deleted_at IS NULL AND memory_fts MATCH ? ORDER BY rank LIMIT ?`).all(projectId,fts,candidateLimit) as Record<string,unknown>[];
   for(const row of rows){const id=String(row.id);if(seen.has(id))continue;seen.add(id);candidates.push(row);if(candidates.length>=candidateLimit)break;}
   if(candidates.length>=limit&&fts===exact)break;
  }
  const now=Date.now();
  return candidates
   .map(row=>{
    const rank=typeof row.memory_rank==="number"?row.memory_rank:0,createdAt=Date.parse(String(row.created_at??"")),ageMs=Number.isFinite(createdAt)?Math.min(now-createdAt,365*24*60*60*1000):365*24*60*60*1000;
    const structural=(row.pinned?0.35:0)+((String(row.kind)==="decision"||String(row.kind)==="bugfix")?0.15:0)-(ageMs/(365*24*60*60*1000))*0.05;
    return {row,score:rank-structural};
   })
   .sort((a,b)=>a.score-b.score)
   .slice(0,limit)
   .map(entry=>entry.row as unknown as MemoryItem);
 }
 searchPreviews(projectId:string,query:string,options:MemorySearchPreviewOptions={}):MemorySearchPreview[]{
  // El carril explícito de Pi usa el mismo FTS, orden y tope que la búsqueda normal.
  if(options.preferMatch&&options.matchMode==="any"){
   const fts=memoryFtsQuery(query,"any");
   if(!fts)return [];
   const limit=Math.min(Math.max(Math.trunc(options.limit??10),1),20);
   return this.#queryMemory(projectId,fts,limit,true,options.projectNotesOnly).map(raw=>memorySearchPreview(row(raw),raw.match_excerpt,true));
  }
  return this.searchWithOptions(projectId,query,options).map(item=>memorySearchPreview(item));
 }
 formatContext(projectId:string,options:MemoryContextOptions={}):string{
  let summary=this.#db.prepare("SELECT session_id,content,created_at FROM memory_session_summaries WHERE project_id=? ORDER BY created_at DESC,session_id DESC LIMIT 1").get(projectId) as {session_id:string;content:string;created_at:string}|undefined;
  const safe=options.safeProjectContext===true;
  if(safe&&summary&&hasPrivateMemoryText(summary.content))summary=undefined;
  const pinnedLimit=boundedContextLimit(options.pinned,Number.MAX_SAFE_INTEGER),recentLimit=boundedContextLimit(options.observations,20);
  const query=(pin:0|1,limit:number):MemoryItem[]=>{
   if(limit<=0)return [];
   // Volver a llenar hasta el máximo con notas vecinas, sin inspeccionar el almacén entero.
   const candidates=safe?Math.min(limit*3,60):limit;
   const scope=safe?" AND scope='project' AND kind IN ('observation','decision','summary')":"";
   const matches=(this.#db.prepare(`SELECT * FROM memory WHERE project_id=? AND deleted_at IS NULL AND pinned=?${scope} ORDER BY created_at DESC,id DESC LIMIT ?`)
    .all(projectId,pin,candidates) as Record<string,unknown>[]).map(row);
   return safe?matches.filter(isSafeProjectMemory).slice(0,limit):matches;
  };
  const pinned=query(1,pinnedLimit),recent=query(0,recentLimit);
  if(!summary&&pinned.length===0&&recent.length===0)return "";
  let out="## Memory from Previous Sessions\n\n";
  const summarySection=summary?`### Latest Session Summary\n${Array.from(summary.content).slice(0,2000).join("")}\n\n`:"";
  const pinnedSection=pinned.length?"### Pinned\n"+pinned.map(r=>contextBullet(r,options.compact??false)).join("")+"\n":"";
  out+=options.pinnedFirst?pinnedSection+summarySection:summarySection+pinnedSection;
  if(recent.length){out+="### Recent Observations\n"+recent.map(r=>contextBullet(r,options.compact??false)).join("")+"\n";}
  return limitContextBytes(out,options.maxBytes??0);
 }
 close():void{this.#db.close();}
}
function memorySearchPreview(item:MemoryItem,excerpt?:unknown,explicit=false):MemorySearchPreview{
 const title=explicit&&item.title!==undefined&&hasPrivateMemoryText(item.title)?"Recuerdo":item.title;
 const topicKey=explicit&&item.topicKey!==undefined&&hasPrivateMemoryText(item.topicKey)?undefined:item.topicKey;
 const identity={id:item.id,kind:item.kind,...(title!==undefined?{title}:{}),...(topicKey!==undefined?{topicKey}:{})};
 if(explicit&&hasPrivateMemoryText(item.content))return {...identity,preview:"[Vista previa reservada]",truncated:true};
 const chars=Array.from(item.content),prefix=chars.slice(0,300).join("");
 // Mantener la vista anterior si el fragmento ya es visible o excede el límite.
 const fragment=typeof excerpt==="string"&&excerpt.startsWith("…")?excerpt.slice(1).replace(/…$/u,""):"";
 const centered=typeof excerpt==="string"&&fragment!==""&&excerpt.length<=600&&
  Array.from(excerpt).length<=300&&item.content.indexOf(fragment)>=prefix.length&&
  !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(excerpt);
 const preview=centered?excerpt:prefix;
 return {...identity,preview,truncated:chars.length>300,...(centered?{matchCentered:true as const}:{})};
}

function boundedContextLimit(value:number|undefined,fallback:number):number{if(value===undefined||value===0)return fallback;if(value<0)return 0;return Math.min(Math.trunc(value),1000);}
function contextBullet(item:MemoryItem,compact:boolean):string{const title=item.title?.trim()||item.topicKey||item.id;return compact?`- [${item.kind}] **${title}**\n`:`- [${item.kind}] **${title}**: ${Array.from(item.content).slice(0,300).join("")}\n`;}
const contextTruncationMarker="\n[truncated]\n";
function limitContextBytes(value:string,maxBytes:number):string{if(maxBytes<=0||Buffer.byteLength(value,"utf8")<=maxBytes)return value;const marker=Buffer.from(contextTruncationMarker);if(maxBytes<marker.length)return truncateUtf8Bytes(value,maxBytes);return truncateUtf8Bytes(value,maxBytes-marker.length)+contextTruncationMarker;}
function truncateUtf8Bytes(value:string,maxBytes:number):string{
 if(maxBytes<=0)return "";
 const bytes=Buffer.from(value,"utf8");
 if(bytes.length<=maxBytes)return value;
 let end=Math.trunc(maxBytes);
 while(end>0&&(bytes[end]!&0xc0)===0x80)end--;
 return bytes.subarray(0,end).toString("utf8");
}
function memoryFtsQuery(query:string,mode:"all"|"any"):string{
 const terms=query.trim().split(/\s+/u).map(term=>term.replace(/"/g,'""')).filter(Boolean);
 if(terms.length===0)return "";
 if(mode==="any")return terms.map(term=>`"${term}"`).join(" OR ");
 return terms.map(term=>`"${term}"`).join(" AND ");
}
function prepareStoredContent(content:string):string{
 const redacted=stripPrivateTags(content);
 const bytes=Buffer.from(redacted,"utf8");
 if(bytes.length<=MAX_OBSERVATION_LENGTH_BYTES)return redacted;
 let end=MAX_OBSERVATION_LENGTH_BYTES;
 while(end>0&&(bytes[end]!&0xc0)===0x80)end--;
 return bytes.subarray(0,end).toString("utf8")+"... [truncated]";
}
function hashNormalizedContent(content:string):string{return createHash("sha256").update(content.toLowerCase().split(/\s+/u).filter(Boolean).join(" ")).digest("hex");}
function replaceObservationContent(content:string,find:string,replacement:string):{content:string;noop:boolean}{
 const marker="... [truncated]";
 let prefix=content,truncationMarker="";
 if(Buffer.byteLength(content,"utf8")>MAX_OBSERVATION_LENGTH_BYTES&&content.endsWith(marker)){truncationMarker=marker;prefix=content.slice(0,-marker.length);}
 if(find===""||!prefix.includes(find))return {content,noop:true};
 if(Buffer.byteLength(prefix,"utf8")>MAX_OBSERVATION_LENGTH_BYTES)throw new Error("Existing observation content exceeds the byte limit");
 const matches=prefix.split(find).length-1;
 const growth=Buffer.byteLength(replacement,"utf8")-Buffer.byteLength(find,"utf8");
 if(growth>0&&matches>Math.floor((MAX_OBSERVATION_LENGTH_BYTES-Buffer.byteLength(prefix,"utf8"))/growth))throw new Error("Find and replace result exceeds the observation byte limit");
 const replaced=stripPrivateTags(prefix.split(find).join(replacement));
 if(!replaced)throw new Error("Memory observation content is required");
 if(Buffer.byteLength(replaced,"utf8")>MAX_OBSERVATION_LENGTH_BYTES)throw new Error("Find and replace result exceeds the observation byte limit");
 const result=replaced+truncationMarker;
 return {content:result,noop:result===content};
}
function normalizeScope(scope:string|undefined):string{const value=(scope??"").trim().toLowerCase();return value==="personal"||value==="global"?value:"project";}
function normalizeTopicKey(topic:string):string{
 const normalized=topic.trim().toLowerCase().split(/\s+/u).filter(Boolean).join("-");
 const bytes=Buffer.from(normalized,"utf8");
 if(bytes.length<=120)return normalized;
 let end=120;while(end>0&&(bytes[end]!&0xc0)===0x80)end--;
 return bytes.subarray(0,end).toString("utf8");
}
function dedupeWindowExpression(windowMs:number):string{
 if(windowMs<=0)windowMs=DEFAULT_DEDUPE_WINDOW_MS;
 let minutes=Math.trunc(windowMs/60_000);
 if(minutes<1)minutes=1;
 return `-${minutes} minutes`;
}
function row(r:Record<string,unknown>):MemoryItem{
 const i:MemoryItem={id:String(r.id),projectId:String(r.project_id),sessionId:String(r.session_id),kind:String(r.kind) as MemoryItem["kind"],content:String(r.content),createdAt:String(r.created_at)};
 if(r.topic!=null)i.topic=String(r.topic);if(Number(r.pinned)===1)i.pinned=true;
 if(r.title!=null){i.title=String(r.title);i.scope=String(r.scope);i.revisionCount=Number(r.revision_count);i.duplicateCount=Number(r.duplicate_count);i.lastSeenAt=String(r.last_seen_at);i.updatedAt=String(r.updated_at);}
 if(r.tool_name!=null)i.toolName=String(r.tool_name);if(r.topic_key!=null)i.topicKey=String(r.topic_key);
 return i;
}

function relationRow(r:Record<string,unknown>):MemoryRelation{return {id:String(r.id),sourceId:String(r.source_id),targetId:String(r.target_id),relation:String(r.relation) as MemoryRelation["relation"],projectId:String(r.project_id),createdAt:String(r.created_at),...(r.reviewed_at==null?{}:{reviewedAt:String(r.reviewed_at)})};}

function inferExportSessions(data:MemoryExport):MemorySessionState[]{
 const ids=new Set<string>();for(const item of data.observations)ids.add(item.sessionId);for(const summary of data.summaries)ids.add(summary.sessionId);for(const deletion of data.deletions??[])if(deletion.mode==="soft"&&deletion.item)ids.add(deletion.item.sessionId);
 return [...ids].sort().map(sessionId=>({projectId:data.projectId,sessionId,rootSessionId:sessionId,status:data.summaries.some(s=>s.sessionId===sessionId)?"ended":"live"}));
}
function orderImportSessions(sessions:MemorySessionState[]):MemorySessionState[]{
 const pending=new Map(sessions.map(s=>[s.sessionId,s])),ordered:MemorySessionState[]=[];
 while(pending.size){let progressed=false;for(const [id,s] of [...pending])if(!s.parentSessionId||!pending.has(s.parentSessionId)){ordered.push(s);pending.delete(id);progressed=true;}if(!progressed)throw new Error("Invalid memory import session ancestry");}
 return ordered;
}
