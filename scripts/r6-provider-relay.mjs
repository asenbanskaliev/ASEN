import {createServer} from "node:http";
import {once} from "node:events";
import {randomBytes,createHash} from "node:crypto";

export const PI_VERSION="1.8.0";
export const PROVIDER="asen-r6-fixture";
export const MODEL="nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
export const LOCAL_MODEL=MODEL.split("/")[1];
export const PROMPT="Calcula 28 + 19 - 11. Responde únicamente R6_RESULT_ seguido del resultado entero, sin explicación ni herramientas.";
export const EXPECTED="R6_RESULT_"+(28+19-11);
export const MODES=Object.freeze(["tui","rpc","json","print"]);
export const SYSTEMS=Object.freeze(["linux","win32","darwin"]);
export const sha256=text=>createHash("sha256").update(text).digest("hex");
export const MAX_BODY=128*1024;
export const MAX_RESPONSE=64*1024;
export const MAX_OUTPUT_TOKENS=512;

// El anfitrión nunca envía contexto de la máquina ni contenido arbitrario del hijo.
export function upstreamBody(){
 return {model:MODEL,messages:[{role:"user",content:PROMPT}],max_tokens:MAX_OUTPUT_TOKENS,temperature:0,stream:false};
}
export function admitRequest(body){
 if(!Array.isArray(body?.messages))return false;
 const user=body.messages.filter(m=>m?.role==="user");
 const content=user?.[0]?.content;
 const prompt=Array.isArray(content)&&content.length===1&&content[0]?.type==="text"?content[0].text:content;
 return body?.model===LOCAL_MODEL&&body.stream===true&&Array.isArray(body.messages)&&
  body.messages.length<=2&&body.messages.every(m=>["system","user"].includes(m?.role))&&
  user.length===1&&prompt===PROMPT&&(body.tools===undefined||Array.isArray(body.tools)&&body.tools.length===0);
}
export function admitResponse(observed){
 const row=observed?.body;
 const choice=row?.choices?.[0];
 const msg=choice?.message;
 const tokens=row?.usage?.total_tokens;
 return observed?.status===200&&[MODEL,LOCAL_MODEL].includes(row?.model)&&
  Array.isArray(row.choices)&&row.choices.length===1&&choice?.finish_reason==="stop"&&
  msg?.role==="assistant"&&typeof msg.content==="string"&&msg.content.trim()===EXPECTED&&
  (msg.tool_calls===undefined||Array.isArray(msg.tool_calls)&&msg.tool_calls.length===0)&&
  Number.isSafeInteger(tokens)&&tokens>0
   ? {text:msg.content.trim(),tokens,model:row.model}:null;
}
export function createSingleRequestGate(send){
 if(typeof send!=="function")throw Error("Falta transporte");
 let phase="initial",attempts=0,rejected=0,http=null,result=null;
 return {
  async request(body){
   if(phase!=="initial"||!admitRequest(body)){rejected++;phase="blocked";return null;}
   phase="sending";attempts++;
   try{
    const received=await send(upstreamBody());
    http=Number.isInteger(received?.status)?received.status:null;
    const valid=admitResponse(received);
    if(phase!=="sending"||!valid){phase="blocked";return null;}
    result=valid;phase="complete";
    return valid;
   }catch{phase="blocked";return null;}
  },
  invalidate(){rejected++;phase="blocked";},
  receipt(){return {phase,attempts,rejected,http,upstreamModel:result?.model??null,totalTokens:result?.tokens??null,
   responseSha256:result?sha256(result.text):null};}
 };
}
export async function startRelay(send){
 const key=randomBytes(32).toString("hex");
 const gate=createSingleRequestGate(send);
 const server=createServer((req,res)=>{
  const deny=()=>{gate.invalidate();if(!res.headersSent)res.writeHead(403,{"content-type":"application/json"});res.end('{"error":{"message":"Solicitud fuera del ensayo"}}');};
  void(async()=>{
   if(req.method!=="POST"||req.url!=="/v1/chat/completions"||req.headers.authorization!=="Bearer "+key)return deny();
   let size=0;const chunks=[];
   for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)return deny();chunks.push(chunk);}
   const body=JSON.parse(Buffer.concat(chunks).toString("utf8"));
   const result=await gate.request(body);
   if(!result){res.writeHead(502,{"content-type":"application/json"});res.end('{"error":{"message":"Respuesta no acreditada"}}');return;}
   res.writeHead(200,{"content-type":"text/event-stream","cache-control":"no-store"});
   for(const [delta,finish_reason] of [[{role:"assistant",content:result.text},null],[{},"stop"]]){
    res.write("data: "+JSON.stringify({id:"chatcmpl-r6-local",object:"chat.completion.chunk",created:1,model:LOCAL_MODEL,choices:[{index:0,delta,finish_reason}]})+"\n\n");
   }
   res.end("data: [DONE]\n\n");
  })().catch(()=>{if(!res.headersSent)deny();else res.destroy();});
 });
 server.requestTimeout=30_000;server.headersTimeout=10_000;
 const ready=once(server,"listening");server.listen(0,"127.0.0.1");await ready;
 return {models:{providers:{[PROVIDER]:{baseUrl:"http://127.0.0.1:"+server.address().port+"/v1",
  apiKey:key,api:"openai-completions",models:[{id:LOCAL_MODEL,name:LOCAL_MODEL,reasoning:false,input:["text"],
   cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:32768,maxTokens:MAX_OUTPUT_TOKENS}]}}},
  receipt:()=>gate.receipt(),close:async()=>{const closed=once(server,"close");server.close();server.closeAllConnections();await closed;}};
}
export async function simulatedResponse(body){
 if(JSON.stringify(body)!==JSON.stringify(upstreamBody()))throw Error("Petición distinta");
 return {status:200,body:{model:MODEL,choices:[{finish_reason:"stop",message:{role:"assistant",content:EXPECTED}}],usage:{total_tokens:12}}};
}

// Transporte acotado e inyectable. El llamante debe separar la identidad que
// tiene la clave del proceso Pi y obtener una autorización de consumo verificable.
// No se usa en el workflow sin secretos ni admite destinos o cuerpos arbitrarios.
export function createNvidiaTransport({secret,verifiedNoSurcharge,fetcher=fetch}){
 if(verifiedNoSurcharge!==true||typeof secret!=="string"||!secret.trim())throw Error("Coste o autorización no verificados");
 let sent=false;
 return async body=>{
  if(sent||JSON.stringify(body)!==JSON.stringify(upstreamBody()))throw Error("Petición fuera del contrato");
  sent=true;
  const response=await fetcher("https://integrate.api.nvidia.com/v1/chat/completions",{method:"POST",
   redirect:"error",cache:"no-store",headers:{"Content-Type":"application/json",Accept:"application/json",Authorization:"Bearer "+secret},
   body:JSON.stringify(body),signal:AbortSignal.timeout(30_000)});
  const status=response.status;
  if(status!==200){void response.body?.cancel().catch(()=>{});return {status,body:null};}
  if(!response.body||!/^application\/json(?:;|$)/iu.test(response.headers.get("content-type")??"")){
   void response.body?.cancel().catch(()=>{});return {status,body:null};
  }
  let reader;
  try{
   reader=response.body.getReader();const chunks=[];let size=0;
   for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_RESPONSE)return {status,body:null};chunks.push(value);}
   return {status,body:JSON.parse(Buffer.concat(chunks,size).toString("utf8"))};
  }catch{return {status,body:null};}
  finally{void reader?.cancel().catch(()=>{});}

 };
}
