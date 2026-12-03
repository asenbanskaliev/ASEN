// One run/slot timing contract. No provider, network, grant or credential logic.
import assert from "node:assert/strict";
import {constants,fsyncSync,closeSync,openSync,fstatSync,readFileSync,writeFileSync} from "node:fs";
import {dirname} from "node:path";
import {pathToFileURL} from "node:url";

export const INVESTIGATION_TIMING=Object.freeze({
 slotControlMs:12000, indexReadMs:7000, perRemainingSlotMs:14000, switchArmMs:15000,
 interSlotSafetyMs:10000, signingSlackMs:13000, firstNativeReadyMs:12000, sameArmReadyMs:2000
});
const ORDER=["asen-1","asen-2","asen-3","reference-1","reference-2","reference-3"];
const ID=/^[1-9][0-9]{0,19}$/u, HEX40=/^[a-f0-9]{40}$/u;
const NUM=(x)=>Number.isSafeInteger(x)&&x>=0;
const PACK=x=>Buffer.from(JSON.stringify(x)+"\n");
function identity(o){
 assert.ok(typeof o.runId==="string"&&ID.test(o.runId)&&typeof o.workflowSha==="string"&&HEX40.test(o.workflowSha));
 assert.equal(o.runAttempt,1);assert.ok(ORDER.includes(o.slot));
 return {runId:o.runId,workflowSha:o.workflowSha,runAttempt:1,slot:o.slot};
}
export function remainingPairBudgetMs({clockMs=Date.now(),expiresAtMs,ordinalIndex}){
 const t=INVESTIGATION_TIMING;
 assert.ok(NUM(clockMs)&&NUM(expiresAtMs));
 assert.ok(Number.isSafeInteger(ordinalIndex)&&ordinalIndex>=0&&ordinalIndex<ORDER.length);
 const requiredMs=(ORDER.length-ordinalIndex)*t.perRemainingSlotMs+(ordinalIndex<3?t.switchArmMs:0)+t.interSlotSafetyMs;
 const remainingMs=expiresAtMs-clockMs;
 return Object.freeze({allowed:remainingMs>=requiredMs,remainingMs,requiredMs});
}
export const ISSUE_FLOOR_MS=remainingPairBudgetMs({clockMs:0,expiresAtMs:0,ordinalIndex:0}).requiredMs+INVESTIGATION_TIMING.signingSlackMs;
export function nativeReadyAllowanceMs(slot){
 assert.ok(ORDER.includes(slot));
 return slot==="asen-1"?INVESTIGATION_TIMING.firstNativeReadyMs:slot==="reference-1"?INVESTIGATION_TIMING.switchArmMs:INVESTIGATION_TIMING.sameArmReadyMs;
}
export function slotWindow(slotId,{wall,mono}){
 const id=identity(slotId);
 assert.ok(NUM(wall)&&NUM(mono));
 return {schema:"asen.t16.investigation.slot-window/v1",...id,wallOpenedMs:wall,monoOpenedMs:mono,
  wallCloseMs:wall+INVESTIGATION_TIMING.slotControlMs,monoCloseMs:mono+INVESTIGATION_TIMING.slotControlMs};
}
export function remainingSlotWindowMs(record,slotId,{wall,mono}){
 assert.ok(NUM(wall)&&NUM(mono));
 const canonical=slotWindow(slotId,{wall:record.wallOpenedMs,mono:record.monoOpenedMs});
 assert.deepEqual(record,canonical);
 assert.ok(wall>=canonical.wallOpenedMs&&mono>=canonical.monoOpenedMs);
 return Math.max(0,Math.min(canonical.wallCloseMs-wall,canonical.monoCloseMs-mono));
}
function clocks(){
 const clock=readFileSync("/proc/uptime","ascii").split(" ",1)[0];
 assert.match(clock,/^[0-9]+\.[0-9]{2}$/u);
 return {wall:Date.now(),mono:Math.round(Number(clock)*1000)};
}
function readLocal(path){
 const fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK|constants.O_NOFOLLOW);
 try{
  const s=fstatSync(fd);
  assert.ok(s.isFile()&&s.nlink===1&&s.uid===process.getuid()&&(s.mode&0o077)===0&&s.size>0&&s.size<2048);
  const bytes=readFileSync(fd);assert.equal(bytes.length,s.size);
  const record=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  assert.ok(bytes.equals(PACK(record)));
  return record;
 }finally{closeSync(fd);}
}
export function assertCurrentSlotWindow(path,id){
 const remaining=remainingSlotWindowMs(readLocal(path),id,clocks());
 assert.ok(remaining>0);
 return remaining;
}
function openLocal(path,record){
 const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{writeFileSync(fd,PACK(record));fsyncSync(fd);}finally{closeSync(fd);}
 const d=openSync(dirname(path),constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
 try{fsyncSync(d);}finally{closeSync(d);}
}
function main(){
 const [cmd,slot,path]=process.argv.slice(2);
 if(cmd==="issue-floor-ms"){console.log(ISSUE_FLOOR_MS);return;}
 if(cmd==="first-floor-ms"){console.log(ISSUE_FLOOR_MS-INVESTIGATION_TIMING.signingSlackMs);return;}
 if(cmd==="index-limit-ms"){console.log(INVESTIGATION_TIMING.indexReadMs);return;}
 if(cmd==="native-ready-ms"){console.log(nativeReadyAllowanceMs(slot));return;}
 if(cmd==="mono-ms"){console.log(clocks().mono);return;}
 const id={runId:process.env.GITHUB_RUN_ID,workflowSha:process.env.GITHUB_SHA,runAttempt:Number(process.env.GITHUB_RUN_ATTEMPT),slot};
 if(cmd==="open"){openLocal(path,slotWindow(id,clocks()));return;}
 const remaining=assertCurrentSlotWindow(path,id);
 if(cmd==="remaining-read")console.log(Math.min(remaining,INVESTIGATION_TIMING.indexReadMs));
 else assert.equal(cmd,"assert");
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 try{main();}catch{console.error("INVESTIGATION_OPERATIONAL_WINDOW_CLOSED");process.exitCode=1;}
}
