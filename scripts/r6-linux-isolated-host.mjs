// Ensayo de separación Linux; el ejecutable sólo admite transporte simulado.
// El futuro flujo autorizado deberá obtener la condición económica y las
// puertas del SHA en GitHub antes de entregar una credencial a este anfitrión.
import {readFileSync,realpathSync,lstatSync} from "node:fs";
import {dirname,join} from "node:path";
import {spawn,spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {createR6HostCell} from "./r6-provider-authorization.mjs";
import {admitCell} from "./r6-pi-modes.mjs";
import {MODES,simulatedResponse} from "./r6-provider-relay.mjs";
const [operation,sandbox,sha,artifactSha256]=process.argv.slice(2);
if(operation!=="--simulated"||process.platform!=="linux"||process.getuid?.()!==0||
   Object.keys(process.env).some(k=>/^NVIDIA_API_KEY$/iu.test(k))||
   !/^\/tmp\/asen-r6-isolated\.[a-zA-Z0-9]+$/u.test(sandbox??"")||realpathSync(sandbox)!==sandbox||
   !/^[a-f0-9]{40}$/u.test(sha??"")||!/^[a-f0-9]{64}$/u.test(artifactSha256??""))throw Error("Ensayo aislado fuera de contrato");
const repo=join(sandbox,"repo"),host=join(sandbox,"host"),base=join(sandbox,"work");
const drop=["--reuid=65534","--regid=65534","--clear-groups","--no-new-privs","--bounding-set=-all","--inh-caps=-all","--ambient-caps=-all"];
const env={PATH:dirname(process.execPath)+":/usr/bin:/bin",HOME:join(sandbox,"home"),TMPDIR:join(sandbox,"tmp"),
 ASEN_EXPECTED_SHA:sha,CI:"true",LANG:"C.UTF-8"};
const protectedDirectory=path=>{
 const stat=lstatSync(path);
 return stat.isDirectory()&&!stat.isSymbolicLink()&&stat.uid===0&&(stat.mode&0o022)===0&&realpathSync(path)===path;
};
const trustedTarball=join(host,"asen-candidate.tgz");
function verifyPackage(){
 const stat=lstatSync(trustedTarball);
 return [sandbox,repo,host].every(protectedDirectory)&&stat.isFile()&&!stat.isSymbolicLink()&&stat.uid===0&&
  (stat.mode&0o022)===0&&stat.size<=128*1024*1024&&
  createHash("sha256").update(readFileSync(trustedTarball)).digest("hex")===artifactSha256;
}
const diskProgram=readFileSync(new URL("./r6-linux-isolated-disk.mjs",import.meta.url));
function verifyFixture(mode){
 const result=spawnSync("/usr/bin/setpriv",[...drop,process.execPath,"--input-type=module","-",base,mode],
  {cwd:repo,env,input:diskProgram,stdio:["pipe","pipe","ignore"],encoding:"utf8",maxBuffer:1024,timeout:10_000});
 return result.status===0&&!result.error&&result.stdout?.trim()==="pass";
}
const rows=[];
for(const mode of MODES){
 if(!verifyPackage())throw Error("Paquete no protegido o fuera del hash");
 const broker=createR6HostCell({transport:simulatedResponse});
 const child=spawn("/usr/bin/setpriv",[...drop,process.execPath,join(repo,"scripts","r6-linux-isolated-child.mjs"),mode,host,base,artifactSha256],
  {cwd:repo,env,detached:true,stdio:["ignore","ignore","ignore","ipc"]});
 let observed=null,invalid=false,busy=false,inFlight;
 const kill=()=>{try{process.kill(-child.pid,"SIGKILL");}catch{}};
 const fail=()=>{invalid=true;broker.invalidate();kill();};
 child.on("message",async m=>{
  if(!m||typeof m!=="object"||busy||observed!==null)return fail();
  if(m.kind==="result"&&m.record&&typeof m.record==="object"){observed=m.record;return;}
  if(m.kind!=="request")return fail();
  busy=true;
  try{
   inFlight=broker.request(m.body);
   const response=await inFlight;
   if(!child.connected||!response)return fail();
   child.send({kind:"reply",response},error=>{if(error)fail();});
  }catch{fail();}finally{busy=false;}
 });
 const timer=setTimeout(fail,130_000);
 const code=await new Promise(resolve=>{child.once("error",()=>resolve(1));child.once("close",c=>resolve(c??1));});
 clearTimeout(timer);
 if(busy){fail();await inFlight;}
 kill();
 const packageUnchanged=verifyPackage(),diskVerified=verifyFixture(mode);
 const receipt=broker.receipt();
 const verified=code===0&&!invalid&&packageUnchanged&&diskVerified&&observed?.mode===mode&&observed?.candidateSha===sha&&
  observed?.artifactSha256===artifactSha256&&observed?.platform==="linux"&&observed?.simulated===null&&
  observed?.realProviderRequests===null&&admitCell(observed)&&receipt.phase==="complete"&&receipt.attempts===1&&receipt.http===200&&
  receipt.model===observed.relay.upstreamModel&&receipt.totalTokens===observed.relay.totalTokens&&receipt.responseSha256===observed.relay.responseSha256;
 const result={mode,candidateSha:sha,isolatedChild:true,packageUnchanged,diskVerified,hostReceipt:receipt,result:verified?"PASS":"FAIL",
  syntheticOnly:true,realProviderRequests:0,providerAccepted:false,globalFull:false};
 rows.push(result);console.log(JSON.stringify(result));
 if(!verified)break;
}
process.exitCode=rows.length===4&&rows.every(r=>r.result==="PASS")?0:1;
