// Trusted-only T16 controlled Directo broker. Production intentionally cannot
// arm in this commit. No dependency installs and no native product imports.
import assert from "node:assert/strict";
import {createHash,createPublicKey,verify} from "node:crypto";
import {constants,closeSync,fstatSync,fsyncSync,lstatSync,openSync,readFileSync,writeSync} from "node:fs";
import {request} from "node:https";
import {lookup} from "node:dns";
import {join} from "node:path";
import {MODEL,makeT16DirectHttpDecoder} from "./t16-direct-http-json.mjs";

const LIVE_ENABLED = false;
const EXTERNAL_T16_PUBLIC_KEY_PEM = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAEW0uplujEEzuo8Li/B2RvzCj62SsMoAOuo7UwVez6mg=\n-----END PUBLIC KEY-----\n";
const HOST = "integrate.api.nvidia.com";
const ENDPOINT = "/v1/chat/completions";
const EXPECTED_REPO = "asenbanskaliev/ASEN";
const EXPECTED_REF = "refs/heads/test/asen-t16-controlled-opt-in-20261203";
const EXPECTED_WORKFLOW = EXPECTED_REPO+"/.github/workflows/t16-controlled-opt-in.yml@"+EXPECTED_REF;
const LEASE_ORIGIN = "refs/heads/coordination/asen-t16-controlled-once-20261203";
const BODY_SHA = "cba4236a1e7c82270d0662486173fea2863265908b6597d8711eb2aec13b728c";
const BODY = Buffer.from(JSON.stringify({model:MODEL,messages:[
 {role:"system",content:"You are a calculator. Reply with the result as decimal digits only."},
 {role:"user",content:"Calcula 17 + 26. Responde solo con el número. No uses herramientas ni modifiques archivos."}
],stream:false,temperature:0,max_tokens:32}));
const ARMS=["asen","reference"];
const sha=x=>createHash("sha256").update(x).digest("hex");
const intString=x=>typeof x==="string"&&/^[1-9][0-9]{0,19}$/.test(x);
const hex=(x,n)=>typeof x==="string"&&x.length===n&&/^[a-f0-9]+$/u.test(x);
const actor=x=>typeof x==="string"&&/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/u.test(x);
const epoch=()=>Math.floor(Date.now()/1000);
const own=(x,k)=>Object.hasOwn(x,k);
const must=x=>{if(!x)throw Error("T16_POLICY_DENIED");};
const decode=makeT16DirectHttpDecoder("broker");

function scopeFrom(env) {
  must(env.GITHUB_REPOSITORY===EXPECTED_REPO&&env.GITHUB_REF===EXPECTED_REF&&env.GITHUB_WORKFLOW_REF===EXPECTED_WORKFLOW);
  must(env.GITHUB_EVENT_NAME==="push");
  must(env.GITHUB_RUN_ATTEMPT==="1"&&env.GITHUB_JOB==="broker"&&env.T16_LEASE_ORIGIN_REF===LEASE_ORIGIN);
  must(intString(env.GITHUB_RUN_ID)&&intString(env.GITHUB_ACTOR_ID));
  must(actor(env.GITHUB_ACTOR)&&env.GITHUB_ACTOR===env.GITHUB_TRIGGERING_ACTOR);
  must(hex(env.GITHUB_WORKFLOW_SHA,40)&&env.GITHUB_WORKFLOW_SHA===env.GITHUB_SHA);
  must(BODY.length===327&&sha(BODY)===BODY_SHA);
  return Object.freeze({repository:EXPECTED_REPO,workflowRef:EXPECTED_WORKFLOW,
    workflowSha:env.GITHUB_WORKFLOW_SHA,headSha:env.GITHUB_SHA,runId:env.GITHUB_RUN_ID,runAttempt:1,
    actorId:env.GITHUB_ACTOR_ID,actor:env.GITHUB_ACTOR,triggeringActor:env.GITHUB_TRIGGERING_ACTOR,
    job:"broker",leaseOrigin:LEASE_ORIGIN,requestSha256:BODY_SHA});
}
function canonicalFile(root,name,max=4096,allowFinalLF=true){
  const fd=openSync(join(root,name),constants.O_RDONLY|constants.O_NOFOLLOW);
  try{
    const st=fstatSync(fd);
    must(st.isFile()&&st.size>0&&st.size<=max);
    const raw=readFileSync(fd);
    must(raw.length===st.size);
    const text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(raw);
    const value=JSON.parse(text);
    const compact=JSON.stringify(value);
    must((text===compact||allowFinalLF&&text===compact+"\n"));
    return {value,raw};
  }finally{closeSync(fd);}
}
function verifiedGrant(root,scope,now){
  // The externally owned public key must be pinned in reviewed source, never
  // taken from the grant/inputs/env. Exact bytes must be a canonical UTF-8 object.
  must(LIVE_ENABLED&&EXTERNAL_T16_PUBLIC_KEY_PEM.startsWith("-----BEGIN PUBLIC KEY-----"));
  const key=createPublicKey(EXTERNAL_T16_PUBLIC_KEY_PEM);
  must(key.asymmetricKeyType==="ed25519");
  const {raw,value:lease}=canonicalFile(root,"lease.json",4096,false);
  const {value:sig}=canonicalFile(root,"lease-signature.json");
  must(Object.keys(sig).length===1&&typeof sig.ed25519==="string"&&/^[A-Za-z0-9_-]{86}$/.test(sig.ed25519));
  const signature=Buffer.from(sig.ed25519,"base64url");
  must(signature.length===64&&signature.toString("base64url")===sig.ed25519);
  must(verify(null,raw,key,signature));
  must(hex(lease.grantId,64)&&Number.isSafeInteger(lease.notBefore)&&Number.isSafeInteger(lease.expiresAt));
  must(lease.notBefore<lease.expiresAt&&lease.expiresAt-lease.notBefore<=180&&lease.notBefore<=now&&now<lease.expiresAt);
  const expected={schema:"asen.t16.external-controlled-live-grant/v1",audience:"asen.t16.controlled.direct.live",
    ...scope,grantId:lease.grantId,notBefore:lease.notBefore,expiresAt:lease.expiresAt,attemptCeiling:2,arms:ARMS};
  must(raw.equals(Buffer.from(JSON.stringify(expected))));
  return Object.freeze({grantSha256:sha(raw),expiresAt:lease.expiresAt});
}
function append(root,name,v){
  must(/^[a-z0-9.-]{1,70}$/.test(name));
  const bytes=Buffer.from(JSON.stringify(v)+"\n");
  must(bytes.length<=4096);
  const fd=openSync(join(root,name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
  try{must(writeSync(fd,bytes)===bytes.length);fsyncSync(fd);}finally{closeSync(fd);}
  const dir=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try{fsyncSync(dir);}finally{closeSync(dir);}
}
function assertPrivateDir(root){
  const st=lstatSync(root);
  must(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o077)===0);
}
function reservation(scope,grant,arm){
  return {schema:"asen.t16.pre-send-attempt/v1",...scope,grantSha256:grant.grantSha256,
    arm,ordinal:ARMS.indexOf(arm)+1,bodyBytes:BODY.length};
}
function requirePreviousCompletion(root,arm,scope,grant){
  if(arm==="asen")return;
  const {value:previous}=canonicalFile(root,"asen.outcome");
  must(previous.arm==="asen"&&previous.phase==="complete"&&previous.runId===scope.runId&&
    previous.workflowSha===scope.workflowSha&&previous.requestSha256===BODY_SHA&&previous.grantSha256===grant.grantSha256&&previous.verifiedProviderResult===true&&previous.safeDecimal==="43");
}
function transport(bytes,key,deadline){
  // The only network implementation. No redirects, proxies, polling, child
  // process, fallback or retries. TLS hostname/cert verification remains on.
  return new Promise((ok,fail)=>{
    must(bytes.length===327&&sha(bytes)===BODY_SHA);
    const expiresWallMs=deadline*1000;
    const remaining=Math.min(18_000,expiresWallMs-Date.now());
    must(remaining>=1000);
    const expiresMonotonic=process.hrtime.bigint()+BigInt(remaining)*1_000_000n;
    const timeAvailable=()=>Date.now()<expiresWallMs&&process.hrtime.bigint()<expiresMonotonic;
    let req,completed=false;
    const finish=(error,result)=>{
      if(completed)return;
      completed=true;clearTimeout(timer);
      error?fail(Error("T16_HTTP_UNKNOWN")):ok(result);
    };
    const timer=setTimeout(()=>{req?.destroy();finish(true);},remaining);
    try{
      must(timeAvailable());
      req=request({protocol:"https:",hostname:HOST,port:443,path:ENDPOINT,method:"POST",
        servername:HOST,rejectUnauthorized:true,minVersion:"TLSv1.2",agent:false,maxHeaderSize:8192,family:4,autoSelectFamily:false,
        lookup:(hostname,options,callback)=>{
          if(hostname!==HOST||!timeAvailable()){callback(Error("T16_TLS_DEADLINE"));return;}
          lookup(hostname,options,(err,address,family)=>{
            if(err||!timeAvailable()){callback(Error("T16_TLS_DEADLINE"));return;}
            callback(null,address,family);
          });
        },
        headers:{"Authorization":"Bearer "+key,"Accept":"application/json","Accept-Encoding":"identity",
          "Content-Type":"application/json","Content-Length":String(bytes.length),"Connection":"close"}},res=>{
        let headerAllowed=true;
        const tracked=new Map();
        for(let i=0;i<res.rawHeaders.length;i+=2){
          const k=res.rawHeaders[i].toLowerCase();
          if(["content-type","content-encoding","content-length","transfer-encoding"].includes(k)){
            if(tracked.has(k))headerAllowed=false;
            tracked.set(k,res.rawHeaders[i+1]);
          }
        }
        if(tracked.has("content-length")&&tracked.has("transfer-encoding"))headerAllowed=false;
        if(tracked.has("transfer-encoding")&&tracked.get("transfer-encoding").toLowerCase()!=="chunked")headerAllowed=false;
        const size=tracked.get("content-length");
        if(size!==undefined&&(!/^[0-9]{1,5}$/.test(size)||Number(size)>16384))headerAllowed=false;
        if(!headerAllowed){res.destroy();finish(true);return;}
        let total=0;const chunks=[];
        res.on("data",chunk=>{
          total+=chunk.length;
          if(total>16384){res.destroy();finish(true);return;}
          chunks.push(chunk);
        });
        res.on("error",()=>finish(true));
        res.on("aborted",()=>finish(true));
        res.on("end",()=>{
          if(!res.complete||!timeAvailable()){finish(true);return;}
          finish(false,{status:res.statusCode,bytes:Buffer.concat(chunks,total),contentLength:size,
            contentType:tracked.get("content-type"),contentEncoding:tracked.get("content-encoding")});
        });
      });
      req.on("error",()=>finish(true));
      req.once("socket",socket=>{
        socket.once("secureConnect",()=>{
          if(!timeAvailable()||socket.authorized!==true){req.destroy();finish(true);return;}
          req.end(bytes);
        });
      });
    }catch{req?.destroy();finish(true);}
  });
}
function receiptStart(scope,arm,grant){
  return {schema:"asen.t16.controlled-live-outcome/v1",arm,runId:scope.runId,
    workflowSha:scope.workflowSha,actorId:scope.actorId,requestSha256:scope.requestSha256,grantSha256:grant.grantSha256,phase:"not-sent",
    providerResponse:"none-verified",verifiedProviderResult:false,metric:"buffered-provider-http-round-trip"};
}
async function liveArm(root,arm,env){
  assertPrivateDir(root);must(ARMS.includes(arm));
  const scope=scopeFrom(env);
  verifySeal(root,scope);
  const grant=verifiedGrant(root,scope,epoch());
  requirePreviousCompletion(root,arm,scope,grant);
  const expected=reservation(scope,grant,arm);
  const {value:actual,raw}=canonicalFile(root,arm+".reserved");
  assert.deepEqual(actual,expected);
  // Only the exact separately audited workflow may supply these step outputs:
  // unique immutable, overwrite:false GitHub artifact, pre-send, current run.
  // This is an interlock, not by itself proof of cross-run one-use issuance.
  must(intString(env.T16_RESERVATION_ARTIFACT_ID)&&hex(env.T16_RESERVATION_ARTIFACT_SHA,64));
  must(env.T16_RESERVATION_RECORD_SHA===sha(raw));
  let outcome=receiptStart(scope,arm,grant);
  append(root,arm+".consumed",{grantSha256:grant.grantSha256,arm,recordSha256:sha(raw),
    artifactId:env.T16_RESERVATION_ARTIFACT_ID,artifactSha256:env.T16_RESERVATION_ARTIFACT_SHA});
  try{
    must(epoch()<grant.expiresAt&&typeof env.T16_NVIDIA_KEY==="string"&&/^nvapi-[A-Za-z0-9._-]{16,256}$/.test(env.T16_NVIDIA_KEY));
    outcome={...outcome,phase:"unknown",providerResponse:"unknown"};
    const start=process.hrtime.bigint();
    const response=await transport(BODY,env.T16_NVIDIA_KEY,grant.expiresAt);
    const providerBufferedHttpMs=Number(process.hrtime.bigint()-start)/1e6;
    const parsed=decode(response);
    outcome={...outcome,httpCategory:parsed.outcome,receipt:parsed.receipt,
      providerBufferedHttpMs,
      providerResponse:"http-response-observed"};
    if(parsed.outcome==="verified_200"&&parsed.settled){
      outcome.verifiedProviderResult=true;
      outcome.providerResponse="complete-provider-result";
      if(/^[0-9]{1,16}$/u.test(parsed.output)){
        outcome.phase="complete";outcome.safeDecimal=parsed.output;
      }else{
        outcome.phase="replay-withheld";
      }
    }
  }catch{
    // Do not leak raw response, transport errors or credential. A thrown
    // request after the attempt transition is unknown, never counted zero.
  }finally{
    append(root,arm+".outcome",outcome);
    console.log(JSON.stringify(outcome));
  }
  must(outcome.phase==="complete");
}
function verifySeal(root,scope){
 const {value}=canonicalFile(root,"plan.json");
 assert.deepEqual(value,{schema:"asen.t16.controlled-plan/v1",runId:scope.runId,attempt:1,workflowSHA:scope.workflowSha,
   actorId:scope.actorId,requestSha256:BODY_SHA,arms:ARMS,attemptCeiling:2,fixture:true,nativeAdmissions:2});
}
function prepareArm(root,arm,env){
  assertPrivateDir(root);must(ARMS.includes(arm));
  const scope=scopeFrom(env);
  verifySeal(root,scope);
  const grant=verifiedGrant(root,scope,epoch());
  requirePreviousCompletion(root,arm,scope,grant);
  append(root,arm+".reserved",reservation(scope,grant,arm));
}
function summarize(root,env){
  assertPrivateDir(root);
  const scope=scopeFrom(env);
  const arms=ARMS.map(arm=>{
    try{
      const {value:x}=canonicalFile(root,arm+".outcome");
      must(x.schema==="asen.t16.controlled-live-outcome/v1"&&x.arm===arm&&x.runId===scope.runId&&
        x.workflowSha===scope.workflowSha&&x.requestSha256===BODY_SHA);
      must(["not-sent","unknown","complete","replay-withheld"].includes(x.phase));
      return x;
    }catch{
      // Evidence absent/corrupt does not mean zero remote receipts.
      return {arm,phase:"unknown",providerResponse:"unknown",verifiedProviderResult:false};
    }
  });
  const definitive=arms.every(row=>row.phase==="not-sent"||row.providerResponse==="http-response-observed"||
    row.providerResponse==="complete-provider-result");
  const count=arms.filter(row=>row.providerResponse==="http-response-observed"||row.providerResponse==="complete-provider-result").length;
  return {schema:"asen.t16.controlled-live-summary/v1",runId:scope.runId,workflowSha:scope.workflowSha,
    stockComparison:false,nativeReplayIncluded:false,actorId:scope.actorId,attempt:1,requestSha256:BODY_SHA,arms,
    verifiedProviderHTTPResponses:count,exactProviderHTTPResponseCount:definitive?count:null,
    verifiedCompleteResults:arms.filter(x=>x.verifiedProviderResult===true).length};
}

try{
  const [mode,root,arm]=process.argv.slice(2);
  if(mode==="probe-inert"){
    must(!LIVE_ENABLED&&createPublicKey(EXTERNAL_T16_PUBLIC_KEY_PEM).asymmetricKeyType==="ed25519"&&sha(BODY)===BODY_SHA);
    console.log(JSON.stringify({schema:"asen.t16.controlled-live-candidate/v1",productionAvailable:false,
      publicVerifierPinned:true,providerCredentialRead:false,brokerDispatchesVerifiedZero:true,requestSha256:BODY_SHA}));
  }else if(mode==="audit-source"){
    must(sha(BODY)===BODY_SHA&&createPublicKey(EXTERNAL_T16_PUBLIC_KEY_PEM).asymmetricKeyType==="ed25519");
    console.log(JSON.stringify({schema:"asen.t16.controlled-live-source-audit/v1",productionEnabledInSource:LIVE_ENABLED,providerCredentialRead:false,brokerDispatchesVerifiedZero:true,requestSha256:BODY_SHA}));
  }else if(mode==="print-binding"){
    assertPrivateDir(root);const scope=scopeFrom(process.env);verifySeal(root,scope);
    console.log(JSON.stringify({schema:"asen.t16.unsigned-run-binding/v1",...scope}));
  }else if(mode==="summary"){
    console.log(JSON.stringify(summarize(root,process.env)));
  }else if(mode==="prepare"){
    prepareArm(root,arm,process.env);
  }else if(mode==="send"){
    await liveArm(root,arm,process.env);
  }else{
    throw Error("T16_POLICY_DENIED");
  }
}catch{console.error("T16_BROKER_INELIGIBLE_OR_UNRESOLVED");process.exitCode=1;}
