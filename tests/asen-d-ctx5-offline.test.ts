import test from "node:test";
import assert from "node:assert/strict";
import {compareContextOffline} from "../scripts/asen-d-ctx5-offline.js";

test("CTX-5 offline: 24 pares reproducibles, sin atribuir consumo ni aceptación real",()=>{
 const report=compareContextOffline();
 assert.deepEqual(report,compareContextOffline());
 assert.equal(report.pairs.length,24);
 assert.equal(new Set(report.pairs.map(row=>JSON.stringify([row.delegationMode,row.selection,row.overBudget]))).size,24);
 assert.equal(report.pairs.filter(row=>row.eligible).length,4);
 for(const row of report.pairs){
  assert.equal(row.savedBytes,row.baselineBytes-row.optimizedBytes);
  if(row.eligible)assert.ok(row.savedBytes>0);
  else assert.equal(row.savedBytes,0);
 }
 assert.equal(report.providerCalls,0);
 assert.equal(report.modelTokens,null);
 assert.equal(report.costUsd,null);
 assert.equal(report.modelDurationMs,null);
 assert.equal(report.acceptance,"not-accepted");
 assert.equal(report.globalFull,false);
});
