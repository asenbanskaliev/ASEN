// In-run keyless public DNS preflight. HTTPS is directed only to the two DoH resolvers.
import assert from "node:assert/strict";
import {get} from "node:https";
import {randomBytes} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {sha} from "./t16-investigation-pipe-contract.mjs";
import {HOST,publicIpv4} from "./t16-investigation-egress-policy.mjs";
import {planOneDnsRenewal,bindFreshObservation,BEFORE_NATIVE_FLOOR_MS} from "./t16-investigation-doh-window.mjs";

const RESOLVERS=[["google","dns.google","/resolve"],["cloudflare","cloudflare-dns.com","/dns-query"]];
const MAX=32768, MAX_RECORDS=64, TIMEOUT=8000;
const PACK=x=>Buffer.from(JSON.stringify(x)+"\n");
const localClock=()=>{
 const uptime=readFileSync("/proc/uptime","ascii").split(" ",1)[0];
 assert.match(uptime,/^[0-9]+\.[0-9]{2}$/u);
 return {wall:Date.now(),mono:Math.round(Number(uptime)*1000)};
};
const name=x=>{
 assert.ok(typeof x==="string"&&x.length<=254);
 const n=x.toLowerCase().replace(/\.$/u,"");
 assert.ok(n.length>0&&n.length<=253&&n.split(".").every(p=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(p)));
 return n;
};
const ttl=x=>{assert.ok(Number.isSafeInteger(x)&&x>=0&&x<=2147483647);return x;};
async function readDns([resolver,hostname,path]){
 const {wall:startedAtMs,mono:startedAtMonoMs}=localClock();
 return new Promise((ok,no)=>{
  let completed=false,request;
  const finish=(err,result)=>{if(completed)return;completed=true;clearTimeout(timer);err?no(err):ok(result);};
  const timer=setTimeout(()=>{request?.destroy();finish(Error("PUBLIC_DNS_TIMEOUT"));},TIMEOUT);
  try{
   request=get({protocol:"https:",hostname,port:443,servername:hostname,path:path+"?name="+HOST+"&type=A&do=false",
    agent:false,rejectUnauthorized:true,minVersion:"TLSv1.2",
    headers:{accept:"application/dns-json","user-agent":"ASEN-INVESTIGATION-PUBLIC-DNS"}},
    res=>{
      // Never follow Location or follow a canonical name by opening a connection to it.
      if(res.statusCode!==200||!res.socket.authorized||
         typeof res.headers["content-type"]!=="string"||
         !/^application\/(?:dns-json|json)(?:\s*;|$)/iu.test(res.headers["content-type"])||
         (res.headers["content-encoding"]&&res.headers["content-encoding"]!=="identity")){
       res.destroy();finish(Error("PUBLIC_DNS_ENVELOPE"));return;
      }
      let length=0;const chunks=[];
      res.on("data",b=>{if((length+=b.length)>MAX){res.destroy();finish(Error("PUBLIC_DNS_OVERSIZE"));}else chunks.push(b);});
      res.on("error",finish);res.on("aborted",()=>finish(Error("PUBLIC_DNS_ABORTED")));
      res.on("end",()=>{
       if(!res.complete||length===0){finish(Error("PUBLIC_DNS_TRUNCATED"));return;}
       const {wall:receivedAtMs,mono:receivedAtMonoMs}=localClock();
       finish(null,{resolver,hostname,startedAtMs,startedAtMonoMs,receivedAtMs,receivedAtMonoMs,bytes:Buffer.concat(chunks,length)});
      });
   });
   request.once("error",finish);
  }catch(error){finish(error);}
 });
}
function normalize({resolver,hostname,startedAtMs,startedAtMonoMs,receivedAtMs,receivedAtMonoMs,bytes}){
 const response=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 assert.equal(response.Status,0);assert.equal(response.TC,false);
 assert.ok(Array.isArray(response.Question)&&response.Question.length===1);
 assert.equal(name(response.Question[0].name),HOST);assert.equal(response.Question[0].type,1);
 assert.ok(Array.isArray(response.Answer)&&response.Answer.length>0&&response.Answer.length<=MAX_RECORDS);
 const records=response.Answer.map((a,i)=>{assert.ok(a.type===1||a.type===5);
  return {i,name:name(a.name),type:a.type,ttl:ttl(a.TTL),data:a.type===5?name(a.data):publicIpv4(a.data)};
 });
 let node=HOST,minimum=Infinity,leaf=[];
 const visited=new Set(),used=new Set(),chain=[];
 for(let n=0;n<16;n++){
  assert.ok(!visited.has(node));visited.add(node);
  const hits=records.filter(r=>r.name===node),cname=hits.filter(r=>r.type===5),a=hits.filter(r=>r.type===1);
  assert.ok(cname.length<=1);
  assert.ok(!(cname.length&&a.length));
  for(const record of hits)used.add(record.i);
  if(!cname.length){leaf=a;break;}
  const one=cname[0];
  chain.push({name:one.name,target:one.data,ttl:one.ttl});
  minimum=Math.min(minimum,one.ttl);node=one.data;
 }
 assert.ok(leaf.length>0&&used.size===records.length);
 const ips=new Map();
 for(const r of leaf)ips.set(r.data,Math.min(ips.get(r.data)??Infinity,r.ttl));
 const addresses=[...ips].sort((a,b)=>a[0].localeCompare(b[0],"en")).map(([ip,answerTtl])=>{
  const effectiveTtl=Math.min(minimum,answerTtl);
  return {ip,answerTtl,effectiveTtl,expiry:Math.floor(startedAtMs/1000)+effectiveTtl};
 });
 return {resolver,hostname,startedAtMs,startedAtMonoMs,receivedAtMs,receivedAtMonoMs,rawBytesSha256:sha(bytes),question:HOST,questionType:1,
  canonicalName:node,chain,addresses};
}
async function main(){
 assert.ok(!Object.keys(process.env).some(k=>/(?:API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PROXY)/iu.test(k)));
 const [mode,first,second,output]=process.argv.slice(2);
 const e=process.env;
 assert.equal(e.GITHUB_REPOSITORY,"asenbanskaliev/ASEN");
 assert.equal(e.GITHUB_EVENT_NAME,"push");assert.equal(e.GITHUB_JOB,"investigation-broker");
 assert.equal(e.GITHUB_REF,"refs/heads/test/asen-t16-investigation-repeat4-20261203");
 assert.equal(e.GITHUB_ACTOR,e.T16_PINNED_ACTOR);assert.equal(e.GITHUB_TRIGGERING_ACTOR,e.T16_PINNED_ACTOR);
 assert.equal(e.GITHUB_ACTOR_ID,e.T16_PINNED_ACTOR_ID);
 assert.equal(e.GITHUB_RUN_ATTEMPT,"1");
 assert.match(e.GITHUB_RUN_ID,/^[1-9][0-9]{0,19}$/u);
 assert.match(e.GITHUB_SHA,/^[a-f0-9]{40}$/u);assert.equal(e.GITHUB_SHA,e.GITHUB_WORKFLOW_SHA);
 const context={runId:e.GITHUB_RUN_ID,workflowSha:e.GITHUB_SHA,runAttempt:1,actorId:e.GITHUB_ACTOR_ID};
 if(mode==="observe"){
  assert.equal(second,undefined);assert.equal(output,undefined);
  let queries=0;
  const plan=await planOneDnsRenewal({
   observe:async()=>{
    assert.ok(++queries<=2);
    console.log(JSON.stringify({runId:context.runId,dohObservationRound:queries,providerContact:false}));
    return (await Promise.all(RESOLVERS.map(readDns))).map(normalize);
   },
   clock:localClock,
   wait:async ms=>{
    console.log(JSON.stringify({runId:context.runId,dohRenewalWaitMs:ms,providerContact:false}));
    await new Promise(resolve=>setTimeout(resolve,ms));
   }
  });
  assert.equal(queries,plan.selectedRound);
  const bytes=PACK({schema:"asen.t16.investigation.pre-native-doh/v1",...context,nonce:randomBytes(16).toString("hex"),plan});
  assert.ok(bytes.length<49152);writeFileSync(first,bytes,{mode:0o600,flag:"wx"});
  return;
 }
 assert.equal(mode,"bind");
 const bytes=readFileSync(first);assert.ok(bytes.length>0&&bytes.length<49152);
 const staged=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 assert.ok(bytes.equals(PACK(staged)));
 assert.equal(staged.schema,"asen.t16.investigation.pre-native-doh/v1");
 for(const [key,value] of Object.entries(context))assert.equal(staged[key],value);
 assert.match(staged.nonce,/^[a-f0-9]{32}$/u);
 const seed=readFileSync(second);assert.ok(seed.length>0&&seed.length<2048);
 const r=JSON.parse(seed);assert.ok(seed.equals(PACK(r)));
 assert.equal(r.runId,e.GITHUB_RUN_ID);assert.equal(r.workflowSha,e.GITHUB_SHA);
 assert.equal(r.runAttempt,1);assert.equal(r.campaign,"investigation-live");assert.equal(r.slot,"asen-1");
 assert.equal(r.reserve.fixtureOnly,false);assert.equal(r.reserve.ordinal,1);assert.equal(r.reserve.arm,"asen");
 assert.match(r.reserve.requestSha256,/^[a-f0-9]{64}$/u);
 const {resolverReports,selected,commonCount,remainingAtBindMs,firstRemainingMs}=bindFreshObservation(staged.plan,localClock());
 const observedAt=Math.floor(Math.min(...resolverReports.map(x=>x.receivedAtMs))/1000);
 const preflight={rounds:staged.plan.selectedRound,firstRemainingMs,beforeNativeFloorMs:BEFORE_NATIVE_FLOOR_MS,
  observationStageSha256:sha(bytes),refresh:staged.plan.refresh,
  initialResolverProofs:staged.plan.selectedRound===2?staged.plan.samples[0]:null};
 const report={schema:"asen.t16.investigation.doh-observation/v1",...context,nonce:staged.nonce,
  firstReadySha256:sha(seed),firstPublicBodySha256:r.reserve.requestSha256,observedAt,
  resolvers:resolverReports,commonCount,selected,preflight,remainingAtReport:Math.floor(remainingAtBindMs/1000),
  remainingAtBindMs,providerContact:false};
 const packed=PACK(report);
 assert.ok(packed.length<=16384);
 writeFileSync(output,packed,{mode:0o600,flag:"wx"});
 console.log(JSON.stringify({runId:report.runId,workflowSha:report.workflowSha,nonce:report.nonce,
  observationSha256:sha(packed),observedAt,dnsExpiresAt:selected.dnsExpiresAt,dohRounds:preflight.rounds,
  commonCount,remainingAtBindMs,providerContact:false}));
}
const SAFE=new Set(["DNS_NO_COMMON_ADDRESS","DNS_RENEWAL_WAIT_TOO_LONG","DNS_RENEWAL_NOT_EXPIRED",
 "DNS_RENEWAL_STILL_SHORT","DNS_TOO_SHORT_AFTER_NATIVE_READY"]);
main().catch(e=>{console.error(SAFE.has(e?.message)?e.message:"T16_INVESTIGATION_PUBLIC_DNS_REFUSED");process.exitCode=1;});
