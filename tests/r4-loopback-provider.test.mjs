import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {PRIMARY,OFFLINE_ALTERNATIVE,PROVIDER,startR4Loopback,startR4LoopbackWithHostTransport} from "../scripts/r4-loopback-provider.mjs";

const writePath="r4-model-fallback.txt",content="ASEN-R4-NVIDIA-FIXTURE";
const witness=id=>({id,starts:1,successfulEnds:1,changedPaths:[writePath],
  observedSha256:createHash("sha256").update(content).digest("hex")});
async function request(server, model, {resultId, resultIds=resultId?[resultId]:[], key, withTool=true}={}) {
  const local=server.models.providers[PROVIDER];
  return fetch(local.baseUrl+"/chat/completions",{method:"POST",
    headers:{"content-type":"application/json",authorization:"Bearer "+(key??local.apiKey)},
    body:JSON.stringify({model,stream:true,tools:withTool?[{function:{name:"write"}}]:[],
      messages:[{role:"user",content:"fixture"},...resultIds.map(tool_call_id=>({role:"tool",tool_call_id}))]})});
}
test("R4 loopback emite 429 y una sola escritura exacta tras la selección alternativa",async t=>{
  let switched=false;
  const server=await startR4Loopback({offline:true,writePath,content,primarySelected:()=>true,alternativeSelected:()=>switched,observeExactWrite:id=>witness(id)});
  t.after(()=>server.close());
  assert.deepEqual(server.models.providers[PROVIDER].models.map(m=>PROVIDER+"/"+m.id),[PRIMARY,OFFLINE_ALTERNATIVE]);
  assert.equal(server.writeCallId,undefined);
  const failure=await request(server,"primary");
  assert.equal(failure.status,429);assert.match(await failure.text(),/429 rate limit/u);
  switched=true;
  const fallback=await request(server,"alternative");
  assert.equal(fallback.status,200);
  const event=(await fallback.text()).split("\n").find(line=>line.startsWith("data: {"));
  const [tool]=JSON.parse(event.slice(6)).choices[0].delta.tool_calls;
  assert.equal(tool.function.name,"write");
  assert.deepEqual(JSON.parse(tool.function.arguments),{path:writePath,content});
  assert.equal(server.writeCallId,tool.id);
  const final=await request(server,"alternative",{resultId:tool.id});
  assert.equal(final.status,200);assert.match(await final.text(),/data: \[DONE\]/u);
  assert.deepEqual(server.receipt(),{primary429:1,alternativeRequests:2,writeOffered:1,finalResponses:1,rejected:0});
  assert.equal(server.exchangeReceipt().phase,"complete");
  assert.equal(server.exchangeReceipt().reservedRequests,2);
  assert.equal(server.exchangeReceipt().realProviderRequests,0);
  assert.equal((await request(server,"alternative")).status,403);
  assert.equal(server.receipt().writeOffered,1);
});
test("R4 rechaza peticiones no autorizadas sin ofrecer una escritura",async t=>{
  for(const sample of [
    {model:"primary",before:true,open:false},
    {model:"primary",before:true,open:true,key:"incorrecta"},
    {model:"alternative",before:false,open:false},
    {model:"alternative",before:false,open:true,withTool:false},
    {model:"alternative",before:false,open:true,offline:false},
    {model:"primary",before:false,open:true}
  ]){
    const server=await startR4Loopback({offline:sample.offline??true,writePath,content,
      primarySelected:()=>!sample.before||sample.open,alternativeSelected:()=>sample.open});
    try{
      if(!sample.before)assert.equal((await request(server,"primary")).status,429);
      const rejected=await request(server,sample.model,{key:sample.key,withTool:sample.withTool});
      assert.equal(rejected.status,403);assert.equal(server.receipt().writeOffered,0);
    }finally{await server.close();}
  }
});

test("R4 no ofrece otra escritura cuando se duplican peticiones antes de cerrar el turno",async t=>{
  const server=await startR4Loopback({offline:true,writePath,content,
    primarySelected:()=>true,alternativeSelected:()=>true});
  t.after(()=>server.close());
  assert.equal((await request(server,"primary")).status,429);

  const replies=await Promise.all([request(server,"alternative"),request(server,"alternative")]);
  assert.deepEqual(replies.map(response=>response.status).sort((a,b)=>a-b),[200,403]);
  const bodies=await Promise.all(replies.map(response=>response.text()));
  const calls=bodies.flatMap(body=>body.split("\n")
    .filter(line=>line.startsWith("data: {"))
    .flatMap(line=>JSON.parse(line.slice(6)).choices.flatMap(choice=>choice.delta.tool_calls??[])));
  assert.equal(calls.length,1);
  const [call]=calls;
  assert.equal(call.function.name,"write");
  assert.deepEqual(JSON.parse(call.function.arguments),{path:writePath,content});

  // Tras el duplicado ni siquiera una continuación válida debe reabrir el turno.
  const final=await request(server,"alternative",{resultId:call.id});
  assert.equal(final.status,400);
  assert.doesNotMatch(await final.text(),/data:/u);
  assert.deepEqual(server.receipt(),{primary429:1,alternativeRequests:1,writeOffered:1,finalResponses:0,rejected:2});
});

test("R4 no emite el cierre ante un resultado ajeno o más de un resultado",async()=>{
  for(const sample of [id=>["ajeno"],id=>[id,id],id=>[id,"ajeno"]]){
    const server=await startR4Loopback({offline:true,writePath,content,
      primarySelected:()=>true,alternativeSelected:()=>true});
    try{
      assert.equal((await request(server,"primary")).status,429);
      const offer=await request(server,"alternative");
      assert.equal(offer.status,200);
      const event=(await offer.text()).split("\n").find(line=>line.startsWith("data: {"));
      const [tool]=JSON.parse(event.slice(6)).choices[0].delta.tool_calls;
      const rejected=await request(server,"alternative",{resultIds:sample(tool.id)});
      assert.equal(rejected.status,403);
      assert.equal(server.receipt().finalResponses,0);
      assert.equal(server.receipt().writeOffered,1);
      const replay=await request(server,"alternative",{resultId:tool.id});
      assert.equal(replay.status,400);
      assert.equal(server.receipt().finalResponses,0);
    }finally{await server.close();}
  }
});

test("El cuerpo de Pi no basta: sin comprobante de anfitrión no hay cierre ni reintento",async t=>{
  const server=await startR4Loopback({offline:true,writePath,content,
    primarySelected:()=>true,alternativeSelected:()=>true,observeExactWrite:()=>false});
  t.after(()=>server.close());
  assert.equal((await request(server,"primary")).status,429);
  assert.equal((await request(server,"alternative")).status,200);
  assert.equal((await request(server,"alternative",{resultId:server.writeCallId})).status,403);
  assert.equal((await request(server,"alternative",{resultId:server.writeCallId})).status,400);
  assert.equal(server.receipt().finalResponses,0);
});

test("Una continuación duplicada invalida el cierre mientras espera el comprobante",async t=>{
  let start,finish,checks=0;
  const started=new Promise(resolve=>{start=resolve;});
  const proof=new Promise(resolve=>{finish=resolve;});
  const server=await startR4Loopback({offline:true,writePath,content,
    primarySelected:()=>true,alternativeSelected:()=>true,
    observeExactWrite:()=>{checks++;start();return proof;}});
  t.after(()=>server.close());
  assert.equal((await request(server,"primary")).status,429);
  assert.equal((await request(server,"alternative")).status,200);
  const first=request(server,"alternative",{resultId:server.writeCallId});
  await started;
  try{
    assert.equal((await request(server,"alternative",{resultId:server.writeCallId})).status,403);
  }finally{finish(witness(server.writeCallId));}
  assert.equal((await first).status,403);
  assert.equal(checks,1);
  assert.equal(server.receipt().finalResponses,0);
});

test("El cierre no se reserva si la prueba observada indica otro ID, otra ruta o bytes distintos",async()=>{
  for(const mutate of [proof=>({...proof,id:"otra_llamada"}),proof=>({...proof,changedPaths:["otro.txt"]}),
    proof=>({...proof,observedSha256:"0".repeat(64)})]){
    const server=await startR4Loopback({offline:true,writePath,content,
      primarySelected:()=>true,alternativeSelected:()=>true,observeExactWrite:id=>mutate(witness(id))});
    try{
      assert.equal((await request(server,"primary")).status,429);
      assert.equal((await request(server,"alternative")).status,200);
      assert.equal((await request(server,"alternative",{resultId:server.writeCallId})).status,403);
      assert.equal(server.exchangeReceipt().reservedRequests,1);
      assert.equal(server.exchangeReceipt().phase,"blocked");
    }finally{await server.close();}
  }
});

test("R4 CLI rechaza NVIDIA antes de validar el repositorio o leer credenciales",()=>{
  const entry=fileURLToPath(new URL("../scripts/r4-model-fallback.mjs",import.meta.url));
  const env=Object.fromEntries(Object.entries(process.env)
    .filter(([name])=>["path","home","userprofile","systemroot","windir","temp","tmp","tmpdir"].includes(name.toLowerCase())));
  const sha="a".repeat(40);
  Object.assign(env,{GITHUB_ACTIONS:"true",GITHUB_RUN_ATTEMPT:"1",ASEN_EXPECTED_SHA:sha,ASEN_R4_NVIDIA_APPROVED_SHA:sha});
  // No copiar secrets en el subproceso. Marcadores del SHA no pueden habilitar la vía real.
  const result=spawnSync(process.execPath,["--import","tsx",entry,"--live-nvidia"],
    {env,encoding:"utf8",timeout:20_000,windowsHide:true});
  assert.ifError(result.error);
  assert.equal(result.status,2);
  assert.equal(result.stdout,"");
  assert.match(result.stderr,/nvidia-live-disabled/u);
});


test("R4 conecta el puente con un transporte de anfitrión y conserva el ID externo sin atribuir consumo real",async t=>{
 const externalId="external_model_call_42";
 const model="nvidia/nemotron-3-nano-omni-30b-a3b-reasoning";
 const sent=[];
 const server=await startR4LoopbackWithHostTransport({writePath,content,
  primarySelected:()=>true,alternativeSelected:()=>true,observeExactWrite:id=>witness(id)},async(url,options)=>{
  assert.equal(url,"https://integrate.api.nvidia.com/v1/chat/completions");
  const body=JSON.parse(options.body);sent.push(body);
  assert.equal(body.model,model);
  assert.equal(body.max_tokens,128);
  assert.equal(options.headers.Authorization,undefined);
  assert.doesNotMatch(options.body,/fixture-no-real|Bearer|contenido_privado_de_Pi/u);
  const message=sent.length===1?{role:"assistant",tool_calls:[{id:externalId,type:"function",
    function:{name:"write",arguments:JSON.stringify({path:writePath,content})}}]}:{role:"assistant",content:"R4 terminado."};
  return new Response(JSON.stringify({model,choices:[{index:0,finish_reason:sent.length===1?"tool_calls":"stop",message}]}),
    {headers:{"Content-Type":"application/json"}});
 });
 t.after(()=>server.close());
 assert.equal((await request(server,"primary")).status,429);
 assert.equal(sent.length,0);
 const offered=await request(server,"alternative");
 assert.equal(offered.status,200);
 assert.match(await offered.text(),new RegExp(externalId,"u"));
 assert.equal(server.writeCallId,externalId);
 assert.equal((await request(server,"alternative",{resultId:externalId})).status,200);
 assert.equal(sent.length,2);
 assert.equal(sent[1].messages.at(-1).tool_call_id,externalId);
 const receipt=server.exchangeReceipt();
 assert.equal(receipt.phase,"complete");
 assert.equal(receipt.schema,"asen.r4.exchange-host-unverified/v1");
 assert.equal(receipt.syntheticOnly,false);
 assert.equal(receipt.realProviderRequests,null);
 assert.equal(receipt.durableReservation,false);
});

test("R4 transporte de anfitrión rechaza el segundo envío si no hay comprobante exacto",async t=>{
 let sent=0;
 const model="nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",id="external_call_43";
 const server=await startR4LoopbackWithHostTransport({writePath,content,primarySelected:()=>true,
  alternativeSelected:()=>true,observeExactWrite:()=>null},async()=>{
  sent++;return new Response(JSON.stringify({model,choices:[{index:0,finish_reason:"tool_calls",
   message:{role:"assistant",tool_calls:[{id,type:"function",function:{name:"write",
     arguments:JSON.stringify({path:writePath,content})}}]}}]}),{headers:{"Content-Type":"application/json"}});
 });
 t.after(()=>server.close());
 assert.equal((await request(server,"primary")).status,429);
 assert.equal((await request(server,"alternative")).status,200);
 assert.equal((await request(server,"alternative",{resultId:id})).status,403);
 assert.equal(sent,1);
});

test("R4 rechaza otra entrada activa y libera la exclusión cuando termina",()=>{
 const entry=new URL("../scripts/r4-model-fallback.mjs",import.meta.url).href;
 const env=Object.fromEntries(Object.entries(process.env)
  .filter(([name])=>["path","home","userprofile","systemroot","windir","temp","tmp","tmpdir"].includes(name.toLowerCase())));
 const program=`
  import assert from "node:assert/strict";
  import {runR4HostFixture} from ${JSON.stringify(entry)};
  const transport=()=>{throw Error("No debe llamar al transporte");};
  const first=runR4HostFixture(["--help"],transport);
  await assert.rejects(runR4HostFixture(["--help"],transport),/Ya hay una ejecución R4 activa/u);
  await first;
  await runR4HostFixture(["--help"],transport);
 `;
 const result=spawnSync(process.execPath,["--import","tsx","--input-type=module","--eval",program],
  {env,encoding:"utf8",timeout:20_000,windowsHide:true});
 assert.ifError(result.error);
 assert.equal(result.status,0,result.stderr);
});
