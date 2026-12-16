import {execFileSync} from "node:child_process";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";

const ROOTS=["src/evidence","src/review","src/runtime/agents","src/runtime/lifecycle","src/skills"];
const SHA=/^[a-f0-9]{40}$/u,FILE=/^src\/[A-Za-z0-9_.\/-]+\.ts$/u;
const BYTE_LIMIT=40*1024,MAX_FILES=600,MAX_INPUT=8*1024*1024,MAX_FILE=256*1024,MAX_BLOCKS=8192;
const stop=new Set("a about after against al all an and antes any are as at be been can con could de del does el en es for from had has have how i in is it la las let los mas me my no not o of on or para per pero plus por que same se separately sin sobre so su to un una under up use was what when where which who with without y ya you your".split(" "));
const normalize=value=>value.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase();
const lex=value=>normalize(value.replace(/([a-z0-9])([A-Z])/g,"$1 $2")).split(/[^a-z0-9]+/u).filter(t=>t.length>=2&&!stop.has(t));
const validQuery=query=>typeof query==="string"&&query.trim()!==""&&Buffer.byteLength(query,"utf8")<=1024&&
 !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(query);

const rules=[
 ["reanudar-revision",[/\b(restart(?:ed|ing)?|reboot|reinici\w*|reanud\w*)\b/u,/\b(review|judgment|dictamen|revisi\w*)\b/u,/\b(approval|authorization|consent|aprob\w*|autoriz\w*|checkpoint)\b/u],"restore native integration review verified awaiting integration consent"],
 ["escritura-interrumpida",[/\b(interrupt\w*|uncertain|dead process|interrump\w*|inciert\w*)\b/u,/\b(edit\w*|archivo|modific\w*|write|escritura)\b/u,/\b(checkout|worktree|arbol de trabajo|repetir|retrying)\b/u],"inspect interrupted write expected revision worktree"],
 ["evidencia-git-retenida",[/\b(reachable|immutable|garbage collection|alcanzable|inmutable)\b/u,/\b(joined|integrat\w*|combin\w*)\b/u,/\b(branch|rama)\b/u],"retain native git object refs asen integration"],
 ["recibo-sin-firma",[/\b(unsigned|unkeyed|sin firma|lacking a key)\b/u,/\b(test|tests|prueba|pruebas)\b/u,/\b(record|receipt|artifact|recibo)\b/u],"legacy unkeyed receipts certify receipt verifier"],
 ["hallazgo-ligado-a-arbol",[/\b(finding|hallazgo)\b/u,/\b(follow-up|correccion)\b/u,/\b(snapshot|previous|arbol|anterior)\b/u],"judgment fix proposal journal candidate tree identity"],
 ["sucesora-guardada",[/\b(child|hijo|hija|sucesora)\b/u,/\b(failed|saved|guardo|guardad\w*|reanud\w*|recovering)\b/u,/\b(again|retry|repetir|volver)\b/u],"inspect completed native partition successor already persisted no repetir"],
];

/** No reinterpreta identificadores, citas, archivos, SHA ni decisiones ambiguas. */
export function planEvidenceAlias(query){
 if(!validQuery(query))throw Error("Consulta de evidencia no válida");
 const lowered=normalize(query);
 const explicit=/[`"'“”‘’«»‹›]|\b[A-Fa-f0-9]{7,40}\b|\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+|[a-z][A-Z][a-z]+)+\b|[\\/]|\b[\w.-]+\.(?:[cm]?ts|jsx?|tsx|md|json|ya?ml)\b/u.test(query.replace(/\b(follow-up|worktree)\b/gi,""));
 const ambiguous=/\b(aclar\w*|choose|options|opciones|ambiguous|ambigu\w*)\b/u.test(lowered);
 if(explicit||ambiguous)return {state:explicit?"literal-protegido":"requiere-aclaracion"};
 const matching=rules.filter(([,cues])=>cues.every(cue=>cue.test(lowered)));
 if(matching.length!==1)return {state:matching.length?"requiere-aclaracion":"sin-equivalencia"};
 return {state:"equivalencia",rule:matching[0][0],query:matching[0][2]};
}

const eligible=p=>FILE.test(p)&&ROOTS.some(prefix=>p.startsWith(prefix+"/"))&&
 p.split("/").every(x=>x!==""&&x!=="."&&x!=="..");
function git(cwd,args,input,maxBuffer=MAX_INPUT+512*1024){
 const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith("GIT_")));
 Object.assign(env,{GIT_NO_REPLACE_OBJECTS:"1",GIT_NO_LAZY_FETCH:"1",GIT_TERMINAL_PROMPT:"0",GIT_OPTIONAL_LOCKS:"0",GIT_CONFIG_NOSYSTEM:"1",
  GIT_CONFIG_GLOBAL:process.platform==="win32"?"NUL":"/dev/null"});
 return execFileSync("git",["-c","protocol.allow=never",...args],{cwd,env,input,stdio:[input===undefined?"ignore":"pipe","pipe","ignore"],maxBuffer,timeout:10_000});
}

/** Sólo blobs rastreados del SHA confirmado. No inspecciona el árbol de trabajo. */
export function loadEvidenceCorpus(cwd=process.cwd(),revision){
 if(revision!==undefined&&(typeof revision!=="string"||revision.length!==40||!SHA.test(revision)))throw Error("Se requiere SHA completo");
 const sha=git(cwd,["rev-parse","--verify",(revision??"HEAD")+"^{commit}"],undefined,4096).toString().trim();
 if(!SHA.test(sha)||revision!==undefined&&revision!==sha)throw Error("No se pudo confirmar el commit exacto");
 const paths=git(cwd,["ls-tree","-rlz",sha,"--",...ROOTS]).toString("utf8").split("\0");
 let skipped=0,totalBytes=0;
 const selected=[];
 for(const raw of paths){
  const row=/^(\d+) blob ([a-f0-9]{40}) +([0-9]+)\t(.+)$/u.exec(raw);
  if(!row||!eligible(row[4]))continue;
  const [,_mode,id,sizeText,p]=row,size=Number(sizeText);
  if((_mode!=="100644"&&_mode!=="100755")||!Number.isSafeInteger(size)||
   size>MAX_FILE||selected.length>=MAX_FILES||totalBytes+size>MAX_INPUT){skipped++;continue;}
  totalBytes+=size;selected.push({p,id,size});
 }
 const response=selected.length?git(cwd,["cat-file","--batch"],Buffer.from(selected.map(x=>sha+":"+x.p+"\n").join(""))):Buffer.alloc(0);
 let start=0;
 const files=selected.map(expected=>{
  const nl=response.indexOf(10,start);
  if(nl<0||response.subarray(start,nl).toString()!==expected.id+" blob "+expected.size)throw Error("No coincide el blob Git observado");
  const content=response.subarray(nl+1,nl+1+expected.size);
  start=nl+1+expected.size+1;
  if(content.length!==expected.size||response[start-1]!==10)throw Error("Blob Git truncado");
  return {path:expected.p,body:content.toString("utf8")};
 });
 if(start!==response.length)throw Error("Respuesta Git no identificada");
 return {sha,files,skipped,bytes:totalBytes};
}

export function buildEvidenceIndex(files,{partial=false}={}){
 const blocks=[],postings=new Map();
 let limited=partial===true;
 corpus: for(const file of files){
  if(!eligible(file.path)||typeof file.body!=="string")throw Error("Archivo fuera del corpus de evidencia");
  const lines=file.body.split("\n"),pathTokens=lex(file.path);
  for(let i=0;i<lines.length;i+=22){
   const text=lines.slice(i,i+40).join("\n");
   if(!text.trim()){if(i+40>=lines.length)break;continue;}
   if(blocks.length>=MAX_BLOCKS){limited=true;break corpus;}
   const tokens=[...lex(text),...pathTokens,...pathTokens];
   const block={path:file.path,line:i+1,text,len:tokens.length},id=blocks.push(block)-1;
   const unique=new Map();
   for(const token of tokens)unique.set(token,(unique.get(token)??0)+1);
   for(const [token,count] of unique){
    let list=postings.get(token);if(!list){list=[];postings.set(token,list);}list.push([id,count]);
   }
   if(i+40>=lines.length)break;
  }
 }
 const avg=blocks.length?blocks.reduce((a,b)=>a+b.len,0)/blocks.length:1;
 return {blocks,postings,avg,limited};
}
function search(index,query){
 const tokens=[...new Set(lex(query))],hits=new Map();
 let total=0;
 for(const token of tokens){
  const rows=index.postings.get(token);
  if(!rows)continue;
  const idf=Math.log1p((index.blocks.length-rows.length+.5)/(rows.length+.5));total+=idf;
  for(const [id,tf] of rows){
   const row=hits.get(id)??{id,score:0,weight:0,matched:0};
   row.score+=idf*tf*2.2/(tf+1.2*(.25+.75*index.blocks[id].len/index.avg));row.weight+=idf;row.matched++;
   hits.set(id,row);
  }
 }
 if(!total)return [];
 return [...hits.values()].filter(r=>r.matched>=Math.min(2,tokens.length)&&r.weight/total>=.16)
  .sort((a,b)=>b.score-a.score||a.id-b.id).map(r=>index.blocks[r.id]);
}
const overlap=(a,b)=>a.path===b.path&&Math.abs(a.line-b.line)<=22;
const projection=({path,line,text})=>({path,line,text:text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Cf}\p{Zl}\p{Zp}]/gu,"�")});

/** El carril de equivalencias es manual y añadido. No desplaza ninguna fila literal. */
export function retrieveEvidence(index,query,{aliases=false}={}){
 if(!validQuery(query))throw Error("Consulta de evidencia no válida");
 const literal=[],suggestions=[];
 let bytes=0;
 function add(row,to){
  if(literal.some(other=>overlap(row,other))||suggestions.some(other=>overlap(row,other)))return false;
  const value=projection(row),needed=Buffer.byteLength(JSON.stringify(value))+1;
  if(bytes+needed>BYTE_LIMIT-4)return false;
  bytes+=needed;to.push(value);return true;
 }
 for(const row of search(index,query)){if(literal.length>=6)break;add(row,literal);}
 const route=aliases&&index.limited?{state:"indice-parcial"}:aliases?planEvidenceAlias(query):{state:"no-solicitado"};
 if(route.state==="equivalencia")
  for(const row of search(index,route.query)){if(suggestions.length>=2)break;add(row,suggestions);}
 return {literal,suggestions,consideration:route.state,rule:route.rule??null,resultBytes:bytes,indexPartial:index.limited,evidenceOnly:true};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const args=process.argv.slice(2),split=args.indexOf("--");
  if(split<0||args.length!==split+2)throw Error("Uso: npm run --silent evidencia:buscar -- [--sinonimos] [--sha <sha>] -- 'consulta'");
  const options=args.slice(0,split),query=args[split+1];
  let revision,aliases=false;
  while(options.length){
   const value=options.shift();
   if(value==="--sha"&&revision===undefined&&options.length)revision=options.shift();
   else if(value==="--sinonimos"&&!aliases)aliases=true;
   else throw Error("Opción de búsqueda no válida");
  }
  if(!validQuery(query))throw Error("Consulta de evidencia no válida");
  const corpus=loadEvidenceCorpus(process.cwd(),revision);
  const hits=retrieveEvidence(buildEvidenceIndex(corpus.files,{partial:corpus.skipped>0}),query,{aliases});
  process.stdout.write(JSON.stringify({sha:corpus.sha,files:corpus.files.length,skipped:corpus.skipped,...hits},null,2)+"\n");
 }catch(error){console.error(error.message);process.exitCode=1;}
}
