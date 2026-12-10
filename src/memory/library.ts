import type {CuratedVersionRead} from "./curated-versions.js";
import type {MemoryActiveRelation,MemoryHistoryPage,MemoryIndexCursor} from "./read-index.js";
import type {MemoryContextOptions,MemoryExport,MemoryItem,MemoryRelation,MemorySearchOptions,MemorySearchPreview,MemoryStore} from "./types.js";
export class MemoryLibrary{
 constructor(private readonly store:MemoryStore&CuratedVersionRead&{readActiveRelations?(projectId:string,id:string):readonly MemoryActiveRelation[];readOlderNotes?(projectId:string,before:string,cursor?:MemoryIndexCursor):MemoryHistoryPage},readonly projectId:string){}
 get(id:string):MemoryItem|undefined{const item=this.store.get(id);return item?.projectId===this.projectId?item:undefined;}
 search(query:string,options:MemorySearchOptions={}):MemoryItem[]{return this.store.searchWithOptions(this.projectId,query,options);}
 previews(query:string,options:MemorySearchOptions={}):MemorySearchPreview[]{return this.store.searchPreviews(this.projectId,query,options);}
 context(options:MemoryContextOptions={}):string{return this.store.formatContext(this.projectId,options);}
 relations(id?:string):MemoryRelation[]{return this.store.listRelations(this.projectId,id);}
 activeRelations(id:string):readonly MemoryActiveRelation[]{return this.store.readActiveRelations?.(this.projectId,id)??[];}
 older(before:string,cursor?:MemoryIndexCursor):MemoryHistoryPage|undefined{return this.store.readOlderNotes?.(this.projectId,before,cursor);}
 versions(id:string){return this.store.listCuratedVersions?.(this.projectId,id);}
 version(id:string,number:number){return this.store.readCuratedVersion?.(this.projectId,id,number);}
 export():MemoryExport{return this.store.exportProject(this.projectId);}
}
