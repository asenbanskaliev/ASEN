// Inert broker transport cut. Nothing in this module can open an HTTP socket.
import {constants,openSync,writeFileSync,fsyncSync,closeSync} from "node:fs";
import {join} from "node:path";
import {makeInvestigationFixtureArm} from "./t16-investigation-fixture-protocol.mjs";
import {ROUTE, exactReservation, verifyFinalizedSlot, projectValidatedReply} from "./t16-investigation-inert-route.mjs";
import {sha} from "./t16-investigation-pipe-contract.mjs";

const MAX=16384, DEADLINE=1500;
const ENDPOINT=`https://${ROUTE.hostname}${ROUTE.path}`;
const ARMS=["asen","reference"];
const pack=x=>Buffer.from(JSON.stringify(x)+"\n");
const fail=()=>{throw Error("INVESTIGATION_TRANSPORT_CLOSED");};

function persist(dir,name,record){
 const fd=openSync(join(dir,name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{writeFileSync(fd,pack(record));fsyncSync(fd);}finally{closeSync(fd);}
 const d=openSync(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try{fsyncSync(d);}finally{closeSync(d);}
}
export async function captureBoundedHttp(response,signal,state){
 const stop=reason=>{state.reason=reason;fail();};
 const status=response?.status;
 if(!Number.isInteger(status)||status<100||status>599)stop("http-status-shape");
 state.status=status;
 if(status!==200)stop("http-status-not-200");
 const {contentType,contentEncoding,contentLength,chunks}=response;
 if(typeof contentType!=="string"||contentType.length>96||
    !/^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?\s*$/iu.test(contentType))stop("http-content-type");
 if(contentEncoding!==undefined&&(typeof contentEncoding!=="string"||!/^identity$/iu.test(contentEncoding)))stop("http-content-encoding");
 if(contentLength!==undefined&&(!Number.isSafeInteger(contentLength)||contentLength<1||contentLength>MAX))stop("http-content-length");
 if(!chunks?.[Symbol.asyncIterator])stop("http-body-stream");
 let size=0,count=0;
 const parts=[];
 try{
  for await(const part of chunks){
   if(signal.aborted)stop("http-body-aborted");
   if(!Buffer.isBuffer(part)||part.length===0||++count>512)stop("http-body-framing");
   if((size+=part.length)>MAX)stop("http-body-size");
   parts.push(Buffer.from(part));
  }
 }catch{
  stop(state.reason??"http-body-read");
 }
 if(signal.aborted)stop("http-body-aborted");
 if(size===0)stop("http-body-empty");
 if(contentLength!==undefined&&size!==contentLength)stop("http-content-length");
 return {status,contentType,bytes:Buffer.concat(parts,size)};
}

// The sole test socket substitute is supplied by the offline, isolated caller.
// Production is not an environment-variable switch: there is no such adapter.
export function createInvestigationTransport({mode,dir,scope,grant,fixtureExchange}){
 if(mode!=="fixture-only"||ROUTE.productionAvailable!==false||typeof fixtureExchange!=="function")fail();
 const fixedScope=structuredClone(scope),fixedGrant=structuredClone(grant);
 const validators=ARMS.map(makeInvestigationFixtureArm);
 let cursor=0,busy=false,closed=false,awaiting=null,prior=null;
 return Object.freeze({
  bindNativeRead(event,wire){
   if(closed||busy||!awaiting)fail();
   try{
    const arm=validators[Math.floor(cursor/3)];
    arm.recordNativeRead(event);
    arm.bindNativeWire(wire);
    prior=sha(pack({schema:"asen.t16.fixture.transport.read/v1",projection:awaiting,event,wire}));
    awaiting=null;
    return prior;
   }catch{closed=true;fail();}
  },
  async dispatch(frame,witness){
   if(closed||busy||awaiting||cursor>=6)fail();
   busy=true;
   const index=Math.floor(cursor/3),arm=ARMS[index],ordinal=cursor%3+1;
   let name, binding, reserved=false, attemptStarted=false;
   const observed={status:null};
   try{
    const v=validators[index], turn=v.beginTurn();
    if(turn.ticket.ordinal!==ordinal)fail();
    const record=exactReservation(frame,turn.body,fixedScope,fixedGrant,arm,ordinal,prior);
    binding=verifyFinalizedSlot(witness,record);
    name=`${arm}-${ordinal}`;
    persist(dir,name+".attempt",{mode:"fixture-only",record,witness:binding});
    reserved=true;
    const controller=new AbortController();
    let timer, pending;
    const timed=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error("FIXTURE_TIMEOUT"));},DEADLINE);});
    let edge;
    try{
     attemptStarted=true;
     pending=Promise.resolve().then(()=>fixtureExchange(Object.freeze({url:ENDPOINT,method:"POST",
      redirect:"error",retryLimit:0,model:ROUTE.model,headers:Object.freeze({"content-type":"application/json"}),
      bytes:Buffer.from(turn.body),signal:controller.signal}))).then(response=>captureBoundedHttp(response,controller.signal,observed));
     edge=await Promise.race([pending,timed]);
    }finally{clearTimeout(timer);controller.abort();}
    const verdict=v.recordHttp(turn.ticket,edge);
    const row=v.summary().receipts.at(-1);
    if(verdict.action==="stop")fail();
    const out=projectValidatedReply(verdict,row,ordinal);
    const receipt=Object.freeze({mode:"fixture-only",actualProviderCalls:0,arm,ordinal,reservationSha256:binding.recordSha256,
     artifactId:binding.artifactId,status:200,result:row.result,...out.receipt});
    persist(dir,name+".receipt",receipt);
    cursor++;
    if(ordinal<3)awaiting=out.receipt.projectionSha256;
    else {prior=null;if(!verdict.correct)closed=true;}
    return {receipt,projection:out.safe};
   }catch{
    closed=true;
    if(reserved)persist(dir,name+".stopped",{mode:"fixture-only",actualProviderCalls:0,
     reservationSha256:binding.recordSha256,status:observed.status,outcome:attemptStarted?"fixture-outcome-unverified":"fixture-not-started"});
    fail();
   }finally{busy=false;}
  }
 });
}
