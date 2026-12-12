import test,{type TestContext} from "node:test";
import assert from "node:assert/strict";
import {chmod,link,lstat,mkdir,mkdtemp,readdir,readFile,realpath,rm,symlink,truncate,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {observeNocturnoData} from "../src/runtime/ui/nocturno-data-observation.js";

const scope={projectId:"proyecto-A",sessionId:"sesion-A"};
const now="2026-12-10T12:00:00.000Z";
const history=(rows:Array<{projectId:string;sessionId:string;text:string}>=[])=>({
 schema:"asen.history/v1",revision:1,policy:{enabled:true,maxEntries:500},tombstones:[],
 entries:rows.map((entry,index)=>({...entry,id:"h"+index,createdAt:now,redacted:false})),
});
const usage={schema:"asen.usage/v1",revision:1,snapshot:{sessions:2,commands:3,agentRuns:0,blockedToolAttempts:0}};
async function fixture(t:TestContext){
 const home=await realpath(await mkdtemp(join(tmpdir(),"asen-datos-observacion-")));
 t.after(()=>rm(home,{recursive:true,force:true,maxRetries:5}));
 return {home,dir:join(home,".asen"),scope};
}
async function evidence(dir:string){
 const paths=[dir,...(await readdir(dir)).sort().map(name=>join(dir,name))];
 return Promise.all(paths.map(async path=>{
  const stat=await lstat(path,{bigint:true});
  // El sistema puede actualizar atime por una lectura ordinaria.
  return {path,size:stat.size,mode:stat.mode,mtime:stat.mtimeNs,ctime:stat.ctimeNs,ino:stat.ino,
   ...(stat.isFile()?{bytes:await readFile(path)}:{})};
 }));
}

test("Observación de Datos: sólo cuenta el proyecto y no modifica diarios ni SQLite",async t=>{
 const input=await fixture(t);await mkdir(input.dir,{mode:0o700});
 await writeFile(join(input.dir,"history.json"),JSON.stringify(history([
  {...scope,text:"PRIVADO-propio"},{...scope,sessionId:"otra-sesion",text:"PRIVADO-mismo-proyecto"},
  {projectId:"ajeno",sessionId:"ajena",text:"PRIVADO-ajeno"},
 ])),{mode:0o600});
 await writeFile(join(input.dir,"usage.json"),JSON.stringify(usage),{mode:0o600});
 const store=new SqliteMemoryStore(join(input.dir,"memory.db"));
 try{
  store.registerSession(scope.projectId,scope.sessionId);store.registerSession("ajeno","ajena");
  for(const [id,projectId,sessionId] of [["visible",scope.projectId,scope.sessionId],["borrado",scope.projectId,scope.sessionId],["ajeno","ajeno","ajena"]] as const)
   store.save({id,projectId,sessionId,kind:"decision",content:"PRIVADO-"+id,createdAt:now});
  store.deleteObservation("borrado",scope.projectId);
  store.endSession(scope.projectId,scope.sessionId,"PRIVADO-resumen");
  store.endSession("ajeno","ajena","PRIVADO-resumen-ajeno");
  assert.deepEqual(store.countProject("vacío"),{observations:0,summaries:0});
  const before=await evidence(input.dir);
  const observed=await observeNocturnoData({...input,memory:{...scope,store},entries:[
   {type:"message",message:{role:"assistant",usage:{input:7,output:2,cacheRead:0,cacheWrite:0}}},
  ]});
  assert.deepEqual(observed.history,{entries:2,retention:500,enabled:true});
  assert.deepEqual(observed.memory,{observations:1,summaries:1});
  assert.deepEqual(observed.localUsage,{counters:usage.snapshot,consentEnabled:false});
  assert.equal(observed.sessionUsage?.input,7);
  assert.equal(observed.sessionUsage?.reportedUsd,null);
  assert.doesNotMatch(JSON.stringify(observed),/PRIVADO/u);
  assert.deepEqual(await evidence(input.dir),before);
 }finally{store.close();}
});

test("Observación de Datos: ausencia, archivos demasiado grandes o corruptos y ámbito ajeno",async t=>{
 const input=await fixture(t);
 let foreignReads=0;
 const memory={...scope,sessionId:"ajena",store:{countProject(){foreignReads++;return {observations:1,summaries:1};}}};
 assert.deepEqual(await observeNocturnoData({...input,memory}),{});
 assert.equal(foreignReads,0,"no se consulta el almacén de otra sesión");
 assert.deepEqual(await readdir(input.home),[]);
 await mkdir(input.dir,{mode:0o700});
 await writeFile(join(input.dir,"history.json"),"dañado",{mode:0o600});
 const usageFile=join(input.dir,"usage.json");
 await writeFile(usageFile," ",{mode:0o600});await truncate(usageFile,65537);
 assert.deepEqual(await observeNocturnoData({...input,memory}),{});
 assert.equal(foreignReads,0,"no se consulta el almacén de otra sesión");
 await writeFile(join(input.dir,"history.json"),JSON.stringify(history()),{mode:0o600});
 assert.deepEqual((await observeNocturnoData(input)).history,{entries:0,enabled:true,retention:500});
 assert.deepEqual(await observeNocturnoData({...input,current:()=>false}),{});
 let calls=0;
 assert.deepEqual(await observeNocturnoData({...input,current:()=>++calls===1}),{});
});

test("Observación de Datos no sigue enlaces ni repara modos",async t=>{
 const input=await fixture(t);
 await mkdir(input.dir,{mode:0o700});
 const target=join(input.dir,"fuera.json"),usageFile=join(input.dir,"usage.json");
 await writeFile(target,JSON.stringify(usage),{mode:0o600});
 await link(target,usageFile);
 assert.deepEqual(await observeNocturnoData(input),{});
 await rm(usageFile);
 if(process.platform==="win32")return; // El permiso de enlace simbólico depende del ejecutor Windows.
 await symlink(target,usageFile);
 assert.deepEqual(await observeNocturnoData(input),{});
 await rm(usageFile);await writeFile(usageFile,JSON.stringify(usage),{mode:0o600});await chmod(usageFile,0o644);
 assert.deepEqual(await observeNocturnoData(input),{});
 assert.equal(Number((await lstat(usageFile,{bigint:true})).mode&0o777n),0o644);
 await chmod(usageFile,0o600);await chmod(input.dir,0o755);
 assert.deepEqual(await observeNocturnoData(input),{});
 assert.equal(Number((await lstat(input.dir,{bigint:true})).mode&0o777n),0o755);
 await chmod(input.dir,0o700);
 const redirect=join(input.home,".enlace");
 await symlink(input.home,redirect);
 assert.deepEqual(await observeNocturnoData({...input,home:redirect}),{});
});
