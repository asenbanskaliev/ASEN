// Trusted-host candidate only. Do not mount this module into Pi.
import {request} from "node:https";
import {tlsReleaseBudget,armAuthorizedTlsBody} from "./t16-investigation-tls-release.mjs";
import {fixedInvestigationLookup} from "./t16-investigation-egress-policy.mjs";
import {ROUTE} from "./t16-investigation-inert-route.mjs";
const RUNNER_ROUTE_ENABLED=false;
const MAX_REQUEST=16*1024;
const EXPECTED=`https://${ROUTE.hostname}${ROUTE.path}`;
const deny=()=>{throw Error("INVESTIGATION_HTTPS_DISABLED_OR_INVALID");};
export function createFixedInvestigationHttps({getAuthorization,expiresAtMs,egressPolicy,assertOperationalWindow}={}){
 if(!RUNNER_ROUTE_ENABLED||!ROUTE.productionAvailable)deny();
 if(typeof getAuthorization!=="function"||typeof assertOperationalWindow!=="function"||!Number.isSafeInteger(expiresAtMs))deny();
 const lookup=fixedInvestigationLookup(egressPolicy);
 if(egressPolicy.expiresAtMs!==expiresAtMs)deny();
 return async input=>{
  if(input.url!==EXPECTED||input.model!==ROUTE.model||input.method!=="POST"||
     input.redirect!=="error"||input.retryLimit!==0||!(input.signal instanceof AbortSignal)||
     !Buffer.isBuffer(input.bytes)||input.bytes.length<1||input.bytes.length>MAX_REQUEST)deny();
  const body=Buffer.from(input.bytes);
  if(input.signal.aborted)deny();
  const budget=tlsReleaseBudget(expiresAtMs,1500);
  return new Promise((resolve,reject)=>{
   const refuse=()=>reject(Error("INVESTIGATION_HTTPS_UNVERIFIED"));
   const req=request({
    protocol:"https:",hostname:ROUTE.hostname,port:443,path:ROUTE.path,method:"POST",
    lookup:(host,options,cb)=>{if(!budget.available())cb(Error("INVESTIGATION_TLS_DEADLINE"));else lookup(host,options,cb);},family:4,autoSelectFamily:false,servername:ROUTE.hostname,minVersion:"TLSv1.2",rejectUnauthorized:true,
    agent:false,signal:input.signal,maxHeaderSize:8192,
    headers:{"content-type":"application/json","content-length":body.length,accept:"application/json",
     "accept-encoding":"identity",connection:"close"}
   });
   const timer=setTimeout(()=>req.destroy(Error("INVESTIGATION_HTTPS_TIMEOUT")),budget.remaining);
   req.once("close",()=>clearTimeout(timer));
   req.once("error",refuse);
   req.once("response",response=>{
    const status=response.statusCode;
    if(status!==200){response.destroy();resolve({status});return;}
    const h=response.headersDistinct;
    const one=name=>{const values=h[name];if(values===undefined)return; if(values.length!==1)deny();return values[0];};
    try{
     const contentType=one("content-type"),contentEncoding=one("content-encoding"),length=one("content-length");
     if(length!==undefined&&!/^[1-9][0-9]{0,4}$/u.test(length))deny();
     resolve({status,contentType,contentEncoding,contentLength:length===undefined?undefined:Number(length),chunks:response});
    }catch{response.destroy();refuse();}
   });
   armAuthorizedTlsBody(req,body,{host:ROUTE.hostname,ipv4:egressPolicy.ip,budget,signal:input.signal,beforeRelease:assertOperationalWindow,refused:refuse,
    setPrivateHeaders:checked=>{
     const value=getAuthorization();
     if(typeof value!=="string"||!/^Bearer [A-Za-z0-9._~+\/-]{16,512}={0,2}$/u.test(value))deny();
     checked.setHeader("authorization",value);
    }});
   // No req.end, write, or flushHeaders outside the authorized TLS callback.
  });
 };
}
