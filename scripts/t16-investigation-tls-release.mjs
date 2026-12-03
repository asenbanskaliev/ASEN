// Internal TLS release boundary; this module never opens sockets or chooses a destination.
import assert from "node:assert/strict";
import {checkServerIdentity} from "node:tls";
import {isIP} from "node:net";

export function tlsReleaseBudget(expiresWallMs,limitMs){
 assert.ok(Number.isSafeInteger(expiresWallMs)&&Number.isSafeInteger(limitMs)&&limitMs>0);
 const remaining=Math.min(limitMs,expiresWallMs-Date.now());
 assert.ok(remaining>0);
 const expiresMonotonic=process.hrtime.bigint()+BigInt(remaining)*1000000n;
 return Object.freeze({remaining,available:()=>Date.now()<expiresWallMs&&process.hrtime.bigint()<expiresMonotonic});
}
export function armAuthorizedTlsBody(req,body,{host,ipv4,budget,signal,setPrivateHeaders,beforeRelease=()=>{},refused}){
 assert.equal(isIP(ipv4),4);assert.ok(Buffer.isBuffer(body)&&typeof host==="string"&&host.length>0);
 assert.ok(signal instanceof AbortSignal&&typeof setPrivateHeaders==="function"&&typeof beforeRelease==="function"&&typeof refused==="function");
 let released=false;
 const reject=()=>{
  req.destroy();
  refused();
 };
 req.once("socket",socket=>{
  socket.once("secureConnect",()=>{
   try{
    assert.ok(!released&&!signal.aborted&&budget.available());
    assert.equal(socket.authorized,true);
    assert.equal(socket.remoteAddress,ipv4);
    assert.equal(socket.remoteFamily,"IPv4");
    assert.equal(checkServerIdentity(host,socket.getPeerCertificate()),undefined);
    // Private headers don't even enter the ClientRequest until TLS identity is proved.
    setPrivateHeaders(req);
    assert.ok(!signal.aborted&&budget.available());
    beforeRelease(); // production rechecks both clocks of the sealed operational slot
    assert.ok(!signal.aborted&&budget.available());
    released=true;
    req.end(body); // first operation capable of flushing headers or body
   }catch{reject();}
  });
 });
}
