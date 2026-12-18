// Ensayo de composición del anfitrión con Pi real, sin NVIDIA ni secretos.
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {runR4HostFixture} from "./r4-model-fallback.mjs";
import {R4_NVIDIA_CONTRACT as c,buildR4NvidiaFirstRequest} from "./r4-nvidia-request.mjs";

const callId="host_fixture_"+randomBytes(8).toString("hex");
let count=0;
const before=Object.fromEntries(["PI_CODING_AGENT_DIR","PI_OFFLINE","PI_SKIP_VERSION_CHECK"].map(k=>[k,process.env[k]]));
const pending=runR4HostFixture(process.argv.slice(2),async(url,options)=>{
 assert.equal(url,c.endpoint);
 assert.equal(options.method,"POST");
 assert.equal(options.redirect,"error");
 assert.equal(options.headers.Authorization,undefined);
 const body=JSON.parse(options.body);
 assert.equal(body.model,c.model);
 assert.equal(body.max_tokens,c.maxOutputTokens);
 assert.equal(body.stream,false);
 count++;
 assert.ok(count<=2);
 if(count===1)assert.deepEqual(body,buildR4NvidiaFirstRequest().body);
 else{
  assert.equal(body.tool_choice,"none");
  assert.equal(body.messages.at(-1).tool_call_id,callId);
  assert.equal(body.messages.at(-1).content,"Escritura del marcador verificada.");
 }
 const message=count===1?{role:"assistant",tool_calls:[{id:callId,type:"function",
  function:{name:"write",arguments:JSON.stringify({path:c.path,content:c.content})}}]}:
  {role:"assistant",content:c.finalText};
 return new Response(JSON.stringify({model:c.model,choices:[{index:0,finish_reason:count===1?"tool_calls":"stop",message}]}),
  {headers:{"Content-Type":"application/json"}});
});
// No permitir otra ejecución mientras el arnés conserva el entorno del proceso.
await assert.rejects(runR4HostFixture(process.argv.slice(2),async()=>{throw Error("Transporte inesperado");}),
 /Ya hay una ejecución R4 activa/u);
const report=await pending;
for(const [key,value] of Object.entries(before))assert.equal(process.env[key],value);
const pass=report?.status==="PASS"&&report.repo.baseRevision===process.env.ASEN_EXPECTED_SHA&&
 report.repo.cleanBefore===true&&report.repo.cleanAfter===true&&report.repo.headAfter===process.env.ASEN_EXPECTED_SHA&&
 report.launch?.piVersion==="1.8.0"&&report.providerMode==="host-transport-unverified"&&
 report.providerCredential==="loopback-only"&&report.providerExchange?.phase==="complete"&&
 report.providerExchange?.realProviderRequests===null&&report.providerExchange?.durableReservation===false&&
 report.providerExchange?.attemptedTransportCalls===2&&report.controlledFailure?.primary429===1&&
 report.controlledFailure?.rejected===0&&report.switch.switches.length===1&&report.switch.consents.length===1&&
 report.process?.writeStarts===1&&report.process?.writeEnds===1&&report.process?.toolErrors===0&&
 report.write?.native.rpcMatched===true&&report.write?.native.attributionMatched===true&&
 report.write?.exactScope===true&&report.write?.exactBytes===true&&report.cleanup==="removed"&&count===2;
console.log(JSON.stringify({schema:"asen.r4.host-fixture/v1",status:pass?"PASS":"FAIL",
 sha:process.env.ASEN_EXPECTED_SHA,mode:"host-transport-simulated",simulatedRequests:count,
 realProviderRequests:0,globalFull:false,reason:pass?null:report?.reason??"host-fixture-not-verified"}));
if(!pass)process.exitCode=1;
