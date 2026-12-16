// Proceso Pi sin credencial. No existe acceso al transporte NVIDIA en esta ruta.
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {createHash} from "node:crypto";
import {verifyLinuxChildIdentity} from "./r6-provider-authorization.mjs";
import {runCell} from "./r6-pi-modes.mjs";
const status=readFileSync("/proc/self/status","utf8");
const capability=status.match(/^CapEff:\s+([0-9a-f]+)$/mu)?.[1];
const witness={platform:process.platform,uid:process.getuid?.(),gid:process.getgid?.(),groups:process.getgroups?.(),
  noNewPrivileges:/^NoNewPrivs:\s+1$/mu.test(status),effectiveCapabilities:capability&&/^0+$/u.test(capability)?"0":null,
  environmentNames:Object.keys(process.env)};
if(!verifyLinuxChildIdentity(witness)||typeof process.send!=="function")throw Error("Identidad del hijo no acreditada");
const [mode,host,base,artifactSha256]=process.argv.slice(2);
if(createHash("sha256").update(readFileSync(join(host,"asen-candidate.tgz"))).digest("hex")!==artifactSha256)throw Error("Paquete no ligado al anfitrión");
let pending;
process.on("message",m=>{
 if(!pending||m?.kind!=="reply")return;
 const {resolve}=pending;pending=null;resolve(m.response);
});
const transport=body=>{
 if(pending)throw Error("Petición IPC simultánea");
 return new Promise((resolve,reject)=>{
  pending={resolve};
  process.send({kind:"request",body},error=>{if(error){pending=null;reject(Error("Canal IPC cerrado"));}});
 });
};
const record=await runCell({mode,host,base,tarballSha:artifactSha256,hostTransport:transport});
await new Promise((resolve,reject)=>process.send({kind:"result",record},error=>error?reject(error):resolve()));
process.disconnect();
