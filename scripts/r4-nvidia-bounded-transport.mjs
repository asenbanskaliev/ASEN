import {createR4NvidiaExchange} from "./r4-nvidia-exchange.mjs";
import {R4_NVIDIA_CONTRACT as contract} from "./r4-nvidia-request.mjs";
import {R4_NVIDIA_RESPONSE_MAX_BYTES as maxResponseBytes} from "./r4-nvidia-response.mjs";

const rejected=reason=>Object.freeze({ok:false,reason});
const maxRequestBytes=4096,deadlineMs=30_000;
async function readEnvelope(response){
 const status=response.status,contentType=response.headers.get("content-type");
 if(status!==200){void response.body?.cancel().catch(()=>{});return {status,contentType};}
 if(!response.body)throw Error();
 const reader=response.body.getReader(),chunks=[];
 let length=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   length+=value.byteLength;
   if(length>maxResponseBytes)throw Error();
   chunks.push(value);
  }
  return {status,contentType,body:Buffer.concat(chunks,length)};
 }finally{
  void reader.cancel().catch(()=>{});
 }
}

/** Adaptación de la pasarela T06: reconstruir, reservar antes de enviar y
 * desactivar redirecciones. No lee variables, no concede autoridad ni arranca
 * Pi. Sólo admite el flujo cerrado; el anfitrión deberá inyectar una reserva
 * externa y un acceso separado a la clave para una ejecución real.
 */
export function createR4BoundedTransport({transport,signal}={}){
 if(typeof transport!=="function")throw Error("Falta transporte del anfitrión");
 const exchange=createR4NvidiaExchange(),controller=new AbortController();
 let attempted=0;
 const stop=reason=>{exchange.abort();controller.abort();return rejected(reason);};
 const pendingSignal=()=>AbortSignal.any([controller.signal,AbortSignal.timeout(deadlineMs),...(signal?[signal]:[])]);
 async function send(reservation,accept){
  if(!reservation.ok)return stop(reservation.reason);
  const local=pendingSignal();
  if(local.aborted)return stop("aborted");
  const {request,ticket}=reservation;
  const body=JSON.stringify(request.body);
  if(attempted>=2||request.url!==contract.endpoint||request.method!=="POST"||Buffer.byteLength(body)>maxRequestBytes)
   return stop("outbound-contract");
  attempted++;
  try{
   const response=await transport(contract.endpoint,{method:"POST",redirect:"error",cache:"no-store",
    headers:{"Content-Type":"application/json",Accept:"application/json"},body,signal:local});
   if(local.aborted)return stop("aborted");
   const envelope=await readEnvelope(response);
   if(local.aborted)return stop("aborted");
   // El analizador no devuelve campos arbitrarios del proveedor.
   return accept(ticket,envelope);
  }catch{return stop(local.aborted?"aborted":"transport-failed");}
 }
 return Object.freeze({
  proposal:()=>send(exchange.reserveProposal(),exchange.acceptProposal),
  final:hostWrite=>send(exchange.reserveFinal(hostWrite),exchange.acceptFinal),
  abort:()=>stop("aborted"),
  report:()=>{
   const {phase,reservedRequests,reason}=exchange.receipt();
   return Object.freeze({phase,reservedRequests,reason,attemptedTransportCalls:attempted});
  }
 });
}
