import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createServer as tcpServer} from "node:net";
import {createServer as httpsServer,request} from "node:https";
import {once} from "node:events";
import {armAuthorizedTlsBody,tlsReleaseBudget} from "./t16-investigation-tls-release.mjs";
const host="fixture.test",ip="127.0.0.1",body=Buffer.from('{"fixture":true}');
test("release the body only after authorized exact TLS; signed or monotonic early expiry sends nothing",async()=>{
 const cert=readFileSync(process.env.TEST_TLS_CERT),key=readFileSync(process.env.TEST_TLS_KEY);
 let delay=0,httpsRequests=0,headersReleased=0,tcpAccepted=0;
 const sockets=new Set();
 const receiver=httpsServer({cert,key},(req,res)=>{
  assert.equal(req.socket.servername,host);
  assert.equal(req.headers["x-fixture"],"fixture-not-a-credential");
  const chunks=[];req.on("data",b=>chunks.push(b));req.on("end",()=>{
   assert.ok(Buffer.concat(chunks).equals(body));
   httpsRequests++;res.writeHead(200).end("local");
  });
 });
 receiver.on("tlsClientError",()=>{});
 // TCP is accepted immediately; wait before any TLS server work.
 const listener=tcpServer(sock=>{
  tcpAccepted++;sockets.add(sock);sock.once("close",()=>sockets.delete(sock));
  sock.on("error",()=>{});
  const timer=setTimeout(()=>{if(!sock.destroyed)receiver.emit("connection",sock);},delay);
  sock.once("close",()=>clearTimeout(timer));
 });
 listener.listen(0,ip);
 await once(listener,"listening");
 try{
  const transmit=({wall,limit,pinned=ip})=>new Promise(resolve=>{
   const signal=new AbortController(), budget=tlsReleaseBudget(Date.now()+wall,limit);
   const req=request({hostname:host,servername:host,port:listener.address().port,path:"/fixture",
    method:"POST",family:4,autoSelectFamily:false,agent:false,minVersion:"TLSv1.2",rejectUnauthorized:true,ca:cert,
    lookup:(_h,_o,cb)=>cb(null,ip,4),headers:{"content-length":body.length}},res=>{
      res.resume();res.on("end",()=>finish(res.statusCode===200));
   });
   let done=false;
   const finish=accepted=>{if(done)return;done=true;clearTimeout(timer);resolve(accepted);};
   const timer=setTimeout(()=>{signal.abort();req.destroy();finish(false);},budget.remaining);
   req.once("error",()=>finish(false));
   armAuthorizedTlsBody(req,body,{host,ipv4:pinned,budget,signal:signal.signal,refused:()=>finish(false),
    setPrivateHeaders:checked=>{headersReleased++;checked.setHeader("x-fixture","fixture-not-a-credential");}});
  });
  assert.equal(await transmit({wall:2000,limit:1000}),true);
  assert.equal(await transmit({wall:2000,limit:1000,pinned:"127.0.0.2"}),false);
  delay=250;
  assert.equal(await transmit({wall:75,limit:1200}),false);
  assert.equal(await transmit({wall:2000,limit:75}),false);
  // Allow any delayed fixture TLS continuation to run.
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(tcpAccepted,4);
  assert.equal(headersReleased,1);
  assert.equal(httpsRequests,1);
  console.log(JSON.stringify({acceptedTcp:tcpAccepted,httpBodies:httpsRequests,privateHeaderReleases:headersReleased,
    blockedIpMismatch:true,blockedWallBeforeTls:true,blockedMonotonicBeforeTls:true,providerContact:false}));
 }finally{
  for(const sock of sockets)sock.destroy();
  await new Promise(resolve=>listener.close(resolve));
 }
});
