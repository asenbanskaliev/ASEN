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

import {createServer} from "node:http";
import {spawnSync} from "node:child_process";
import {chmodSync,mkdirSync,readFileSync,readdirSync,realpathSync,statfsSync,symlinkSync,writeFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
const PROOF_MODE="offline-custody-proof";
const GID="9".repeat(64); // synthetic control identifier only, never actual authorization.
const base=Object.freeze({
  repo:"asenbanskaliev/ASEN",event:"push",ref:"refs/heads/feat/asen-equipo-E-E1-g2-private-custody-fixture",
  authorizedRef:"refs/heads/feat/asen-equipo-E-E1-g2-private-custody-fixture",runAttempt:"1",runNumber:"1",runId:"19",
  authorizedWorkflowSha:"a".repeat(40),workflowSha:"a".repeat(40), authorizationGrantId:GID,
  source:T16.source,tree:T16.tree,reference:T16.reference,referenceTree:T16.referenceTree,readinessRun:T16.readinessRun,
  freshNvidiaOnlyAuthorization:true,zeroCostAttested:true,stockGentlePeerDifferenceApproved:true,
  routeIsolatedAndReviewed:true,syntheticToolParityVerified:true
});
const SP=Object.freeze({slot:makeT16ExecutionOrder()[0].id,runId:"fixture-run",identity:{source:T16.source,
  hostPi:"1.6.0",platform:"linux",workers:1,model:T16.model,thinking:"off",inputDigest:"1".repeat(64),
  toolsDigest:"2".repeat(64),permissionsDigest:"3".repeat(64)}});
const BYTES=Buffer.from("exact synthetic reservation bytes","utf8");
const PROOF={authoritative:true,inputTokensUpperBound:BYTES.length,bodyDigest:h256(BYTES)};
const REQUEST={requestId:"req.crashreservation",runId:SP.runId,model:T16.model,thinking:"off",
  url:T16.route,method:"POST",retries:0,fallback:false,redirects:false,maxOutput:16};
const keyOf=c=>h256(JSON.stringify(["T16-approval-tombstone-v1",c.repo,c.authorizationGrantId]));
const cleanEnv=()=>({PATH:"/usr/bin:/bin",LANG:"C.UTF-8",ASEN_T16_CUSTODY_MODE:PROOF_MODE});
function guard(){assert.equal(process.platform,"linux");assert.equal(process.env.ASEN_T16_CUSTODY_MODE,PROOF_MODE);
  assert.equal(Object.keys(process.env).some(k=>/(API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PROXY)/i.test(k)),false);}
function privateDir(root,name){const p=join(root,name);mkdirSync(p,{mode:0o700});return p;}
function crashWorker(path) {
  guard();
  const ledger=createT16DurableFileStore(path);
  const book=createT16Book(base,ledger);
  book.begin(SP);book.reserve(REQUEST,BYTES,PROOF);
  // No orderly process close or JS finalizer; the parent must find durable records.
  process.kill(process.pid,"SIGKILL");
}
function reopenWorker(path) {
  guard();
  const ledger=createT16DurableFileStore(path);
  try{
    // Same approval identifier, deliberately changed execution identifiers.
    const distinct={...base,runId:"20",authorizedWorkflowSha:"b".repeat(40),workflowSha:"b".repeat(40)};
    assert.throws(()=>createT16Book(distinct,ledger),/campaign-already-consumed/);
    assert.throws(()=>createT16Book({...distinct,runAttempt:"2"},ledger),/launch-denied/);
  }finally{ledger.close();}
}
function sessionChild(root) {
  const script=String.raw`
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
assert.ok(process.permission);
const raw=process.argv[1];
assert.equal(Object.keys(process.env).some(k=>/(API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PROXY)/i.test(k)),false);
assert.throws(()=>readFileSync(raw),e=>e.code==="ERR_ACCESS_DENIED");
assert.throws(()=>writeFileSync(raw+".evil","write"),e=>e.code==="ERR_ACCESS_DENIED");
let input="";for await(const s of process.stdin)input+=s;
assert.deepEqual(JSON.parse(input),{role:"synthetic-parent",request:"fixture-only"});
console.log(JSON.stringify({verifiedNoLedgerAccess:true,body:{messages:[{content:"Datos sintéticos: á + 🚀",role:"user"}],
 max_tokens:16,model:"nvidia/nemotron-3.5-lightning-30b-a3b",stream:false}}));
`;
  const c=spawnSync(process.execPath,["--permission","--input-type=module","-e",script,root],{encoding:"utf8",
    timeout:5000,env:cleanEnv(),input:JSON.stringify({role:"synthetic-parent",request:"fixture-only"})});
  assert.equal(c.status,0); assert.equal(c.signal,null);
  const result=JSON.parse(c.stdout);
  assert.equal(result.verifiedNoLedgerAccess,true);
  return result.body;
}
async function liveFixture(rootArg){
  guard();const root=realpathSync(rootArg);
  // Do not test fsync on a caller tmpfs. Docker binds a private runner-disk directory.
  assert.notEqual(statfsSync(root).type,0x01021994,"disk proof cannot be performed on tmpfs");
  assert.deepEqual(readdirSync(root),[]);
  const crash=privateDir(root,"crash");
  const self=fileURLToPath(import.meta.url);
  const killed=spawnSync(process.execPath,[self,"--crash",crash],{timeout:10000,env:cleanEnv(),stdio:"ignore"});
  assert.equal(killed.signal,"SIGKILL");assert.equal(killed.status,null);
  const ledgerFile=join(crash,keyOf(base)+".jsonl");
  const recovered=readFileSync(ledgerFile,"utf8").trimEnd().split("\n").map(line=>JSON.parse(line));
  assert.deepEqual(recovered.map(x=>x.event),["campaign-consumed","arm-begin","request-reserved"]);
  assert.equal(recovered[2].bodyDigest,h256(BYTES));assert.equal(recovered[2].requestId,REQUEST.requestId);
  const bytesBefore=readFileSync(ledgerFile);
  const again=spawnSync(process.execPath,[self,"--reopen",crash],{timeout:10000,env:cleanEnv(),stdio:"ignore"});
  assert.equal(again.status,0);assert.equal(again.signal,null);
  assert.deepEqual(readFileSync(ledgerFile),bytesBefore,"reopen did not reset or modify tombstone");
  const alias=privateDir(root,"alias");
  const victim=join(alias,"fixture-victim");
  writeFileSync(victim,"fixture-safe",{flag:"wx",mode:0o600});
  symlinkSync(victim,join(alias,keyOf(base)+".jsonl"));
  const aliasStore=createT16DurableFileStore(alias);
  try{assert.throws(()=>createT16Book(base,aliasStore),/campaign-already-consumed/);}
  finally{aliasStore.close();}
  assert.equal(readFileSync(victim,"utf8"),"fixture-safe");
  const childBody=sessionChild(ledgerFile);
  let hits=0, last;
  const server=createServer((req,res)=>{
    assert.equal(req.socket.remoteAddress,"127.0.0.1");assert.equal(req.headers.authorization,undefined);
    let list=[];req.on("data",s=>list.push(s));req.on("end",()=>{
      ++hits;last=Buffer.concat(list);
      res.setHeader("content-type","application/json");
      res.end(JSON.stringify({id:"mock.custody",request_id:req.headers["x-test-request-id"],model:T16.model,
        usage:{prompt_tokens:last.length,completion_tokens:2,total_tokens:last.length+2}}));
    });
  });
  await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
  try {
    const peer="http://127.0.0.1:"+server.address().port+"/fixture";
    const count=b=>({kind:"test-exact-serialized-bytes",bodyDigest:h256(b),inputTokensUpperBound:b.length});
    const realDisk=privateDir(root,"transport");
    const store=createT16DurableFileStore(realDisk);
    try {
      const book=createT16Book(base,store);book.begin(SP);
      const broker=createT16LoopbackBroker({mode:"mock-loopback-only",peer,boundary:book,counter:count});
      const result=await broker.send({runId:SP.runId,requestId:"transport.passed",body:childBody});
      assert.equal(result.providerReceiptObserved,false);assert.equal(result.bodyDigest,h256(last));assert.equal(hits,1);
      const events=readFileSync(join(realDisk,keyOf(base)+".jsonl"),"utf8").trimEnd().split("\n").map(JSON.parse);
      assert.deepEqual(events.map(x=>x.event),["campaign-consumed","arm-begin","request-reserved","request-settled"]);
      await assert.rejects(broker.send({runId:SP.runId,requestId:"transport.passed",body:childBody}),/request-unverified/);
      assert.equal(hits,1,"duplicate request did not send");
    }finally{store.close();}
    const syncFail=privateDir(root,"sync-failure");
    const store2=createT16DurableFileStore(syncFail);
    const book2=createT16Book(base,store2);book2.begin(SP);store2.close();
    const broker2=createT16LoopbackBroker({mode:"mock-loopback-only",peer,boundary:book2,counter:count});
    await assert.rejects(broker2.send({runId:SP.runId,requestId:"transport.denied",body:childBody}),/ledger-write-failed/);
    assert.equal(hits,1, "failed real disk adapter must never send");
    assert.equal(book2.summary().requestsReserved,0);
    assert.equal(book2.summary().halted,"ledger-write-failed");
  }finally{await new Promise(ok=>server.close(ok));}
  console.log(JSON.stringify({diskProof:true,coldReopen:true,sigkillReservationSurvived:true,duplicateGrantDenied:true,
    grantAttemptAndWorkflowChangeDenied:true,journalAliasDenied:true,realDiskAdapterFailureStoppedSend:true,
    childStdioOnly:true,childLedgerPermissionDenied:true,childCredentialsPresent:false,duplicateRequestStoppedSend:true,mockLoopbackRequests:1,nvidiaCalls:0,
    crossGithubRunCustodyVerified:false,t16Acceptance:false,globalFull:false}));
}
function staticChecks(){
  assert.equal(keyOf(base),keyOf({...base,workflowSha:"b".repeat(40),runId:"334"}));
  assert.notEqual(keyOf(base),keyOf({...base,authorizationGrantId:"8".repeat(64)}));
  assert.throws(()=>requireT16Launch({...base,authorizationGrantId:"x"}),/launch-denied/);
  assert.throws(()=>createT16LoopbackBroker({mode:"live"}),/no-live-mode/);
  const childBody=sessionChild("/proc/self/status");
  assert.equal(childBody.model,T16.model);
  console.log("static custody guards and native Node stdio/permission denial passed; no disk claim");
}
try{
  const mode=process.argv[2];
  if(mode==="--self-test")staticChecks();
  else if(mode==="--crash")crashWorker(process.argv[3]);
  else if(mode==="--reopen")reopenWorker(process.argv[3]);
  else if(mode==="--offline-fixture")await liveFixture(process.argv[3]);
  else throw Error("not an optional mode");
}catch{console.error("T16_OFFLINE_CUSTODY_BLOCKED");process.exitCode=1;}
