// Códec puro para el fixture R4. No consulta, no reserva y no concede autoridad.
import {TextDecoder} from "node:util";
import {R4_NVIDIA_CONTRACT,isR4NvidiaToolCallId} from "./r4-nvidia-request.mjs";

export const R4_NVIDIA_RESPONSE_MAX_BYTES=65_536;
const record=value=>value!==null&&typeof value==="object"&&!Array.isArray(value);
const absent=value=>value===undefined||value===null;
const reject=reason=>Object.freeze({ok:false,reason});

// JSON.parse valida sintaxis, pero pierde claves repetidas que podrían ocultar
// una segunda elección o unos argumentos distintos.
function uniqueJson(source){
  const value=JSON.parse(source);
  const stack=[];
  for(const [token,string,colon] of source.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}\[\]]/gsu)){
    if(string!==undefined){
      if(!colon)continue;
      const keys=stack.at(-1),key=JSON.parse(string);
      if(!keys||keys.has(key))throw new Error();
      keys.add(key);
    }else if(token==="{"||token==="["){
      if(stack.length===24)throw new Error();
      stack.push(token==="{"?new Set():null);
    }else stack.pop();
  }
  return value;
}

export function parseR4NvidiaResponse(options){
  if(!record(options))return reject("phase");
  const {phase,status,contentType,body}=options;
  if(phase!=="proposal"&&phase!=="final")return reject("phase");
  if(status===429)return reject("rate-limit");
  if(Number.isInteger(status)&&status>=300&&status<400)return reject("redirect");
  if(status!==200)return reject("http");
  if(typeof contentType!=="string"||contentType.length>128||
     !/^application\/json(?:;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/iu.test(contentType.trim()))
    return reject("media-type");
  if(!(body instanceof Uint8Array)||body.byteLength===0||body.byteLength>R4_NVIDIA_RESPONSE_MAX_BYTES)
    return reject("body-size");
  let value;
  try{value=uniqueJson(new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(body));}
  catch{return reject("json");}
  if(!record(value)||!absent(value.error))return reject("envelope");
  if(value.model!==R4_NVIDIA_CONTRACT.model)return reject("model");
  if(!Array.isArray(value.choices)||value.choices.length!==1)return reject("choices");
  const [choice]=value.choices;
  if(!record(choice)||choice.index!==0||!record(choice.message)||
     choice.message.role!=="assistant"||!absent(choice.message.function_call)||!absent(choice.message.refusal))
    return reject("message");
  const message=choice.message,totalTokens=value.usage?.total_tokens;
  // Ausencia no equivale a cero. Campos de uso ajenos no se copian.
  if(!absent(totalTokens)&&(!Number.isSafeInteger(totalTokens)||totalTokens<0))return reject("usage");
  if(phase==="final"){
    if(choice.finish_reason!=="stop"||message.content!==R4_NVIDIA_CONTRACT.finalText||
       !(absent(message.tool_calls)||(Array.isArray(message.tool_calls)&&message.tool_calls.length===0)))
      return reject("final");
    return Object.freeze({ok:true,phase,totalTokens:totalTokens??null});
  }
  if(choice.finish_reason!=="tool_calls"||!(absent(message.content)||message.content==="")||
     !Array.isArray(message.tool_calls)||message.tool_calls.length!==1)return reject("proposal");
  const [call]=message.tool_calls;
  if(!record(call)||call.type!=="function"||!isR4NvidiaToolCallId(call.id)||
     !record(call.function)||call.function.name!=="write")return reject("tool");
  const args=call.function.arguments;
  if(typeof args!=="string"||Buffer.byteLength(args,"utf8")>512)return reject("arguments");
  let write;
  try{write=uniqueJson(args);}catch{return reject("arguments");}
  if(!record(write)||Object.keys(write).length!==2||
     write.path!==R4_NVIDIA_CONTRACT.path||write.content!==R4_NVIDIA_CONTRACT.content)return reject("arguments");
  // No se devuelven los argumentos originales ni texto libre del modelo.
  return Object.freeze({ok:true,phase,toolCallId:call.id,totalTokens:totalTokens??null});
}
