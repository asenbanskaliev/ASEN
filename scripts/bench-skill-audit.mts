import assert from "node:assert/strict";
import {realpath} from "node:fs/promises";
import {performance} from "node:perf_hooks";
import {auditProjectSkillDocuments,createIncrementalSkillAudit} from "../src/skills/incremental-audit.js";

const project=await realpath(process.argv[2]??".");
const cold=createIncrementalSkillAudit(),warm=createIncrementalSkillAudit();
const evidence=await auditProjectSkillDocuments(project,cold,true);
assert.equal(evidence.state,"observed");
if(evidence.state!=="observed")throw Error("La comparación requiere una lectura completa.");
await auditProjectSkillDocuments(project,warm);
const a:number[]=[],b:number[]=[],cpuA:number[]=[],cpuB:number[]=[];
const measure=async(cache:typeof cold,full:boolean)=>{
 const clock=performance.now(),used=process.cpuUsage();
 const result=await auditProjectSkillDocuments(project,cache,full);
 const wall=performance.now()-clock,cpu=process.cpuUsage(used);
 if(result.state!=="observed")throw Error("El área cambió durante el ensayo.");
 assert.equal(result.filesRead,evidence.filesRead);assert.equal(result.issues,evidence.issues);
 assert.equal(result.references,evidence.references);assert.deepEqual(result.findings,evidence.findings);
 assert.equal(result.reused,full?0:evidence.filesRead);
 return {wall,cpu:(cpu.user+cpu.system)/1000};
};
for(let i=0;i<80;i++){
 let x,y;
 if(i%2===0){x=await measure(cold,true);y=await measure(warm,false);}
 else{y=await measure(warm,false);x=await measure(cold,true);}
 if(i>=10){a.push(x.wall);b.push(y.wall);cpuA.push(x.cpu);cpuB.push(y.cpu);}
}
const p95=(xs:number[])=>+xs.sort((x,y)=>x-y)[Math.ceil(.95*xs.length)-1]!.toFixed(3);
const p50=(xs:number[])=>+xs.sort((x,y)=>x-y)[Math.floor(xs.length/2)]!.toFixed(3);
console.log(JSON.stringify({files:evidence.filesRead,samples:a.length,issues:evidence.issues,
 references:evidence.references,cold:{medianMs:p50(a),p95Ms:p95(a),cpuP95Ms:p95(cpuA)},
 incremental:{medianMs:p50(b),p95Ms:p95(b),cpuP95Ms:p95(cpuB)},modelCalls:0}));
