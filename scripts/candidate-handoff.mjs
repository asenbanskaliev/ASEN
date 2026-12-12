import {open} from "node:fs/promises";
import {constants} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const repo="asenbanskaliev/ASEN",web="https://github.com/"+repo;
const maxBytes=3*1024*1024,sha=/^[a-f0-9]{40}$/u,ref=/^[A-Za-z0-9][A-Za-z0-9/_.-]{0,255}$/u;
const historicalT06Pr=161;
const integer=value=>Number.isSafeInteger(value)&&value>0;
const timestamp=value=>typeof value==="string"&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/u.test(value)&&Number.isFinite(Date.parse(value));
const gates=[
 ["ci-rapida.yml","CI rápida","focal"],
 ["ci.yml","CI completa","integración"],
 ["release-gate.yml","Release Gate","paquete"],
 ["pi-reference-1_8.yml","Pi 1.8 exacto","Pi sin modelos"],
 ["asen-r3-host-sin-proveedores.yml","R3 sin proveedores","flujo de laboratorio"],
];
const stateNames={passed:"Pasó",failed:"Falló",pending:"Pendiente",skipped:"Omitido",
 missing:"Sin evidencia en el listado",conflict:"Evidencia contradictoria",unknown:"Sin resultado concluyente",
 cancelled:"Cancelado, sin veredicto",action_required:"Bloqueado, requiere actuación"};
const summaryLabels=[["failed","Fallidos"],["cancelled","Cancelados"],["action_required","Bloqueados"],
 ["pending","En curso"],["skipped","Omitidos"],["missing","Sin evidencia"],["conflict","Contradictorios"],["unknown","Inconcluyentes"]];
const optKey=([file])=>".github/workflows/"+file;
const gatePaths=new Set(gates.map(optKey));
const ghStatus=(item)=>{
 if(["queued","in_progress","requested","waiting","pending"].includes(item.status))return "pending";
 if(item.status!=="completed")return "unknown";
 if(item.conclusion==="success")return "passed";
 if(item.conclusion==="skipped")return "skipped";
 if(["failure","timed_out","startup_failure","action_required","cancelled","stale"].includes(item.conclusion))return "failed";
 return "unknown";
};

function identity(pr){
 if(!integer(pr?.number)||!sha.test(pr.head?.sha??"")||!sha.test(pr.base?.sha??"")||
  !ref.test(pr.head?.ref??"")||pr.head.repo?.full_name!==repo||pr.base.repo?.full_name!==repo||
  !["open","closed"].includes(pr.state))throw Error("La identidad de la PR de ASEN no es verificable");
 return {pr:pr.number,sha:pr.head.sha,baseSha:pr.base.sha,branch:pr.head.ref,prState:pr.state};
}
const compareRuns=(a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id-a.id||b.run_attempt-a.run_attempt;

/** Proyección de observaciones; no importa diarios, tokens, logs ni permisos. */
export function buildCandidateHandoff({pr,runs,reviews,observedAt,source="snapshot",unavailable=[]}){
 const candidate=identity(pr);
 if(!timestamp(observedAt)||(source!=="snapshot"&&source!=="github-public")||
  !Array.isArray(runs?.workflow_runs)||runs.workflow_runs.length>100||
  !Number.isSafeInteger(runs.total_count)||runs.total_count<runs.workflow_runs.length||
  !Array.isArray(reviews)||reviews.length>100||!Array.isArray(unavailable)||unavailable.some(x=>x!=="runs"&&x!=="reviews"))
  throw Error("No se pudo interpretar la observación de GitHub");
 const ignored={otherCandidate:0,wrongSource:0,unverified:0};
 const buckets=new Map(),unverified=new Set();
 for(const item of runs.workflow_runs){
  if(!gatePaths.has(item?.path))continue;
  if(item.repository?.full_name!==repo||item.head_repository?.full_name!==repo||
   item.event!=="pull_request"||item.head_branch!==candidate.branch){ignored.wrongSource++;continue;}
  if(item.head_sha!==candidate.sha){ignored.otherCandidate++;continue;}
  const associations=Array.isArray(item.pull_requests)?item.pull_requests:[];
  if(associations.length&&!associations.some(p=>p?.number===candidate.pr&&
   (p.base?.sha===undefined||p.base.sha===candidate.baseSha))){ignored.wrongSource++;continue;}
  if(!integer(item.id)||!integer(item.run_attempt)||!timestamp(item.created_at)){
   ignored.unverified++;unverified.add(item.path);continue;
  }
  const matches=buckets.get(item.path)??[];matches.push(item);buckets.set(item.path,matches);
 }
 const rows=gates.map((gate)=>{
  const candidates=buckets.get(optKey(gate))??[];
  const item=candidates.sort(compareRuns)[0];
  const base={gate:gate[1],coverage:gate[2]};
  if(unverified.has(optKey(gate)))return {...base,state:"unknown",run:null};
  if(!item)return {...base,state:"missing",run:null};
  const peers=candidates.filter(other=>other.id===item.id&&other.run_attempt===item.run_attempt);
  const state=peers.some(other=>other.status!==item.status||other.conclusion!==item.conclusion||
   other.created_at!==item.created_at)?"conflict":ghStatus(item);
  // El motivo complementa el diagnóstico; ambos siguen bloqueando como failed.
  const reason=state==="failed"&&["cancelled","action_required"].includes(item.conclusion)?{reason:item.conclusion}:{};
  return {...base,state,...reason,run:{id:item.id,attempt:item.run_attempt,url:web+"/actions/runs/"+item.id+"/attempts/"+item.run_attempt}};
 });
 const robotReviews=reviews.filter(review=>review?.user?.login==="coderabbitai[bot]"&&review.commit_id===candidate.sha&&
  integer(review.id)&&timestamp(review.submitted_at)&&["COMMENTED","APPROVED","CHANGES_REQUESTED"].includes(review.state))
  .sort((a,b)=>Date.parse(b.submitted_at)-Date.parse(a.submitted_at)||b.id-a.id);
 // Un comentario posterior no reemplaza una decisión observada del mismo SHA.
 const robot=robotReviews.find(review=>review.state!=="COMMENTED")??robotReviews[0];
 const review=unavailable.includes("reviews")?{state:"unavailable",kind:null,url:null}:robot?{state:"observed",kind:robot.state,url:web+"/pull/"+candidate.pr+"#pullrequestreview-"+robot.id}:
  {state:"not-observed",kind:null,url:null};
 const checksPartial=unavailable.includes("runs")||runs.total_count>runs.workflow_runs.length||ignored.unverified>0;
 // La observación de CodeRabbit es complementaria, nunca sustituye un recibo de ASEN.
 const reviewPartial=unavailable.includes("reviews")||reviews.length===100;
 const partial=checksPartial||reviewPartial;
 const next=candidate.prState==="closed"?"Revisar el estado de la PR antes de continuar.":
  rows.some(row=>row.state==="failed"||row.state==="conflict")?"Abrir la ejecución fallida o contradictoria y comprobar su diagnóstico.":
  review.kind==="CHANGES_REQUESTED"?"Resolver los cambios solicitados en la revisión del SHA actual antes de considerar el cierre.":
  checksPartial?"Completar el listado de controles antes de evaluar lo que falta.":
  rows.some(row=>row.state==="pending")?"Esperar los controles en curso; no duplicarlos.":
  rows.some(row=>row.state!=="passed")?"Comprobar por qué faltan controles concluyentes del mismo SHA.":
  candidate.pr===historicalT06Pr?"Consultar la guarda histórica T06 de esta PR; el expediente no verifica la autorización.":
  "Comprobar el recibo de revisión independiente de ASEN del SHA actual y las pruebas integrales antes de aceptar.";
 return {schema:"asen.candidate-handoff/v1",candidate,observation:{source,at:observedAt,partial,unavailable:[...new Set(unavailable)]},
  controls:rows,review,ignored,next,acceptance:"not-evaluated",globalFull:false,automaticMerge:false};
}

async function boundedResponse(response){
 if(!response.ok||!response.body)throw Error("GitHub no devolvió evidencia (HTTP "+response.status+")");
 const reader=response.body.getReader(),blocks=[];let total=0;
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;
   total+=value.byteLength;if(total>maxBytes)throw Error("La observación supera el límite de lectura");blocks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(blocks).toString("utf8"));
 }finally{await reader.cancel().catch(()=>{});}
}

/** Sin token, sólo GET al repositorio público, con nueva comprobación de HEAD. */
export async function collectCandidateHandoff(number,{request=fetch,now=()=>new Date().toISOString()}={}){
 if(!integer(number))throw Error("Número de PR no válido");
 let calls=0;
 const get=async endpoint=>{
  calls++;
  const response=await request("https://api.github.com/repos/"+repo+"/"+endpoint,{
   method:"GET",redirect:"error",signal:AbortSignal.timeout(10000),headers:{accept:"application/vnd.github+json"}});
  return boundedResponse(response);
 };
 const route="pulls/"+number,pr=await get(route),before=identity(pr);
 if(before.pr!==number)throw Error("GitHub devolvió otra PR");
 const [runs,reviews]=await Promise.allSettled([
  get("actions/runs?event=pull_request&head_sha="+before.sha+"&per_page=100"),
  get(route+"/reviews?per_page=100"),
 ]);
 if(JSON.stringify(identity(await get(route)))!==JSON.stringify(before))
  throw Error("La PR cambió durante la consulta; no se ha emitido el expediente");
 return {...buildCandidateHandoff({pr,runs:runs.status==="fulfilled"?runs.value:{total_count:0,workflow_runs:[]},
  reviews:reviews.status==="fulfilled"?reviews.value:[],observedAt:now(),source:"github-public",
  unavailable:[...(runs.status==="rejected"?["runs"]:[]),...(reviews.status==="rejected"?["reviews"]:[])]}),requests:calls};
}

export function formatCandidateHandoff(report){
 const {candidate,observation,controls,review,ignored}=report;
 const reviewLabel=review.kind==="CHANGES_REQUESTED"?"cambios solicitados":review.kind==="APPROVED"?"aprobación observada":"comentario observado";
 const reviewScope=candidate.pr===historicalT06Pr?" (la guarda histórica T06 se verifica por separado)":" (complemento opcional)";
 const counts=new Map();
 for(const row of controls){
  const reason=row.reason??row.state;
  counts.set(reason,(counts.get(reason)??0)+1);
 }
 const summary=[(counts.get("passed")??0)+"/"+controls.length+" controles superados",
  ...summaryLabels.filter(([state])=>counts.has(state)).map(([state,label])=>label+": "+counts.get(state))].join(" · ");
 return [
  "# Expediente de ASEN · PR #"+candidate.pr,"",
  "- Candidato: `"+candidate.sha+"` · base: `"+candidate.baseSha+"`.",
  "- Consultado: "+observation.at+" · "+(observation.source==="github-public"?"GitHub público":"instantánea aportada, no autenticada")+
   (observation.partial?" · listado parcial":"")+".",
  "- Resumen: "+summary+".",
  "- Este informe no acepta cambios, no fusiona y no acredita un Writer real.","",
  "| Control | Estado | Evidencia |","|---|---|---|",
  ...controls.map(row=>"| "+row.gate+" ("+row.coverage+") | "+stateNames[row.reason??row.state]+" | "+
   (row.run?"[Intento "+row.run.attempt+"]("+row.run.url+")":"Sin enlace vigente")+" |"),
  "",
  review.url?"- CodeRabbit: "+reviewLabel+"; [revisión del SHA actual]("+review.url+"); no equivale a aceptación"+reviewScope+".":review.state==="unavailable"?"- CodeRabbit: no se pudo consultar la lista de revisiones"+reviewScope+".":"- CodeRabbit: no se observó revisión del SHA actual en el listado"+reviewScope+".",
  "- Ejecuciones descartadas: "+ignored.otherCandidate+" de otro SHA, "+ignored.wrongSource+" de otro ámbito, "+ignored.unverified+" incompletas.",
  "- Siguiente paso: "+report.next,"",
 ].join("\n");
}

async function readSnapshot(file){
 const h=await open(path.resolve(file),constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
 try{
  const meta=await h.stat();if(!meta.isFile()||meta.size>maxBytes)throw Error("Instantánea no válida");
  const buffer=Buffer.alloc(meta.size+1),{bytesRead}=await h.read(buffer,0,buffer.length,0);
  if(bytesRead!==meta.size)throw Error("La instantánea cambió");
  return JSON.parse(buffer.subarray(0,bytesRead).toString("utf8"));
 }finally{await h.close();}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [mode,value,format,...rest]=process.argv.slice(2);
 try{
  if(!value||rest.length||(format!==undefined&&format!=="--json"))throw Error("Uso: node scripts/candidate-handoff.mjs --pr <n> | --snapshot <archivo.json> [--json]");
  const report=mode==="--pr"?await collectCandidateHandoff(Number(value)):
   mode==="--snapshot"?buildCandidateHandoff({...await readSnapshot(value),source:"snapshot"}):undefined;
  if(!report)throw Error("Se necesita --pr o --snapshot");
  process.stdout.write(format==="--json"?JSON.stringify(report,null,2)+"\n":formatCandidateHandoff(report));
 }catch(error){console.error(error instanceof SyntaxError?"JSON malformado":error.message);process.exitCode=1;}
}
