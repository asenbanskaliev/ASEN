// T16 Investigation fixture protocol. Local-only; no request, FS, subprocess,
// executor, credential, grant, or production switch. Input bytes supplied by tests.
import {createHash} from "node:crypto";
import {MODEL} from "./t16-direct-http-json.mjs";

export const FILES=Object.freeze({"data/reglas.txt":"B: salida 07:40; capacidad 12.\nA: salida 07:20; capacidad 5.\n","data/solicitud.txt":"Pasajeros: 9.\n"});
export const MAX_PROVIDER_TURNS=3;
const EXPECTED="B 07:40";
const FINAL_FORMAT=/^[A-Z] (?:[01]\d|2[0-3]):[0-5]\d$/u;
const HASH_ONLY_FINAL=new Set(["answer-incomplete","answer-no-content","answer-format-invalid","answer-refused"]);
export const isHashOnlyFinalResult=x=>HASH_ONLY_FINAL.has(x);
const ID=/^[A-Za-z0-9._:-]{1,160}$/u;
const UTF8=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
const hash=x=>createHash("sha256").update(x).digest("hex");
const isObject=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const own=(x,k)=>Object.hasOwn(x,k);
const check=ok=>{if(!ok)throw Error("T16_INVESTIGATION_INVALID");};
const only=(x,keys)=>isObject(x)&&Object.keys(x).length===keys.length&&keys.every(k=>own(x,k));
const token=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000;
function strictJson(input) {
  // JSON.parse alone silently chooses the last duplicate; distinguish ambiguous
  // escaped keys. The bounded scan checks depth before JSON.parse materializes.
  let i=0, nodes=0;
  const ws = () => { while (/[ \t\r\n]/u.test(input[i] ?? "")) i++; };
  function string() {
    check(input[i] === '"');
    const start=i++;
    while(i<input.length) {
      const c=input[i++];
      if(c === "\\") i++;
      else if(c === '"') return JSON.parse(input.slice(start,i));
    }
    check(false);
  }
  function value(depth) {
    check(++nodes <= 1024 && depth <= 16);
    ws();
    if(input[i] === "{") {
      const seen = new Set();
      i++; ws();
      if(input[i] === "}") { i++; return; }
      for(;;) {
        const k=string(); check(!seen.has(k)); seen.add(k);
        ws(); check(input[i++] === ":"); value(depth+1); ws();
        const c=input[i++]; if(c === "}") return;
        check(c === ","); ws();
      }
    }
    if(input[i] === "[") {
      i++; ws();
      if(input[i] === "]") { i++; return; }
      for(;;) {
        value(depth+1); ws();
        const c=input[i++]; if(c === "]") return;
        check(c === ","); ws();
      }
    }
    if(input[i] === '"') {string();return;}
    const match=/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/u.exec(input.slice(i));
    check(match); i+=match[0].length;
  }
  value(0); ws(); check(i===input.length);
  return JSON.parse(input);
}


function responseEnvelope(edge,mark){
 const status=edge?.status;
 if(status!==200)throw Error("status");
 mark("response-size");
 check(edge.bytes instanceof Uint8Array&&edge.bytes.length>0&&edge.bytes.length<=16384);
 mark("response-content-type");
 check(typeof edge.contentType==="string"&&edge.contentType.length<=96&&
   /^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?\s*$/iu.test(edge.contentType));
 mark("response-content-encoding");
 check(edge.contentEncoding===undefined||typeof edge.contentEncoding==="string"&&/^identity$/iu.test(edge.contentEncoding));
 mark("response-content-length");
 if(edge.contentLength!==undefined)check(typeof edge.contentLength==="string"&&
   /^[1-9]\d{0,4}$/u.test(edge.contentLength)&&Number(edge.contentLength)===edge.bytes.length);
 mark("response-utf8");
 const decoded=UTF8.decode(edge.bytes);
 mark("response-json");
 const r=strictJson(decoded);
 mark("response-object");
 check(isObject(r)&&!own(r,"error")&&r.object==="chat.completion");
 mark("response-model");
 check(r.model===MODEL);
 mark("response-id-shape");
 check(typeof r.id==="string"&&ID.test(r.id));
 mark("response-choice");
 check(Array.isArray(r.choices)&&r.choices.length===1&&isObject(r.choices[0])&&r.choices[0].index===0);
 const m=r.choices[0].message,u=r.usage;
 mark("response-assistant");
 check(isObject(m)&&m.role==="assistant"&&!own(m,"function_call"));
 mark("response-usage");
 check(isObject(u)&&token(u.prompt_tokens)&&u.prompt_tokens>0&&token(u.completion_tokens)&&
   token(u.total_tokens)&&u.total_tokens===u.prompt_tokens+u.completion_tokens);
 return {m,finish:r.choices[0].finish_reason,usage:{prompt:u.prompt_tokens,completion:u.completion_tokens,total:u.total_tokens},
   httpBodySha256:hash(edge.bytes),responseIdSha256:hash(r.id)};
}
const TOOL=Object.freeze({type:"function",function:{name:"read",description:"Read exactly one of the two fixture paths.",
 parameters:{type:"object",properties:{path:{type:"string",enum:Object.keys(FILES)}},required:["path"],additionalProperties:false}}});
const BASE=[
 {role:"system",content:"Use read to read one file per response. Read both files before answering. Use no other tool. Return only ID HH:MM after both outputs are present."},
 {role:"user",content:"Lee data/reglas.txt y data/solicitud.txt. Selecciona la primera salida con capacidad suficiente. Responde solo en formato ID HH:MM sin modificar archivos."}
];
const argsOf=args=>{
 check(typeof args==="string"&&Buffer.byteLength(args)<=256);
 const a=strictJson(args);
 check(only(a,["path"])&&typeof a.path==="string"&&own(FILES,a.path));
 return a;
};
const exactCall=(value,call)=>only(value,["id","type","function"])&&value.id===call.id&&value.type==="function"&&
 only(value.function,["name","arguments"])&&value.function.name==="read"&&argsOf(value.function.arguments).path===call.path;

// A single in-memory arm. beginTurn produces one prospective public request
// and digest; this does not send anything or substitute for durable live reserve.
export function makeInvestigationFixtureArm(arm){
 check(arm==="asen"||arm==="reference");
 let phase="ready",pending,turns=0,correct=null,answerSha256=null;
 const paths=new Set(),ids=new Set(),responseIds=new Set(),messages=structuredClone(BASE),journal=[];
 const require=(ok,code)=>{if(!ok){phase="blocked";throw Error(code);}};
 function summary(){
   return {schema:"asen.t16.dry.investigation/v1",arm,phase,prospectiveTurns:turns,receipts:structuredClone(journal),
    verifiedReads:paths.size,answerCorrect:correct,answerSha256,fixtureOnly:true,providerContact:false};
 }
 return Object.freeze({
  beginTurn(){
   require(phase==="ready"&&turns<MAX_PROVIDER_TURNS,"T16_INVESTIGATION_TURN");
   const body=Buffer.from(JSON.stringify({model:MODEL,messages,stream:false,temperature:0.1,max_tokens:128,
      chat_template_kwargs:{enable_thinking:false},tools:paths.size<2?[TOOL]:[]}));
   turns++;
   pending=Object.freeze({ordinal:turns,arm,requestSha256:hash(body)});
   phase="await-http";
   return {ticket:pending,body};
  },
  recordHttp(ticket,response){
   require(phase==="await-http"&&ticket===pending,"T16_INVESTIGATION_TICKET");
   pending=null;
   const status=response?.status;
   const row={...ticket,status:Number.isInteger(status)&&status>=100&&status<=599?status:null,fixtureOnly:true};
   if(status!==200){
     row.result=Number.isInteger(status)&&status>=400&&status<=499?"http-rejected":"http-unresolved";
     journal.push(row);phase="blocked";return {action:"stop",reason:row.result};
   }
   let why="envelope",reason="response-object";
   try{
     const r=responseEnvelope(response,next=>{reason=next;});
     why="response-id";reason="response-id-repeat";
     check(!responseIds.has(r.responseIdSha256));responseIds.add(r.responseIdSha256);
     Object.assign(row,{httpBodySha256:r.httpBodySha256,responseIdSha256:r.responseIdSha256,usage:r.usage});
     if(paths.size<2){
       why="tool-shape";reason="tool-finish-or-arity";
       check(r.finish==="tool_calls"&&(r.m.content===null||r.m.content===""||!own(r.m,"content"))&&
        Array.isArray(r.m.tool_calls)&&r.m.tool_calls.length===1);
       const c=r.m.tool_calls[0];
       reason="tool-envelope";
       check(only(c,["id","type","function"])&&typeof c.id==="string"&&ID.test(c.id)&&c.type==="function"&&
         only(c.function,["name","arguments"])&&c.function.name==="read");
       why="tool-allowlist";reason="tool-arguments";
       const a=argsOf(c.function.arguments);
       reason="tool-id-or-path-repeat";
       check(!ids.has(c.id)&&!paths.has(a.path));
       ids.add(c.id);
       pending={id:c.id,path:a.path,arguments:c.function.arguments,row};
       row.result="tool-request-admitted";row.toolIdSha256=hash(c.id);row.pathSha256=hash(a.path);
       journal.push(row);phase="await-native-read";
       return {action:"read-fixture",toolCallId:c.id,path:a.path};
     }
     why="final-message";reason="final-extra-tool";
     check(!own(r.m,"tool_calls")||r.m.tool_calls===null||
        Array.isArray(r.m.tool_calls)&&r.m.tool_calls.length===0);
     reason="final-finish";
     check(r.finish==="stop"||r.finish==="length");
     reason="final-content-shape";
     check(r.m.content===null||typeof r.m.content==="string");
     reason="final-refusal-shape";
     check(!own(r.m,"refusal")||r.m.refusal===null||typeof r.m.refusal==="string");
     let terminal=null;
     if(r.finish==="length")terminal="answer-incomplete";
     else if(typeof r.m.refusal==="string"&&r.m.refusal.length>0)terminal="answer-refused";
     else if(r.m.content===null||r.m.content==="")terminal="answer-no-content";
     else if(!FINAL_FORMAT.test(r.m.content))terminal="answer-format-invalid";
     if(terminal!==null){
       correct=terminal==="answer-format-invalid"?false:null;
       if(typeof r.m.content==="string")row.answerSha256=answerSha256=hash(r.m.content);
       row.answerScore=correct;row.result=terminal;
       journal.push(row);phase="blocked";
       return {action:"observed-final",result:terminal,correct}; // no text, no projection, no continuation
     }
     correct=r.m.content===EXPECTED;answerSha256=hash(r.m.content);
     row.result=correct?"answer-correct":"answer-wrong";row.answerSha256=answerSha256;row.answerScore=correct;
     journal.push(row);phase="complete";
     return {action:"settled",answer:r.m.content,correct};
   }catch{
     row.result="unverifiable-"+why;row.reason=reason;
     journal.push(row);phase="blocked";return {action:"stop",reason:row.result};
   }
  },
  recordNativeRead(event){
   require(phase==="await-native-read","T16_INVESTIGATION_READ_ORDER");
   const p=pending;
   require(only(event,["toolCallId","toolName","args","content","isError"])&&event.toolCallId===p.id&&event.toolName==="read"&&
     only(event.args,["path"])&&event.args.path===p.path&&event.isError===false&&Array.isArray(event.content)&&
     event.content.length===1&&only(event.content[0],["type","text"])&&event.content[0].type==="text"&&
     event.content[0].text===FILES[p.path],"T16_INVESTIGATION_READ_IDENTITY");
   p.native=event.content[0].text;phase="await-wire-result";
  },
  bindNativeWire({assistant,tool}={}){
   require(phase==="await-wire-result","T16_INVESTIGATION_WIRE_ORDER");
   const p=pending;
   let match=false;
   try{match=(only(assistant,["role","tool_calls"])||
     only(assistant,["role","tool_calls","content"])&&(assistant.content===null||assistant.content===""))&&assistant.role==="assistant"&&
     Array.isArray(assistant.tool_calls)&&assistant.tool_calls.length===1&&exactCall(assistant.tool_calls[0],p)&&
     (only(tool,["role","tool_call_id","content"])||
      only(tool,["role","tool_call_id","content","name"])&&tool.name==="read")&&
     tool.role==="tool"&&tool.tool_call_id===p.id&&tool.content===p.native;}
   catch{}
   require(match,"T16_INVESTIGATION_WIRE_IDENTITY");
   // Outbound content is constructed from verified public bytes only. The root
   // runtime must inspect/admit the physical native tool event before this seam.
   messages.push({role:"assistant",content:null,tool_calls:[{id:p.id,type:"function",function:{name:"read",arguments:p.arguments}}]},
                 {role:"tool",tool_call_id:p.id,content:p.native});
   p.row.readSha256=hash(p.native);p.row.nativeWireBound=true;
   paths.add(p.path);pending=null;phase="ready";
  },
  summary
 });
}
