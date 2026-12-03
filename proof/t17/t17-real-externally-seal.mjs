// No-key GitHub read-only seal. Deliberately cannot contact the provider.
import {parseStrictJson} from "./t17-strict-json.mjs";
import {createHash} from "node:crypto";
import {constants as fs,closeSync,fsyncSync,lstatSync,openSync,readFileSync,writeSync} from "node:fs";
import {isAbsolute} from "node:path";
import {pathToFileURL} from "node:url";
import {verifyRealT17Authorization,requireRealRemaining} from "./t17-real-delegated-grant.mjs";
import {SH,TREE} from "./native-delegated-pi-bridge.mjs";
const BASE="https://api.github.com/repos/asenbanskaliev/ASEN",REPO="asenbanskaliev/ASEN";
const REF="refs/heads/feat/asen-equipo-E-E1-g2-t17-real-delegated-v3b";
const COORD="coordination/asen-megatandas-20261125";
const WORKFLOW=".github/workflows/t17-real-delegated-v3b.yml",JOB="delegated-fixture";
const diagnosticCodes=new Set(["LOCAL_IDENTITY","PUBLIC_API_FETCH","PUBLIC_API_REDIRECT","PUBLIC_API_HTTP_403","PUBLIC_API_HTTP_404",
 "PUBLIC_API_HTTP_429","PUBLIC_API_HTTP_OTHER","PUBLIC_API_JSON","PUBLIC_API_SIZE","RUN_TUPLE","JOB_TUPLE",
 "SUBJECT_TUPLE","REGISTRY_REF","REGISTRY_TIMEOUT","SIGNED_FILE","SIGNED_SIGNATURE_OR_TTL","PRIVATE_OUTPUT","UNCLASSIFIED"]);
class Blocked extends Error{
 constructor(code){super("T17_REAL_PREFLIGHT_BLOCKED");this.code=diagnosticCodes.has(code)?code:"UNCLASSIFIED";}
}
const need=(v,code)=>{if(!v)throw new Blocked(code);};
export const safeDiagnostic=e=>e instanceof Blocked&&diagnosticCodes.has(e.code)?e.code:"UNCLASSIFIED";
const httpCode=s=>[403,404,429].includes(s)?"PUBLIC_API_HTTP_"+s:"PUBLIC_API_HTTP_OTHER";
const hex=(v,n)=>typeof v==="string"&&v.length===n&&/^[a-f0-9]+$/u.test(v);
const id=v=>Number.isSafeInteger(v)&&v>0?String(v):null;
const digits=v=>typeof v==="string"&&/^[1-9][0-9]{0,20}$/u.test(v);
export function createRealReadOnlyClient({runId,grantId,fetchPublic}={}){
 need(digits(runId)&&hex(grantId,64)&&typeof fetchPublic==="function");
 const path="coordination/authorizations/t17-real-delegated-v3/"+grantId+".json";
 const prefix=BASE+"/contents/"+path+"?ref=";
 const routes=new Set([BASE+"/actions/runs/"+runId,BASE+"/actions/runs/"+runId+"/attempts/1/jobs",BASE+"/git/commits/"+SH,
  BASE+"/git/ref/heads/"+COORD]);
 return async function get(url,signal){
  need(routes.has(url)||typeof url==="string"&&url.startsWith(prefix)&&hex(url.slice(prefix.length),40));
  const deadline=signal?AbortSignal.any([signal,AbortSignal.timeout(3500)]):AbortSignal.timeout(3500);
  let x;try{x=await fetchPublic(url,{method:"GET",redirect:"error",cache:"no-store",credentials:"omit",signal:deadline,
   headers:{Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"asen-t17-real-no-key-seal"}});}catch{throw new Blocked("PUBLIC_API_FETCH");}
  need(x?.redirected!==true&&(!x.url||x.url===url),"PUBLIC_API_REDIRECT");
  if(x.status===404&&url.startsWith(prefix))return null;
  need(x.status===200,httpCode(x.status));
  need(x.body&&/^application\/(?:vnd.github\+)?json\b/iu.test(x.headers.get("content-type")??""),"PUBLIC_API_JSON");
  const parts=[];let total=0;
  try{for await(const part of x.body){deadline.throwIfAborted();total+=part.byteLength;need(total<=262144,"PUBLIC_API_SIZE");parts.push(part);}}
  catch(e){if(e instanceof Blocked)throw e;throw new Blocked("PUBLIC_API_FETCH");}
  try{return parseStrictJson(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts)));}
  catch{throw new Blocked("PUBLIC_API_JSON");}
 };
}
function exactLocal(env){
 need(env.GITHUB_REPOSITORY===REPO&&env.GITHUB_EVENT_NAME==="push"&&env.GITHUB_REF===REF&&env.GITHUB_JOB===JOB&&
  env.GITHUB_WORKFLOW_REF===REPO+"/"+WORKFLOW+"@"+REF&&env.GITHUB_RUN_ATTEMPT==="1"&&env.GITHUB_RUN_NUMBER==="1"&&env.GITHUB_ACTOR==="asenbanskaliev"&&env.GITHUB_TRIGGERING_ACTOR==="asenbanskaliev"&&
  digits(env.GITHUB_RUN_ID)&&hex(env.GITHUB_SHA,40)&&env.GITHUB_SHA===env.GITHUB_WORKFLOW_SHA&&
  !Object.keys(env).some(k=>/(TOKEN|API_KEY|PASSWORD|SECRET|CREDENTIAL|PROXY)/iu.test(k)),"LOCAL_IDENTITY");
 return {repo:REPO,ref:REF,workflowPath:WORKFLOW,workflowSha:env.GITHUB_SHA,runId:env.GITHUB_RUN_ID,runNumber:"1",attempt:"1",subjectSha:SH,tree:TREE};
}
export const REGISTRY_WAIT_MS=240_000, REGISTRY_POLL_MS=10_000;
export async function provisionRealSeal({env,grantId,nonce,pinnedKeyPem,pinnedKeySha256,previousSyntheticKeySha256,
 fetchPublic,now=Date.now,mono=()=>performance.now(),pause=ms=>new Promise(r=>setTimeout(r,ms)),maxWaitMs=REGISTRY_WAIT_MS}={}){
 const here=exactLocal(env);
 need(hex(nonce,64)&&nonce!==grantId&&Number.isInteger(maxWaitMs)&&maxWaitMs>0&&maxWaitMs<=REGISTRY_WAIT_MS&&typeof mono==="function"&&typeof pause==="function");
 const expire=mono()+maxWaitMs;
 const requestSignal=()=>{const left=Math.floor(expire-mono());need(left>0,"REGISTRY_TIMEOUT");return AbortSignal.timeout(left);};
 const get=createRealReadOnlyClient({runId:here.runId,grantId,fetchPublic});
 const first=requestSignal();
 const [run,jobs,candidate]=await Promise.all([
  get(BASE+"/actions/runs/"+here.runId,first),get(BASE+"/actions/runs/"+here.runId+"/attempts/1/jobs",first),get(BASE+"/git/commits/"+SH,first),
 ]);
 need(run?.repository?.full_name===REPO&&run.head_repository?.full_name===REPO&&run.event==="push"&&run.path===WORKFLOW&&
  "refs/heads/"+run.head_branch===REF&&run.head_sha===here.workflowSha&&id(run.id)===here.runId&&run.run_attempt===1&&run.run_number===1&&
  run.status==="in_progress"&&run.actor?.login==="asenbanskaliev"&&run.triggering_actor?.login==="asenbanskaliev"&&id(run.workflow_id),"RUN_TUPLE");
 need(candidate?.sha===SH&&candidate.tree?.sha===TREE,"SUBJECT_TUPLE");
 need(jobs?.total_count===1&&jobs.jobs?.length===1,"JOB_TUPLE");
 const j=jobs.jobs[0];
 need(j?.name===JOB&&id(j.run_id)===here.runId&&j.run_attempt===1&&j.status==="in_progress"&&id(j.id)&&(!j.head_sha||j.head_sha===here.workflowSha),"JOB_TUPLE");
 const observed={...here,workflowId:id(run.workflow_id),jobId:id(j.id)};
 const path="coordination/authorizations/t17-real-delegated-v3/"+grantId+".json";
 let previous="";
 const waitNext=async(start)=>{
  const left=Math.min(expire,start+REGISTRY_POLL_MS)-mono();
  if(left>0)await pause(left);
 };
 while(mono()<expire){
  const start=mono(),signal=requestSignal();
  const ref=await get(BASE+"/git/ref/heads/"+COORD,signal);
  need(ref?.ref==="refs/heads/"+COORD&&ref.object?.type==="commit"&&hex(ref.object.sha,40),"REGISTRY_REF");
  if(ref.object.sha===previous){await waitNext(start);continue;}
  previous=ref.object.sha;
  const file=await get(BASE+"/contents/"+path+"?ref="+ref.object.sha,signal);
  if(file===null){await waitNext(start);continue;}
  need(file.type==="file"&&file.path===path&&file.encoding==="base64"&&Number.isSafeInteger(file.size)&&file.size>0&&file.size<=8192&&
   typeof file.content==="string"&&file.content.length<=12000&&hex(file.sha,40),"SIGNED_FILE");
  const b64=file.content.replace(/[\r\n]/gu,""),bytes=Buffer.from(b64,"base64");
  need(bytes.length===file.size&&bytes.toString("base64")===b64&&createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex")===file.sha,"SIGNED_FILE");
  let signed;try{signed=parseStrictJson(new TextDecoder("utf-8",{fatal:true}).decode(bytes));}
  catch{throw new Blocked("SIGNED_FILE");}
  need(signed?.payload?.grantId===grantId&&signed.payload.nonce===nonce,"SIGNED_FILE");
  need(mono()<expire,"REGISTRY_TIMEOUT");
  const signedAt=now();
  try{const accepted=verifyRealT17Authorization({signed,observed,pinnedKeyPem,pinnedKeySha256,previousSyntheticKeySha256,now:signedAt});
  requireRealRemaining(accepted,35_000,signedAt);}catch{throw new Blocked("SIGNED_SIGNATURE_OR_TTL");}
  return {signed,observed,pinnedKeyPem,pinnedKeySha256,previousSyntheticKeySha256,coordinationCommit:ref.object.sha};
 }
 throw new Blocked("REGISTRY_TIMEOUT");
}
async function main(){
 const [out,pub,grantId,nonce,pinnedKeySha256,previousSyntheticKeySha256]=process.argv.slice(2);
 need(typeof out==="string"&&typeof pub==="string"&&isAbsolute(out)&&isAbsolute(pub),"PRIVATE_OUTPUT");
 const st=lstatSync(pub);need(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o022)===0&&st.size>0&&st.size<=256);
 const seal=await provisionRealSeal({env:process.env,grantId,nonce,pinnedKeyPem:readFileSync(pub,"utf8"),
  pinnedKeySha256,previousSyntheticKeySha256,fetchPublic:fetch});
 const b=Buffer.from(JSON.stringify(seal)+"\n","utf8");
 const fd=openSync(out,fs.O_WRONLY|fs.O_CREAT|fs.O_EXCL|fs.O_NOFOLLOW,0o600);
 try{need(writeSync(fd,b,0,b.length)===b.length);fsyncSync(fd);}finally{closeSync(fd);}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{await main();}catch(e){console.error("T17_REAL_PREFLIGHT_"+safeDiagnostic(e));process.exitCode=1;}
}

