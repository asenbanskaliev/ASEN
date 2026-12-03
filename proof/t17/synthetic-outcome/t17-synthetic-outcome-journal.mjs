import {createHash} from "node:crypto";
import {constants as fs,closeSync,fstatSync,fsyncSync,openSync,readSync,writeSync} from "node:fs";
import {dirname} from "node:path";
// Standalone synthetic diagnostic. No production trust or integration.
const DOMAIN="T17_V3C_SYNTHETIC_OUTCOME_V1", LIMIT=16384;
const hash=x=>createHash("sha256").update(x).digest("hex");
const stages=["reserved","tls-started","request-write-started","response-observed","receipt-validated"];
const caseOk=x=>typeof x==="string"&&/^dummy-[a-z0-9-]{1,48}$/u.test(x);
const no=()=>{throw Error("T17_SYNTHETIC_JOURNAL_INVALID");};
const any=(s,x)=>s.includes(x);
function initial(){return {phase:null,closed:false,ordinal:0,turn:null,counts:Object.fromEntries(stages.map(k=>[k,0]))};}
function advance(o,event,n){
 if(o.closed||!Number.isSafeInteger(n)||n<0||n>6)no();
 const x={...o,counts:{...o.counts}};
 if(event==="pre-key"&&x.phase===null&&n===0)x.phase=event;
 else if(event==="before-fd"&&x.phase==="pre-key"&&n===0)x.phase=event;
 else if(event==="fd-handoff"&&x.phase==="before-fd"&&n===0)x.phase=event;
 else if(event==="closed"&&x.phase!==null&&n===0)x.closed=true;
 else if(x.phase==="fd-handoff"&&any(stages,event)){
  const prev=stages.indexOf(x.turn),idx=stages.indexOf(event);
  if(event==="reserved"){
   if(n!==x.ordinal+1||(x.turn!==null&&x.turn!=="receipt-validated"))no();
   x.ordinal=n;
  }else if(n!==x.ordinal||n===0||idx!==prev+1)no();
  x.turn=event;x.counts[event]++;
 }else no();
 return x;
}
function make(caseId,index,event,n,previous){
 const body=[DOMAIN,caseId,index,event,n,previous];
 return JSON.stringify([...body,hash(JSON.stringify(body))])+"\n";
}
export function createSyntheticOutcomeJournal(path,caseId){
 if(!caseOk(caseId))no();
 const fd=openSync(path,fs.O_WRONLY|fs.O_CREAT|fs.O_EXCL|fs.O_NOFOLLOW,0o600);
 let ok=false;
 try{
  const dir=openSync(dirname(path),fs.O_RDONLY|fs.O_DIRECTORY|fs.O_NOFOLLOW);
  try{fsyncSync(dir);}finally{closeSync(dir);}
  ok=true;
 }finally{if(!ok)closeSync(fd);}
 let previous="0".repeat(64),index=0,state=initial(),released=false;
 return Object.freeze({
  append(event,ordinal=0){
   if(released)no();
   const next=advance(state,event,ordinal);
   const line=make(caseId,index,event,ordinal,previous), bytes=Buffer.from(line);
   try{
    if(writeSync(fd,bytes)!==bytes.length)no();
    fsyncSync(fd);
   }catch(e){this.release();throw e;}
   previous=JSON.parse(line).at(-1);index++;state=next;
  },
  release(){if(!released){released=true;closeSync(fd);}},
 });
}
const outcome=(status,phase=null,counts=null,lowerBound=null,upperBound=null)=>Object.freeze({
 scope:"synthetic-only",status,phase,journalVerified:status==="verified-closed",
 observedCounts:counts&&Object.freeze({...counts}),lowerBound,upperBound,
});
export function inspectSyntheticOutcome(path,caseId){
 if(!caseOk(caseId))return outcome("unverified");
 let fd;
 try{fd=openSync(path,fs.O_RDONLY|fs.O_NOFOLLOW|fs.O_NONBLOCK);}
 catch(e){return outcome(e.code==="ENOENT"?"missing":"unverified");}
 try{
  const st=fstatSync(fd);
  if(!st.isFile()||(st.mode&0o077)!==0||st.size>LIMIT)return outcome("unverified");
  const buffer=Buffer.alloc(LIMIT+1),len=readSync(fd,buffer);
  if(len!==st.size||len===0||len>LIMIT||fstatSync(fd).size!==len)return outcome("unverified");
  const raw=new TextDecoder("utf-8",{fatal:true}).decode(buffer.subarray(0,len));
  const lines=raw.split("\n");
  if(lines.pop()!=="")return outcome("unverified"); // never pronounce zero after a torn write
  let previous="0".repeat(64),state=initial();
  for(const [i,line] of lines.entries()){
   const p=JSON.parse(line);
   if(!Array.isArray(p)||p.length!==7||p[0]!==DOMAIN||p[1]!==caseId||p[2]!==i||p[5]!==previous||
     line+"\n"!==make(caseId,i,p[3],p[4],previous))return outcome("unverified");
   previous=p[6];state=advance(state,p[3],p[4]);
  }
  if(!state.closed)return outcome("verified-prefix-interrupted",state.phase,state.counts,
    state.counts["response-observed"]||null,null);
  return outcome("verified-closed",state.phase,state.counts,state.counts["response-observed"],state.counts["request-write-started"]);
 }catch{return outcome("unverified");}
 finally{closeSync(fd);}
}
