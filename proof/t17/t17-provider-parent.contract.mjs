import {attachT17Provider} from "./t17-provider-sse.mjs";
import {openT17PiBridge,MODELS} from "./native-delegated-pi-bridge.mjs";
const ENDPOINT="https://integrate.api.nvidia.com/v1/chat/completions";
const guard=v=>{if(!v)throw Error("T17_PARENT_UNAVAILABLE");};
const safeKey=k=>typeof k==="string"&&/^[A-Za-z0-9._-]{16,256}$/u.test(k);
const schema=new Set(["model","stream","stream_options","max_tokens","temperature","messages","chat_template_kwargs","parallel_tool_calls","tool_choice","tools"]);
// An internal integration port, not a CLI, default network path, production
// permission, or deployment. Parent E must separately review composition
// and replace the unbound admission port with verified ledger infrastructure.
export async function makePrivateT17Parent({
 binding,control,fetchBroker,readBrokerKey,signal=AbortSignal.timeout(90_000),
}={}){
 guard(control&&typeof control.admitBoundRun==="function"&&typeof control.consumeOrdinal==="function"&&
  typeof fetchBroker==="function"&&typeof readBrokerKey==="function");
 const exact=Object.freeze({...binding});
 signal.throwIfAborted();guard(await control.admitBoundRun(exact,signal)===true&&!signal.aborted);
 const authorizedConfinement=control.isVerifiedPhysicalConfinement;
 guard(typeof authorizedConfinement==="function"&&await authorizedConfinement(exact,signal)===true&&!signal.aborted);
 const take=attachT17Provider({binding:exact,
  consumeOrdinal:(ordinal,turnSignal)=>control.consumeOrdinal(ordinal,AbortSignal.any([signal,turnSignal])),
  post:async (url,options)=>{
   guard(url===ENDPOINT&&options?.method==="POST"&&options?.redirect==="error"&&
    typeof options?.body==="string"&&Buffer.byteLength(options.body)<=4096);
   const x=JSON.parse(options.body),m=x.messages?.[0];
   guard(Object.keys(x).every(k=>schema.has(k))&&Object.values(MODELS).includes(x.model)&&
    x.stream===true&&x.stream_options?.include_usage===true&&x.max_tokens===192&&
    x.messages?.length===1&&m?.role==="user"&&typeof m?.content==="string"&&m.content.length<=256);
   const callSignal=AbortSignal.any([signal,options.signal]);callSignal.throwIfAborted();
   const key=await readBrokerKey(callSignal);guard(safeKey(key)&&!callSignal.aborted);
   // No ambient token, redirect, diagnostics, log, retries, or provisioned endpoint.
   const response=await fetchBroker(ENDPOINT,{method:"POST",redirect:"error",credentials:"omit",cache:"no-store",
    signal:callSignal,headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Accept":"text/event-stream"},
    body:options.body});
   guard(response?.redirected!==true&&(!response?.url||response.url===ENDPOINT));
   return response;
 }});
 return openT17PiBridge({binding:exact,takeVerifiedTurn:take});
}

