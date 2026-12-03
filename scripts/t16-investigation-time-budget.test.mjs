import test from "node:test";
import assert from "node:assert/strict";
import {INVESTIGATION_TIMING,ISSUE_FLOOR_MS,nativeReadyAllowanceMs,remainingPairBudgetMs,slotWindow,remainingSlotWindowMs}
 from "./t16-investigation-time-budget.mjs";
const id={runId:"4201",workflowSha:"f".repeat(40),runAttempt:1,slot:"asen-1"};
const clock={wall:1_000_000,mono:123_450};
test("measured budget is six bounded slots, switch, and slack, with no deadline extension",()=>{
 assert.equal(ISSUE_FLOOR_MS,122000);
 assert.equal(INVESTIGATION_TIMING.indexReadMs,7000);
 assert.equal(nativeReadyAllowanceMs("reference-1"),15000);
 assert.equal(nativeReadyAllowanceMs("asen-2"),2000);
 assert.deepEqual([109000,95000,81000,52000,38000,24000].map((requiredMs,ordinalIndex)=>{
  const t={clockMs:clock.wall,expiresAtMs:clock.wall+requiredMs,ordinalIndex};
  const item=remainingPairBudgetMs(t);
  assert.equal(item.requiredMs,requiredMs);assert.equal(item.allowed,true);
  assert.equal(remainingPairBudgetMs({...t,expiresAtMs:t.expiresAtMs-1}).allowed,false);
  return item.requiredMs;
 }),[109000,95000,81000,52000,38000,24000]);
});
test("slot refuses expired wall or monotonic time, stale ids, and clock rollback",()=>{
 const record=slotWindow(id,clock);
 assert.equal(remainingSlotWindowMs(record,id,clock),12000);
 assert.equal(remainingSlotWindowMs(record,id,{wall:clock.wall+11999,mono:clock.mono+11000}),1);
 assert.equal(remainingSlotWindowMs(record,id,{wall:clock.wall+12000,mono:clock.mono+11000}),0);
 assert.equal(remainingSlotWindowMs(record,id,{wall:clock.wall+11000,mono:clock.mono+12000}),0);
 assert.throws(()=>remainingSlotWindowMs(record,{...id,slot:"asen-2"},clock));
 assert.throws(()=>remainingSlotWindowMs(record,{...id,runId:"4202"},clock));
 assert.throws(()=>remainingSlotWindowMs({...record,wallCloseMs:record.wallCloseMs+1},id,clock));
 assert.throws(()=>remainingSlotWindowMs(record,id,{wall:clock.wall-1,mono:clock.mono}));
});
