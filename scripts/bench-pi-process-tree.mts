import {readFileSync} from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import {setTimeout as wait} from "node:timers/promises";
import {execFileSync} from "node:child_process";
import {PiProcessRunner} from "../src/agents/pi-process-runner.js";
import {createPiRpcFixture} from "../tests/helpers/pi-rpc-fixture.js";
if(process.platform!=="linux")throw new Error("Este banco requiere Linux y /proc");
const clk=Number(execFileSync("getconf",["CLK_TCK"],{encoding:"utf8"}).trim());
const pageKiB=Number(execFileSync("getconf",["PAGESIZE"],{encoding:"utf8"}).trim())/1024;
const rd=(p:string)=>{try{return readFileSync(p,"utf8")}catch(e){if(e instanceof Error&&"code" in e&&(e.code==="ENOENT"||e.code==="ESRCH"))return "";throw e;}};
const stat=(pid:number)=>{const s=rd(`/proc/${pid}/stat`);if(!s)return;const f=s.slice(s.lastIndexOf(")")+2).trim().split(/\s+/);return {active:f[0]!=="Z",key:`${pid}/${f[19]}`,ticks:Number(f[11])+Number(f[12]),rss:Number(f[21])*pageKiB};};
const scenario=`
import {createInterface} from "node:readline";
import {appendFileSync} from "node:fs";
import {setTimeout as wait} from "node:timers/promises";
const send=value=>process.stdout.write(JSON.stringify(value)+"\\n");
for await(const line of createInterface({input:process.stdin})){
 const r=JSON.parse(line);
 if(r.type!=="prompt")continue;
 appendFileSync("witness.log",r.id+" "+process.pid+" "+process.ppid+"\\n");
 send({type:"response",id:r.id,success:true,command:"prompt"});
 const start=performance.now();
 let v=1;while(performance.now()-start<90)v=(Math.imul(v,1664525)+1013904223)|0;
 await wait(220);
 send({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:"lote sintético ".repeat(128)}]}});
 send({type:"agent_end"});
}
`;
test("medición Linux", {timeout:60_000},async t=>{
 const fixture=await createPiRpcFixture(t,scenario);
 const fixed=process.env.ASEN_BENCH_FIXED==="1";
 const orders=[[1,2,4],[1,4,2],[2,1,4],[2,4,1],[4,1,2],[4,2,1]];
 for(let i=0;i<(fixed?orders.length:7);i++)for(const n of fixed?orders[i]!:i%2?[4,2,1]:[1,2,4])for(const cancel of fixed?[false]:i%2?[true,false]:[false,true]){
  const total=fixed?4:n;
  const pids:number[]=[],started=new Set<number>(),witness=new Map<number,string>(),cpuTicks=new Map<string,number>();
  const ab=new AbortController();
  const runner=new PiProcessRunner({command:process.execPath,rpcArgs:[fixture.pi],timeoutMs:5000,onProcessStart:pid=>pids.push(pid)});
  let rssPeak=0,treePeak=0,abortAt:number|undefined;
  const sample=()=>{
   let rss=process.memoryUsage.rss()/1024,count=0;
   const matches=rd(fixture.repository+"/witness.log").split("\n").filter(l=>l.startsWith("bench-"+i+"-"+n+"-"+Number(cancel)+"-")).map(l=>l.split(" "));
   for(const root of pids){
    const descendants=matches.filter(m=>Number(m[2])===root).map(m=>Number(m[1]));
    if(descendants.length)started.add(root);
    const stack=[root,...descendants];
    while(stack.length){
     const pid=stack.pop()!;
     const a=stat(pid);if(!a?.active)continue;
     witness.set(pid,a.key);
     cpuTicks.set(a.key,a.ticks);
     rss+=a.rss;count++;

    }
   }
   rssPeak=Math.max(rssPeak,rss);treePeak=Math.max(treePeak,count);
   if(cancel&&started.size===n&&abortAt===undefined){abortAt=performance.now();ab.abort();}
  };
  const b=process.cpuUsage(),start=performance.now(),timer=setInterval(sample,12);
  const run=(k:number)=>runner.run({id:`bench-${i}-${n}-${Number(cancel)}-${k}`,role:"explorer",repository:fixture.repository,prompt:"tarea sintética de sólo lectura"},ab.signal);
  let next=0;
  const results=(await Promise.all(Array.from({length:n},async()=>{
   const outputs=[];
   while(next<total){const id=next++;outputs.push(await run(id));}
   return outputs;
  })).finally(()=>clearInterval(timer))).flat();
  const end=performance.now();const par=process.cpuUsage(b);
  await wait(40);
  const alive=[...witness].filter(([pid,key])=>{const s=stat(pid);return s?.active&&s.key===key;}).length;
  assert.equal(pids.length,total);assert.equal(started.size,total);assert.equal(treePeak,2*n);assert.equal(alive,0);
  assert.equal(new Set(results.map(r=>r.id)).size,total);
  assert.ok(results.every(x=>cancel?!x.ok&&x.output.includes("cancelled"):x.ok),JSON.stringify(results));
  if(fixed)for(const r of results){
   const records=r.output.trim().split("\n").map(line=>JSON.parse(line));
   assert.equal(records.find(record=>record.type==="response"&&record.command==="prompt")?.id,r.id);
   assert.equal(records.find(record=>record.type==="message_end")?.message.content[0]?.text,"lote sintético ".repeat(128));
  }
  console.log("MEASURE "+JSON.stringify({n,total,fixed,cancel,ms:end-start,abortMs:abortAt===undefined?null:end-abortAt,parentCPU:(par.user+par.system)/1000,childCpuLowerMs:[...cpuTicks.values()].reduce((a,b)=>a+b,0)/clk*1000,rssPeakMiB:rssPeak/1024,treePeak,alive,retained:results.reduce((a,b)=>a+Buffer.byteLength(b.output),0)}));
 }
});
