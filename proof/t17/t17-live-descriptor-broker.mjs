import {constants as fs,closeSync,fsyncSync,lstatSync,openSync,readFileSync,writeSync,createReadStream,readlinkSync} from "node:fs";
import {join,isAbsolute} from "node:path";
import {createInterface} from "node:readline";
import {admitRealT17} from "./t17-real-delegated-grant.mjs";
import {attachT17Provider} from "./t17-provider-sse.mjs";
import {newRoleDeadline,ensureRoleDeadline,remainingNs} from "./t17-live-deadline.mjs";
import {parseStrictJson} from "./t17-strict-json.mjs";
import {requirePublicPrototypeRoster,requireExactWire,WIRE_DIGEST,PUBLIC_CATALOG_SCOPE_DIGEST} from "./t17-input-bound-preflight.mjs";
import {MANIFEST,manifestDigest} from "./t17-synthetic-conjunction.mjs";
const stop=v=>{if(!v)throw Error("T17_TYPED_DESCRIPTOR_BROKER_BLOCKED");};
const fp=/^[a-f0-9]{64}$/u;
function readRoot(p){
 stop(isAbsolute(p));const st=lstatSync(p);
 stop(st.uid===0&&st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o022)===0&&st.size>0&&st.size<=16384);
 return parseStrictJson(readFileSync(p,"utf8"));
}
function persist(dir,name,data){
 const b=Buffer.from(JSON.stringify(data)+"\n","utf8");
 stop(b.length<=1024);
 const fd=openSync(join(dir,name),fs.O_WRONLY|fs.O_CREAT|fs.O_EXCL|fs.O_NOFOLLOW,0o600);
 try{stop(writeSync(fd,b,0,b.length)===b.length);fsyncSync(fd);}finally{closeSync(fd);}
 const h=openSync(dir,fs.O_RDONLY|fs.O_DIRECTORY|fs.O_NOFOLLOW);
 try{fsyncSync(h);}finally{closeSync(h);}
}
let dir,valid=0,last=0;
try{
 stop(process.getuid()>0&&!Object.keys(process.env).some(k=>/(TOKEN|API_KEY|PASSWORD|SECRET|CREDENTIAL|PROXY|NODE_OPTIONS)/iu.test(k)));
 const [sealFile,attestedFile,d,requestFd,responseFd]=process.argv.slice(2);dir=d;
 stop(isAbsolute(dir));const st=lstatSync(dir);
 stop(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o077)===0);
 const seal=readRoot(sealFile),proof=readRoot(attestedFile);
 stop(proof.runId===seal.observed.runId&&proof.workflowSha===seal.observed.workflowSha&&proof.ipv4===seal.signed.payload.ipv4&&
  proof.brokerUid===process.getuid()&&proof.brokerGid===process.getgid()&&new Set([proof.runnerUid,proof.workerUid,proof.brokerUid]).size===3&&
  proof.brokerNetNs===readlinkSync("/proc/self/ns/net")&&fp.test(proof.routeFingerprint)&&
  proof.clock?.wallExpiryMs===Math.min(seal.signed.payload.expiresAt,seal.signed.payload.dnsExpiresAt));
 remainingNs(proof.clock);
 requirePublicPrototypeRoster(); // Runtime static roster verification; signed E authorization remains separate.
 const a=admitRealT17({...seal,controls:{freshExternalLedgerVerified:true,egressIp:proof.ipv4,
  egressTopologyVerified:true,piLoopbackAndDistinctUidVerified:true,brokerOnlySecretBoundaryVerified:true,
  ownerNoCostScopeAttested:seal.signed.payload.accountCostPolicy==="OWNER_ATTESTED_NO_COST_SCOPE_NOT_BILLING_VERIFIED",
  publicCatalogScopeDigest:PUBLIC_CATALOG_SCOPE_DIGEST /* public route scope; not evidence of account or billing */},
  consumeUniqueGrant:r=>{persist(dir,r.keyId+".used",r);return true;}});
 const {lease}=a.binding;
 const wf=Number(requestFd),rf=Number(responseFd);
 for(const fd of [wf,rf])stop(Number.isSafeInteger(fd)&&fd>=3&&/^pipe:\[\d+\]$/u.test(readlinkSync("/proc/self/fd/"+fd)));
 stop(wf!==rf);
 const up=createReadStream(null,{fd:rf,autoClose:true,highWaterMark:4096});
 const feed=up[Symbol.asyncIterator]();let rest="",deadline=0n;
 const live=()=>ensureRoleDeadline(proof.clock,deadline);
 async function reply(signal){
  for(;;){
   signal.throwIfAborted();live();const i=rest.indexOf("\n");
   if(i>=0){const out=rest.slice(0,i);rest=rest.slice(i+1);return parseStrictJson(out);}
   let rejectAbort;const interrupt=()=>{up.destroy();rejectAbort(Error("T17_TYPED_DESCRIPTOR_BROKER_BLOCKED"));};
   const canceled=new Promise((_,reject)=>{rejectAbort=reject;});
   signal.addEventListener("abort",interrupt,{once:true});
   let x;try{signal.throwIfAborted();x=await Promise.race([feed.next(),canceled]);}finally{signal.removeEventListener("abort",interrupt);}
   signal.throwIfAborted();live();stop(!x.done);
   rest+=Buffer.from(x.value).toString("ascii");stop(rest.length<=33792);
  }
 }
 const turn=attachT17Provider({binding:a.binding,deadlineMs:7000,consumeOrdinal:async(t,signal)=>{
  live();
  stop(!signal.aborted&&last===valid&&last<6);
  const [ordinal,role,phase,model,path]=MANIFEST[last];
  stop(t.ordinal===ordinal&&t.role===role&&t.model===model&&t.phase===phase&&t.lease===lease);
  persist(dir,lease+"."+ordinal+".reserved",{ordinal,role,phase,model,path,fixtureOnly:true});
  last=ordinal;return true;
 },post:async (url,options)=>{
  stop(url===a.endpoint&&options.method==="POST"&&options.redirect==="error"&&typeof options.body==="string"&&Buffer.byteLength(options.body)<=4096);
  requireExactWire(last,options.body);options.signal.throwIfAborted();live();
  const input=Buffer.from(JSON.stringify({ordinal:last,lease,deadlineNs:String(deadline),body:options.body})+"\n");
  stop(input.length<=8192&&writeSync(wf,input,0,input.length)===input.length);
  const x=await reply(options.signal);
  stop(Object.keys(x).sort().join(",")==="body,ordinal"&&x.ordinal===last&&typeof x.body==="string"&&
   /^[A-Za-z0-9+/]+={0,2}$/u.test(x.body)&&x.body.length<=32768);
  const wire=Buffer.from(x.body,"base64");stop(wire.length<=24576&&wire.toString("base64")===x.body);
  return new Response(wire,{status:200,headers:{"content-type":"text/event-stream"}});
 }});
 for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
  stop(Buffer.byteLength(line)>0&&Buffer.byteLength(line)<=4096);
  deadline=newRoleDeadline(proof.clock);
  const msg=parseStrictJson(line),x=await turn(msg);live();
  persist(dir,lease+"."+x.ordinal+".settled",{schema:"asen.t17.real-delegated-turn-receipt/v3",runId:a.binding.run,
   workflowSha:seal.observed.workflowSha,jobId:seal.observed.jobId,candidateSha:a.binding.sha,candidateTree:a.binding.tree,manifestDigest,wireDigest:WIRE_DIGEST,lease,
   ordinal:x.ordinal,phase:x.phase,model:x.model,role:msg.role,receiptIdHash:x.receiptIdHash,
   promptTokens:x.promptTokens,completionTokens:x.completionTokens});
  valid++;
  process.stdout.write(JSON.stringify(x)+"\n");
 }
 stop(last===6&&valid===6&&rest==="");
 up.destroy();closeSync(wf);
 persist(dir,"terminal.json",{runId:a.binding.run,durablyReserved:last,durablySettled:valid,providerAttempts:6,
  providerReceiptComplete:true,originalT17Admitted:false,fixtureTopologyAccepted:false});
}catch{
 if(dir)try{persist(dir,"blocked.json",{durablyReserved:last,durablySettled:valid,originalT17Admitted:false});}catch{}
 process.exitCode=1;console.error("T17_TYPED_DESCRIPTOR_BROKER_BLOCKED");
}

