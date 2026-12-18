import {createHash} from "node:crypto";
import {R4_NVIDIA_CONTRACT as c} from "./r4-nvidia-request.mjs";
const hash=createHash("sha256").update(c.content).digest("hex");
const exact=(xs,n)=>Array.isArray(xs)&&xs.length===n;
const primary="asen-r4-fixture/primary",alternative="asen-r4-fixture/alternative";

export function summarizeRepeatable(r,b,sha,exitCode,live,runId){
 const w=r?.write,s=r?.switch,p=r?.process,h=r?.controlledFailure,x=r?.providerExchange;
 const pass=/^[a-f0-9]{40}$/u.test(sha)&&exitCode===0&&r?.status==="PASS"&&
  r.schema==="asen.r4.model-fallback/v1"&&r.providerMode==="host-transport-unverified"&&r.providerCredential==="loopback-only"&&
  exact(r.problems,0)&&r.cleanup==="removed"&&r.launch?.piVersion==="1.8.0"&&
  r.repo?.baseRevision===sha&&r.repo.headAfter===sha&&r.repo.cleanBefore===true&&r.repo.cleanAfter===true&&
  h?.primary429===1&&h.alternativeRequests===2&&h.writeOffered===1&&h.finalResponses===1&&h.rejected===0&&
  x?.schema==="asen.r4.exchange-host-unverified/v1"&&x.phase==="complete"&&x.attemptedTransportCalls===2&&
  x.reservedRequests===2&&x.reason===null&&x.realProviderRequests===null&&x.durableReservation===false&&
  exact(r.attempts,2)&&r.attempts[0]?.kind==="primary"&&r.attempts[0].modelConfirmed===true&&
  r.attempts[0].effectiveModel===primary&&r.attempts[0].providerAttemptObserved===true&&
  r.attempts[1]?.kind==="fallback"&&r.attempts[1].modelConfirmed===true&&r.attempts[1].effectiveModel===alternative&&
  s?.primaryCategory==="rate_limit"&&exact(s.switches,1)&&s.switches[0]?.from===primary&&s.switches[0].to===alternative&&
  s.switches[0].category==="rate_limit"&&exact(s.consents,1)&&s.consents[0]?.to===alternative&&s.consents[0].approved===true&&
  r.dispatch?.ok===true&&p?.writeStarts===1&&p.writeEnds===1&&p.writeErrors===0&&p.toolErrors===0&&
  w?.path===c.path&&w.native?.rpcMatched===true&&w.native.attributionMatched===true&&w.headPinned===true&&
  w.exactScope===true&&w.exactBytes===true&&exact(w.changedPaths,1)&&w.changedPaths[0]===c.path&&
  w.expectedSha256===hash&&w.observedSha256===hash&&
  b.phase==="complete"&&b.attempts===2&&exact(b.observations,2)&&b.observations.every(o=>o.http===200&&o.validated===true);
 return {schema:"asen.r4.repeatable/v1",sha,runId,status:pass?"PASS":"FAIL",
  mode:live?"nvidia-real-through-bridge":"host-transport-simulated",requestedProviderModel:live?c.model:null,
  confirmedProviderModel:live&&b.observations.some(o=>o.validated)?c.model:null,
  attemptedRealProviderRequests:live?b.attempts:0,confirmedRealProviderResponses:live?b.observations.filter(o=>o.http!==null).length:0,
  simulatedRequests:live?0:b.attempts,observations:b.observations,
  reason:pass?null:b.reason??"native-receipt-unverified",billingVerified:false,durableReservation:false,
  globalFull:false,...(pass?{piVersion:"1.8.0",primary429:1,category:"rate_limit",switches:1,consents:1,
   writeStarts:1,writeEnds:1,writeSha256:hash,sourceUnchanged:true,nativeWriteCorrelated:true}: {})};
}
