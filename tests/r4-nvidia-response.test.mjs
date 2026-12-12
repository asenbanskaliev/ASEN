import assert from "node:assert/strict";
import test from "node:test";
import {R4_NVIDIA_CONTRACT as C} from "../scripts/r4-nvidia-request.mjs";
import {R4_NVIDIA_RESPONSE_MAX_BYTES,parseR4NvidiaResponse} from "../scripts/r4-nvidia-response.mjs";

const id="call_fixture_1";
const proposal=()=>({
  model:C.model,usage:{total_tokens:80,ignored:"CANARIO"},
  choices:[{index:0,finish_reason:"tool_calls",message:{role:"assistant",content:null,
    reasoning_content:"CANARIO",tool_calls:[{type:"function",id,function:{name:"write",
      arguments:JSON.stringify({path:C.path,content:C.content})}}]}}]
});
const final=()=>({model:C.model,choices:[{index:0,finish_reason:"stop",
  message:{role:"assistant",content:C.finalText,tool_calls:[],reasoning_content:"CANARIO"}}]});
const args=value=>value.choices[0].message.tool_calls[0].function;
const message=value=>value.choices[0].message;
const read=(value,phase="proposal",overrides={})=>parseR4NvidiaResponse({
  status:200,contentType:"application/json; charset=UTF-8",phase,
  body:value instanceof Uint8Array?value:Buffer.from(typeof value==="string"?value:JSON.stringify(value)),
  ...overrides
});
const refusal=reason=>({ok:false,reason});

test("R4 conserva exclusivamente la llamada comprobada y el consumo observado",()=>{
  const result=read(proposal());
  assert.deepEqual(result,{ok:true,phase:"proposal",toolCallId:id,totalTokens:80});
  assert.equal(Object.isFrozen(result),true);
  assert.ok(!JSON.stringify(result).includes("CANARIO"));
  const value=proposal();
  args(value).arguments='{ "content": '+JSON.stringify(C.content)+', "path": '+JSON.stringify(C.path)+' }';
  assert.deepEqual(read(value),result);
  assert.deepEqual(read(final(),"final"),{ok:true,phase:"final",totalTokens:null});
});

for(const [label,change,reason] of [
  ["modelo distinto",v=>v.model="otro/modelo","model"],
  ["error incluso con HTTP correcto",v=>v.error={message:"CANARIO"},"envelope"],
  ["dos elecciones",v=>v.choices.push(v.choices[0]),"choices"],
  ["índice falso",v=>v.choices[0].index=1,"message"],
  ["rol distinto",v=>message(v).role="tool","message"],
  ["llamada antigua ambigua",v=>message(v).function_call={},"message"],
  ["rechazo del proveedor",v=>message(v).refusal="CANARIO","message"],
  ["dos herramientas",v=>message(v).tool_calls.push(message(v).tool_calls[0]),"proposal"],
  ["texto ajeno",v=>message(v).content="CANARIO","proposal"],
  ["final truncado",v=>v.choices[0].finish_reason="length","proposal"],
  ["shell",v=>args(v).name="bash","tool"],
  ["identificador contaminado",v=>message(v).tool_calls[0].id="bad/\nCANARIO","tool"],
  ["ruta cambiada",v=>args(v).arguments=JSON.stringify({path:"../ajeno",content:C.content}),"arguments"],
  ["contenido cambiado",v=>args(v).arguments=JSON.stringify({path:C.path,content:C.content+"\n"}),"arguments"],
  ["sin ruta",v=>args(v).arguments=JSON.stringify({content:C.content}),"arguments"],
  ["argumento adicional",v=>args(v).arguments=JSON.stringify({path:C.path,content:C.content,extra:true}),"arguments"],
  ["argumentos repetidos y escapados",v=>args(v).arguments='{"path":"ajeno","\\u0070ath":'+JSON.stringify(C.path)+',"content":'+JSON.stringify(C.content)+'}',"arguments"],
  ["consumo no fiable",v=>v.usage.total_tokens=-1,"usage"]
]){
  test("R4 rechaza "+label,()=>{
    const value=proposal();
    change(value);
    assert.deepEqual(read(value),refusal(reason));
  });
}

test("R4 rechaza HTTP no esperado, redirección, cuota y respuesta no JSON",()=>{
  for(const [status,reason] of [[302,"redirect"],[429,"rate-limit"],[503,"http"],[201,"http"]])
    assert.deepEqual(read(proposal(),"proposal",{status}),refusal(reason));
  assert.deepEqual(read(proposal(),"proposal",{contentType:"text/event-stream"}),refusal("media-type"));
  assert.deepEqual(read(proposal(),"unknown"),refusal("phase"));
  assert.deepEqual(parseR4NvidiaResponse(null),refusal("phase"));
});

test("R4 acota bytes y profundidad y rechaza UTF-8/JSON ambiguo",()=>{
  assert.deepEqual(read(Buffer.alloc(R4_NVIDIA_RESPONSE_MAX_BYTES+1)),refusal("body-size"));
  assert.deepEqual(read(Buffer.from([0xc3,0x28])),refusal("json"));
  assert.deepEqual(read(Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),Buffer.from(JSON.stringify(proposal()))])),refusal("json"));
  assert.deepEqual(read('{"choices":[],'+JSON.stringify(proposal()).slice(1)),refusal("json"));
  assert.deepEqual(read('{"nested":'+'['.repeat(30)+'0'+']'.repeat(30)+'}'),refusal("json"));
});

test("R4 no admite otra herramienta ni texto como cierre real",()=>{
  const wrong=final();
  message(wrong).content+="\n";
  assert.deepEqual(read(wrong,"final"),refusal("final"));
  const more=final();
  message(more).tool_calls=message(proposal()).tool_calls;
  assert.deepEqual(read(more,"final"),refusal("final"));
  assert.deepEqual(read(proposal(),"final"),refusal("final"));
});
