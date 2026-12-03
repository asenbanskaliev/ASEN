import {createHash,createPublicKey} from "node:crypto";
import {constants as fs,closeSync,fsyncSync,lstatSync,openSync,readFileSync,writeSync} from "node:fs";
import {isAbsolute} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {verifySyntheticBinding} from "./t17-synthetic-conjunction.mjs";
import {SH,TREE} from "./native-delegated-pi-bridge.mjs";
export const BASE="https://api.github.com/repos/asenbanskaliev/ASEN";
export const REPO="asenbanskaliev/ASEN";
export const REF="refs/heads/feat/asen-equipo-E-E1-g2-t17-delegated-proof-179";
export const WORKFLOW=".github/workflows/t17-delegated-fixture.no-provider.yml";
export const COORD="coordination/asen-megatandas-20261125";
export const JOB="provider-free";
const stop=ok=>{if(!ok)throw Error("T17_SEAL_BLOCKED");};
const isHex=(s,n)=>typeof s==="string"&&s.length===n&&/^[a-f0-9]+$/u.test(s);
const intid=n=>Number.isSafeInteger(n)&&n>0?String(n):null;
const digits=v=>typeof v==="string"&&/^[1-9][0-9]{0,20}$/u.test(v);
const pathOf=grant=>`coordination/authorizations/t17-synthetic/${grant}.json`;
const sha256=x=>createHash("sha256").update(x).digest("hex");
export function makeT17Get({grant,runId,fetchPublic}={}){
 stop(isHex(grant,64)&&digits(runId)&&typeof fetchPublic==="function");
 const paths=new Set([
  `${BASE}/actions/runs/${runId}`,`${BASE}/actions/runs/${runId}/attempts/1/jobs`,`${BASE}/git/commits/${SH}`,
  `${BASE}/git/ref/heads/${COORD}`,
 ]);
 const content=`${BASE}/contents/${pathOf(grant)}?ref=`;
 return async (url,{signal}={})=>{
  stop(typeof url==="string");
  const u=new URL(url);
  stop(u.href===url&&u.protocol==="https:"&&u.hostname==="api.github.com"&&!u.username&&!u.password&&!u.port&&!u.hash&&
   (paths.has(url)||(url.startsWith(content)&&isHex(url.slice(content.length),40))));
  const deadline=signal?AbortSignal.any([signal,AbortSignal.timeout(3500)]):AbortSignal.timeout(3500);
  const x=await fetchPublic(url,{method:"GET",redirect:"error",cache:"no-store",credentials:"omit",signal:deadline,
   headers:{"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"asen-t17-synthetic-sealer"}});
  stop(x?.redirected!==true&&(!x.url||x.url===url));
  if(x.status===404&&url.startsWith(content)){void x.body?.cancel().catch(()=>{});return null;}
  stop(x.status===200&&x.body&&/^application\/(?:vnd.github\+)?json\b/iu.test(x.headers.get("content-type")??""));
  const parts=[];let total=0;
  for await(const c of x.body){deadline.throwIfAborted();total+=c.byteLength;stop(total<=262144);parts.push(c);}
  const s=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts));
  return JSON.parse(s);
 };
}
export function localIdentity(env){
 stop(env&&env.GITHUB_REPOSITORY===REPO&&env.GITHUB_EVENT_NAME==="push"&&env.GITHUB_REF===REF&&env.GITHUB_JOB===JOB&&
  env.GITHUB_WORKFLOW_REF===REPO+"/"+WORKFLOW+"@"+REF&&env.GITHUB_RUN_ATTEMPT==="1"&&digits(env.GITHUB_RUN_NUMBER)&&
  digits(env.GITHUB_RUN_ID)&&isHex(env.GITHUB_SHA,40)&&env.GITHUB_SHA===env.GITHUB_WORKFLOW_SHA&&
  !Object.keys(env).some(k=>/(TOKEN|API_KEY|PASSWORD|SECRET|CREDENTIAL|PROXY)/iu.test(k)));
 return {repository:REPO,ref:REF,workflowPath:WORKFLOW,workflowSha:env.GITHUB_WORKFLOW_SHA,runId:env.GITHUB_RUN_ID,
  runNumber:env.GITHUB_RUN_NUMBER,attempt:"1",candidateSha:SH,tree:TREE};
}
export function observeT17({local,run,jobs,candidate}={}){
 stop(local&&run?.repository?.full_name===REPO&&run.head_repository?.full_name===REPO&&run.event==="push"&&
  run.path===WORKFLOW&&"refs/heads/"+run.head_branch===REF&&run.head_sha===local.workflowSha&&intid(run.id)===local.runId&&
  intid(run.run_number)===local.runNumber&&run.run_attempt===1&&run.status==="in_progress"&&intid(run.workflow_id)&&
  jobs?.total_count===1&&Array.isArray(jobs.jobs)&&jobs.jobs.length===1&&candidate?.sha===SH&&candidate.tree?.sha===TREE);
 const j=jobs.jobs[0];
 stop(j?.name===JOB&&intid(j.run_id)===local.runId&&j.run_attempt===1&&j.status==="in_progress"&&intid(j.id)&&
  (!j.head_sha||j.head_sha===local.workflowSha));
 return Object.freeze({...local,workflowId:intid(run.workflow_id),jobId:intid(j.id)});
}
export async function makeSeal({env,grant,nonce,publicKeyPem,pinnedKeyDigest,fetchPublic,now=Date.now,maxWaitMs=7500,delayMs=400}={}){
 const local=localIdentity(env);
 stop(isHex(grant,64)&&isHex(nonce,64)&&grant!==nonce&&typeof publicKeyPem==="string"&&publicKeyPem.length<=256&&
  isHex(pinnedKeyDigest,64)&&sha256(publicKeyPem)===pinnedKeyDigest&&createPublicKey(publicKeyPem).asymmetricKeyType==="ed25519"&&
  Number.isInteger(maxWaitMs)&&maxWaitMs>0&&maxWaitMs<=8000&&Number.isInteger(delayMs)&&delayMs>0&&delayMs<=500);
 const get=makeT17Get({grant,runId:local.runId,fetchPublic});
 const [run,jobs,candidate]=await Promise.all([
  get(`${BASE}/actions/runs/${local.runId}`),get(`${BASE}/actions/runs/${local.runId}/attempts/1/jobs`),get(`${BASE}/git/commits/${SH}`),
 ]);
 const observed=observeT17({local,run,jobs,candidate});
 const stopAt=performance.now()+maxWaitMs;
 while(performance.now()<stopAt){
  const remaining=Math.max(1,Math.trunc(stopAt-performance.now()));
  const signal=AbortSignal.timeout(remaining);
  const ref=await get(`${BASE}/git/ref/heads/${COORD}`,{signal});
  stop(ref?.ref==="refs/heads/"+COORD&&ref?.object?.type==="commit"&&isHex(ref.object.sha,40));
  const path=pathOf(grant);
  const f=await get(`${BASE}/contents/${path}?ref=${ref.object.sha}`,{signal});
  if(f!==null){
   stop(f?.path===path&&f.type==="file"&&f.encoding==="base64"&&Number.isSafeInteger(f.size)&&f.size>0&&f.size<=8192
    &&typeof f.content==="string"&&f.content.length<=12000&&isHex(f.sha,40));
   const b64=f.content.replace(/[\r\n]/gu,"");const bytes=Buffer.from(b64,"base64");
   stop(bytes.length===f.size&&bytes.toString("base64")===b64&&
    createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex")===f.sha);
   const signed=JSON.parse(new TextDecoder("utf8",{fatal:true}).decode(bytes));
   // Arm and bind are outside the runner; only a terminal signed T17 envelope is accepted.
   stop(signed?.payload?.grant===grant&&signed.payload.nonce===nonce);
   verifySyntheticBinding({signed,observed,publicKeyPem,now:now()});
   return {observed,signed};
  }
  await new Promise(resolve=>setTimeout(resolve,Math.min(delayMs,remaining)));
 }
 throw Error("T17_SEAL_BLOCKED");
}
async function main(){
 const [output,pub,grant,nonce,digest]=process.argv.slice(2);
 stop(typeof output==="string"&&isAbsolute(output)&&typeof pub==="string"&&isAbsolute(pub));
 const st=lstatSync(pub);
 stop(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o022)===0&&st.size>0&&st.size<=256);
 const seal=await makeSeal({env:process.env,grant,nonce,pinnedKeyDigest:digest,publicKeyPem:readFileSync(pub,"utf8"),fetchPublic:fetch});
 const bytes=Buffer.from(JSON.stringify(seal)+"\n","utf8");
 const fd=openSync(output,fs.O_WRONLY|fs.O_CREAT|fs.O_EXCL|fs.O_NOFOLLOW,0o600);
 try{stop(writeSync(fd,bytes,0,bytes.length)===bytes.length);fsyncSync(fd);}finally{closeSync(fd);}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{await main();}catch{console.error("T17_PROVIDER_FREE_EXTERNAL_SEAL_BLOCKED");process.exitCode=1;}
}

