// T16 proof journal; no provider, credential, DNS or socket entry point.
import assert from "node:assert/strict";
import {constants,closeSync,fsyncSync,lstatSync,openSync,writeSync} from "node:fs";
import {isAbsolute,join} from "node:path";
import {randomUUID} from "node:crypto";
import {CASES,MAX_ATTEMPTS,digest,order} from "./t16-comparable-manifest.mjs";
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const ids=x=>typeof x==="string"&&/^[a-f0-9-]{36}$/.test(x);
export function createLocalPairedJournal(root,controlledArm=null) {
  assert.ok(typeof root==="string"&&isAbsolute(root),"T16_JOURNAL_MISSING");
  let st;try{st=lstatSync(root);}catch{throw Error("T16_JOURNAL_MISSING");}
  assert.ok(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o077)===0,"T16_JOURNAL_UNTRUSTED");
  const journalId=randomUUID();
  assert.ok(controlledArm===null||["asen","reference"].includes(controlledArm));
  const plan=controlledArm ? [{arm:controlledArm,scenario:"directo",repeat:1}] : order().flatMap(c=>c.arms.map(arm=>({arm,scenario:c.scenario,repeat:c.repeat})));
  let current=null,cursor=0,reserved=0,settled=0;
  const receiptIds=new Set(),sessionIds=new Set(),trace=[];
  function persist(name,value) {
    assert.match(name,/^[a-z0-9.-]{1,120}$/);
    const bytes=Buffer.from(JSON.stringify(value)+"\n","utf8");
    assert.ok(bytes.length<4096);
    const fd=openSync(join(root,name),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
    try {
      assert.equal(writeSync(fd,bytes,0,bytes.length),bytes.length);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    const dir=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    try { fsyncSync(dir); } finally { closeSync(dir); }
  }
  persist("campaign.started",{schema:"asen.t16.dry.start/v1",journalId,slots:plan.length,maxReservations:MAX_ATTEMPTS,provider:false});
  return Object.freeze({
    start(arm,scenario,repeat,processId) {
      assert.equal(current,null);assert.deepEqual({arm,scenario,repeat},plan[cursor]);
      assert.ok(ids(processId)&&!sessionIds.has(processId));sessionIds.add(processId);
      const n=cursor+1;
      const base={journalId,slot:n,arm,scenario,repeat,processId,synthetic:true,providerContact:false};
      persist("slot-"+n+".started",{schema:"asen.t16.dry.slot/v1",...base});
      current={...base,calls:0,receipt:null,closed:false};
    },
    reserve({ordinal,requestDigest,systemDigest,registryDigest,wireDigest,permissionsDigest,inputDigest,requestBytes,readReceipts}) {
      assert.ok(current&&!current.closed&&!current.receipt&&Number.isInteger(ordinal)&&ordinal===current.calls+1);
      const spec=CASES[current.scenario];
      assert.ok(ordinal<=spec.mockCalls&&ordinal<=spec.maxCalls&&reserved<MAX_ATTEMPTS);
      assert.ok([requestDigest,systemDigest,registryDigest,wireDigest,permissionsDigest,inputDigest].every(hex));
      assert.ok(Number.isInteger(requestBytes)&&requestBytes>0&&requestBytes<=131072);
      assert.ok(Array.isArray(readReceipts)&&readReceipts.every(hex)&&new Set(readReceipts).size===readReceipts.length);
      assert.equal(readReceipts.length,current.scenario==="investigacion"&&ordinal===2?2:0);
      const {journalId,slot,arm,scenario,repeat,processId,synthetic,providerContact}=current;
      const value=Object.freeze({schema:"asen.t16.dry.reserve/v1",journalId,slot,arm,scenario,repeat,processId,synthetic,providerContact,
        ordinal,requestDigest,systemDigest,registryDigest,wireDigest,permissionsDigest,inputDigest,requestBytes,readReceipts});
      persist("slot-"+slot+"."+ordinal+".reserved",value);
      ++reserved;++current.calls;current.receipt=value;return value;
    },
    prepareSyntheticReceipt(reservation,fixtureResponseId,syntheticOutputClass,frameWireDigest,proof) {
      assert.equal(reservation,current?.receipt);
      assert.ok(/^t16-local-[1-9][0-9]?$/u.test(fixtureResponseId)&&hex(frameWireDigest));
      assert.ok(!receiptIds.has(fixtureResponseId));
      assert.equal(syntheticOutputClass,reservation.scenario==="investigacion"&&reservation.ordinal===1?"two-scoped-read-calls":"answer-only");
      assert.equal(proof.fixtureResponseId,fixtureResponseId);
      assert.equal(proof.finish,syntheticOutputClass==="answer-only"?"stop":"tool_calls");
      const x=Object.freeze({schema:"asen.t16.dry.fixture-reply/v1",reservationDigest:digest(reservation),journalId,
        slot:reservation.slot,ordinal:reservation.ordinal,requestDigest:reservation.requestDigest,
        synthetic:true,providerContact:false,providerUsage:null,syntheticUsage:proof.syntheticUsage,finish:proof.finish,toolBindingDigest:digest(proof.calls),fixtureResponseIdHash:digest(fixtureResponseId),
        syntheticOutputClass,frameWireDigest});
      persist("slot-"+reservation.slot+"."+reservation.ordinal+".reply-prepared",x);
      receiptIds.add(fixtureResponseId);++settled;current.receipt=null;trace.push(digest(x));
      return x;
    },
    complete({fixtureUnchanged,fixtureAnswerVerified,cleanRpcExit}) {
      assert.ok(current&&!current.closed&&!current.receipt&&fixtureUnchanged&&fixtureAnswerVerified&&cleanRpcExit&&
        current.calls===CASES[current.scenario].mockCalls);
      persist("slot-"+current.slot+".closed",{schema:"asen.t16.dry.slot-closed/v1",journalId,slot:current.slot,calls:current.calls,
        nativeSettlementVerified:true,synthetic:true,providerContact:false});
      current.closed=true;++cursor;current=null;
    },
    finalize() {
      assert.equal(current,null);assert.equal(cursor,plan.length);assert.equal(reserved,controlledArm?1:18);assert.equal(settled,reserved);
      assert.equal(new Set(trace).size,reserved);
      const r={schema:"asen.t16.dry.terminal/v1",journalId,lockedSlotCount:cursor,durableReservations:reserved,typedSyntheticReplies:settled,
        maxConfiguredRealAttempts:MAX_ATTEMPTS,receiptTraceDigest:digest(trace),providerCalls:0,actualProviderReceiptObserved:false};
      persist("campaign.terminal",r);return r;
    }
  });
}
