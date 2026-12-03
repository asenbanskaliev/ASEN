// Isolated host broker review candidate. Keep this out of both native containers.
import assert from "node:assert/strict";
import {createPublicKey} from "node:crypto";
import {constants,fsyncSync,closeSync,openSync,fstatSync,readFileSync,writeFileSync,lstatSync,statfsSync,statSync} from "node:fs";
import {join} from "node:path";
import {FILES,makeInvestigationFixtureArm,isHashOnlyFinalResult} from "./t16-investigation-fixture-protocol.mjs";
import {ROUTE,WORKFLOW_REF,verifyInvestigationGrant,exactReservation,projectValidatedReply} from "./t16-investigation-inert-route.mjs";
import {buildReadBinding} from "./t16-investigation-dynamic-gate.mjs";
import {sha,encodeRequest} from "./t16-investigation-pipe-contract.mjs";
import {captureBoundedHttp} from "./t16-investigation-transport.mjs";
import {ISSUE_FLOOR_MS,assertCurrentSlotWindow} from "./t16-investigation-time-budget.mjs";
import {verifyInvestigationEgress,remainingPairBudgetMs,renderKernelPolicy} from "./t16-investigation-egress-policy.mjs";
import {createFixedInvestigationHttps} from "./t16-investigation-https-disabled.mjs";

const ENABLE_LIVE_BROKER=true;
const INVESTIGATION_SIGNER_PUBLIC_KEY="-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAck8yPgvGMh1wrWVWUCXLozVt2+sH5AuG/EH9a6v6eWw=\n-----END PUBLIC KEY-----\n";
const INVESTIGATION_SIGNER_DER_SHA256="e921a3497f237e28c73f9ff0eb1b5913d0b69b873c60fc4033cf37f0acf102f5";
const ENDPOINT=`https://${ROUTE.hostname}${ROUTE.path}`;
const ORDER=["asen-1","asen-2","asen-3","reference-1","reference-2","reference-3"];
const HEX=/^[a-f0-9]{64}$/u, ID=/^[1-9][0-9]{0,19}$/u;
const pack=value=>Buffer.from(JSON.stringify(value)+"\n");
const FLAG=constants.O_NOFOLLOW;
function read(root,name,max=16384){
 const fd=openSync(join(root,name),constants.O_RDONLY|FLAG|constants.O_NONBLOCK);
 try{
  const s=fstatSync(fd);
  assert.ok(s.isFile()&&s.nlink===1&&s.uid===process.getuid()&&(s.mode&0o077)===0&&s.size>0&&s.size<=max);
  const bytes=readFileSync(fd);
  assert.equal(bytes.length,s.size);
  return bytes;
 }finally{closeSync(fd);}
}
function exists(root,name){
 try{lstatSync(join(root,name));return true;}catch(error){if(error.code==="ENOENT")return false;throw error;}
}
function persist(root,name,bytes){
 const fd=openSync(join(root,name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|FLAG,0o600);
 try{writeFileSync(fd,bytes);fsyncSync(fd);}finally{closeSync(fd);}
 const d=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|FLAG);
 try{fsyncSync(d);}finally{closeSync(d);}
}
function reserveClaim(root,scope,verified){
 const bytes=pack({schema:"asen.t16.investigation.claim/v1",runId:scope.runId,workflowSha:scope.workflowSha,
  runAttempt:1,grantSha256:verified.grantSha256});
 if(!exists(root,"campaign.claim"))persist(root,"campaign.claim",bytes);
 assert.ok(read(root,"campaign.claim").equals(bytes));
}
function restore({root,scope,verified,mode,receipts,arm,ordinal}){
 const validator=makeInvestigationFixtureArm(arm);
 let prior=null;
 for(let n=1;n<ordinal;n++){
  const name=arm+"-"+n,row=receipts.get(name),partial=validator.beginTurn();
  assert.ok(row&&row.state==="verified"&&row.result==="tool-request-admitted"&&row.mode===mode&&row.runId===scope.runId);
  assert.equal(row.grantSha256,verified.grantSha256);
  assert.equal(partial.ticket.requestSha256,row.publicBodySha256);
  const bytes=read(root,name+".projection");
  assert.equal(sha(bytes),row.projectionSha256);
  const turn=validator.recordHttp(partial.ticket,{status:200,contentType:"application/json",bytes});
  assert.equal(turn.action,"read-fixture");
  const raw=JSON.parse(bytes),call=raw.choices[0].message.tool_calls[0],text=FILES[turn.path];
  assert.equal(raw.id,"projected-"+row.providerResponseIdSha256);
  prior=sha(JSON.stringify(buildReadBinding(n,turn,sha(text),sha(bytes))));
  validator.recordNativeRead({toolCallId:turn.toolCallId,toolName:"read",args:{path:turn.path},
   content:[{type:"text",text}],isError:false});
  validator.bindNativeWire({assistant:{role:"assistant",tool_calls:[call]},
   tool:{role:"tool",tool_call_id:turn.toolCallId,content:text}});
 }
 return {validator,prior,...validator.beginTurn()};
}
function cleanRecord(bytes){
 assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=4096);
 const value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 assert.ok(bytes.equals(pack(value)));
 return value;
}
function gates({readyBytes,witnessBytes,scope,expected,verified,slot,mode}){
 const ready=cleanRecord(readyBytes),witness=cleanRecord(witnessBytes);
 const {arm,ordinal}=expected.ticket;
 const proof=exactReservation(encodeRequest(arm,ordinal,expected.body),expected.body,scope,verified,arm,ordinal,expected.prior);
 const campaign=mode==="fixture-only"?"positive":"investigation-live";
 const expectedReady={schema:"asen.t16.fixture.dynamic-ready/v1",runId:scope.runId,workflowSha:scope.workflowSha,
  runAttempt:1,campaign,slot,reserve:{schema:"asen.t16.dry.investigation.pair-reservation/v1",arm,ordinal,
   requestSha256:proof.publicBodySha256,priorNativeBindingSha256:proof.priorNativeBindingSha256,fixtureOnly:mode==="fixture-only"}};
 assert.deepEqual(ready,expectedReady);
 assert.match(witness.artifactId,ID);assert.match(witness.archiveSha256,HEX);
 assert.deepEqual(witness,{schema:"asen.t16.fixture.dynamic-witness/v1",runId:scope.runId,workflowSha:scope.workflowSha,
  runAttempt:1,campaign,slot,readySha256:sha(readyBytes),artifactId:witness.artifactId,archiveSha256:witness.archiveSha256});
 return {proof,witness};
}
function provePrefix(root,slot,scope,verified,mode){
 const i=ORDER.indexOf(slot),receipts=new Map(),responseIds=new Set();
 assert.ok(i>=0&&!exists(root,"campaign.terminal"));
 for(let n=0;n<i;n++){
  const prior=ORDER[n],attempt=cleanRecord(read(root,prior+".attempt"));
  const row=cleanRecord(read(root,prior+".receipt"));
  assert.equal(row.schema,"asen.t16.investigation.slot-receipt/v1");
  assert.equal(row.workflowSha,scope.workflowSha);
  assert.equal(row.runId,scope.runId);
  assert.equal(row.slot,prior);assert.equal(row.state,"verified");
  assert.equal(row.reservationSha256,sha(pack(attempt)));
  assert.equal(row.grantSha256,verified.grantSha256);
  assert.equal(row.mode,mode);
  if(n===2){
   assert.ok(["answer-correct","answer-wrong","answer-format-invalid"].includes(row.result));
   assert.equal(typeof row.answerScore,"boolean");
   assert.equal(row.answerScore,row.result==="answer-correct");
   assert.match(row.answerSha256,HEX);
   if(row.result==="answer-format-invalid"){assert.equal(row.status,200);assert.equal(row.projectionSha256,null);assert.ok(!exists(root,prior+".projection"));}
   else assert.match(row.projectionSha256,HEX);
  }else assert.equal(row.result,"tool-request-admitted");
  assert.match(row.providerResponseIdSha256,HEX);
  assert.ok(!responseIds.has(row.providerResponseIdSha256));
  responseIds.add(row.providerResponseIdSha256);
  receipts.set(prior,row);
 }
 assert.ok(!exists(root,slot+".attempt")&&!exists(root,slot+".receipt")&&!exists(root,slot+".projection"));
 return receipts;
}
async function runSlot(args,exchange,mode){
 const {root,scope,signed,slot,readyBytes,witnessBytes}=args;
 const st=lstatSync(root);
 assert.ok(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o077)===0);
 assert.equal(scope.readContractSha256,sha(pack(FILES)));
 assert.equal(scope.firstPublicBodySha256,sha(makeInvestigationFixtureArm("asen").beginTurn().body));
 const verified=verifyInvestigationGrant(signed.bytes,signed.sig,signed.anchor,scope,Math.floor(Date.now()/1000));
 const receipts=provePrefix(root,slot,scope,verified,mode);
 const i=ORDER.indexOf(slot),arm=i<3?"asen":"reference",ordinal=i%3+1;
 if(mode==="provider")assert.ok(remainingPairBudgetMs({expiresAtMs:verified.expiresAt*1000,ordinalIndex:i}).allowed);
 const expected=restore({root,scope,verified,mode,receipts,arm,ordinal});
 const exact=gates({readyBytes,witnessBytes,scope,expected,verified,slot,mode});
 assert.ok(![...receipts.values()].some(p=>p.artifactId===exact.witness.artifactId));
 // One-use within exact run/attempt; every subsequent slot requires this identical claim.
 reserveClaim(root,scope,verified);
 const attempt={schema:"asen.t16.investigation.attempt/v1",slot,mode,runId:scope.runId,workflowSha:scope.workflowSha,
  grantSha256:verified.grantSha256,witness:exact.witness,reservation:exact.proof};
 persist(root,slot+".attempt",pack(attempt)); // fsync before even calling the HTTP adapter
 const base={schema:"asen.t16.investigation.slot-receipt/v1",slot,mode,runId:scope.runId,workflowSha:scope.workflowSha,
  grantSha256:verified.grantSha256,artifactId:exact.witness.artifactId,publicBodySha256:exact.proof.publicBodySha256,
  reservationSha256:sha(pack(attempt))};
 const state={status:null,reason:null};
 const controller=new AbortController();
 let timer,out=null,row=null,attemptInvoked=false,started=null,elapsed=null,reason="dispatch-precondition";
 try{
  const remaining=Math.min(1500,verified.expiresAt*1000-Date.now());
  assert.ok(remaining>0);
  const stop=new Promise((_,reject)=>{timer=setTimeout(()=>{reason="dispatch-deadline";controller.abort();reject(Error("BROKER_DEADLINE"));},remaining);});
  const capture=Promise.resolve().then(()=>{
   assert.ok(!controller.signal.aborted&&Date.now()<verified.expiresAt*1000);
   started=performance.now();attemptInvoked=true;reason="transport-no-headers";
   return exchange(Object.freeze({url:ENDPOINT,model:ROUTE.model,method:"POST",redirect:"error",retryLimit:0,
    bytes:Buffer.from(expected.body),signal:controller.signal}));
  }).then(response=>captureBoundedHttp(response,controller.signal,state));
  const edge=await Promise.race([capture,stop]);
  elapsed=performance.now()-started;
  reason="response-decoder";
  const verdict=expected.validator.recordHttp(expected.ticket,edge);
  const checked=expected.validator.summary().receipts.at(-1);
  if(verdict.action==="stop"){reason=checked.reason??"response-decoder";throw Error("BROKER_RESPONSE_INVALID");}
  reason="response-id-repeat-global";
  assert.match(checked.responseIdSha256,HEX);
  assert.ok(![...receipts.values()].some(p=>p.providerResponseIdSha256===checked.responseIdSha256));
  reason="response-projection";
  if(verdict.action==="observed-final"){
   assert.equal(ordinal,3);assert.ok(isHashOnlyFinalResult(checked.result));
  }else out=projectValidatedReply(verdict,checked,ordinal);
  row={...base,state:"verified",status:200,result:checked.result,providerEnvelopeSha256:checked.httpBodySha256,
   providerResponseIdSha256:checked.responseIdSha256,projectionSha256:out?.receipt.projectionSha256??null,
   usage:checked.usage,exchangeMs:elapsed};
  if(ordinal===3)Object.assign(row,{answerScore:checked.answerScore,answerSha256:checked.answerSha256??null});
 }catch{
  row={...base,state:attemptInvoked?"unknown":"not-started",status:state.status,
   result:"stopped-no-replacement",reason:reason==="dispatch-deadline"?reason:state.reason??reason,exchangeMs:elapsed};
 }finally{clearTimeout(timer);controller.abort();}
 if(out!==null)persist(root,slot+".projection",out.safe);
 // Even a validated wrong final answer retains its original receipt (no replacement).
 persist(root,slot+".receipt",pack(row));
 if(row.state!=="verified"||(isHashOnlyFinalResult(row.result)&&row.result!=="answer-format-invalid")||slot===ORDER.at(-1)){
  persist(root,"campaign.terminal",pack({slot,runId:scope.runId,workflowSha:scope.workflowSha,mode,result:row.result}));
 }
 // Callers can release projection only after confirmed receipt fsync. No raw vendor response leaves process.
 return Object.freeze({receipt:row,projection:out?.safe??null});
}

// Production is unavailable at compile time here and independently in the TLS module.
// The positive fixture injection is not a switch for network or for production use.
export const runTrustedFixtureSlot=(args,exchange)=>runSlot(args,exchange,"fixture-only");
export function deriveTrustedEgressPlan(args){
 if(!ENABLE_LIVE_BROKER||!ROUTE.productionAvailable||!INVESTIGATION_SIGNER_PUBLIC_KEY)throw Error("INVESTIGATION_TRUSTED_LIVE_DISABLED");
 const s=args.scope;
 assert.equal(s.eventName,"push");assert.equal(s.repository,"asenbanskaliev/ASEN");
 assert.equal(s.workflowRef,WORKFLOW_REF);assert.equal(s.ref,WORKFLOW_REF.split("@")[1]);
 assert.equal(s.jobId,"investigation-broker");assert.equal(s.runAttempt,"1");
 assert.match(s.pinnedActorId,ID);assert.equal(s.actorId,s.pinnedActorId);assert.equal(s.actor,s.pinnedActor);
 assert.equal(s.triggeringActor,s.pinnedActor);
 assert.ok(ORDER.includes(args.slot));
 assert.equal(sha(createPublicKey(INVESTIGATION_SIGNER_PUBLIC_KEY).export({type:"spki",format:"der"})),INVESTIGATION_SIGNER_DER_SHA256);
 // Reverify to bind exact TLS deadline before constructing the adapter. No credential lookup here.
 const pinned={...args,signed:{...args.signed,anchor:INVESTIGATION_SIGNER_PUBLIC_KEY}};
 const t=verifyInvestigationGrant(pinned.signed.bytes,pinned.signed.sig,pinned.signed.anchor,pinned.scope,Math.floor(Date.now()/1000));
 assert.ok((t.expiresAt-JSON.parse(pinned.signed.bytes).notBefore)*1000>=ISSUE_FLOOR_MS);
 const policy=verifyInvestigationEgress(pinned.egress.bytes,pinned.egress.sig,INVESTIGATION_SIGNER_PUBLIC_KEY,
  {...s,grantSha256:t.grantSha256,grantNotBefore:JSON.parse(pinned.signed.bytes).notBefore,grantExpiresAt:t.expiresAt},Math.floor(Date.now()/1000));
 assert.ok(remainingPairBudgetMs({expiresAtMs:policy.expiresAtMs,ordinalIndex:ORDER.indexOf(args.slot)}).allowed);
 return {pinned,policy,rules:renderKernelPolicy(policy.ip)};
}
export async function runTrustedLiveSlot(args,getAuthorization){
 const {pinned,policy,rules}=deriveTrustedEgressPlan(args);
 assert.match(readFileSync("/proc/self/status","utf8"),/^CapEff:\s+0+$/m);
 assert.equal(args.root,"/broker-ledger"); // unique durable host mount
 assert.notEqual(statfsSync(args.root).type,0x01021994);
 const proof=args.kernelProof;
 assert.deepEqual(proof,{schema:"asen.t16.investigation.kernel-egress/v1",ip:policy.ip,egressSha256:policy.egressSha256,
  ruleSha256:sha(rules),namespaceInode:String(statSync("/proc/self/ns/net").ino)});
 assert.equal(args.slotWindowPath,"/slot-window.json");
 const slotIdentity={runId:args.scope.runId,workflowSha:args.scope.workflowSha,runAttempt:1,slot:args.slot};
 const assertOperationalWindow=()=>assertCurrentSlotWindow(args.slotWindowPath,slotIdentity);
 assertOperationalWindow();
 return runSlot(pinned,createFixedInvestigationHttps({getAuthorization,expiresAtMs:policy.expiresAtMs,
  egressPolicy:policy,assertOperationalWindow}),"provider");
}
