import test from "node:test";
import assert from "node:assert/strict";
import {planOneDnsRenewal,bindFreshObservation,BEFORE_NATIVE_FLOOR_MS,MAX_REFRESH_WAIT_MS} from "./t16-investigation-doh-window.mjs";
import {ISSUE_FLOOR_MS,nativeReadyAllowanceMs} from "./t16-investigation-time-budget.mjs";

const H=60_000_000,M=10_000_000;
function rig({ttls,move,otherIP=false,startedAgoMs=0}){
 let now={wall:H,mono:M},calls=0,waits=0;
 const options={
  clock:()=>({...now}),
  observe:async()=>{
   const [google,cloud]=ttls[calls++]??[];
   return [[google,"google"],[cloud,"cloudflare"]].map(([ttl,resolver],i)=>({
    resolver,startedAtMs:now.wall-startedAgoMs,receivedAtMs:now.wall,startedAtMonoMs:now.mono-startedAgoMs,receivedAtMonoMs:now.mono,
    addresses:[{ip:i===1&&otherIP?"192.0.2.2":"192.0.2.1",effectiveTtl:ttl,expiry:Math.floor((now.wall-startedAgoMs)/1000)+ttl}]
   }));
  },
  wait:async ms=>{waits++;now=move?move(now,ms):{wall:now.wall+ms,mono:now.mono+ms};}
 };
 return {options,counts:()=>[calls,waits],clock:()=>({...now})};
}
test("a short shared 57s TTL waits through receipt expiry and pad, renews once, then binds offline",async()=>{
 const p=rig({ttls:[[300,57],[240,300]]});
 const planned=await planOneDnsRenewal(p.options);
 assert.deepEqual(p.counts(),[2,1]);assert.equal(planned.selectedRound,2);
 assert.equal(planned.refresh.refreshedAt.wall-H,58000);
 assert.equal(planned.refresh.refreshedAt.mono-M,58000);
 assert.equal(planned.samples[1][0].startedAtMs,planned.refresh.boundary.wall);
 const now=p.clock(), ready={wall:now.wall+10000,mono:now.mono+10000};
 const bound=bindFreshObservation(planned,ready);
 assert.equal(bound.selected.dnsExpiresAt,Math.floor(now.wall/1000)+240);
 assert.equal(bound.remainingAtBindMs,230000);
 assert.equal(bound.firstRemainingMs,57000);
 assert.deepEqual(p.counts(),[2,1]); // bind is offline and doesn't renew a third time
});
test("initially usable skips renewal; a late bind fails, not retries after native readiness",async()=>{
 const p=rig({ttls:[[300,150]]});
 const planned=await planOneDnsRenewal(p.options);
 assert.equal(planned.selectedRound,1);assert.deepEqual(p.counts(),[1,0]);
 assert.equal(bindFreshObservation(planned,{wall:H+28000,mono:M+28000}).remainingAtBindMs,ISSUE_FLOOR_MS);
 assert.throws(()=>bindFreshObservation(planned,{wall:H+28001,mono:M+28001}),/DNS_TOO_SHORT_AFTER_NATIVE_READY/);
 assert.deepEqual(p.counts(),[1,0]);
 assert.equal(BEFORE_NATIVE_FLOOR_MS,139000);assert.equal(nativeReadyAllowanceMs("asen-1"),12000);
});
test("renewal still short fails after exactly two; no common answer stops after one",async()=>{
 let p=rig({ttls:[[300,57],[240,50]]});
 await assert.rejects(planOneDnsRenewal(p.options),/DNS_RENEWAL_STILL_SHORT/);
 assert.deepEqual(p.counts(),[2,1]);
 p=rig({ttls:[[300,57]],otherIP:true});
 await assert.rejects(planOneDnsRenewal(p.options),/DNS_NO_COMMON_ADDRESS/);
 assert.deepEqual(p.counts(),[1,0]);
});
test("both clocks must reach observed upper expiry, with a bounded wait",async()=>{
 let p=rig({ttls:[[300,57],[240,300]],move:(n,ms)=>({wall:n.wall+ms+100,mono:n.mono+ms-1})});
 await assert.rejects(planOneDnsRenewal(p.options),/DNS_RENEWAL_NOT_EXPIRED/);
 assert.deepEqual(p.counts(),[1,1]);
 p=rig({ttls:[[300,145]],startedAgoMs:8000});
 await assert.rejects(planOneDnsRenewal(p.options),/DNS_RENEWAL_WAIT_TOO_LONG/);
 assert.deepEqual(p.counts(),[1,0]);
 assert.equal(MAX_REFRESH_WAIT_MS,145000);
});
test("the stored plan cannot move the refresh boundary earlier",async()=>{
 const p=rig({ttls:[[300,57],[240,300]]});
 const plan=await planOneDnsRenewal(p.options),changed=structuredClone(plan);
 changed.refresh.boundary.wall--;
 assert.throws(()=>bindFreshObservation(changed,p.clock()));
});
