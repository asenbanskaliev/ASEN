import {remainingNs} from "./t17-live-deadline.mjs";
import {WIRE_CAPS} from "./t17-input-bound-preflight.mjs";
import {parseStrictJson} from "./t17-strict-json.mjs";
import {lstatSync,readFileSync,writeFileSync} from "node:fs";
import {verifyRealT17Authorization,projectRealFixtureBinding} from "./t17-real-delegated-grant.mjs";
const stop=v=>{if(!v)throw Error("T17_HOST_STATE_BLOCKED");};
try{
 const [mode,sealFile,out,run,workflow,buid,bgid,wuid,ruid,ns,firewall,clockPath]=process.argv.slice(2);
 stop(process.getuid()===0);
 const st=lstatSync(sealFile);
 stop(st.uid===0&&st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o022)===0&&st.size>0&&st.size<=16384);
 const seal=parseStrictJson(readFileSync(sealFile,"utf8")),a=verifyRealT17Authorization(seal);
 stop(a.runId===run&&a.workflowSha===workflow&&/^[a-f0-9]{40}$/u.test(seal.coordinationCommit));
 if(mode==="ip")process.stdout.write(a.ipv4);
 else if(mode==="ready"){
  const clock=parseStrictJson(readFileSync(buid,"utf8"));
  stop(clock.wallExpiryMs===Math.min(a.expiresAt,a.dnsExpiresAt)&&remainingNs(clock)>=25_000_000_000n);
 }
 else if(mode==="attest"){
  stop(/^[a-f0-9]{64}$/u.test(firewall)&&/^net:\[\d+\]$/u.test(ns));
  const [brokerUid,brokerGid,workerUid,runnerUid]=[buid,bgid,wuid,ruid].map(Number);
  stop([brokerUid,brokerGid,workerUid,runnerUid].every(x=>Number.isSafeInteger(x)&&x>0)&&new Set([brokerUid,workerUid,runnerUid]).size===3);
  const clock=parseStrictJson(readFileSync(clockPath,"utf8"));
  stop(clock.wallExpiryMs===Math.min(a.expiresAt,a.dnsExpiresAt));
  const x={clock,runId:run,workflowSha:workflow,ipv4:a.ipv4,brokerUid,brokerGid,workerUid,runnerUid,brokerNetNs:ns,routeFingerprint:firewall};
  writeFileSync(out,JSON.stringify(x)+"\n",{flag:"wx",mode:0o444});
 }else if(mode==="transport"){
  const expected=WIRE_CAPS;
  const clock=parseStrictJson(readFileSync(buid,"utf8"));
  stop(clock.wallExpiryMs===Math.min(a.expiresAt,a.dnsExpiresAt));
  writeFileSync(out,JSON.stringify({binding:projectRealFixtureBinding(a),clock,ipv4:a.ipv4,expected})+"\n",{flag:"wx",mode:0o444});
 }else if(mode==="project"){
  const clock=parseStrictJson(readFileSync(buid,"utf8"));
  stop(clock.wallExpiryMs===Math.min(a.expiresAt,a.dnsExpiresAt));
  writeFileSync(out,JSON.stringify({binding:projectRealFixtureBinding(a),clock})+"\n",{flag:"wx",mode:0o444});
 }
 else throw Error();
}catch{console.error("T17_HOST_STATE_BLOCKED");process.exitCode=1;}

