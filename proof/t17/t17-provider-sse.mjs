import {parseStrictJson} from "./t17-strict-json.mjs";
import {createHash} from "node:crypto";
import {LANE,SH,TREE,CAP,MODELS,PROMPT_CAP,COMPLETION_CAP} from "./native-delegated-pi-bridge.mjs";
const URL="https://integrate.api.nvidia.com/v1/chat/completions";
const MAX_WIRE=24_576, MAX_FRAME=4096, MAX_EVENTS=96;
const require=(v)=>{if(!v)throw Error("T17_PROVIDER_BLOCKED");};
const TABLE=Object.freeze([
 ["worker-a","write",MODELS.writer,"a.txt","AMBER","rebma"],
 ["worker-a","settle",MODELS.writer,"a.txt","AMBER","rebma"],
 ["worker-b","write",MODELS.writer,"b.txt","BIRCH","hcrib"],
 ["worker-b","settle",MODELS.writer,"b.txt","BIRCH","hcrib"],
 ["judge-a","judge",MODELS["judge-a"]],["judge-b","judge",MODELS["judge-b"]],
]);
const digest=s=>createHash("sha256").update(s).digest("hex");
const sameKeys=(o,keys)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===[...keys].sort().join(",");
function fixedBody([role,phase,model,path,input]){
 const write=phase==="write";
 const prompt=write?`For a disposable fixture, use the write function once to write the lowercase reversal of ${input} to ${path}. Do not emit any text.`
  :phase==="settle"?`The single disposable fixture write to ${path} has been verified. Respond only DONE.`
  :"Independently verify these fixture results: reverse AMBER lowercase = rebma; reverse BIRCH lowercase = hcrib. Respond only PASS or FAIL.";
 return {model,stream:true,stream_options:{include_usage:true},max_tokens:COMPLETION_CAP,temperature:0,
  messages:[{role:"user",content:prompt}],...(model===MODELS["judge-a"]?{reasoning_budget:0}:{}),...(write?{chat_template_kwargs:{enable_thinking:false},parallel_tool_calls:false,
   tool_choice:{type:"function",function:{name:"write"}},
   tools:[{type:"function",function:{name:"write",description:"Write one generated local fixture",parameters:{
    type:"object",properties:{path:{type:"string",enum:[path]},content:{type:"string",pattern:"^[a-z]{5}$"}},
    required:["path","content"],additionalProperties:false}}}]}:{})};
}
export function canonicalT17ProviderBodyForOrdinal(ordinal){
 require(Number.isInteger(ordinal)&&ordinal>=1&&ordinal<=CAP);
 return JSON.stringify(fixedBody(TABLE[ordinal-1]));
}
async function parseSse(response,spec,signal){
 require(response?.status===200&&response.body&&/^text\/event-stream(?:\s*;|$)/iu.test(response.headers.get("content-type")??""));
 const reader=response.body.getReader(),dec=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
 const [,phase,model,path,,expected]=spec;
 let bytes=0,events=0,pending="",seenDone=false,fin=false,usage=null,id=null;
 let roleSeen=false,text="",toolId=null,toolName=null,toolType=null,args="";
 const consume=frame=>{
  require(++events<=MAX_EVENTS&&frame.length<=MAX_FRAME&&!seenDone);
  require(frame.startsWith("data: ")&&!frame.includes("\n"));
  const payload=frame.slice(6);
  if(payload==="[DONE]"){require(fin&&usage!==null);seenDone=true;return;}
  const j=parseStrictJson(payload);
  require(j&&typeof j==="object"&&Object.keys(j).every(k=>["id","object","created","model","choices","usage","system_fingerprint","service_tier"].includes(k))&&j.object==="chat.completion.chunk"&&j.model===model&&
   typeof j.id==="string"&&/^[A-Za-z0-9._:-]{3,160}$/u.test(j.id)&&Array.isArray(j.choices));
  if(id===null)id=j.id;else require(id===j.id);
  if(j.usage!=null){
   require(fin&&usage===null&&j.choices.length===0);
   const p=j.usage.prompt_tokens,c=j.usage.completion_tokens;
   require(Number.isInteger(p)&&p>0&&p<=PROMPT_CAP&&Number.isInteger(c)&&c>0&&c<=COMPLETION_CAP&&j.usage.total_tokens===p+c);
   usage={promptTokens:p,completionTokens:c};return;
  }
  require(!fin&&j.choices.length===1);
  const x=j.choices[0],d=x?.delta;
  require(x?.index===0&&Object.keys(x).every(k=>["index","delta","finish_reason","logprobs"].includes(k))&&x.logprobs==null&&d&&typeof d==="object"&&!Array.isArray(d)&&
   Object.keys(d).every(k=>["role","content","reasoning_content","reasoning","tool_calls"].includes(k)));
  if(d.role!=null){require(d.role==="assistant"&&!roleSeen);roleSeen=true;}
  for(const k of ["reasoning_content","reasoning"])require(d[k]==null||typeof d[k]==="string");
  if(d.content!=null){require(typeof d.content==="string");text+=d.content;require(text.length<=32);}
  if(d.tool_calls!=null){
   require(phase==="write"&&Array.isArray(d.tool_calls)&&d.tool_calls.length===1);
   const t=d.tool_calls[0],f=t?.function;
   require(t?.index===0&&Object.keys(t).every(k=>["index","id","type","function"].includes(k))&&
    f&&typeof f==="object"&&Object.keys(f).every(k=>["name","arguments"].includes(k)));
   if(t.id!=null){require(!toolId&&typeof t.id==="string"&&/^[A-Za-z0-9_-]{3,128}$/u.test(t.id));toolId=t.id;}
   if(t.type!=null){require(!toolType&&t.type==="function");toolType=t.type;}
   if(f.name!=null){require(!toolName&&f.name==="write");toolName=f.name;}
   if(f.arguments!=null){require(typeof f.arguments==="string");args+=f.arguments;require(args.length<=160);}
  }
  if(x.finish_reason!=null){require(x.finish_reason===(phase==="write"?"tool_calls":"stop"));fin=true;}
 };
 const chunks=s=>{
  pending+=s;
  for(;;){
   const m=/\r?\n\r?\n/u.exec(pending);if(!m)break;
   consume(pending.slice(0,m.index));pending=pending.slice(m.index+m[0].length);
  }
  require(pending.length<=MAX_FRAME);
 };
 const onAbort=()=>{void reader.cancel().catch(()=>{});};
 signal.addEventListener("abort",onAbort,{once:true});
 try{
  for(;;){
   signal.throwIfAborted();const x=await reader.read();
   if(x.done)break;
   bytes+=x.value.byteLength;require(bytes<=MAX_WIRE);chunks(dec.decode(x.value,{stream:true}));
  }
  chunks(dec.decode());require(!pending&&seenDone&&id&&roleSeen);
  let output;
  if(phase==="write"){
   require(toolId&&toolName==="write"&&toolType==="function"&&text.trim()==="");
   // Unique literal keys/values, both field orderings. Refuse duplicate keys or escapes.
   require(/^\s*\{\s*(?:"path"\s*:\s*"[ab]\.txt"\s*,\s*"content"\s*:\s*"[a-z]{5}"|"content"\s*:\s*"[a-z]{5}"\s*,\s*"path"\s*:\s*"[ab]\.txt")\s*\}\s*$/u.test(args));
   const a=parseStrictJson(args);
   require(sameKeys(a,["path","content"])&&a.path===path&&a.content===expected);
   output={tool:"write",path,content:expected};
  }else{
   const marker=text.trim();require(phase==="settle"?marker==="DONE":/^(?:PASS|FAIL)$/u.test(marker));output={text:marker};
  }
  return {receiptIdHash:digest(id),...usage,output};
 }finally{signal.removeEventListener("abort",onAbort);onAbort();}
}
export function attachT17Provider({binding,consumeOrdinal,post,deadlineMs=18_000}={}){
 // Both capabilities are supplied by the independently reviewed parent.
 // This module does not load a credential, implement/reserve a ledger, or fetch by default.
 require(binding?.lane===LANE&&binding?.sha===SH&&binding?.tree===TREE&&binding?.attempt===1&&binding?.maxRequests===CAP&&
  typeof binding.run==="string"&&/^[1-9][0-9]{0,20}$/u.test(binding.run)&&
  typeof binding.lease==="string"&&/^[a-f0-9]{64}$/u.test(binding.lease)&&typeof consumeOrdinal==="function"&&typeof post==="function"&&
  Number.isInteger(deadlineMs)&&deadlineMs>=10&&deadlineMs<=18_000);
 const b={...binding}, seen=new Set(), expires=performance.now()+90_000;
 let next=1,busy=false,dead=false;
 return async t=>{
  if(dead||busy||next>CAP){dead=true;throw Error("T17_PROVIDER_BLOCKED");}
  busy=true;
  const controller=new AbortController();let timer;
  try{
   const spec=TABLE[next-1],[role,phase,model]=spec;
   for(const k of ["lane","sha","tree","attempt","run","lease"])require(t?.[k]===b[k]);
   require(t.ordinal===next&&t.role===role&&t.phase===phase&&t.model===model&&
    t.caps?.maxRequests===CAP&&t.caps?.promptTokens===PROMPT_CAP&&t.caps?.completionTokens===COMPLETION_CAP);
   const remaining=Math.min(deadlineMs,Math.trunc(expires-performance.now()));
   require(remaining>=10);
   const operation=async()=>{
    // Reserve BEFORE request creation. A consumed attempt is not refunded even for errors.
    require(await consumeOrdinal(Object.freeze({lane:b.lane,sha:b.sha,tree:b.tree,run:b.run,attempt:1,lease:b.lease,
     ordinal:next,role,phase,model}),controller.signal)===true&&!dead&&!controller.signal.aborted);
    const response=await post(URL,{method:"POST",redirect:"error",signal:controller.signal,
     headers:{"Content-Type":"application/json","Accept":"text/event-stream"},body:canonicalT17ProviderBodyForOrdinal(next)});
    require(!dead&&!controller.signal.aborted);
    return parseSse(response,spec,controller.signal);
   };
   const parsed=await Promise.race([operation(),new Promise((_,reject)=>{
    timer=setTimeout(()=>{controller.abort();reject(Error("T17_PROVIDER_BLOCKED"));},remaining);
   })]);
   require(!dead&&!seen.has(parsed.receiptIdHash));seen.add(parsed.receiptIdHash);
   const result={ordinal:next,phase,model,...parsed};next++;
   return result;
  }catch{dead=true;throw Error("T17_PROVIDER_BLOCKED");}
  finally{clearTimeout(timer);controller.abort();busy=false;}
 };
}

