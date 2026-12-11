import assert from "node:assert/strict";
import {spawn,execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {createServer} from "node:http";
import {mkdir,mkdtemp,readFile,readdir,realpath,rm,stat,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {createInterface} from "node:readline";
import {promisify} from "node:util";
import {createPiVerifierEnvironment} from "./gsp06-pi-free-environment.mjs";
import {settleVerifierChild} from "./pi-verifier-exit.mjs";

// Ejecutar con un tarball ya construido y un Pi 1.8.0 ya disponible.
// Este registro de ensayo nunca publica nada; sólo sirve el paquete por loopback.
const [artifact,piPackage,...extra]=process.argv.slice(2);
assert.ok(artifact&&piPackage&&!extra.length,"Uso: node scripts/nocturno-npm-install-smoke.mjs <asen-0.1.0.tgz> <carpeta-paquete-pi>");
const piRoot=await realpath(resolve(piPackage));
const pi=JSON.parse(await readFile(join(piRoot,"package.json"),"utf8"));
assert.equal(pi.name,"@earendil-works/pi-coding-agent");assert.equal(pi.version,"1.8.0");
const cli=join(piRoot,pi.bin.pi),tarballPath=await realpath(resolve(artifact));
const artifactInfo=await stat(tarballPath);
assert.ok(artifactInfo.isFile()&&artifactInfo.size>0&&artifactInfo.size<=32*1024*1024,"Tarball inválido, vacío o superior a 32 MiB");
const tarball=await readFile(tarballPath);assert.equal(tarball.length,artifactInfo.size);
const version=JSON.parse(await readFile(new URL("../package.json",import.meta.url),"utf8")).version;
assert.match(version,/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/u,"Se requiere una versión exacta");
const source=`npm:asen@${version}`,tarPath=`/asen/-/asen-${version}.tgz`;
const integrity="sha512-"+createHash("sha512").update(tarball).digest("base64");
const sha256=createHash("sha256").update(tarball).digest("hex");
const root=await realpath(await mkdtemp(join(tmpdir(),"asen-registro-npm-")));
const home=join(root,"home"),agent=join(home,"pi"),project=join(root,"proyecto"),settingsFile=join(agent,"settings.json");
const npmRoot=join(agent,"npm"),installed=join(npmRoot,"node_modules","asen","package.json");
const settings={quietStartup:true,packages:[]};
const untouchedFile=join(agent,"preferencias-de-prueba.txt"),fixtureText="Datos preexistentes: conservar.\n";
const calls={manifest:0,tarball:0,unexpected:0};let agentStarts=0;
let registry;
const server=createServer((req,res)=>{
 if(req.headers.host!==new URL(registry).host||req.method!=="GET") {
  calls.unexpected++;res.writeHead(405).end("Sólo lectura");return;
 }
 if(req.url==="/asen"){
  calls.manifest++;
  const dist={tarball:registry.slice(0,-1)+tarPath,integrity};
  const versions={[version]:{name:"asen",version,dist}};
  res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify({name:"asen","dist-tags":{latest:version},versions}));return;
 }
 if(req.url===tarPath){
  calls.tarball++;
  res.writeHead(200,{"content-type":"application/octet-stream","content-length":tarball.length}).end(tarball);return;
 }
 calls.unexpected++;res.writeHead(404).end("Fuera del registro de prueba");
});
try{
 await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok);});
 const port=server.address().port;registry=`http://127.0.0.1:${port}/`;
 await mkdir(agent,{recursive:true});await mkdir(project);
 await writeFile(settingsFile,JSON.stringify(settings)+"\n");
 await writeFile(untouchedFile,fixtureText);
 const userConfig=join(root,"npm-usuario"),globalConfig=join(root,"npm-global");
 await writeFile(userConfig,"");await writeFile(globalConfig,"");
 const networkGuard=join(root,"sólo-loopback.cjs");
 const guardLog=join(root,"intentos-red-fuera-del-fixture.log");
 // Pi y el npm hijo heredan esta barrera adicional a --offline. No quedan tokens
 // de la máquina ni opciones npm heredadas; cualquier destino no previsto falla.
 await writeFile(networkGuard,`const {Socket}=require("node:net");
const fs=require("node:fs");
const connect=Socket.prototype.connect;
Socket.prototype.connect=function(...args){
 const first=Array.isArray(args[0])?args[0][0]:args[0];
 const options=first&&typeof first==="object"?first:{port:first,host:args[1]};
 if(options.host!=="127.0.0.1"||Number(options.port)!==${port}){
  fs.appendFileSync(${JSON.stringify(guardLog)},"bloqueado\\n");
  throw Error("El ensayo sólo permite el registro npm loopback");
 }
 return Reflect.apply(connect,this,args);
};\n`);
 const env={...createPiVerifierEnvironment(process.env),HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,
  XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home,TMP:root,TEMP:root,TMPDIR:root,PI_CODING_AGENT_DIR:agent,
  NODE_OPTIONS:`--require ${JSON.stringify(networkGuard)}`,
  npm_config_registry:registry,npm_config_userconfig:userConfig,npm_config_globalconfig:globalConfig,
  npm_config_cache:join(root,"cache-npm"),npm_config_fetch_retries:"0",npm_config_audit:"false",npm_config_fund:"false",
  npm_config_ignore_scripts:"true",npm_config_update_notifier:"false",NO_PROXY:"127.0.0.1"};
 const execute=promisify(execFile);
 const options={cwd:project,env,encoding:"utf8",timeout:45_000,maxBuffer:256*1024};
 const run=async(...args)=>(await execute(process.execPath,[cli,...args],options)).stdout;
 // Control negativo acotado: otro puerto local debe rechazarse sin abrir socket.
 const anotherPort=port===65535?65534:port+1;
 const control=await execute(process.execPath,["-e",
  `try{require("node:net").connect({port:${anotherPort},host:"127.0.0.1"});process.exit(2);}
  catch(error){if(!String(error).includes("sólo permite"))throw error;console.log("bloqueado");}`,
 ],options);
 assert.equal(control.stdout.trim(),"bloqueado");
 assert.equal(await readFile(guardLog,"utf8"),"bloqueado\n");
 await rm(guardLog);

 const getSettings=async()=>JSON.parse(await readFile(settingsFile,"utf8"));
 const assertSettings=async packages=>{
  const {packages:configured,...otherwise}=await getSettings();
  assert.deepEqual(configured??[],packages);
  assert.deepEqual(otherwise,{quietStartup:true});
  assert.equal(await readFile(untouchedFile,"utf8"),fixtureText);
 };
 const exerciseRpc=async present=>{
  const child=spawn(process.execPath,[cli,"--mode","rpc","--no-approve","--no-builtin-tools","--no-skills"],{
   cwd:project,env,stdio:["pipe","pipe","pipe"],
  });
  const closed=new Promise(ok=>child.once("close",(code,signal)=>ok({code,signal})));
  const lines=createInterface({input:child.stdout});let verified=false,stderr="",notifications=[];
  child.stderr.setEncoding("utf8").on("data",chunk=>{stderr=(stderr+chunk).slice(-4096);});
  let timer;
  try{
   await new Promise((ok,fail)=>{
    timer=setTimeout(()=>fail(Error(`Agotado el plazo del RPC (instalado=${present}): ${stderr}`)),20_000);
    child.once("error",fail);
    child.once("close",(code,signal)=>fail(Error(`RPC cerró antes de verificar (instalado=${present}, código=${code}, señal=${signal}): ${stderr}`)));
    lines.on("line",line=>{
     try{
      const data=JSON.parse(line);
      if(data.type==="agent_start"){agentStarts++;throw Error("No se permite arrancar un modelo");}
      if(data.type==="extension_ui_request"&&data.method==="notify")notifications.push(data.message);
      if(data.type!=="response")return;
      if(data.id==="commands"){
       assert.equal(data.success,true);
       assert.equal(data.data.commands.some(command=>command.name==="asen-help"),present);
       if(present){notifications=[];child.stdin.write('{"id":"help","type":"prompt","message":"/asen-help"}\n');}
       else ok();
      }else if(data.id==="help"){
       assert.equal(data.success,true);
       assert.ok(notifications.some(message=>typeof message==="string"&&message.includes("/asen-help")),JSON.stringify(notifications));
       ok();
      }
     }catch(error){fail(error);}
    });
    child.stdin.write('{"id":"commands","type":"get_commands"}\n');
   });
   verified=true;
  }finally{
   clearTimeout(timer);try{await settleVerifierChild(child,closed,{successful:verified});}finally{lines.close();}
  }
 };

 assert.doesNotMatch(await run("list"),/npm:asen@/u);
 await assertSettings([]);
 await run("install",source);
 assert.equal(JSON.parse(await readFile(installed,"utf8")).version,version);
 assert.ok((await run("list")).split(/\s+/u).includes(source),"Pi debe listar la versión empaquetada exacta");
 await assertSettings([source]);
 await exerciseRpc(true);
 await run("remove",source);
 assert.doesNotMatch(await run("list"),/npm:asen@/u);
 await assert.rejects(readFile(installed),{code:"ENOENT"});
 await assertSettings([]);
 await exerciseRpc(false);
 assert.deepEqual(await readdir(project),[],"El recorrido no debe cambiar el proyecto");
 assert.equal(createHash("sha256").update(await readFile(tarballPath)).digest("hex"),sha256);
 assert.equal(agentStarts,0,"El observador RPC no debe registrar arranques de agentes");
 assert.ok(calls.manifest>0&&calls.tarball>0,JSON.stringify(calls));
 assert.equal(calls.unexpected,0,JSON.stringify(calls));
 await assert.rejects(readFile(guardLog),{code:"ENOENT"});
 console.log(JSON.stringify({pi:pi.version,platform:process.platform,artifactSha256:sha256,install:source,
  packageDiscovered:true,helpExecutedOverRpc:true,listBeforeAfter:true,remove:true,commandAbsentAfterRemove:true,
  settingsPreserved:true,projectUnchanged:true,fixtureRequests:calls,externalConnections:0,agentStartsObserved:agentStarts,networkGuardControlPassed:true}));
}finally{
 if(server.listening)await new Promise((ok,fail)=>{server.close(error=>error?fail(error):ok());server.closeAllConnections();});
 await rm(root,{recursive:true,force:true,maxRetries:3,retryDelay:120});
}
