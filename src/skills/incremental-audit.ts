import {createHash} from "node:crypto";
import {constants} from "node:fs";
import {open,opendir,realpath,lstat} from "node:fs/promises";
import path from "node:path";
import {auditSkillDocument,type SkillAuditResult} from "./document.js";

export interface SkillAuditInput {file:string;body:string}
export interface SkillAuditRow {file:string;report:SkillAuditResult}
export const SKILL_AUDIT_LIMIT=512,SKILL_AUDIT_BYTES=128*1024;
type Cached={digest:string;report:SkillAuditResult};

/** Sólo memoriza el diagnóstico dependiente del texto. No memoriza disponibilidad
 * de rutas, diagnósticos de descubrimiento ni permisos. */
export function createIncrementalSkillAudit(){
 let recent=new Map<string,Cached>();
 let ruleVersion:string|undefined;
 return (documents:readonly SkillAuditInput[],options:{rules:string;full?:boolean})=>{
  if(documents.length>SKILL_AUDIT_LIMIT)throw Error("La auditoría excede el límite");
  const next=new Map<string,Cached>();
  let analyzed=0,reused=0;
  const rows=documents.map(({file,body}):SkillAuditRow=>{
   if(next.has(file))throw Error("Ruta de skill duplicada");
   const digest=createHash("sha256").update(body).digest("hex");
   const previous=!options.full&&ruleVersion===options.rules?recent.get(file):undefined;
   const hit=previous?.digest===digest;
   const report=hit?previous.report:auditSkillDocument(body,{directoryName:path.basename(path.dirname(file))});
   if(hit)reused++;else analyzed++;
   next.set(file,{digest,report});
   // No devolver referencias mutables a los diagnósticos reutilizados.
   return {file,report:{metadata:report.metadata?{...report.metadata}:null,bodyWordCount:report.bodyWordCount,issues:report.issues.map(issue=>({...issue}))}};
  });
  recent=next;ruleVersion=options.rules;
  return {rows,analyzed,reused};
 };
}

const within=(root:string,absolute:string)=>{
 const relative=path.relative(root,absolute);
 return !path.isAbsolute(relative)&&relative!==".."&&!relative.startsWith(".."+path.sep);
};
const maxLinks=40;
const linkPattern=/\[[^\]\n]+\]\(((?:[\w.%/-]+\/)?[\w.%/-]+\.md)(?:#[^\s)]+)?\)/giu;
const localCodeLink=/`((?:references|assets)\/[\w.%/-]+\.md)`/giu;
type LinkFinding={file:string;code:"unresolved-local-reference"|"reference-limit"};
/** Referencias Markdown locales chequeadas de nuevo incluso en aciertos de caché. */
export async function inspectSkillAuditReferences(root:string,rows:readonly SkillAuditInput[]):Promise<LinkFinding[]>{
 const findings:LinkFinding[]=[],states=new Map<string,boolean>();
 const exists=async(candidate:string)=>{
  if(!within(root,candidate))return false;
  const cached=states.get(candidate);if(cached!==undefined)return cached;
  let outcome=false;
  try{const actual=await realpath(candidate);outcome=within(root,actual)&&(await lstat(actual)).isFile();}catch{/* Ausencia o acceso no verificable. */}
  states.set(candidate,outcome);return outcome;
 };
 for(const {file,body} of rows){
  const found=new Set<string>();
  for(const pattern of [linkPattern,localCodeLink]){
   for(const match of body.matchAll(pattern)){
    const raw=match[1]!;
    if(raw.startsWith("//"))continue;
    found.add(raw);
    if(found.size>maxLinks)break;
   }
   if(found.size>maxLinks){findings.push({file,code:"reference-limit"});break;}
  }
  for(const raw of [...found].slice(0,maxLinks)){
   let reference:string;try{reference=decodeURIComponent(raw);}catch{findings.push({file,code:"unresolved-local-reference"});continue;}
   // Sólo las carpetas raíz convencionales se consultan desde el proyecto.
   // Una copia raíz de references/guia.md no repara el enlace de una skill.
   const repoRelative=/^(?:docs|src|scripts|tests|skills|extensions|registry)\//u.test(reference);
   if(/[\p{Cc}\p{Cf}\\:]/u.test(reference)||path.isAbsolute(reference)||
    !await exists(path.resolve(repoRelative?root:path.dirname(file),reference)))
    findings.push({file,code:"unresolved-local-reference"});
  }
 }
 return findings;
}

export async function auditProjectSkillDocuments(root:string,cache:ReturnType<typeof createIncrementalSkillAudit>,full=false){
 const dir=path.join(root,"skills"),documents:SkillAuditInput[]=[];
 let rootDirectory:string;
 try{rootDirectory=await realpath(dir);}catch{return {state:"unavailable" as const,reason:"No se encontró el directorio skills del proyecto."};}
 if(rootDirectory!==dir)return {state:"unavailable" as const,reason:"El directorio skills no es una ruta propia del proyecto."};
 let withheld=0,bytes=0,diagnostics=0;
 const candidates:string[]=[];
 try{
  let listed=0;
  for await(const entry of await opendir(dir)){
   if(++listed>SKILL_AUDIT_LIMIT){withheld++;break;}
   if(entry.isSymbolicLink()){withheld++;continue;}
   if(entry.isDirectory()&&/^[a-z0-9][a-z0-9-]{0,63}$/u.test(entry.name))candidates.push(entry.name);
  }
 }catch{return {state:"unavailable" as const,reason:"No se pudo leer el directorio skills del proyecto."};}
 for(const name of candidates.sort()){
  const file=path.join(dir,name,"SKILL.md");
  try{
   const canonical=await realpath(file);
   if(canonical!==file){withheld++;continue;}
   const handle=await open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
   try{
    const info=await handle.stat();
    if(!info.isFile()||info.size>SKILL_AUDIT_BYTES||bytes+info.size>4*1024*1024){withheld++;continue;}
    const buffer=Buffer.alloc(info.size+1);
    const {bytesRead}=await handle.read(buffer,0,buffer.length,0),after=await handle.stat();
    if(bytesRead!==info.size||after.size!==info.size||after.mtimeMs!==info.mtimeMs||after.ctimeMs!==info.ctimeMs||await realpath(file)!==file){withheld++;continue;}
    bytes+=bytesRead;
    documents.push({file,body:buffer.subarray(0,bytesRead).toString("utf8")});
   }finally{await handle.close();}
  }catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT"){withheld++;diagnostics++;}}
 }
 const {rows,analyzed,reused}=cache(documents,{rules:"asen-skill-document-v1",full});
 const references=await inspectSkillAuditReferences(root,documents);
 return {state:withheld||references.some(row=>row.code==="reference-limit")?"partial" as const:"observed" as const,
  analyzed,reused,filesRead:rows.length,withheld,
  issues:rows.reduce((n,row)=>n+row.report.issues.length,0),
  references:references.length,
  diagnostics,
  // No exponer cuerpos de skills ni referencias no confiables en mensajes.
  findings:[...rows.flatMap(row=>row.report.issues.map(issue=>({skill:path.basename(path.dirname(row.file)),code:issue.code}))),
   ...references.map(reference=>({skill:path.basename(path.dirname(reference.file)),code:reference.code}))].slice(0,64)};
}
