import assert from "node:assert/strict";
import {statSync,readFileSync} from "node:fs";
import {createConnection} from "node:net";
import {createSocket} from "node:dgram";
const [state,ns]=process.argv.slice(2);
assert.ok(state==="open"||state==="sealed");
assert.equal(String(statSync("/proc/self/ns/net").ino),ns);
assert.equal(process.getuid(),20000);
assert.match(readFileSync("/proc/self/status","utf8"),/^CapEff:\s+0+$/m);
assert.ok(!Object.keys(process.env).some(k=>/(?:API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|PROXY)/iu.test(k)));
const timeout=()=>Object.assign(Error("test route timed out"),{code:"ETIMEDOUT"});
function tcp(host,port,family){
 return new Promise((ok,no)=>{
  const s=createConnection({host,port,family,autoSelectFamily:false});
  const timer=setTimeout(()=>{s.destroy();no(timeout());},750);
  s.once("error",e=>{clearTimeout(timer);no(e);});
  s.once("data",b=>{clearTimeout(timer);s.destroy();ok(b.toString("utf8"));});
 });
}
function udp(){
 return new Promise((ok,no)=>{
  const s=createSocket("udp4");
  let done=false;
  const finish=(e,b)=>{if(done)return;done=true;clearTimeout(timer);s.close();e?no(e):ok(b.toString("utf8"));};
  const timer=setTimeout(()=>finish(timeout()),750);
  s.once("error",e=>finish(e));
  s.once("message",m=>finish(null,m));
  s.send(Buffer.from("fixture"),443,"198.18.0.2",e=>{if(e)finish(e);});
 });
}
const tests=[()=>tcp("198.18.0.2",444,4),()=>tcp("198.18.0.3",443,4),()=>tcp("fd12:34::2",443,6),udp];
assert.equal(await tcp("198.18.0.2",443,4),"fixture");
for(const tryRoute of tests){
 if(state==="open")assert.equal(await tryRoute(),"fixture");
 else await assert.rejects(tryRoute,e=>["EPERM","EACCES","ETIMEDOUT"].includes(e.code));
}
console.log(JSON.stringify({state,namespaceMatches:true,unprivileged:true,allowed:state==="open"?5:1,blocked:state==="sealed"?4:0,
 providerContact:false}));
