export type MemoryKind = "observation" | "decision" | "summary" | "prompt";
export interface MemoryItem {
  id: string;
  projectId: string;
  sessionId: string;
  kind: MemoryKind;
  topic?: string;
  content: string;
  createdAt: string;
  pinned?: boolean;
  title?: string;
  scope?: string;
  toolName?: string;
  topicKey?: string;
  revisionCount?: number;
  duplicateCount?: number;
  lastSeenAt?: string;
  updatedAt?: string;
}
export interface MemoryObservationInput {
  projectId: string;
  sessionId: string;
  kind: MemoryKind;
  title: string;
  content: string;
  topic?: string;
  scope?: string;
  toolName?: string;
}
export interface MemoryObservationStore {
  addObservation(input: MemoryObservationInput): string;
  updateObservation(input: MemoryObservationUpdate): MemoryItem;
}
export interface MemoryObservationUpdate {
  id: string;
  expectedProject: string;
  projectId?: string;
  kind?: MemoryKind;
  title?: string;
  content?: string;
  scope?: string;
  topicKey?: string;
  find?: string;
  replace?: string;
}
export interface MemorySearchOptions { matchMode?:"all"|"any"; limit?:number; projectNotesOnly?:boolean; }
export interface MemorySearchPreviewOptions extends MemorySearchOptions { preferMatch?:boolean; }
export interface MemoryContextOptions { observations?:number; pinned?:number; maxBytes?:number; compact?:boolean; pinnedFirst?:boolean; safeProjectContext?:boolean; }
export type MemoryRelationType = "related"|"compatible"|"scoped"|"conflicts_with"|"supersedes"|"not_conflict";
export interface MemoryRelation { id:string; sourceId:string; targetId:string; relation:MemoryRelationType; projectId:string; createdAt:string; reviewedAt?:string; }
export interface MemorySessionSummary { projectId:string; sessionId:string; content:string; createdAt:string; sourceObservationIds?:string[]; }
export interface MemorySessionState { projectId:string; sessionId:string; rootSessionId:string; parentSessionId?:string; status:"live"|"ended"; }
export interface MemoryDeletionMarker { id:string; projectId:string; deletedAt:string; mode?:"soft"|"hard"; item?:MemoryItem; }
export interface MemoryExport { version:1|2; projectId:string; observations:MemoryItem[]; relations:MemoryRelation[]; summaries:MemorySessionSummary[]; sessions?:MemorySessionState[]; deletions?:MemoryDeletionMarker[]; }
export interface MemoryRelationInput { id:string; sourceId:string; targetId:string; relation:MemoryRelationType; expectedProject:string; }
export interface MemorySearchPreview { id:string; kind:MemoryKind; title?:string; preview:string; truncated:boolean; topicKey?:string; matchCentered?:true; }
export interface MemoryProjectCounts { readonly observations:number; readonly summaries:number; }
export interface MemoryStore {
  save(item: MemoryItem): void;
  /** Atomically replaces one exact previously observed record, or rejects stale state. */
  createIfAbsent?(item:MemoryItem):void;
  saveIfUnchanged?(item:MemoryItem,expected:MemoryItem):void;
  get(id: string): MemoryItem | undefined;
  search(projectId: string, query: string): MemoryItem[];
  searchWithOptions(projectId:string,query:string,options?:MemorySearchOptions):MemoryItem[];
  searchPreviews(projectId:string,query:string,options?:MemorySearchPreviewOptions):MemorySearchPreview[];
  formatContext(projectId:string,options?:MemoryContextOptions):string;
  setPinned(id: string, pinned: boolean): void;
  deleteObservation(id: string, expectedProject: string, hardDelete?: boolean): void;
  addRelation(input:MemoryRelationInput):MemoryRelation;
  listRelations(projectId:string,observationId?:string):MemoryRelation[];
  markRelationReviewed(id:string,expectedProject:string):MemoryRelation;
  saveSessionSummary(projectId:string,sessionId:string,content:string):MemorySessionSummary;
  getSessionSummary(projectId:string,sessionId:string):MemorySessionSummary|undefined;
  countProject?(projectId:string):MemoryProjectCounts;
  exportProject(projectId:string):MemoryExport;
  importProject(data:MemoryExport):void;
  repairIndexesWithBackup(backupPath:string):{backupPath:string;integrity:{ok:boolean;detail:string}};
  integrityCheck():{ok:boolean;detail:string};
  close(): void;
}
export interface MemorySessionRegistry {
  registerSession(projectId:string,sessionId:string):void;
  endSession(projectId:string,sessionId:string,summary?:string):void;
  continueSession(projectId:string,endedSessionId:string,proposedSessionId:string):string;
}
