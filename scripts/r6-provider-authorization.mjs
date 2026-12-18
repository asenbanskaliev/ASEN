import {MODEL,PI_VERSION,MAX_OUTPUT_TOKENS,MODES,SYSTEMS,upstreamBody,admitResponse,sha256} from "./r6-provider-relay.mjs";
const REPO="asenbanskaliev/ASEN",OWNER="asenbanskaliev";
const BRANCHES=new Map([
 [212,["work/asen-r6-pi18-relay-20261216","work/asen-r4-real-repetible-20261216"]],
 [208,["work/asen-candidato-integral-20261216","work/asen-r3-host-diario-20261209"]]
]);
const GATES=[
 ["CI",".github/workflows/ci.yml"],["Release Gate",".github/workflows/release-gate.yml"],
 ["R6 Pi 1.8 con relé simulado",".github/workflows/asen-r6-pi18-relay.yml"]
];
const PLATFORM_JOBS=["modos (ubuntu-24.04)","modos (windows-latest)","modos (macos-latest)","matriz"];
const REAL_PATH=".github/workflows/asen-r6-live.yml";
const denied=reason=>({status:"blocked",reason,authorizedToExecute:false,realProviderRequests:0,globalFull:false});
const date=value=>typeof value==="string"?Date.parse(value):NaN;

// Contrato declarativo para el futuro anfitrión. La evidencia de cuenta no se
// obtiene de una etiqueta ni de las tarifas anunciadas; deberá verificarse
// externamente. No crea una autorización ejecutable ni consulta proveedores.
export function inspectR6Authorization({pull,run,event,history,labJobs,accountReceipt,platform}={}){
 const sha=pull?.head?.sha,refs=BRANCHES.get(pull?.number);
 if(!/^[a-f0-9]{40}$/u.test(sha??"")||!refs||pull.state!=="open"||pull.head?.ref!==refs[0]||
  pull.base?.ref!==refs[1]||pull.head?.repo?.full_name!==REPO||pull.base?.repo?.full_name!==REPO)return denied("candidate");
 const label="asen-r6-"+sha;
 if(event?.action!=="labeled"||event?.label?.name!==label||event?.sender?.login!==OWNER||
  event?.repository?.full_name!==REPO||event?.pull_request?.number!==pull.number||event?.pull_request?.head?.sha!==sha||
  !Array.isArray(pull.labels)||!pull.labels.some(l=>l?.name===label)||
  run?.actor?.login!==OWNER||run.event!=="pull_request"||run.run_attempt!==1||run.path!==REAL_PATH||
  run.name!=="R6 NVIDIA real aislado"||!Number.isSafeInteger(run.id)||run.id<1||
  run.head_sha!==sha||run.head_branch!==refs[0]||!Number.isFinite(date(run.created_at)))return denied("authorization");
 if(!Array.isArray(history?.workflow_runs)||history.total_count!==history.workflow_runs.length)return denied("inventory");
 let lab;
 for(const [name,path] of GATES){
  const matching=history.workflow_runs.filter(r=>r?.name===name&&r.path===path&&r.head_sha===sha&&
   r.head_branch===refs[0]&&Number.isSafeInteger(r.id)&&date(r.created_at)<date(run.created_at));
  const latest=matching.sort((a,b)=>b.id-a.id)[0];
  if(!latest||latest.status!=="completed"||latest.conclusion!=="success"||
   !(date(latest.updated_at)<date(run.created_at)))return denied("gate");
  if(name===GATES[2][0])lab=latest;
 }
 if(labJobs?.runId!==lab.id||!Array.isArray(labJobs.jobs)||labJobs.total_count!==labJobs.jobs.length||
   labJobs.jobs.length!==PLATFORM_JOBS.length||!PLATFORM_JOBS.every(name=>labJobs.jobs.filter(j=>j?.name===name&&j.conclusion==="success").length===1))return denied("matrix");
 const steps=labJobs.jobs.filter(j=>j?.name!=="matriz");
 if(!steps.every(j=>j.steps?.some(s=>s.name==="Cuatro procesos Pi reales sin proveedor externo"&&s.conclusion==="success"))||
  !labJobs.jobs.find(j=>j?.name==="modos (ubuntu-24.04)")?.steps?.some(s=>s.name==="Comprobar separación Linux del futuro anfitrión sin credenciales"&&s.conclusion==="success")||
  !labJobs.jobs.find(j=>j?.name==="matriz")?.steps?.some(s=>s.name==="Exigir doce celdas exclusivas del candidato"&&s.conclusion==="success"))return denied("matrix");
 if(accountReceipt?.candidateSha!==sha||accountReceipt?.model!==MODEL||accountReceipt?.endpoint!=="https://integrate.api.nvidia.com/v1/chat/completions"||
   accountReceipt?.mode!=="incremental-zero"||accountReceipt?.verificationSource!=="owner-account-console"||
   !Number.isFinite(date(accountReceipt.verifiedAt))||date(accountReceipt.verifiedAt)>date(run.created_at)||
   date(run.created_at)-date(accountReceipt.verifiedAt)>24*60*60*1000)return denied("account");
 if(!SYSTEMS.includes(platform))return denied("platform");
 if(platform!=="linux")return denied("identity-adapter-not-implemented");
 return {status:"prepared-not-activated",candidateSha:sha,platform,model:MODEL,piVersion:PI_VERSION,
  maxRequestsPerCell:1,maxPlatformRequests:MODES.length,maxRequiredRequests:MODES.length*SYSTEMS.length,
  maxOutputTokensPerRequest:MAX_OUTPUT_TOKENS,maxPlatformOutputTokens:MAX_OUTPUT_TOKENS*MODES.length,
  maxRequiredOutputTokens:MAX_OUTPUT_TOKENS*MODES.length*SYSTEMS.length,
  accountReceiptPresent:true,billingVerifiedByWorkflow:false,authorizedToExecute:false,realProviderRequests:0,globalFull:false};
}

export function verifyLinuxChildIdentity({platform,uid,gid,groups,noNewPrivileges,effectiveCapabilities,environmentNames}={}){
 return platform==="linux"&&uid===65534&&gid===65534&&Array.isArray(groups)&&groups.every(g=>g===65534)&&
  noNewPrivileges===true&&effectiveCapabilities==="0"&&Array.isArray(environmentNames)&&
  environmentNames.every(name=>typeof name==="string"&&!/API_KEY|(?:^|_)TOKEN(?:$|_)|(?:^|_)SECRET(?:$|_)|OAUTH/iu.test(name));
}

// El anfitrión con la clave recibe exclusivamente este mensaje IPC fijo.
// Aun si el hijo manipula su relé local, no llega un segundo mensaje a NVIDIA.
export function createR6HostCell({transport}){
 if(typeof transport!=="function")throw Error("Falta transporte acotado");
 let attempts=0,phase="initial",http=null,result=null;
 return {
  async request(body){
   if(phase!=="initial"||JSON.stringify(body)!==JSON.stringify(upstreamBody())){phase="blocked";return null;}
   phase="sending";attempts++;
   try{
    const observed=await transport(upstreamBody());
    http=Number.isInteger(observed?.status)?observed.status:null;
    const valid=admitResponse(observed);
    if(phase!=="sending"||!valid){phase="blocked";return null;}
    result=valid;phase="complete";
    return {status:200,body:{model:valid.model,choices:[{finish_reason:"stop",message:{role:"assistant",content:valid.text}}],
     usage:{total_tokens:valid.tokens}}};
   }catch{phase="blocked";return null;}
  },
  invalidate(){phase="blocked";},
  receipt(){return {phase,attempts,http,model:result?.model??null,totalTokens:result?.tokens??null,responseSha256:result?sha256(result.text):null};}
 };
}
