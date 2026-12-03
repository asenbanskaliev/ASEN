// Pure decoder at the trusted broker's de-framed HTTP edge. No Internet client.
// This records provenance supplied by the caller; it does not authenticate TLS.
import {createHash} from "node:crypto";

export const MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";
// Closed diagnostic vocabulary. No value controlled by the HTTP reply is retained on rejection.
export const HTTP_200_REJECTIONS = Object.freeze(["body-size","media-type","encoding","content-length",
  "utf8","json","envelope","model","choice","finish","message","missing-text","empty-text","text",
  "tools","reasoning","usage"]);
const BODY_MAX = 16384, OUTPUT_MAX = 2048, TOKEN_MAX = 10_000_000;
const DECODER = new TextDecoder("utf-8", {fatal:true, ignoreBOM:true});
const hash = data => createHash("sha256").update(data).digest("hex");
const check = ok => {if(!ok) throw new Error("T16_DIRECT_HTTP_UNVERIFIED");};
const isRecord = x => x !== null && typeof x === "object" && !Array.isArray(x);
const own = (x,k) => Object.hasOwn(x,k);
const token = x => Number.isSafeInteger(x) && x >= 0 && x <= TOKEN_MAX;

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

// The trusted caller sets this once; body/HTTP headers never determine it.
// "broker" means supplied via broker path, not independently verified NVIDIA
// contact, billing, or secrets. Do not pipe fixture responses to that path.
export function makeT16DirectHttpDecoder(source) {
  check(source === "fixture" || source === "broker");
  const base = Object.freeze({schema:"asen.t16.direct-http/v1",source,fixture:source==="fixture"});
  return function decode({status, contentType, contentEncoding, contentLength, bytes}={}) {
    // At this edge explicit 4xx is a rejection signal, not non-contact/non-billing
    // proof. 202, redirects, 5xx and absent/invalid status remain unknown.
    if(Number.isInteger(status)&&status>=400&&status<=499)
      return {outcome:"http_rejected", receipt:{...base,status}};
    if(status!==200)
      return {outcome:"unverified",receipt:{...base,status:Number.isInteger(status)&&status>=100&&status<=599?status:null}};
    let rejection="body-size";
    try {
      check(bytes instanceof Uint8Array && bytes.byteLength > 0 && bytes.byteLength <= BODY_MAX);
      rejection="media-type";
      check(typeof contentType === "string" && contentType.length <= 96 &&
        /^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?\s*$/iu.test(contentType));
      rejection="encoding";
      check(contentEncoding === undefined || (typeof contentEncoding === "string" && contentEncoding.length <= 8 && /^identity$/iu.test(contentEncoding)));
      rejection="content-length";
      if(contentLength !== undefined)
        check(typeof contentLength === "string" && /^[1-9]\d{0,4}$/u.test(contentLength) &&
          Number(contentLength) === bytes.byteLength);
      rejection="utf8";
      const text=DECODER.decode(bytes);
      rejection="json";
      const x=strictJson(text);
      rejection="envelope";
      check(isRecord(x)&&!own(x,"error")&&x.object==="chat.completion"&&
        typeof x.id==="string"&&/^[A-Za-z0-9._:-]{1,160}$/u.test(x.id)&&
        (!own(x,"created")||(Number.isSafeInteger(x.created)&&x.created>=0)));
      rejection="model";
      check(x.model===MODEL);
      rejection="choice";
      check(Array.isArray(x.choices)&&x.choices.length===1);
      const c=x.choices[0];
      check(isRecord(c)&&c.index===0);
      rejection="finish";
      check(c.finish_reason==null||c.finish_reason==="stop"||c.finish_reason==="length");
      const m=c.message;
      rejection="message";
      check(isRecord(m)&&m.role==="assistant");
      rejection="missing-text";
      check(typeof m.content==="string");
      rejection="empty-text";
      check(Buffer.byteLength(m.content)>0);
      rejection="text";
      check(Buffer.byteLength(m.content)<=OUTPUT_MAX&&!/[\uD800-\uDFFF]/u.test(m.content));
      rejection="tools";
      check(!own(m,"function_call")&&(!own(m,"tool_calls")||m.tool_calls===null||
        (Array.isArray(m.tool_calls)&&m.tool_calls.length===0)));
      rejection="reasoning";
      check(!own(m,"reasoning_content")||m.reasoning_content===null||typeof m.reasoning_content==="string");
      rejection="usage";
      const u=x.usage;
      check(isRecord(u)&&token(u.prompt_tokens)&&u.prompt_tokens>0&&token(u.completion_tokens)&&
        token(u.total_tokens)&&u.total_tokens===u.prompt_tokens+u.completion_tokens);
      const finish = c.finish_reason ?? null;
      const receipt = Object.freeze({...base,status:200,model:MODEL,finish,
        responseIdSha256:hash(x.id),httpBodySha256:hash(bytes),outputSha256:hash(m.content),
        usage:Object.freeze({prompt:u.prompt_tokens,completion:u.completion_tokens,total:u.total_tokens})});
      // Output is in-memory only, for the existing native local boundary.
      // Persist only receipt; never replace the result with an expected answer.
      return {outcome:"verified_200",output:m.content,settled:finish==="stop",receipt};
    } catch {
      return {outcome:"unverified",receipt:{...base,status:200,rejection}};
    }
  };
}
