import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {summarizeR4Ci} from "../scripts/r4-ci-receipt.mjs";
import {correlateNativeR4Write} from "../scripts/r4-native-write-evidence.mjs";
import {R4_NVIDIA_CONTRACT} from "../scripts/r4-nvidia-request.mjs";

const sha="a".repeat(40), hash=createHash("sha256").update(R4_NVIDIA_CONTRACT.content).digest("hex"), path=R4_NVIDIA_CONTRACT.path;
const fixture=()=>({
  schema:"asen.r4.model-fallback/v1",status:"PASS",providerMode:"loopback-simulated",
  providerCredential:"loopback-only",cleanup:"removed",problems:[],privateNote:"NUNCA_PUBLICAR",
  repo:{baseRevision:sha,headAfter:sha,cleanBefore:true,cleanAfter:true,root:"/privado/NUNCA_PUBLICAR"},
  controlledFailure:{primary429:1,alternativeRequests:2,writeOffered:1,finalResponses:1,rejected:0},
  providerExchange:{schema:"asen.r4.exchange-local/v1",phase:"complete",reservedRequests:2,attemptedTransportCalls:2,
    reason:null,syntheticOnly:true,durableReservation:false,realProviderRequests:0,globalFull:false},
  attempts:[
    {kind:"primary",effectiveModel:"asen-r4-fixture/primary",modelConfirmed:true,providerAttemptObserved:true},
    {kind:"fallback",effectiveModel:"asen-r4-fixture/alternative",modelConfirmed:true}
  ],
  switch:{primaryCategory:"rate_limit",switches:[{from:"asen-r4-fixture/primary",to:"asen-r4-fixture/alternative",category:"rate_limit"}],consents:[{to:"asen-r4-fixture/alternative",approved:true}]},
  dispatch:{ok:true},process:{writeStarts:1,writeEnds:1,writeErrors:0,toolErrors:0},
  write:{path,native:{rpcMatched:true,attributionMatched:true},headPinned:true,exactScope:true,exactBytes:true,changedPaths:[path],expectedSha256:hash,observedSha256:hash}
});

test("R4 publica sólo pruebas sintéticas acotadas y ligadas al SHA de CI",()=>{
  const result=summarizeR4Ci(fixture(),sha,0);
  assert.equal(result.status,"PASS");
  assert.equal(result.realProviderRequests,0);
  assert.equal(result.providerContractSimulated,true);
  assert.equal(result.writeStarts,1);
  assert.equal(result.writeSha256,hash);
  assert.equal(result.globalFull,false);
  assert.doesNotMatch(JSON.stringify(result),/NUNCA_PUBLICAR|\/privado/);
});

test("R4 no admite fallos, otro SHA, escrituras duplicadas ni recibos incompletos",()=>{
  for(const sample of [
    [null,sha,1],
    [fixture(),"c".repeat(40),0],
    [fixture(),"\n::error::NUNCA_PUBLICAR",0],
    [fixture(),sha,1],
    [{...fixture(),cleanup:"failed"},sha,0],
    [{...fixture(),providerMode:"live"},sha,0],
    [{...fixture(),controlledFailure:{...fixture().controlledFailure,rejected:1}},sha,0],
    [{...fixture(),process:{...fixture().process,writeStarts:2}},sha,0],
    [{...fixture(),providerExchange:undefined},sha,0],
    [{...fixture(),providerExchange:{...fixture().providerExchange,phase:"blocked"}},sha,0],
    [{...fixture(),providerExchange:{...fixture().providerExchange,realProviderRequests:1}},sha,0],
    [{...fixture(),write:{...fixture().write,changedPaths:[path,"otro"]}},sha,0],
    [{...fixture(),write:{...fixture().write,observedSha256:"e".repeat(64)}},sha,0],
    [{...fixture(),write:{...fixture().write,expectedSha256:"e".repeat(64),observedSha256:"e".repeat(64)}},sha,0],
    [{...fixture(),switch:{...fixture().switch,consents:[]}},sha,0],
    [{...fixture(),attempts:[fixture().attempts[0]]},sha,0],
  ]){
    const summary=summarizeR4Ci(...sample);
    assert.equal(summary.status,"FAIL");
    assert.doesNotMatch(JSON.stringify(summary),/NUNCA_PUBLICAR|\/privado/);
  }
});

test("R4 de Pi 1.8 exige la versión observada del ejecutable que hizo el ensayo",()=>{
  for(const piVersion of [undefined,"1.6.0","1.8.1","1.8.0\n::error::NUNCA_PUBLICAR"]){
    const summary=summarizeR4Ci({...fixture(),launch:{piVersion}},sha,0,"1.8.0");
    assert.equal(summary.status,"FAIL");
    assert.doesNotMatch(JSON.stringify(summary),/NUNCA_PUBLICAR/);
  }
  const summary=summarizeR4Ci({...fixture(),launch:{piVersion:"1.8.0"}},sha,0,"1.8.0");
  assert.equal(summary.status,"PASS");
  assert.equal(summary.piVersion,"1.8.0");
});

test("R4 exige correlación de la escritura con Pi y con la atribución nativa",()=>{
  for(const native of [undefined,{rpcMatched:false,attributionMatched:true},{rpcMatched:true,attributionMatched:false}]){
    const base=fixture();
    assert.equal(summarizeR4Ci({...base,write:{...base.write,native}},sha,0).status,"FAIL");
  }
  const base=fixture();
  const native={rpcMatched:true,attributionMatched:true,privateToolId:"NUNCA_PUBLICAR"};
  const result=summarizeR4Ci({...base,write:{...base.write,native}},sha,0);
  assert.equal(result.status,"PASS");
  assert.equal(result.nativeWriteCorrelated,true);
  assert.doesNotMatch(JSON.stringify(result),/NUNCA_PUBLICAR/);
});

test("R4 discrimina otro PID, ID, orden, resultado o ámbito aunque el hash coincida",()=>{
  const pid=42,callId="tool-id",worktree="/fixture",expected={agentId:"worker",sessionId:"session",path,worktree};
  const base={pid,toolName:"write",toolCallId:callId,afterSwitch:true};
  const start={...base,type:"tool_execution_start"},end={...base,type:"tool_execution_end",isError:false};
  const change={actor:{kind:"agent",id:expected.agentId},sessionId:expected.sessionId,path,operation:"create",projectId:worktree,worktree};
  const attribution={revision:1,changes:[{change}]},samePath=(a,b)=>a===b;
  const native=(events,attr=attribution)=>correlateNativeR4Write({events,pid,callId,attribution:attr,expected,samePath});
  assert.deepEqual(native([start,end]),{rpcMatched:true,attributionMatched:true});
  for(const events of [[end,start],[start,end,end],[{...start,pid:43},end],
    [start,{...end,toolCallId:"other"}],[start,{...end,isError:true}],
    [{...start,afterSwitch:false},end],[start,{...end,isError:undefined}]]){
    assert.deepEqual(native(events),{rpcMatched:false,attributionMatched:true});
  }
  for(const record of [null,{...attribution,revision:2},{...attribution,changes:[{change},{change}]},
    ...[{actor:{kind:"agent",id:"other"}},{sessionId:"otro"},{projectId:"/otro"},{worktree:"/otro"},
      {path:"otra"},{operation:"modify"}].map(fields=>({revision:1,changes:[{change:{...change,...fields}}]}))]){
    assert.deepEqual(native([start,end],record),{rpcMatched:true,attributionMatched:false});
  }
});
