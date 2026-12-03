import assert from "node:assert/strict";
export const HTTP_BUDGET_MS=18_000;
const MIN_START_MS=1_000;
const NS_PER_MS=1_000_000n;

// Shared by the actual broker and a network-free independent clock audit.
export function makeDirectHttpClock(expiresWallMs,wallNow,monotonicNow){
  assert.ok(Number.isSafeInteger(expiresWallMs)&&expiresWallMs>=0);
  const startedWall=wallNow();
  const startedMonotonic=monotonicNow();
  assert.ok(Number.isSafeInteger(startedWall)&&typeof startedMonotonic==="bigint");
  const timerMs=Math.min(HTTP_BUDGET_MS,expiresWallMs-startedWall);
  assert.ok(timerMs>=MIN_START_MS);
  const cutoffMonotonic=startedMonotonic+BigInt(timerMs)*NS_PER_MS;
  const timeAvailable=()=>wallNow()<expiresWallMs&&monotonicNow()<cutoffMonotonic;
  return Object.freeze({timerMs,timeAvailable});
}
