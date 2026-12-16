// Anfitrión de prueba Linux: la credencial vive en este proceso privilegiado.
// Pi arranca como nobody, sin grupos adicionales, sin sudo y sin secreto.
import {spawn,spawnSync} from "node:child_process";
import {realpathSync,readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {dirname,join} from "node:path";
import {createR4RepeatableBroker,createR4RepeatableHttps} from "./r4-repeatable-broker.mjs";
import {summarizeRepeatable} from "./r4-repeatable-live-summary.mjs";
import {R4_NVIDIA_CONTRACT as c} from "./r4-nvidia-request.mjs";

const [mode,sandbox,sha,runId]=process.argv.slice(2);
const live=mode==="--real";
if(process.platform!=="linux"||process.getuid?.()!==0||!["--real","--simulated"].includes(mode)||
 !/^\/tmp\/asen-r4-repeatable\.[A-Za-z0-9]+$/u.test(sandbox??"")||realpathSync(sandbox)!==sandbox||
 !/^[a-f0-9]{40}$/u.test(sha??"")||!/^\d{1,20}$/u.test(runId??"")||
 (live?!process.env.NVIDIA_API_KEY:Object.hasOwn(process.env,"NVIDIA_API_KEY"))){
 console.log(JSON.stringify({status:"FAIL",reason:"host-preflight",realProviderRequests:0,globalFull:false}));
 process.exit(1);
}
const repo=join(sandbox,"repo"),tmp=join(sandbox,"tmp"),home=join(sandbox,"home"),pi=join(sandbox,"pi18","node_modules",".bin","pi");
const drop=["--reuid=65534","--regid=65534","--clear-groups","--no-new-privs","--bounding-set=-all","--inh-caps=-all","--ambient-caps=-all"];
const env={PATH:dirname(process.execPath)+":/usr/bin:/bin",HOME:home,TMPDIR:tmp,PI_EXECUTABLE:pi,
 ASEN_R4_REQUIRE_PI_18:"1",ASEN_EXPECTED_SHA:sha,CI:"true",LANG:"C.UTF-8"};
// La comprobación de la ruta también ocurre sin privilegios: no seguir rutas
// que controla el proceso de prueba desde el anfitrión que posee la clave.
let diskCheck="not-run";
const diskProgram=readFileSync(new URL("./r4-repeatable-disk.mjs",import.meta.url));
const diskHash=createHash("sha256").update(c.content).digest("hex");
function verifyDisk(){
 // Pasar código fijo por stdin evita que el usuario de Pi necesite leer el
 // checkout del anfitrión o pueda sustituir un archivo ejecutable.
 const result=spawnSync("/usr/bin/setpriv",[...drop,process.execPath,"--input-type=module","-",
  tmp,c.path,diskHash,String(Buffer.byteLength(c.content))],
  {env,cwd:repo,input:diskProgram,stdio:["pipe","pipe","ignore"],encoding:"utf8",maxBuffer:2048,timeout:5000});
 const code=result.stdout?.trim();
 const known=["pass","identity","contract","tmp","root-count","root","worktree-parent","tree-count","tree","file","bytes","io"];
 diskCheck=known.includes(code)?code:"helper-unavailable";
 return result.status===0&&!result.error&&diskCheck==="pass";
}
const fake=async request=>{
 const proposal=request.body.tool_choice!=="none";
 const message=proposal?{role:"assistant",tool_calls:[{id:"r4_simulated_repeatable",type:"function",
  function:{name:"write",arguments:JSON.stringify({path:c.path,content:c.content})}}]}:
  {role:"assistant",content:c.finalText};
 return {status:200,contentType:"application/json",body:Buffer.from(JSON.stringify({
  model:c.model,choices:[{index:0,finish_reason:proposal?"tool_calls":"stop",message}]}))};
};
const broker=createR4RepeatableBroker({send:live?createR4RepeatableHttps(process.env.NVIDIA_API_KEY):fake,verifyWrite:verifyDisk});
const child=spawn("/usr/bin/setpriv",[...drop,
 process.execPath,"--import","tsx",join(repo,"scripts","r4-repeatable-child.mjs"),"--repo",repo,"--cleanup"],
 {cwd:repo,env,
  detached:true,stdio:["ignore","ignore","ignore","ipc"]});
let report=null,invalid=false,receiving=false,inFlight;
const kill=()=>{try{process.kill(-child.pid,"SIGKILL");}catch{}};
child.on("message",async m=>{
 if(!m||typeof m!=="object"||receiving||report!==null){invalid=true;kill();return;}
 if(m.kind==="result"&&Object.hasOwn(m,"report")){report=m.report;return;}
 if(m.kind!=="request"||typeof m.body!=="string"){invalid=true;kill();return;}
 receiving=true;
 try{
  inFlight=broker.request(m.body);
  const result=await inFlight;
  if(!child.connected){invalid=true;return;}
  child.send({kind:"reply",...result},error=>{if(error){invalid=true;kill();}});
 }catch{invalid=true;kill();}
 finally{receiving=false;}
});
const timer=setTimeout(()=>{invalid=true;kill();},360_000);
const code=await new Promise(resolve=>{
 child.once("error",()=>resolve(1));
 child.once("close",c=>resolve(c??1));
});
clearTimeout(timer);
if(receiving){invalid=true;kill();await inFlight;}
if(invalid||code!==0)kill();
const summary=summarizeRepeatable(report,broker.summary(),sha,invalid?1:code,live,runId);
console.log(JSON.stringify({...summary,diskCheck}));
process.exitCode=summary.status==="PASS"?0:1;
