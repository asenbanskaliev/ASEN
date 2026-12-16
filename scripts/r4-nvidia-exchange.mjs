import {buildR4NvidiaFirstRequest,buildR4NvidiaFinalRequest,R4_NVIDIA_CONTRACT} from "./r4-nvidia-request.mjs";
import {parseR4NvidiaResponse} from "./r4-nvidia-response.mjs";

const ok=fields=>Object.freeze({ok:true,...fields});
const reject=reason=>Object.freeze({ok:false,reason});

function freezeRequest(value){
 if(value&&typeof value==="object"){
  for(const entry of Object.values(value))freezeRequest(entry);
  Object.freeze(value);
 }
 return value;
}

// Ensayo de composición local. No autentica el comprobante del Writer,
// no persiste reservas entre procesos y no posee transporte ni credenciales.
export function createR4NvidiaExchange(){
 let phase="initial",ticket,callId,reservedRequests=0,reason=null;
 const block=code=>{
  if(phase==="complete"||phase==="blocked")return reject("already-terminal");
  phase="blocked";ticket=undefined;callId=undefined;reason=code;
  return reject(code);
 };
 const reserve=(next,request)=>{
  phase=next;ticket=Symbol(next);reservedRequests++;
  return ok({ticket,request:freezeRequest(request)});
 };
 const decode=(stage,envelope)=>{
  try{
   return parseR4NvidiaResponse({phase:stage,status:envelope?.status,contentType:envelope?.contentType,body:envelope?.body});
  }catch{return reject("invalid-envelope");}
 };
 return Object.freeze({
  reserveProposal(){
   if(phase!=="initial")return block("unexpected-proposal-reservation");
   return reserve("proposal-reserved",buildR4NvidiaFirstRequest());
  },
  acceptProposal(reservation,envelope){
   if(phase!=="proposal-reserved"||reservation!==ticket)return block("unexpected-proposal-response");
   // Invalida el ticket antes de leer la respuesta; no hay otro intento.
   phase="reading-proposal";ticket=undefined;
   const proposal=decode("proposal",envelope);
   if(phase!=="reading-proposal")return reject("already-terminal");
   if(!proposal.ok)return block(proposal.reason);
   callId=proposal.toolCallId;phase="awaiting-write";
   return ok({toolCallId:callId,path:R4_NVIDIA_CONTRACT.path,content:R4_NVIDIA_CONTRACT.content});
  },
  reserveFinal(observed){
   if(phase!=="awaiting-write")return block("unexpected-final-reservation");
   phase="checking-write";
   let request;
   try{
    if(!observed||Object.getPrototypeOf(observed)!==Object.prototype)return block("invalid-write-receipt");
    // No ejecutar getters ni copiar salidas del Writer al constructor.
    const descriptors=Object.getOwnPropertyDescriptors(observed);
    const keys=Reflect.ownKeys(descriptors);
    if(keys.some(key=>typeof key!=="string"||!Object.hasOwn(descriptors[key],"value")||!descriptors[key].enumerable))
     return block("invalid-write-receipt");
    const proof=Object.fromEntries(keys.map(key=>[key,descriptors[key].value]));
    if(proof.id!==callId)return block("unexpected-write-id");
    const paths=proof.changedPaths;
    if(!Array.isArray(paths))return block("invalid-write-receipt");
    const length=Object.getOwnPropertyDescriptor(paths,"length"),first=Object.getOwnPropertyDescriptor(paths,"0");
    if(length?.value!==1||!first||!Object.hasOwn(first,"value")||Reflect.ownKeys(paths).length!==2)
     return block("invalid-write-receipt");
    request=buildR4NvidiaFinalRequest({...proof,changedPaths:[first.value]});
   }catch{return block("invalid-write-receipt");}
   if(phase!=="checking-write")return reject("already-terminal");
   return reserve("final-reserved",request);
  },
  acceptFinal(reservation,envelope){
   if(phase!=="final-reserved"||reservation!==ticket)return block("unexpected-final-response");
   phase="reading-final";ticket=undefined;
   const response=decode("final",envelope);
   if(phase!=="reading-final")return reject("already-terminal");
   if(!response.ok)return block(response.reason);
   phase="complete";callId=undefined;
   return ok({});
  },
  abort:()=>block("aborted"),
  receipt:()=>Object.freeze({
   schema:"asen.r4.exchange-local/v1",phase,reservedRequests,reason,
   syntheticOnly:true,durableReservation:false,realProviderRequests:0,globalFull:false
  })
 });
}
