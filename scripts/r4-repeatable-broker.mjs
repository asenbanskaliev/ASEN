import {createHash} from "node:crypto";
import {buildR4NvidiaFirstRequest,buildR4NvidiaFinalRequest,R4_NVIDIA_CONTRACT as c} from "./r4-nvidia-request.mjs";
import {parseR4NvidiaResponse,R4_NVIDIA_RESPONSE_MAX_BYTES as maxBytes} from "./r4-nvidia-response.mjs";

const hash=createHash("sha256").update(c.content).digest("hex");
const deny=()=>({status:502,payload:null});
const discard=body=>{try{void body?.cancel().catch(()=>{});}catch{/* Ya se rechazó el cuerpo. */}};
const envelope=(message,finish_reason,totalTokens)=>({
 model:c.model,choices:[{index:0,finish_reason,message}],
 ...(totalTokens===null?{}:{usage:{total_tokens:totalTokens}})
});

// Este control no lee secretos ni concede permiso. El proceso anfitrión
// proporciona un transporte; su contrato impide datos libres y reiteraciones.
export function createR4RepeatableBroker({send,verifyWrite}){
 if(typeof send!=="function"||typeof verifyWrite!=="function")throw Error("Falta control del anfitrión");
 let phase="initial",id=null,attempts=0,busy=false,reason=null;
 const observations=[];
 const block=code=>{phase="blocked";reason=code;return deny();};
 return {
  async request(body){
   if(busy||!["initial","written"].includes(phase))return block("sequence");
   busy=true;
   const proposal=phase==="initial",stage=proposal?"proposal":"final";
   try{
    if(typeof body!=="string"||Buffer.byteLength(body)>4096)return block("body");
    const expected=proposal?buildR4NvidiaFirstRequest():buildR4NvidiaFinalRequest({
     id,starts:1,successfulEnds:1,changedPaths:[c.path],observedSha256:hash});
    if(body!==JSON.stringify(expected.body))return block("contract");
    if(!proposal&&!await verifyWrite())return block("write-unverified");
    if(phase==="blocked"||attempts>=2)return block("sequence");
    attempts++;
    const observed=await send(expected);
    if(phase==="blocked")return deny();
    const result=parseR4NvidiaResponse({phase:stage,status:observed?.status,contentType:observed?.contentType,body:observed?.body});
    observations.push({phase:stage,http:Number.isInteger(observed?.status)?observed.status:null,
     validated:result.ok,totalTokens:result.ok?result.totalTokens:null});
    if(!result.ok)return block(result.reason);
    if(proposal){
     id=result.toolCallId;phase="written";
     return {status:200,payload:envelope({role:"assistant",tool_calls:[{id,type:"function",
      function:{name:"write",arguments:JSON.stringify({path:c.path,content:c.content})}}]},"tool_calls",result.totalTokens)};
    }
    phase="complete";
    return {status:200,payload:envelope({role:"assistant",content:c.finalText},"stop",result.totalTokens)};
   }catch{return block("transport");}
   finally{busy=false;}
  },
  summary:()=>({phase,reason,attempts,observations:observations.map(row=>({...row}))})
 };
}

// Transporte HTTPS de destino fijo. Nunca registra cabeceras ni cuerpo.
export function createR4RepeatableHttps(secret,fetcher=fetch){
 if(typeof secret!=="string"||!secret.trim())throw Error("Falta credencial");
 return async request=>{
  if(request.url!==c.endpoint||request.method!=="POST")throw Error("Destino fuera del contrato");
  const signal=AbortSignal.timeout(30_000);
  const response=await fetcher(c.endpoint,{method:"POST",redirect:"error",cache:"no-store",
   headers:{"Content-Type":"application/json",Accept:"application/json",Authorization:"Bearer "+secret},
   body:JSON.stringify(request.body),signal});
  const status=response.status,contentType=response.headers.get("content-type");
  // Desde que llegan las cabeceras, conservar el HTTP aun si el cuerpo
  // no se puede validar. El analizador recibirá un cuerpo ausente y fallará.
  const unvalidated={status,contentType};
  if(status!==200){discard(response.body);return unvalidated;}
  if(!response.body)return unvalidated;
  let reader;
  const chunks=[];
  let size=0;
  try{
   reader=response.body.getReader();
   for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.byteLength;
    if(size>maxBytes)throw Error("Respuesta demasiado grande");
    chunks.push(value);
   }
   reader.releaseLock();reader=undefined;
   return {status,contentType,body:Buffer.concat(chunks,size)};
  }catch{return unvalidated;}
  finally{discard(reader);}
 };
}
