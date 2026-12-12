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

async function github(path){
 const r=await fetch("https://api.github.com/repos/"+repo+path,{redirect:"error",cache:"no-store",
   headers:{Accept:"application/vnd.github+json","User-Agent":"ASEN-R4-run-context"},
   signal:AbortSignal.timeout(10_000)});
 if(r.status!==200||!r.body)throw Error();
 const reader=r.body.getReader(), chunks=[];
 let size=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>524_288)throw Error();
   chunks.push(value);
  }
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,size)));
 }finally{void reader.cancel().catch(()=>{});}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 let receipt=blocked("github-evidence-unavailable");
 try{
   const env=process.env;
   if(env.GITHUB_ACTIONS==="true"&&runNumber(env.GITHUB_RUN_ID)&&env.GITHUB_EVENT_PATH){
    const event=JSON.parse(readFileSync(env.GITHUB_EVENT_PATH,"utf8"));
    const [pull,run]=await Promise.all([github("/pulls/201"),github("/actions/runs/"+env.GITHUB_RUN_ID)]);
    receipt=inspectR4GitHubRunContext({env,event,pull,run,treeSha:process.argv[2]});
   }
 }catch{/* No publicar respuestas o rutas internas. */}
 console.log(JSON.stringify(receipt));
 if(receipt.status!=="context-verified")process.exitCode=1;
}
