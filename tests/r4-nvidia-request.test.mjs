import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {buildR4NvidiaFirstRequest,buildR4NvidiaFinalRequest,R4_NVIDIA_CONTRACT} from "../scripts/r4-nvidia-request.mjs";

const {endpoint,path,content,model,maxOutputTokens}=R4_NVIDIA_CONTRACT;
const hash=createHash("sha256").update(content).digest("hex");
const proof=()=>({id:"call_abc",starts:1,successfulEnds:1,changedPaths:[path],observedSha256:hash});

test("R4 inicia con el modelo, destino y única herramienta fijados; no usa contexto de Pi",()=>{
  const {url,method,body}=buildR4NvidiaFirstRequest({messages:["DATO_PRIVADO"],model:"MODELO_NO_AUTORIZADO",tools:["shell"]});
  assert.equal(url,endpoint);
  assert.equal(method,"POST");
  assert.equal(body.model,model);
  assert.equal(body.stream,false);
  assert.equal(body.max_tokens,maxOutputTokens);
  assert.deepEqual(body.tools.map(t=>t.function.name),["write"]);
  assert.match(JSON.stringify(body),/r4-model-fallback\.txt/);
  assert.doesNotMatch(JSON.stringify(body),/DATO_PRIVADO|shell|MODELO_NO_AUTORIZADO/);
});

test("R4 continúa con recibo acotado y sin reenviar datos de herramienta, hashes o mensajes ajenos",()=>{
  const {body}=buildR4NvidiaFinalRequest(proof(), {content:"DATO_PRIVADO"});
  assert.equal(body.model,model);
  assert.equal(body.max_tokens,maxOutputTokens);
  assert.equal(body.tool_choice,"none");
  assert.equal(body.messages.filter(m=>m.role==="tool").length,1);
  assert.equal(body.messages.find(m=>m.role==="tool").tool_call_id,"call_abc");
  assert.doesNotMatch(JSON.stringify(body),new RegExp("DATO_PRIVADO|"+hash));
});

test("R4 no construye una continuación si no observa una única escritura exacta",()=>{
  for(const candidate of [null,{}, {...proof(),starts:2},{...proof(),successfulEnds:0},
    {...proof(),id:"a\n::error::"},{...proof(),id:"a".repeat(97)},
    {...proof(),changedPaths:[path,"fuera"]},{...proof(),observedSha256:"f".repeat(64)},
    {...proof(),rawToolOutput:"DATO_PRIVADO"}]){
    assert.throws(()=>buildR4NvidiaFinalRequest(candidate),/recibo R4 no válido/i);
  }
});
