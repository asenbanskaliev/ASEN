import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {R4_NVIDIA_CONTRACT as contract} from "./r4-nvidia-request.mjs";

const repo="asenbanskaliev/ASEN", branch="work/asen-r3-host-diario-20261209";
const base="work/asen-flujo-integracion-sin-proveedores-20261209";
const sha=x=>typeof x==="string"&&x.length===40&&/^[a-f0-9]{40}$/u.test(x);
const runNumber=x=>typeof x==="string"&&/^[1-9][0-9]{0,15}$/u.test(x)&&Number.isSafeInteger(Number(x));
const blocked=reason=>Object.freeze({status:"blocked",reason,canSend:false});

export function inspectR4GitHubRunContext({env,event,pull,run,treeSha}={}){
 const runId=env?.GITHUB_RUN_ID,candidateSha=env?.ASEN_EXPECTED_SHA,workflowSha=env?.GITHUB_WORKFLOW_SHA;
 if(!runNumber(runId)||!sha(candidateSha)||!sha(workflowSha)||!sha(treeSha)||
    env?.GITHUB_REPOSITORY!==repo||env?.GITHUB_EVENT_NAME!=="pull_request"||env?.GITHUB_RUN_ATTEMPT!=="1")
   return blocked("unexpected-action-context");
 const expectedHead=p=>p?.number===201&&p?.head?.repo?.full_name===repo&&p?.head?.ref===branch&&
   p?.head?.sha===candidateSha&&p?.base?.repo?.full_name===repo&&p?.base?.ref===base;
 if(!expectedHead(event?.pull_request)||!expectedHead(pull)||pull.state!=="open")return blocked("candidate-not-current");
 if(run?.id!==Number(runId)||run.event!=="pull_request"||run.run_attempt!==1||run.head_branch!==branch||
   run.repository?.full_name!==repo||run.head_repository?.full_name!==repo||
   run.head_sha!==candidateSha)
   return blocked("different-github-run");
 return Object.freeze({schema:"asen.r4.github-run-context/v1",status:"context-verified",repository:repo,pr:201,
   runId,attempt:1,candidateSha,treeSha,workflowSha,provider:contract.model,maxRequests:2,
   maxOutputTokens:contract.maxOutputTokens,realProviderRequests:0,canSend:false});
}

const evidenceFailure=(resource,stage,httpStatus)=>Object.freeze({
 ...blocked("github-evidence-unavailable"),resource,stage,...(httpStatus===undefined?{}:{httpStatus}),
});

export async function readR4GitHubEvidence(resource,runId,fetcher=fetch){
 if(resource!=="pull"&&(resource!=="run"||!runNumber(runId)))throw new TypeError("invalid-evidence-resource");
 const path=resource==="pull"?"/pulls/201":"/actions/runs/"+runId;
 let stage="connection";
 try{
  const r=await fetcher("https://api.github.com/repos/"+repo+path,{redirect:"error",cache:"no-store",
    headers:{Accept:"application/vnd.github+json","User-Agent":"ASEN-R4-run-context"},
    signal:AbortSignal.timeout(10_000)});
  if(r.status!==200){
   const limited=r.status===429||(r.status===403&&r.headers.get("x-ratelimit-remaining")==="0");
   return evidenceFailure(resource,limited?"rate-limit":"http",r.status);
  }
  stage="read";
  if(!r.body)return evidenceFailure(resource,stage);
  const reader=r.body.getReader(), chunks=[];
  let size=0;
  try{
   for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>524_288)return evidenceFailure(resource,"size");
    chunks.push(value);
   }
   stage="parse";
   return {data:JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,size)))};
  }finally{void reader.cancel().catch(()=>{});}
 }catch(error){
  return evidenceFailure(resource,error?.name==="TimeoutError"||error?.name==="AbortError"?"timeout":stage);
 }
}

export async function collectR4GitHubRunContext({env,event,treeSha},fetcher=fetch){
 if(!runNumber(env?.GITHUB_RUN_ID))return blocked("unexpected-action-context");
 const [pull,run]=await Promise.all([
  readR4GitHubEvidence("pull",env.GITHUB_RUN_ID,fetcher),
  readR4GitHubEvidence("run",env.GITHUB_RUN_ID,fetcher),
 ]);
 if(pull.status==="blocked")return pull;
 if(run.status==="blocked")return run;
 return inspectR4GitHubRunContext({env,event,pull:pull.data,run:run.data,treeSha});
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 let receipt=blocked("unexpected-action-context");
 try{
   const env=process.env;
   if(env.GITHUB_ACTIONS==="true"&&runNumber(env.GITHUB_RUN_ID)&&env.GITHUB_EVENT_PATH){
    const event=JSON.parse(readFileSync(env.GITHUB_EVENT_PATH,"utf8"));
    receipt=await collectR4GitHubRunContext({env,event,treeSha:process.argv[2]});
   }
 }catch{/* No publicar respuestas o rutas internas. */}
 console.log(JSON.stringify(receipt));
 if(receipt.status!=="context-verified")process.exitCode=1;
}
