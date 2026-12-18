// Proceso separado y sin credenciales del proveedor. El anfitrión utiliza IPC.
import {readFileSync} from "node:fs";
import {runR4HostFixture} from "./r4-model-fallback.mjs";
import {R4_NVIDIA_CONTRACT as c} from "./r4-nvidia-request.mjs";

const status=readFileSync("/proc/self/status","utf8");
if(!/^NoNewPrivs:\s+1$/mu.test(status)||!/^CapEff:\s+0+$/mu.test(status)||process.getuid?.()!==65534||process.getgid?.()!==65534||
 process.getgroups?.().some(g=>g!==65534)||Object.keys(process.env).some(k=>k.toUpperCase()==="NVIDIA_API_KEY")||
 typeof process.send!=="function")throw Error("Identidad del proceso R4 incorrecta");
let pending;
process.on("message",m=>{
 if(!pending||m?.kind!=="reply")return;
 const resolve=pending;pending=null;
 resolve(new Response(m.status===200?JSON.stringify(m.payload):null,{
  status:m.status===200?200:502,headers:{"Content-Type":"application/json"}}));
});
const report=await runR4HostFixture(process.argv.slice(2),async(url,options)=>{
 if(pending||url!==c.endpoint||options.method!=="POST"||options.redirect!=="error"||
    options.signal.aborted||typeof options.body!=="string")throw Error("Petición IPC no válida");
 return new Promise((resolve,reject)=>{
  pending=resolve;
  process.send({kind:"request",body:options.body},error=>{
   if(error){pending=null;reject(Error("Canal IPC cerrado"));}
  });
 });
});
await new Promise((resolve,reject)=>process.send({kind:"result",report},error=>error?reject(error):resolve()));
process.disconnect();
