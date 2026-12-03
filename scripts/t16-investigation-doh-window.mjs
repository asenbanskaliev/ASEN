// Offline planning for one measured public-DNS cache renewal. No socket or credential.
import assert from "node:assert/strict";
import {ISSUE_FLOOR_MS,INVESTIGATION_TIMING} from "./t16-investigation-time-budget.mjs";

export const FIRST_NATIVE_READY_MS=INVESTIGATION_TIMING.firstNativeReadyMs;
export const DNS_ARTIFACT_SLACK_MS=5000;
export const BEFORE_NATIVE_FLOOR_MS=ISSUE_FLOOR_MS+FIRST_NATIVE_READY_MS+DNS_ARTIFACT_SLACK_MS;
export const MAX_REFRESH_WAIT_MS=145000;
const EXPIRY_PAD_MS=1000;
const TIME=(n)=>Number.isSafeInteger(n)&&n>=0;
const ABS=(n)=>TIME(n)&&n<Number.MAX_SAFE_INTEGER;
function clockShape(x){assert.ok(ABS(x.wall)&&ABS(x.mono));return x;}
function snapshot(reports){
 assert.ok(Array.isArray(reports)&&reports.length===2);
 assert.deepEqual(reports.map(x=>x.resolver),["google","cloudflare"]);
 const normalized=reports.map(x=>{
  assert.ok(ABS(x.startedAtMs)&&ABS(x.receivedAtMs)&&x.startedAtMs<=x.receivedAtMs);
  assert.ok(ABS(x.startedAtMonoMs)&&ABS(x.receivedAtMonoMs)&&x.startedAtMonoMs<=x.receivedAtMonoMs);
  assert.ok(Array.isArray(x.addresses)&&x.addresses.length>0&&x.addresses.length<=64);
  assert.equal(new Set(x.addresses.map(a=>a.ip)).size,x.addresses.length);
  for(const a of x.addresses){
   assert.ok(TIME(a.effectiveTtl)&&a.effectiveTtl<=2147483647);
   assert.equal(a.expiry,Math.floor(x.startedAtMs/1000)+a.effectiveTtl);
  }
  return x;
 });
 const [x,y]=normalized;
 const common=x.addresses.flatMap(a=>y.addresses.filter(b=>b.ip===a.ip).map(b=>({
  ip:a.ip,dnsExpiresAt:Math.min(a.expiry,b.expiry),
  // Upper-for-wait from receipt, not the conservative lower-for-signing.
  renewalWallMs:Math.min(x.receivedAtMs+a.effectiveTtl*1000,y.receivedAtMs+b.effectiveTtl*1000)+EXPIRY_PAD_MS,
  renewalMonoMs:Math.min(x.receivedAtMonoMs+a.effectiveTtl*1000,y.receivedAtMonoMs+b.effectiveTtl*1000)+EXPIRY_PAD_MS
 })));
 common.sort((a,b)=>b.dnsExpiresAt-a.dnsExpiresAt||a.ip.localeCompare(b.ip,"en"));
 assert.ok(common.length>0,"DNS_NO_COMMON_ADDRESS"); // never refresh on disagreement
 const selected={ip:common[0].ip,dnsExpiresAt:common[0].dnsExpiresAt};
 return {reporters:normalized,selected,commonCount:common.length,
  refreshNotBefore:{wall:Math.max(...common.map(x=>x.renewalWallMs)),mono:Math.max(...common.map(x=>x.renewalMonoMs))}};
}
function afterBoth(now,when){
 clockShape(now);clockShape(when);
 return now.wall>=when.wall&&now.mono>=when.mono;
}
function afterObservation(now,reporters){
 assert.ok(afterBoth(now,{wall:Math.max(...reporters.map(x=>x.receivedAtMs)),mono:Math.max(...reporters.map(x=>x.receivedAtMonoMs))}));
}
export async function planOneDnsRenewal({observe,clock,wait}){
 const initial=snapshot(await observe()),checked=clockShape(clock());
 afterObservation(checked,initial.reporters);
 const samples=[initial.reporters],firstRemainingMs=initial.selected.dnsExpiresAt*1000-checked.wall;
 if(firstRemainingMs>=BEFORE_NATIVE_FLOOR_MS)return {samples,checked,selectedRound:1,refresh:null};
 const boundary=initial.refreshNotBefore;
 const waitingMs=Math.max(0,boundary.wall-checked.wall,boundary.mono-checked.mono);
 assert.ok(waitingMs<=MAX_REFRESH_WAIT_MS,"DNS_RENEWAL_WAIT_TOO_LONG");
 if(waitingMs>0)await wait(waitingMs);
 const refreshedAt=clockShape(clock());
 assert.ok(afterBoth(refreshedAt,boundary),"DNS_RENEWAL_NOT_EXPIRED");
 assert.ok(afterBoth(refreshedAt,checked)&&refreshedAt.mono-checked.mono<=MAX_REFRESH_WAIT_MS,"DNS_RENEWAL_WAIT_TOO_LONG");
 const second=snapshot(await observe()),finalClock=clockShape(clock());
 afterObservation(finalClock,second.reporters);
 assert.ok(second.reporters.every(r=>afterBoth({wall:r.startedAtMs,mono:r.startedAtMonoMs},boundary)));
 assert.ok(second.selected.dnsExpiresAt*1000-finalClock.wall>=BEFORE_NATIVE_FLOOR_MS,"DNS_RENEWAL_STILL_SHORT");
 samples.push(second.reporters);
 return {samples,checked,selectedRound:2,refresh:{boundary,refreshedAt,finalClock}};
}

// The post-native stage is an offline bind only. A now-short sample cannot
// cause another lookup or another native launch; it aborts the unsigned run.
export function bindFreshObservation(plan,now){
 assert.ok(plan.selectedRound===1||plan.selectedRound===2);
 assert.equal(plan.samples.length,plan.selectedRound);
 const initial=snapshot(plan.samples[0]), checked=clockShape(plan.checked);
 afterObservation(checked,initial.reporters);
 const firstRemainingMs=initial.selected.dnsExpiresAt*1000-checked.wall;
 let selected=initial;
 if(plan.selectedRound===1){
  assert.equal(plan.refresh,null);
  assert.ok(firstRemainingMs>=BEFORE_NATIVE_FLOOR_MS);
  assert.ok(afterBoth(now,checked));
 }else{
  assert.ok(firstRemainingMs<BEFORE_NATIVE_FLOOR_MS);
  assert.deepEqual(plan.refresh.boundary,initial.refreshNotBefore);
  assert.ok(afterBoth(plan.refresh.refreshedAt,initial.refreshNotBefore));
  assert.ok(afterBoth(plan.refresh.refreshedAt,checked)&&plan.refresh.refreshedAt.mono-checked.mono<=MAX_REFRESH_WAIT_MS);
  selected=snapshot(plan.samples[1]);
  assert.ok(selected.reporters.every(r=>afterBoth({wall:r.startedAtMs,mono:r.startedAtMonoMs},initial.refreshNotBefore)));
  afterObservation(plan.refresh.finalClock,selected.reporters);
  assert.ok(selected.selected.dnsExpiresAt*1000-plan.refresh.finalClock.wall>=BEFORE_NATIVE_FLOOR_MS);
  assert.ok(afterBoth(now,plan.refresh.finalClock));
 }
 afterObservation(now,selected.reporters);
 const remainingAtBindMs=selected.selected.dnsExpiresAt*1000-now.wall;
 assert.ok(remainingAtBindMs>=ISSUE_FLOOR_MS,"DNS_TOO_SHORT_AFTER_NATIVE_READY");
 return {resolverReports:selected.reporters,selected:selected.selected,commonCount:selected.commonCount,remainingAtBindMs,firstRemainingMs};
}
