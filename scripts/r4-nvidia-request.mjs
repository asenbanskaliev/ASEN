import {createHash} from "node:crypto";
import {NVIDIA_ALTERNATIVE} from "./r4-loopback-provider.mjs";

// Contrato de fixture: no red, credenciales, permisos ni transporte.
export const R4_NVIDIA_CONTRACT=Object.freeze({
  endpoint:"https://integrate.api.nvidia.com/v1/chat/completions",
  model:NVIDIA_ALTERNATIVE,path:"r4-model-fallback.txt",content:"ASEN-R4-NVIDIA-FIXTURE",
  finalText:"R4 terminado.",maxOutputTokens:128
});
const {endpoint,model,path,content,finalText,maxOutputTokens}=R4_NVIDIA_CONTRACT;
const hash=createHash("sha256").update(content).digest("hex");
export const isR4NvidiaToolCallId=id=>typeof id==="string"&&/^[A-Za-z0-9_-]{1,96}$/u.test(id);

const initialMessages=()=>[
  {role:"system",content:"Trabajas sólo sobre un archivo ficticio. Emite una sola llamada a write. No uses otras herramientas."},
  {role:"user",content:`Escribe exactamente ${JSON.stringify(content)} en ${path}. Tras recibir el resultado, responde exactamente «${finalText}» sin herramientas.`}
];
const tools=()=>[{type:"function",function:{name:"write",description:"Escribir el marcador fijo del caso sintético.",
  parameters:{type:"object",additionalProperties:false,required:["path","content"],properties:{
    path:{type:"string",enum:[path]},content:{type:"string",enum:[content]}
  }}}}];
function request(messages,toolChoice){
  return {url:endpoint,method:"POST",body:{model,stream:false,max_tokens:maxOutputTokens,temperature:0,reasoning_budget:0,
    messages,tools:tools(),tool_choice:toolChoice}};
}
export function buildR4NvidiaFirstRequest(){
  return request(initialMessages(),{type:"function",function:{name:"write"}});
}
const proofKeys=["id","starts","successfulEnds","changedPaths","observedSha256"];
export function buildR4NvidiaFinalRequest(observed){
  if(!observed||Object.getPrototypeOf(observed)!==Object.prototype||Object.keys(observed).length!==proofKeys.length||
     !proofKeys.every(key=>Object.hasOwn(observed,key))||!isR4NvidiaToolCallId(observed.id)||
     observed.starts!==1||observed.successfulEnds!==1||!Array.isArray(observed.changedPaths)||
     observed.changedPaths.length!==1||observed.changedPaths[0]!==path||observed.observedSha256!==hash)
    throw new Error("Recibo R4 no válido");
  // Se reconstruye el intercambio mínimo: nunca se copia la salida de Pi o del Writer.
  return request([...initialMessages(),
    {role:"assistant",content:null,tool_calls:[{id:observed.id,type:"function",
      function:{name:"write",arguments:JSON.stringify({path,content})}}]},
    {role:"tool",tool_call_id:observed.id,content:"Escritura del marcador verificada."}
  ],"none");
}
