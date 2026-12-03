// Candidate-external P16 one-use accounting core. No providers, I/O, secrets or launch side effects.
import { createHash } from "node:crypto";
const sha256 = value => createHash("sha256").update(value).digest("hex");
export const T16=Object.freeze({
  source:"30836b90f931c679b5c6fc22bc42efd2f2da8691",
  tree:"4a8fb7f7175a12b46e9e0920f0f0b4839ac4d4ec",
  reference:"ce64a9a708e50c0ca899c8023140e63f29f293e1",
  referenceTree:"0ba797c1b15ea43a87b86b1d34a71986984c011c",
  readinessRun:"47097953417", hostPi:"1.6.0", gentlePeer:"1.5.2",
  model:"nvidia/nemotron-3.5-lightning-30b-a3b",
  upperBound:Object.freeze({directo:1,investigacion:3,"varias-unidades":6}),
  maxAttemptsArm:30,maxAttemptsAll:60,maxInput:4096,maxOutput:768,
  route:"https://integrate.api.nvidia.com/v1/chat/completions",
});
const bookAssert=(ok,code)=>{if(!ok)throw Error(code);};
const id=x=>typeof x==="string"&&/^[a-z0-9._:-]{1,100}$/u.test(x);
const digits=x=>typeof x==="string"&&/^[1-9][0-9]*$/u.test(x);
const sha=x=>typeof x==="string"&&/^[a-f0-9]{40}$/u.test(x);
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/u.test(x);
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;

export function makeT16ExecutionOrder() {
  const out=[];
  for(const [index,scenario] of Object.keys(T16.upperBound).entries()) for(const repetition of [1,2,3]){
    for (const arm of (index+repetition)%2===1?["asen","reference"]:["reference","asen"]){
      out.push(Object.freeze({id:scenario+"."+repetition+"."+arm,scenario,repetition,arm}));
    }
  }
  return Object.freeze(out);
}

/** Context must come from E-reviewed trusted workflow controls, not arm code.
 * runNumber=1 is an additional fail-closed fence for a fresh unique workflow path.
 * Never rerun or resume the same licensed campaign after any uncertain launch. */
export function requireT16Launch(context) {
  bookAssert(context?.repo==="asenbanskaliev/ASEN"&&context.event==="push"&&
    typeof context.authorizedRef==="string"&&context.authorizedRef.startsWith("refs/heads/feat/asen-equipo-")&&
    context.ref===context.authorizedRef&&context.runAttempt==="1"&&context.runNumber==="1"&&digits(context.runId)&&
    sha(context.authorizedWorkflowSha)&&context.workflowSha===context.authorizedWorkflowSha&&
    context.source===T16.source&&context.tree===T16.tree&&
    context.reference===T16.reference&&context.referenceTree===T16.referenceTree&&
    context.readinessRun===T16.readinessRun&&hex(context.authorizationGrantId)&&context.freshNvidiaOnlyAuthorization===true&&
    context.zeroCostAttested===true&&context.stockGentlePeerDifferenceApproved===true&&
    context.routeIsolatedAndReviewed===true&&context.syntheticToolParityVerified===true,
    "launch-denied");
}

/** Storage is a trusted coordinator-only adapter: createOnce must atomically
 * tombstone the approved campaign; appendSync must append and fsync BEFORE
 * return (throw on error), both must be synchronous and no getters.
 * The broker forwards a PUT/POST candidate ONLY after reserve() returns.
 * Never use on a runner recreated after crash as it is already consumed. */
export function createT16Book(context,storage) {
  requireT16Launch(context);
  bookAssert(typeof storage?.createOnce==="function"&&typeof storage?.appendSync==="function","bad-ledger");
  const order=makeT16ExecutionOrder();
  // Key by independently trusted immutable logical approval, not draft SHA/run ID. A new attempt or workflow must still see the consumed grant.
  const key=sha256(JSON.stringify(["T16-approval-tombstone-v1",context.repo,context.authorizationGrantId]));
  bookAssert(storage.createOnce(key)===true,"campaign-already-consumed");
  let halted=null,total=0,current=null,cursor=0;
  const byArm={asen:0,reference:0}, served=new Set(), upstreamIds=new Set(), inFlight=new Map();
  const write=event=>{try{bookAssert(storage.appendSync(key,Object.freeze({...event}))===true,"ledger-write-failed");}
    catch {halted??="ledger-write-failed";throw Error(halted);}
  };
  const requireOpen=()=>bookAssert(halted===null,"campaign-halted");
  const block=code=>{if(halted===null){halted=code;write({event:"blocked",code});}throw Error(code);};
  const peers=new Map(), scenarioInputs=new Map(), evidenceSeen=new Set();
  function begin({slot,runId,identity}) {
    requireOpen();
    const planned=order[cursor];
    if(!planned||planned.id!==slot||current||!id(runId)||served.has(runId)||
      identity?.model!==T16.model||identity?.thinking!=="off"||identity?.hostPi!==T16.hostPi||
      identity?.source!== (planned.arm==="asen"?T16.source:T16.reference)||
      !hex(identity?.inputDigest)||!hex(identity?.toolsDigest)||!hex(identity?.permissionsDigest))
      return block("arm-admission");
    const {scenario,repetition}=planned;
    const k=scenario+"."+repetition;
    const tag=JSON.stringify([identity.inputDigest,identity.toolsDigest,identity.permissionsDigest,identity.workers,identity.platform]);
    if(peers.has(k)&&peers.get(k)!==tag) return block("paired-arm-mismatch");
    if(scenarioInputs.has(scenario)&&scenarioInputs.get(scenario)!==identity.inputDigest) return block("scenario-input-mismatch");
    if([...scenarioInputs].some(([name,d])=>name!==scenario&&d===identity.inputDigest))return block("scenario-input-reused");
    scenarioInputs.set(scenario,identity.inputDigest);peers.set(k,tag);
    served.add(runId);
    current={planned,runId,attempts:0,receipts:0,identity:{...identity}};
    write({event:"arm-begin",slot,runId,inputDigest:identity.inputDigest,toolsDigest:identity.toolsDigest,permissionsDigest:identity.permissionsDigest});
  }
  function reserve(meta,bodyBytes,proof) {
    requireOpen();
    if(!current||!id(meta?.requestId)||served.has(meta.requestId)||meta.runId!==current.runId||
       meta.model!==T16.model||meta.thinking!=="off"||meta.url!==T16.route||meta.method!=="POST"||
       meta.retries!==0||meta.fallback!==false||meta.redirects!==false||!int(meta.maxOutput,1,T16.maxOutput)||
       !ArrayBuffer.isView(bodyBytes)||bodyBytes.byteLength>131072||
       !int(proof?.inputTokensUpperBound,1,T16.maxInput)||proof?.authoritative!==true||
       proof.bodyDigest!==sha256(bodyBytes)) return block("request-unverified");
    if(current.attempts>=T16.upperBound[current.planned.scenario]||
       byArm[current.planned.arm]>=T16.maxAttemptsArm||total>=T16.maxAttemptsAll)
      return block("budget-exhausted");
    const reservation=Object.freeze({event:"request-reserved",requestId:meta.requestId,runId:current.runId,
      arm:current.planned.arm,bodyDigest:proof.bodyDigest,inputCap:proof.inputTokensUpperBound,outputCap:meta.maxOutput});
    // Synchronous append is the durable budget reservation; nothing is rolled back.
    write(reservation);
    served.add(meta.requestId);
    ++current.attempts;++byArm[current.planned.arm];++total;
    inFlight.set(meta.requestId,reservation);
    return reservation;
  }
  function receipt(meta) {
    requireOpen();
    const r=inFlight.get(meta?.requestId);
    if(!r||!current||r.runId!==current.runId||!id(meta.upstreamId)||upstreamIds.has(meta.upstreamId)||
       meta.model!==T16.model||meta.providerReceiptObserved!==true||meta.measuredByTrustedBoundary!==true||
       !int(meta.input,1,r.inputCap)||!int(meta.output,0,r.outputCap)||
       !int(meta.total,1,r.inputCap+r.outputCap)||meta.total!==meta.input+meta.output)
      return block("bad-upstream-receipt");
    write({event:"request-settled",requestId:meta.requestId,upstreamId:meta.upstreamId,input:meta.input,output:meta.output,total:meta.total});
    upstreamIds.add(meta.upstreamId);inFlight.delete(meta.requestId);++current.receipts;
  }
  function end(result) {
    requireOpen();
    if(!current||result?.runId!==current.runId||current.attempts===0||current.attempts!==current.receipts||
       inFlight.size!==0||result.processSettled!==true||result.externalGradePassed!==true||
       result.escapedCriticalDefects!==0||!hex(result.evidenceDigest)||evidenceSeen.has(result.evidenceDigest))
      return block("arm-incomplete");
    evidenceSeen.add(result.evidenceDigest);
    write({event:"arm-settled",slot:current.planned.id,runId:current.runId,evidenceDigest:result.evidenceDigest});
    current=null;++cursor;
  }
  return Object.freeze({begin,reserve,receipt,end,abort:()=>block("aborted-do-not-retry"),
    summary:()=>Object.freeze({halted,completedArms:cursor,requestsReserved:total,asen:byArm.asen,reference:byArm.reference,
      canDeclareAcceptance:false,globalFull:false})});
}
// Offline-only loopback broker draft; imports its campaign binding only in tests/assembly.
import assert from "node:assert/strict";
import {createHash as brokerHash} from "node:crypto";
import {closeSync,constants as FS,fsyncSync,lstatSync,openSync,writeSync} from "node:fs";
import {join} from "node:path";
const h256=x=>brokerHash("sha256").update(x).digest("hex");
const SRI=/^[a-f0-9]{64}$/u;
const honestCount=(n,lo,hi)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi;
export function createT16DurableFileStore(root) {
  const stat=lstatSync(root);
  assert.ok(stat.isDirectory()&&!stat.isSymbolicLink()&&(stat.mode&0o077)===0,"journal root must be private");
  const nofollow=FS.O_NOFOLLOW;
  assert.ok(Number.isInteger(nofollow)&&nofollow!==0,"no-follow unavailable");
  const dir=openSync(root,FS.O_RDONLY|FS.O_DIRECTORY|nofollow);
  let live=true;
  const pathFor=key=>{assert.match(key,SRI);return join(root,key+".jsonl");};
  const owned=new Set();
  const writeLine=(fd,event)=>{
    const line=Buffer.from(JSON.stringify(event)+"\n","utf8");
    assert.ok(line.length<=2048,"journal record too large");
    assert.equal(writeSync(fd,line,0,line.length),line.length,"short journal write");
    fsyncSync(fd);
  };
  return Object.freeze({
    createOnce(key){
      assert.ok(live);
      const path=pathFor(key); let fd;
      try{fd=openSync(path,FS.O_WRONLY|FS.O_CREAT|FS.O_EXCL|nofollow,0o600);}
      catch(e){if(e.code==="EEXIST")return false;throw e;}
      try{writeLine(fd,{event:"campaign-consumed",key});fsyncSync(dir);}
      finally{closeSync(fd);}
      owned.add(key);return true;
    },
    appendSync(key,event){
      assert.ok(live&&owned.has(key),"journal key not owned");
      const fd=openSync(pathFor(key),FS.O_WRONLY|FS.O_APPEND|nofollow);
      try{writeLine(fd,event);}finally{closeSync(fd);}
      return true;
    },
    close(){if(live){live=false;closeSync(dir);}}
  });
}
function canonicalize(input,model) {
  assert.ok(input&&Object.getPrototypeOf(input)===Object.prototype,"bad-body");
  assert.deepEqual(Object.keys(input).sort(),["max_tokens","messages","model","stream"],"unreviewed-body-field");
  assert.equal(input.model,model,"wrong-body-model");
  assert.equal(input.stream,false,"stream-not-allowed-in-fixture");
  assert.ok(honestCount(input.max_tokens,1,T16.maxOutput),"output-cap");
  assert.ok(Array.isArray(input.messages)&&input.messages.length>=1&&input.messages.length<=10,"messages-count");
  const messages=input.messages.map(m=>{
    assert.ok(m&&Object.getPrototypeOf(m)===Object.prototype,"message-shape");
    assert.deepEqual(Object.keys(m).sort(),["content","role"],"extra-message-field");
    assert.ok(["system","user","assistant","tool"].includes(m.role)&&typeof m.content==="string","message-shape");
    assert.ok(m.content.length<=4096,"message-size");
    return {role:m.role,content:m.content};
  });
  assert.equal(messages.at(-1).role==="user"||messages.at(-1).role==="tool",true,"input-message-role");
  const bytes=Buffer.from(JSON.stringify({model,stream:false,max_tokens:input.max_tokens,messages}),"utf8");
  assert.ok(bytes.length<=131072,"serialize-limit");
  return bytes;
}
export function createT16LoopbackBroker({mode,peer,boundary,counter,deadlineMs=2000}) {
  assert.equal(mode,"mock-loopback-only","no-live-mode");
  // Deliberately cannot accept DNS, HTTPS, other paths, arbitrary IPs or redirects.
  assert.ok(typeof peer==="string"&&/^http:\/\/127\.0\.0\.1:[1-9][0-9]{1,4}\/fixture$/u.test(peer),"loopback-only");
  assert.equal(typeof counter,"function");
  assert.ok(honestCount(deadlineMs,50,10000));
  let halted=false;
  async function send({runId,requestId,body}) {
    assert.equal(halted,false,"broker-halted");
    let fatal;
    try {
      const exact=canonicalize(body,T16.model);
      const bodyDigest=h256(exact);
      const count=counter(Buffer.from(exact));
      assert.ok(count?.kind==="test-exact-serialized-bytes"&&count.inputTokensUpperBound===exact.length&&
        count.bodyDigest===bodyDigest,"unverified-serialization-count");
      assert.ok(honestCount(count.inputTokensUpperBound,1,T16.maxInput),"input-cap");
      // The book sees the official route as policy subject, not a network destination.
      // The only actual network send below is the fixed localhost mock URL.
      const res=boundary.reserve({requestId,runId,model:T16.model,thinking:"off",url:T16.route,method:"POST",
        redirects:false,retries:0,fallback:false,maxOutput:body.max_tokens},exact,
        {authoritative:true,inputTokensUpperBound:count.inputTokensUpperBound,bodyDigest});
      assert.equal(res.bodyDigest,bodyDigest);
      assert.equal(h256(exact),bodyDigest);
      const resp=await fetch(peer,{method:"POST",redirect:"error",cache:"no-store",
        headers:{"content-type":"application/json","x-test-request-id":requestId},
        body:exact,signal:AbortSignal.timeout(deadlineMs)});
      assert.equal(resp.status,200,"fixture non-200");
      assert.match(resp.headers.get("content-type")??"",/^application\/json\b/u);
      const chunks=[];let total=0;
      for await(const chunk of resp.body){total+=chunk.byteLength;assert.ok(total<=8192,"response-cap");chunks.push(chunk);}
      const mock=JSON.parse(Buffer.concat(chunks).toString("utf8"));
      assert.equal(mock.request_id,requestId,"request-response-binding");
      assert.equal(mock.model,T16.model,"provider identity mismatch");
      assert.match(mock.id,/^mock\.[a-z0-9._:-]{1,100}$/u,"not a mock receipt");
      assert.ok(honestCount(mock.usage?.prompt_tokens,1,res.inputCap)&&
        honestCount(mock.usage?.completion_tokens,0,res.outputCap)&&
        mock.usage.total_tokens===mock.usage.prompt_tokens+mock.usage.completion_tokens,"invalid usage");
      boundary.receipt({requestId,upstreamId:mock.id,model:mock.model,input:mock.usage.prompt_tokens,
        output:mock.usage.completion_tokens,total:mock.usage.total_tokens,
        providerReceiptObserved:true,measuredByTrustedBoundary:true});
      // This adapter sets trust flags solely inside a fake ledger. Public result is always non-provider.
      return Object.freeze({requestId,fixtureReceiptId:mock.id,serializedBytes:exact.length,bodyDigest,
        model:mock.model,fixtureUsage:mock.usage.total_tokens,testOnly:true,providerReceiptObserved:false,costUsd:null});
    } catch (e) {
      fatal=e;halted=true;
      try{boundary.abort();}catch{} // No retry/refund; already sent may have been counted.
      throw fatal;
    }
  }
  return Object.freeze({send});
}

// Test-only GitHub launch bridge. No GitHub writes, real keys, or network methods.
import {createPrivateKey,createPublicKey,createHash as bridgeHash,sign,verify} from "node:crypto";
const REPO="asenbanskaliev/ASEN", COORD="coordination/asen-megatandas-20261125";
const sid=x=>typeof x==="string"&&/^[1-9][0-9]{0,18}$/u.test(x);
const gsha=x=>typeof x==="string"&&/^[a-f0-9]{40}$/u.test(x);
const ghash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/u.test(x);
const gbranch=x=>typeof x==="string"&&/^refs\/heads\/feat\/asen-equipo-[a-zA-Z0-9./-]{8,140}$/u.test(x)&&!x.includes("..");
const WORKFLOW_PATH=".github/workflows/t16-hosted-synthetic-bridge-v2.yml";
const JOB_NAME="t16-broker";
const noExtra=(o,keys)=>o&&Object.keys(o).sort().join("|")===[...keys].sort().join("|");
function insist(ok,code){if(!ok)throw Error(code);}
function protectedKeyPath(grantId){insist(ghash(grantId),"bad-grant-id");return "coordination/authorizations/t16/"+grantId+".json";}
function validateLaunch(e){
  insist(e&&e.repository===REPO&&e.event==="push"&&e.attempt==="1"&&e.number==="1"&&sid(e.runId)&&
    sid(e.workflowId)&&sid(e.jobId)&&gbranch(e.ref)&&gsha(e.workflowSha)&&e.workflowPath===WORKFLOW_PATH&&
    e.jobName===JOB_NAME&&e.candidate===T16.source&&e.candidateTree===T16.tree&&e.reference===T16.reference&&
    e.referenceTree===T16.referenceTree&&ghash(e.grantId)&&ghash(e.nonce),"launch-identity");
}
const wireKeys=["version","state","grantId","nonce","repository","ref","workflowPath","workflowId","workflowSha",
  "runId","jobId","jobName","attempt","number","event","candidate","candidateTree","reference","referenceTree","expiresAt",
  "firstObservedAt","workApproval"];
function signedBody(e){
  insist(noExtra(e,wireKeys)&&e.version===1&&e.state==="bound-once"&&e.workApproval==="test-fixture-only"&&
    Number.isSafeInteger(e.expiresAt)&&Number.isSafeInteger(e.firstObservedAt)&&
    e.expiresAt>e.firstObservedAt&&e.expiresAt-e.firstObservedAt<=120000,"bad-binding-shape");
  validateLaunch(e);
  return Buffer.from(JSON.stringify(wireKeys.map(k=>[k,e[k]])),"utf8");
}
/** Call only with official GitHub GET snapshots obtained by E; do not use workflow-supplied JSON.
 * Exactly one job with the pinned name. GitHub run.head_sha is the workflow commit for this new push-only workflow. */
export function observeT16Run({run,workflow,jobs,armed,verifiedCandidateTree}){
  const intId=(v)=>Number.isSafeInteger(v)&&v>0?String(v):null;
  insist(run?.repository?.full_name===REPO&&run?.head_repository?.full_name===REPO&&run?.event==="push"&&
    run.run_attempt===1&&run.run_number===1&&["queued","in_progress"].includes(run.status)&&
    intId(run.id)&&intId(run.workflow_id)===intId(workflow?.id)&&workflow?.path===WORKFLOW_PATH&&
    run.path===WORKFLOW_PATH&&Array.isArray(jobs)&&jobs.length===1&&jobs[0].name===JOB_NAME&&
    intId(jobs[0].run_id)===intId(run.id)&&jobs[0].run_attempt===1&&["queued","in_progress"].includes(jobs[0].status)&&
    intId(jobs[0].id)&&verifiedCandidateTree===T16.tree,
    "unverified-github-run");
  const e={repository:REPO,event:"push",attempt:"1",number:"1",runId:intId(run.id),workflowId:intId(workflow.id),
    jobId:intId(jobs[0].id),jobName:JOB_NAME,ref:"refs/heads/"+run.head_branch,workflowSha:run.head_sha,
    workflowPath:WORKFLOW_PATH,candidate:T16.source,candidateTree:verifiedCandidateTree,reference:T16.reference,
    referenceTree:T16.referenceTree,grantId:armed?.grantId,nonce:armed?.nonce};
  validateLaunch(e);
  return Object.freeze(e);
}
/** E coordinator prepares, reviews, and sends this exact GitHub CAS separately.
 * If commit OID moved, no merge/retry on caller inputs; re-read state. This builder has no API client. */
export function buildCoordinatorBinding({draft,currentHead,observed,now,privateKeyPem}){
  validateLaunch(observed);
  insist(gsha(currentHead)&&draft?.state==="armed-once"&&draft.workApproval==="test-fixture-only"&&
    draft.grantId===observed.grantId&&draft.nonce===observed.nonce&&draft.ref===observed.ref&&
    draft.expectedWorkflowSha===observed.workflowSha&&draft.expectedWorkflowId===observed.workflowId&&
    draft.expectedJobName===observed.jobName&&draft.candidateTree===observed.candidateTree&&
    Number.isSafeInteger(now)&&Number.isSafeInteger(draft.createdAt)&&Number.isSafeInteger(draft.expiresAt)&&
    draft.expiresAt-draft.createdAt<=120000&&now<draft.expiresAt&&now>=draft.createdAt,"not-currently-armed");
  const bound={version:1,state:"bound-once",grantId:observed.grantId,nonce:observed.nonce,repository:REPO,
    ref:observed.ref,workflowPath:WORKFLOW_PATH,workflowId:observed.workflowId,workflowSha:observed.workflowSha,
    runId:observed.runId,jobId:observed.jobId,jobName:JOB_NAME,attempt:"1",number:"1",event:"push",
    candidate:T16.source,candidateTree:T16.tree,reference:T16.reference,referenceTree:T16.referenceTree,
    expiresAt:Math.min(draft.expiresAt,now+120000),firstObservedAt:now,workApproval:"test-fixture-only"};
  const signature=sign(null,signedBody(bound),createPrivateKey(privateKeyPem)).toString("base64");
  const record=Object.freeze({...bound,signature});
  const input={branch:{repositoryNameWithOwner:REPO,branchName:COORD},expectedHeadOid:currentHead,
    message:{headline:"Bind one offline T16 synthetic grant to observed run and slot"},
    fileChanges:{additions:[{path:protectedKeyPath(bound.grantId),contents:Buffer.from(JSON.stringify(record)+"\n").toString("base64")}]}};
  return Object.freeze({record,input});
}

function verifyBinding(raw,actual,publicKeyPem,now){
  insist(raw&&typeof raw.signature==="string"&&/^[A-Za-z0-9+/]{86}==$/u.test(raw.signature),"bad-binding-signature");
  const {signature,...payload}=raw;
  insist(verify(null,signedBody(payload),createPublicKey(publicKeyPem),Buffer.from(signature,"base64")),"bad-binding-signature");
  insist(now>=payload.firstObservedAt&&now<=payload.expiresAt,"expired-binding");
  for(const key of ["grantId","nonce","repository","ref","workflowPath","workflowId","workflowSha","runId","jobId","jobName",
    "attempt","number","event","candidate","candidateTree","reference","referenceTree"])
    insist(payload[key]===actual[key],"binding-identity-mismatch");
  return payload;
}

/** Read adapter takes a GET-only credential boundary. Client must reject redirects
 * and enforce JSON response caps; this layer never obtains the read token itself. */
export function makeGitHubReadOnlyAdapter(readJson){
  insist(typeof readJson==="function","bad-read-boundary");
  return async ({repository,branch,path,signal})=>{
    insist(repository===REPO&&branch===COORD&&
      /^coordination\/authorizations\/t16\/[a-f0-9]{64}\.json$/u.test(path),"read-outside-binding-scope");
    const api="https://api.github.com/repos/"+REPO;
    const refs=await readJson(api+"/git/ref/heads/"+COORD,{method:"GET",redirect:"error",signal});
    insist(refs?.status===200&&refs.json?.ref==="refs/heads/"+COORD&&refs.json?.object?.type==="commit"&&
      gsha(refs?.json?.object?.sha),"unverified-coordination-ref");
    const head=refs.json.object.sha;
    const content=await readJson(api+"/contents/"+path+"?ref="+head,{method:"GET",redirect:"error",signal});
    if(content?.status===404)return {head,fileAt:head,record:null};
    const f=content?.json;
    insist(content?.status===200&&f?.path===path&&f?.type==="file"&&f?.encoding==="base64"&&
      gsha(f.sha)&&Number.isSafeInteger(f.size)&&f.size>0&&f.size<=8192&&typeof f.content==="string"&&f.content.length<=12000,
      "unverified-binding-file");
    const bytes=Buffer.from(f.content,"base64");
    insist(bytes.length===f.size&&bridgeHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex")===f.sha,
      "binding-blob-mismatch");
    return {head,fileAt:head,record:JSON.parse(bytes.toString("utf8"))};
  };
}
/** ONLY private synthetic proof. readAtHead must be a read-only connector,
 * returning one consistent branch HEAD + file at that exact commit, not mutable raw ref reads.
 * store.createOnce is the tested durable local grant tombstone. */
export async function awaitBindingAndOpenTestBroker({actual,publicKeyPem,readAtHead,store,peer,counter,now=Date.now,maxWaitMs=7000,pollMs=450}){
  validateLaunch(actual);
  insist(typeof readAtHead==="function"&&typeof now==="function"&&Number.isSafeInteger(maxWaitMs)&&maxWaitMs>0&&maxWaitMs<=8000&&
    Number.isSafeInteger(pollMs)&&pollMs>0&&pollMs<=1000,"unsafe-reader");
  const began=performance.now();
  const path=protectedKeyPath(actual.grantId);
  let bound;
  while(performance.now()-began<maxWaitMs){
    const timeLeft=Math.max(1,Math.floor(maxWaitMs-(performance.now()-began)));
    const controller=new AbortController();
    const abort=controller.signal;
    const timer=setTimeout(()=>controller.abort(),timeLeft);
    let expiredSignal,snapshot;
    try{
      snapshot=await Promise.race([
        Promise.resolve().then(()=>readAtHead({repository:REPO,branch:COORD,path,signal:abort})),
        new Promise((_,reject)=>{expiredSignal=()=>reject(Error("binding-read-deadline"));abort.addEventListener("abort",expiredSignal,{once:true});})
      ]);
    }finally{clearTimeout(timer);if(expiredSignal)abort.removeEventListener("abort",expiredSignal);}
    insist(snapshot&&gsha(snapshot.head)&&snapshot.fileAt===snapshot.head,"unverified-branch-head");
    if(snapshot.record?.state==="bound-once"){
      bound=verifyBinding(snapshot.record,actual,publicKeyPem,now());break;
    }
    insist(snapshot.record===null||(snapshot.record?.state==="armed-once"&&snapshot.record.grantId===actual.grantId),"unrecognized-coordination-state");
    await new Promise(resolve=>setTimeout(resolve,Math.min(pollMs,timeLeft)));
  }
  insist(bound,"binding-not-observed");
  // No broker/session before independent signed binding and grant tombstone. No real transport exposed.
  const book=createT16Book({
    repo:REPO,event:"push",ref:bound.ref,authorizedRef:bound.ref,runAttempt:bound.attempt,runNumber:bound.number,
    runId:bound.runId,workflowSha:bound.workflowSha,authorizedWorkflowSha:bound.workflowSha,
    authorizationGrantId:bound.grantId,source:bound.candidate,tree:bound.candidateTree,
    reference:bound.reference,referenceTree:bound.referenceTree,readinessRun:T16.readinessRun,
    freshNvidiaOnlyAuthorization:true,zeroCostAttested:true,stockGentlePeerDifferenceApproved:true,
    routeIsolatedAndReviewed:true,syntheticToolParityVerified:true // createT16Book fixture flags, never attest real readiness.
  },store);
  const broker=createT16LoopbackBroker({mode:"mock-loopback-only",peer,boundary:book,counter});
  return Object.freeze({book,broker,testOnly:true,globalFull:false});
}

// Hosted synthetic wrapper. The only reachable remote egress is the two GET-only GitHub adapters before isolation.
import assertHosted from "node:assert/strict";
import {createServer} from "node:http";
import {execFileSync} from "node:child_process";
import {lstatSync as localStat,readFileSync as localRead,writeFileSync as localWrite,statfsSync as localFsType} from "node:fs";
const BRANCH="refs/heads/feat/asen-equipo-E-E1-g2-t16-hosted-synthetic-consent-v2-20261203";
const PUBLIC_PIN="LS0tLS1CRUdJTiBQVUJMSUMgS0VZLS0tLS0KTUNvd0JRWURLMlZ3QXlFQVdDNzhzbWJUdlBTMVRZSGdUTTJXaUhKc3dZTzB6S2dVSUZTejJUVnVmMUU9Ci0tLS0tRU5EIFBVQkxJQyBLRVktLS0tLQo=";
const GRANT="e54e068cd68b2c9d9823cb7f2ba528c61e4d2f15ad7ed06913e90be4421cad53";
const NONCE="c8d54c79e6d9fffc329c7fcbba4a0d6e397395f69b7cc93a30f78a20bd50b73c";
const publicPem=()=>Buffer.from(PUBLIC_PIN,"base64").toString("utf8");
const checkPins=()=>{
  insist(ghash(GRANT)&&ghash(NONCE)&&GRANT!==NONCE,"invalid-fixture-pins");
  insist(PUBLIC_PIN.length>0&&PUBLIC_PIN.length<350&&/^[A-Za-z0-9+/=]+$/u.test(PUBLIC_PIN),"invalid-fixture-pins");
  insist(createPublicKey(publicPem()).asymmetricKeyType==="ed25519","invalid-fixture-pins");
};
const keyPath=()=>protectedKeyPath(GRANT);
const hostApi="https://api.github.com/repos/"+REPO;
async function getPublicGitHub(url,opt={}){
  const u=new URL(url);
  const allow=/^\/repos\/asenbanskaliev\/ASEN\/(?:actions\/runs\/[0-9]+(?:\/attempts\/1\/jobs)?|actions\/workflows\/[0-9]+|git\/commits\/[a-f0-9]{40}|git\/ref\/heads\/coordination\/asen-megatandas-20261125|contents\/coordination\/authorizations\/t16\/[a-f0-9]{64}\.json)$/u;
  insist(u.protocol==="https:"&&u.hostname==="api.github.com"&&!u.port&&!u.username&&!u.password&&!u.hash&&
    allow.test(u.pathname)&&(u.search===""||(/\/contents\//u.test(u.pathname)&&/^\?ref=[a-f0-9]{40}$/u.test(u.search)))&&
    (opt.method===undefined||opt.method==="GET"),"public-get-out-of-scope");
  const signal=opt.signal?AbortSignal.any([opt.signal,AbortSignal.timeout(4500)]):AbortSignal.timeout(4500);
  let response;
  try {
    response=await fetch(u,{method:"GET",redirect:"error",cache:"no-store",signal,
      headers:{"Accept":"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"asen-t16-synthetic-proof"}});
  }catch(e){throw Error(e?.name==="TimeoutError"||e?.name==="AbortError"?"public-get-timeout":"public-get-transport-failed");}
  if(response.status===404){await response.body?.cancel();return {status:404,json:null};}
  insist(response.status===200,"public-get-unavailable");
  const parts=[];let bytes=0;
  for await(const part of response.body){bytes+=part.byteLength;insist(bytes<=1048576,"public-get-body-limit");parts.push(part);}
  return {status:200,json:JSON.parse(Buffer.concat(parts).toString("utf8"))};
}
const readAtHead=makeGitHubReadOnlyAdapter(getPublicGitHub);
function observeFromPinnedRest({run,jobResponse,candidate},runId){
  insist(sid(runId)&&run?.id?.toString()===runId&&Number.isSafeInteger(run.workflow_id)&&run.path===WORKFLOW_PATH,
    "unverified-github-run");
  insist(jobResponse?.total_count===1&&Array.isArray(jobResponse.jobs)&&jobResponse.jobs.length===1&&
    candidate?.sha===T16.source&&candidate?.tree?.sha===T16.tree,"unverified-connector-candidate-or-job");
  // The trusted official run response contains workflow_id/path. No unsupported supplemental workflow lookup.
  const officialWorkflow={id:run.workflow_id,path:run.path};
  const observed=observeT16Run({run,workflow:officialWorkflow,jobs:jobResponse.jobs,
    armed:{grantId:GRANT,nonce:NONCE},verifiedCandidateTree:candidate.tree.sha});
  insist(observed.ref===BRANCH,"unverified-proof-branch");
  return observed;
}
async function getObserved(runId){
  insist(sid(runId),"invalid-run-id");
  const [run,jobResponse,candidate]=await Promise.all([
    getPublicGitHub(hostApi+"/actions/runs/"+runId),
    getPublicGitHub(hostApi+"/actions/runs/"+runId+"/attempts/1/jobs"),
    getPublicGitHub(hostApi+"/git/commits/"+T16.source)]);
  return observeFromPinnedRest({run:run.json,jobResponse:jobResponse.json,candidate:candidate.json},runId);
}
async function connectorFacts(snapshot,runId,now){
  const wanted=["schema","capturedAt","run","jobs","candidate","coordRef","coordinationFile"];
  insist(noExtra(snapshot,wanted)&&snapshot.schema==="t16-e-official-connector-snapshot/v1"&&
    Number.isSafeInteger(snapshot.capturedAt)&&snapshot.capturedAt<=now&&now-snapshot.capturedAt<=25000,
    "invalid-or-stale-connector-snapshot");
  const observed=observeFromPinnedRest({run:snapshot.run,jobResponse:snapshot.jobs,candidate:snapshot.candidate},runId);
  const c=snapshot.coordinationFile;
  insist(noExtra(c,["at","endpoint","status","json"])&&c.at===snapshot.coordRef?.object?.sha&&gsha(c.at)&&
    c.endpoint===hostApi+"/contents/"+keyPath()+"?ref="+c.at&&(c.status===200||(c.status===404&&c.json===null)),
    "unverified-connector-ref-or-blob");
  insist(snapshot.coordRef?.ref==="refs/heads/"+COORD&&snapshot.coordRef.object?.type==="commit",
    "unverified-connector-ref-or-blob");
  // Root connector emits bounded normalized base64 plus authoritative Git blob SHA, not raw REST file type/size.
  let record=null;
  if(c.status===200){
    const cfile=c.json;
    const sourceUrl="https://github.com/"+REPO+"/blob/"+c.at+"/"+keyPath();
    insist(cfile?.display_url===sourceUrl&&cfile?.encoding==="base64"&&gsha(cfile.sha)&&
      typeof cfile.content==="string"&&cfile.content.length<=12000&&/^[A-Za-z0-9+/=\r\n]+$/u.test(cfile.content),
      "unverified-connector-base64-file");
    const b64=cfile.content.replace(/[\r\n]/gu,"");
    const bytes=Buffer.from(b64,"base64");
    insist(bytes.length>0&&bytes.length<=8192&&bytes.toString("base64")===b64&&
      bridgeHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex")===cfile.sha,
      "binding-blob-mismatch");
    record=JSON.parse(bytes.toString("utf8"));
  }
  return {observed,current:{head:c.at,fileAt:c.at,record}};
}
const emitMutation=input=>console.log(JSON.stringify({query:"mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }",variables:{input}}));
const asBytes=x=>Buffer.from(JSON.stringify(x)+"\n","utf8");
async function emitAuthorization(mode,observed,current,now,keyFile){
  if(mode==="--draft"){
    insist(current.record===null,"grant-already-has-state");
    const draft={state:"armed-once",workApproval:"test-fixture-only",grantId:GRANT,nonce:NONCE,ref:BRANCH,
      expectedWorkflowSha:observed.workflowSha,expectedWorkflowId:observed.workflowId,expectedJobName:JOB_NAME,
      candidateTree:T16.tree,createdAt:now,expiresAt:now+120000};
    emitMutation({branch:{repositoryNameWithOwner:REPO,branchName:COORD},expectedHeadOid:current.head,
      message:{headline:"Arm one T16 hosted synthetic proof grant"},fileChanges:{additions:[{path:keyPath(),contents:asBytes(draft).toString("base64")}]}});
    return;
  }
  insist(mode==="--bind"&&typeof keyFile==="string"&&keyFile.startsWith("/"),"exclusive-mode-required");
  const k=localStat(keyFile);
  insist(k.isFile()&&!k.isSymbolicLink()&&(k.mode&0o077)===0&&k.uid===process.getuid(),"unsafe-test-key-file");
  const priv=localRead(keyFile,"utf8");
  insist(createPublicKey(createPrivateKey(priv)).export({type:"spki",format:"pem"}).toString()===publicPem(),"test-signer-mismatch");
  const {input}=buildCoordinatorBinding({draft:current.record,currentHead:current.head,observed,now,privateKeyPem:priv});
  emitMutation(input);
}
async function authorizeFromConnector(mode,runId,sourceFile,keyFile){
  insist(typeof sourceFile==="string"&&sourceFile.startsWith("/"),"invalid-connector-snapshot-path");
  const st=localStat(sourceFile);
  insist(st.isFile()&&!st.isSymbolicLink()&&st.size>0&&st.size<=1048576,"invalid-connector-snapshot-file");
  const snapshot=JSON.parse(localRead(sourceFile,"utf8"));
  const now=Date.now();
  const {observed,current}=await connectorFacts(snapshot,runId,now);
  await emitAuthorization(mode,observed,current,now,keyFile);
}
function requireCleanHostedEnv(){
  insist(!Object.keys(process.env).some(k=>/(TOKEN|API_KEY|PASSWORD|SECRET|CREDENTIAL|PROXY)/iu.test(k)),"untrusted-hosted-env");
}
function verifyLocalGitHubIdentity(actual){
  insist(process.env.GITHUB_REPOSITORY===REPO&&process.env.GITHUB_EVENT_NAME==="push"&&
    process.env.GITHUB_RUN_ID===actual.runId&&process.env.GITHUB_RUN_ATTEMPT==="1"&&process.env.GITHUB_RUN_NUMBER==="1"&&
    process.env.GITHUB_JOB===JOB_NAME&&process.env.GITHUB_REF===BRANCH&&
    process.env.GITHUB_WORKFLOW_REF===REPO+"/"+WORKFLOW_PATH+"@"+BRANCH&&
    process.env.GITHUB_WORKFLOW_SHA===actual.workflowSha&&process.env.GITHUB_SHA===actual.workflowSha,"github-environment-mismatch");
}
async function seal(output){
  requireCleanHostedEnv();
  const actual=await getObserved(process.env.GITHUB_RUN_ID);
  verifyLocalGitHubIdentity(actual);
  const start=performance.now();
  let selected;
  // Host path can perform public GET only. The broker and native child do not exist yet.
  while(performance.now()-start<7800){
    const timeLeft=Math.max(1,Math.floor(7800-(performance.now()-start)));
    const snapshot=await readAtHead({repository:REPO,branch:COORD,path:keyPath(),signal:AbortSignal.timeout(timeLeft)});
    if(snapshot.record?.state==="bound-once"){
      verifyBinding(snapshot.record,actual,publicPem(),Date.now());selected=snapshot;break;
    }
    insist(snapshot.record===null||(snapshot.record.state==="armed-once"&&snapshot.record.grantId===GRANT),"unrecognized-coordination-state");
    await new Promise(resolve=>setTimeout(resolve,Math.min(700,timeLeft)));
  }
  insist(selected,"binding-not-observed");
  const data=asBytes({actual,snapshot:selected});
  localWrite(output,data,{flag:"wx",mode:0o600});
  console.log(bridgeHash("sha256").update(data).digest("hex"));
}
async function consume(sealedFile,expectedDigest,dir){
  requireCleanHostedEnv();
  const ns=await import("node:os");
  insist(Object.entries(ns.networkInterfaces()).every(([n,a])=>n==="lo"&&a.every(x=>x.internal)),"not-loopback-namespace");
  insist(localFsType(dir).type!==0x01021994,"disk-proof-on-tmpfs");
  const bytes=localRead(sealedFile);
  insist(bytes.length<=32768&&ghash(expectedDigest)&&bridgeHash("sha256").update(bytes).digest("hex")===expectedDigest,"sealed-file-mismatch");
  const {actual,snapshot}=JSON.parse(bytes.toString("utf8"));
  insist(actual.ref===BRANCH&&actual.grantId===GRANT&&actual.nonce===NONCE,"sealed-identity-mismatch");
  verifyLocalGitHubIdentity(actual);
  const getSealed=async()=>snapshot; // no network path out from this phase.
  const store=createT16DurableFileStore(dir);
  const arm=makeT16ExecutionOrder()[0];
  const count=b=>({kind:"test-exact-serialized-bytes",bodyDigest:h256(b),inputTokensUpperBound:b.length});
  let httpd,hits=0;
  try {
    // Mismatched attempt/alternate job denied before any broker even binds.
    for(const delta of [{attempt:"2"},{runId:actual.runId+"1"},{jobId:actual.jobId+"1"},{nonce:"f".repeat(64)}]){
      await assertHosted.rejects(awaitBindingAndOpenTestBroker({actual:{...actual,...delta},publicKeyPem:publicPem(),readAtHead:getSealed,store,
       peer:"http://127.0.0.1:9/fixture",counter:count}),/launch-identity|binding-identity-mismatch/);
    }
    httpd=createServer((q,res)=>{
      if(q.method!=="POST"||q.url!=="/fixture"||q.headers.authorization!==undefined||q.socket.remoteAddress!=="127.0.0.1"||hits>0){
        res.statusCode=400;res.end();return;
      }
      q.resume();q.on("end",()=>{++hits;res.setHeader("content-type","application/json");
        res.end(JSON.stringify({id:"mock.hosted-custody",request_id:q.headers["x-test-request-id"],model:T16.model,
          usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3}}));});
    });
    await new Promise((ok,fail)=>{httpd.once("error",fail);httpd.listen(0,"127.0.0.1",ok);});
    const options={actual,publicKeyPem:publicPem(),readAtHead:getSealed,store,
      peer:"http://127.0.0.1:"+httpd.address().port+"/fixture",counter:count};
    const opened=await awaitBindingAndOpenTestBroker(options);
    const runId="fixture-hosted-stdio";
    opened.book.begin({slot:arm.id,runId,identity:{source:T16.source,hostPi:"1.6.0",platform:"linux",workers:1,model:T16.model,
      thinking:"off",inputDigest:"1".repeat(64),toolsDigest:"2".repeat(64),permissionsDigest:"3".repeat(64)}});
    const child=execFileSync(process.execPath,["--permission","--input-type=module","-e",
      'if(Object.keys(process.env).some(k=>/(TOKEN|API_KEY|SECRET|PASSWORD|CREDENTIAL|PROXY)/i.test(k)))process.exit(3);let s="";for await(const c of process.stdin)s+=c;const x=JSON.parse(s);if(x.channel!=="t16-fixture")process.exit(4);console.log(JSON.stringify({model:x.model,stream:false,max_tokens:10,messages:[{role:"user",content:"fixture only"}]}));'],
      {env:{PATH:"/usr/bin:/bin",LANG:"C.UTF-8"},encoding:"utf8",timeout:5000,input:JSON.stringify({channel:"t16-fixture",model:T16.model})});
    const r=await opened.broker.send({runId,requestId:"req.hosted",body:JSON.parse(child)});
    insist(r.testOnly&&r.providerReceiptObserved===false&&hits===1,"unexpected-synthetic-traffic");
    await assertHosted.rejects(awaitBindingAndOpenTestBroker(options),/campaign-already-consumed/);
    insist(hits===1,"unexpected-synthetic-traffic");
    console.log(JSON.stringify({hostedSyntheticBinding:true,canonicalSnapshotVerified:true,boundJob:true,wrongTupleDenied:true,
      localGrantReplayDenied:true,nativeNodeChildStdio:true,mockLoopbackRequests:1,nvidiaCalls:0,
      actualCompetingHostedRunExecuted:false,t16Acceptance:false,globalFull:false}));
  }finally{if(httpd)await new Promise(ok=>httpd.close(ok));store.close();}
}
try{
  const [mode,param,extra,third]=process.argv.slice(2);
  if(mode==="--self-test"){
    insist(BRANCH.startsWith("refs/heads/feat/asen-equipo-"),"branch");
    await assertHosted.rejects(getObserved("invalid"),/invalid-run-id/);
    await assertHosted.rejects(getPublicGitHub("https://integrate.api.nvidia.com/v1/chat/completions"),/public-get-out-of-scope/);
    console.log("hosted wrapper mode/GET denial passed");
  }else{
    checkPins();
    if(mode==="--draft-from-connector"||mode==="--bind-from-connector")await authorizeFromConnector(mode==="--draft-from-connector"?"--draft":"--bind",param,extra,third);
    else if(mode==="--seal")await seal(param);
    else if(mode==="--consume-offline")await consume(param,extra,third);
    else throw Error("exclusive-mode-required");
  }
}catch(e){
  const known=new Set(["invalid-fixture-pins","invalid-run-id","unverified-github-run","unverified-proof-branch","public-get-unavailable","public-get-timeout","public-get-transport-failed",
    "invalid-or-stale-connector-snapshot","unverified-connector-candidate-or-job","unverified-connector-ref-or-blob","unverified-connector-base64-file","binding-blob-mismatch",
    "grant-already-has-state","not-currently-armed","test-signer-mismatch","unsafe-test-key-file","github-environment-mismatch","binding-not-observed",
    "bad-binding-signature","binding-identity-mismatch","expired-binding","untrusted-hosted-env","campaign-already-consumed"]);
  console.error("T16_HOSTED_SYNTHETIC_BLOCKED "+(known.has(e?.message)?e.message:"preflight-or-proof-failed"));process.exitCode=1;
}

