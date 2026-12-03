import {createHash,createPublicKey,verify} from "node:crypto";
import {constants as fs,closeSync,fsyncSync,lstatSync,openSync,readFileSync,writeSync} from "node:fs";
import {join} from "node:path";
import {LANE,SH,TREE,CAP,MODELS} from "./native-delegated-pi-bridge.mjs";
const SCHEMA="asen.e.t17-synthetic-conjunction/v1";
const deny=ok=>{if(!ok)throw Error("T17_SYNTHETIC_CONJUNCTION_BLOCKED");};
const isHex=(v,n)=>typeof v==="string"&&v.length===n&&/^[a-f0-9]+$/u.test(v);
const digits=v=>typeof v==="string"&&/^[1-9][0-9]{0,20}$/u.test(v);
const h=v=>createHash("sha256").update(v).digest("hex");
const shape=(x,k)=>x&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).sort().join(",")===[...k].sort().join(",");
export const MANIFEST=Object.freeze([
 [1,"worker-a","write",MODELS.writer,"a.txt"],[2,"worker-a","settle",MODELS.writer,"a.txt"],
 [3,"worker-b","write",MODELS.writer,"b.txt"],[4,"worker-b","settle",MODELS.writer,"b.txt"],
 [5,"judge-a","judge",MODELS["judge-a"],null],[6,"judge-b","judge",MODELS["judge-b"],null],
].map(Object.freeze));
export const manifestDigest=h(JSON.stringify(MANIFEST));
const keys=["schema","purpose","lane","grant","nonce","repository","ref","workflowPath","workflowSha","workflowId","runId","jobId","attempt","runNumber","candidateSha","tree","manifestDigest","maxOrdinals","issuedAt","expiresAt"];
export function t17FixtureSignedBody(x){
 deny(shape(x,keys));
 return Buffer.from(JSON.stringify(keys.map(k=>[k,x[k]])),"utf8");
}
export function verifySyntheticBinding({signed,observed,publicKeyPem,now=Date.now()}={}){
 deny(shape(signed,["payload","signature"])&&shape(signed.payload,keys)&&typeof signed.signature==="string"&&/^[A-Za-z0-9+/]{86}==$/u.test(signed.signature));
 const p=signed.payload,v=new Date(now).getTime(), key=createPublicKey(publicKeyPem);
 deny(key.asymmetricKeyType==="ed25519"&&verify(null,t17FixtureSignedBody(p),key,Buffer.from(signed.signature,"base64")));
 deny(p.schema===SCHEMA&&p.purpose==="provider-free-e-test-fixture-only"&&p.lane===LANE&&
  isHex(p.grant,64)&&isHex(p.nonce,64)&&p.grant!==p.nonce&&p.repository==="asenbanskaliev/ASEN"&&
  typeof p.ref==="string"&&/^refs\/heads\/feat\/asen-equipo-[a-zA-Z0-9._-]{1,120}$/u.test(p.ref)&&
  p.workflowPath===".github/workflows/t17-delegated-fixture.no-provider.yml"&&isHex(p.workflowSha,40)&&
  digits(p.workflowId)&&digits(p.runId)&&digits(p.jobId)&&p.attempt==="1"&&digits(p.runNumber)&&
  p.candidateSha===SH&&p.tree===TREE&&p.manifestDigest===manifestDigest&&p.maxOrdinals===CAP&&
  Number.isSafeInteger(p.issuedAt)&&Number.isSafeInteger(p.expiresAt)&&p.expiresAt>p.issuedAt&&p.expiresAt-p.issuedAt<=120_000&&
  Number.isSafeInteger(v)&&v>=p.issuedAt&&v<=p.expiresAt);
 for(const k of ["repository","ref","workflowPath","workflowSha","workflowId","runId","jobId","attempt","runNumber","candidateSha","tree"])
  deny(observed?.[k]===p[k]);
 return Object.freeze({...p});
}
const grantName=p=>h(JSON.stringify(["T17-synthetic-one-use-v1",p.repository,p.grant]))+".grant";
function dircheck(d){
 const st=lstatSync(d);deny(st.isDirectory()&&!st.isSymbolicLink()&&(st.mode&0o077)===0);
}
function appendOnce(dir,file,value){
 const fd=openSync(join(dir,file),fs.O_WRONLY|fs.O_CREAT|fs.O_EXCL|fs.O_NOFOLLOW,0o600);
 const data=Buffer.from(JSON.stringify(value)+"\n","utf8");
 try{deny(data.length<=1024&&writeSync(fd,data,0,data.length)===data.length);fsyncSync(fd);}finally{closeSync(fd);}
 const h=openSync(dir,fs.O_RDONLY|fs.O_DIRECTORY|fs.O_NOFOLLOW);
 try{fsyncSync(h);}finally{closeSync(h);}
}
const rawBinding=(verified)=>({lane:LANE,sha:SH,tree:TREE,attempt:1,maxRequests:CAP,run:verified.runId,
 lease:h(JSON.stringify(["T17-provider-free-lease-v1",verified.repository,verified.grant,verified.nonce,
  verified.workflowSha,verified.workflowId,verified.runId,verified.jobId,manifestDigest]))});
export function consumeSyntheticGrant({signed,observed,publicKeyPem,custody,now}={}){
 const verified=verifySyntheticBinding({signed,observed,publicKeyPem,now});
 dircheck(custody);
 const binding=rawBinding(verified);
 try{appendOnce(custody,grantName(verified),{schema:SCHEMA,lease:binding.lease,synthetic:true,manifestDigest});}
 catch{throw Error("T17_SYNTHETIC_GRANT_USED_OR_STORE_UNCERTAIN");}
 return Object.freeze(binding);
}
// This is the broker-only ordinal store. Root must supply a read-only sealed
// handoff and positively verify the matching tombstone before launching the broker.
export function makeSyntheticOrdinalGate({binding,leaseSeal,store}={}){
 dircheck(store);
 deny(binding?.lane===LANE&&binding.sha===SH&&binding.tree===TREE&&binding.attempt===1&&binding.maxRequests===CAP&&
  digits(binding.run)&&isHex(binding.lease,64)&&shape(leaseSeal,["schema","lease","synthetic","manifestDigest"])&&
  leaseSeal.schema===SCHEMA&&leaseSeal.lease===binding.lease&&leaseSeal.synthetic===true&&leaseSeal.manifestDigest===manifestDigest);
 let position=0,dead=false;
 return function consumeOrdinal(ticket){
  try{
   deny(!dead&&position<CAP);
   const [ordinal,role,phase,model,path]=MANIFEST[position];
   for(const k of ["lane","sha","tree","attempt","run","lease"])deny(ticket?.[k]===binding[k]);
   deny(ticket.ordinal===ordinal&&ticket.role===role&&ticket.phase===phase&&ticket.model===model);
   appendOnce(store,binding.lease+"."+ordinal+".turn",{ordinal,role,phase,model,path,synthetic:true});
   position++;return true;
  }catch{dead=true;return false;}
 };
}
export function readTombstone({signed,custody,binding}={}){
 dircheck(custody);
 const f=join(custody,grantName(signed.payload)), st=lstatSync(f);
 deny(st.isFile()&&!st.isSymbolicLink()&&st.size>0&&st.size<=1024);
 const file=JSON.parse(readFileSync(f,"utf8"));
 deny(file.lease===binding.lease&&file.schema===SCHEMA&&file.synthetic===true&&file.manifestDigest===manifestDigest);
 return file;
}

