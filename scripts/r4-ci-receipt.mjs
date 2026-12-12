import {createHash} from "node:crypto";
import {openSync,readSync,closeSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {PRIMARY,OFFLINE_ALTERNATIVE} from "./r4-loopback-provider.mjs";
import {R4_NVIDIA_CONTRACT} from "./r4-nvidia-request.mjs";

const SHA=/^[a-f0-9]{40}$/u;
const WRITE_PATH=R4_NVIDIA_CONTRACT.path;
const WRITE_HASH=createHash("sha256").update(R4_NVIDIA_CONTRACT.content).digest("hex");
const exact=(xs,n)=>Array.isArray(xs)&&xs.length===n;
const confirmed=(row,kind,model)=>row?.kind===kind&&row.effectiveModel===model&&row.modelConfirmed===true;

export function summarizeR4Ci(r,sha,exitCode,expectedPiVersion){
  const validSha=typeof sha==="string"&&SHA.test(sha);
  const out={schema:"asen.r4.ci-synthetic/v1",sha:validSha?sha:null,status:"FAIL",
    providerMode:"loopback-simulated",realProviderRequests:0,globalFull:false};
  const source=r?.repo, http=r?.controlledFailure, sw=r?.switch, tool=r?.process, w=r?.write, x=r?.providerExchange;
  const piVerified=expectedPiVersion==="1.8.0"&&r?.launch?.piVersion==="1.8.0";
  const accepted=(expectedPiVersion===undefined||piVerified)&&validSha&&exitCode===0&&r?.schema==="asen.r4.model-fallback/v1"&&
    r.status==="PASS"&&r.providerMode==="loopback-simulated"&&r.providerCredential==="loopback-only"&&
    exact(r.problems,0)&&r.cleanup==="removed"&&
    source?.baseRevision===sha&&source.headAfter===sha&&source.cleanBefore===true&&source.cleanAfter===true&&
    http?.primary429===1&&http.alternativeRequests===2&&http.writeOffered===1&&http.finalResponses===1&&http.rejected===0&&
    x?.schema==="asen.r4.exchange-local/v1"&&x.phase==="complete"&&x.reservedRequests===2&&x.attemptedTransportCalls===2&&x.reason===null&&
    x.syntheticOnly===true&&x.durableReservation===false&&x.realProviderRequests===0&&x.globalFull===false&&
    exact(r.attempts,2)&&confirmed(r.attempts[0],"primary",PRIMARY)&&r.attempts[0].providerAttemptObserved===true&&
    confirmed(r.attempts[1],"fallback",OFFLINE_ALTERNATIVE)&&
    sw?.primaryCategory==="rate_limit"&&exact(sw.switches,1)&&sw.switches[0]?.from===PRIMARY&&
    sw.switches[0].to===OFFLINE_ALTERNATIVE&&sw.switches[0].category==="rate_limit"&&
    exact(sw.consents,1)&&sw.consents[0]?.to===OFFLINE_ALTERNATIVE&&sw.consents[0].approved===true&&
    r.dispatch?.ok===true&&tool?.writeStarts===1&&tool.writeEnds===1&&tool.writeErrors===0&&tool.toolErrors===0&&
    w?.path===WRITE_PATH&&w.native?.rpcMatched===true&&w.native.attributionMatched===true&&w.headPinned===true&&w.exactScope===true&&w.exactBytes===true&&
    exact(w.changedPaths,1)&&w.changedPaths[0]===WRITE_PATH&&w.expectedSha256===WRITE_HASH&&w.observedSha256===WRITE_HASH;
  if(!accepted)return {...out,reason:"ensayo-o-recibo-no-verificado"};
  return {...out,status:"PASS",...(piVerified?{piVersion:"1.8.0"}:{}),primary429:1,category:"rate_limit",switches:1,consents:1,
    alternativeResponses:2,writeStarts:1,writeEnds:1,writeSha256:w.observedSha256,
    changedPath:WRITE_PATH,nativeWriteCorrelated:true,providerContractSimulated:true,sourceUnchanged:true,cleanup:"removed"};
}

function readBounded(path){
  const fd=openSync(path,"r");
  try{
    const buffer=Buffer.alloc(64*1024+1);
    let at=0;
    while(at<buffer.length){
      const read=readSync(fd,buffer,at,buffer.length-at,null);
      if(read===0)break;
      at+=read;
    }
    if(at===buffer.length)return null;
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(buffer.subarray(0,at)));
  }finally{closeSync(fd);}
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [path,sha,code,expectedPiVersion]=process.argv.slice(2);
  let report=null;
  try{report=readBounded(path);}catch{/* Nunca publicar rutas, datos brutos ni errores del analizador. */}
  const summary=summarizeR4Ci(report,sha,code==="0"?0:1,expectedPiVersion);
  process.stdout.write(JSON.stringify(summary)+"\n");
  process.exitCode=summary.status==="PASS"?0:1;
}
