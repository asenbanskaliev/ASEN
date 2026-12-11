import test from "node:test";
import assert from "node:assert/strict";
import {summarizeR4Ci} from "../scripts/r4-ci-receipt.mjs";

const sha="a".repeat(40), hash="b".repeat(64), path="r4-model-fallback.txt";
const fixture=()=>({
  schema:"asen.r4.model-fallback/v1",status:"PASS",providerMode:"loopback-simulated",
  providerCredential:"loopback-only",cleanup:"removed",problems:[],privateNote:"NUNCA_PUBLICAR",
  repo:{baseRevision:sha,headAfter:sha,cleanBefore:true,cleanAfter:true,root:"/privado/NUNCA_PUBLICAR"},
  controlledFailure:{primary429:1,alternativeRequests:2,writeOffered:1,finalResponses:1,rejected:0},
  attempts:[
    {kind:"primary",effectiveModel:"asen-r4-fixture/primary",modelConfirmed:true,providerAttemptObserved:true},
    {kind:"fallback",effectiveModel:"asen-r4-fixture/alternative",modelConfirmed:true}
  ],
  switch:{primaryCategory:"rate_limit",switches:[{from:"asen-r4-fixture/primary",to:"asen-r4-fixture/alternative",category:"rate_limit"}],consents:[{to:"asen-r4-fixture/alternative",approved:true}]},
  dispatch:{ok:true},process:{writeStarts:1,writeEnds:1,writeErrors:0,toolErrors:0},
  write:{path,headPinned:true,exactScope:true,exactBytes:true,changedPaths:[path],expectedSha256:hash,observedSha256:hash}
});

test("R4 publica sólo pruebas sintéticas acotadas y ligadas al SHA de CI",()=>{
  const result=summarizeR4Ci(fixture(),sha,0);
  assert.equal(result.status,"PASS");
  assert.equal(result.realProviderRequests,0);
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
    [{...fixture(),write:{...fixture().write,changedPaths:[path,"otro"]}},sha,0],
    [{...fixture(),write:{...fixture().write,observedSha256:"e".repeat(64)}},sha,0],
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
