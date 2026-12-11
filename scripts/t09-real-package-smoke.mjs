import assert from "node:assert/strict";
import {execFileSync,execFile,spawn} from "node:child_process";
import {access,readFile,mkdir,writeFile,rm,cp,stat} from "node:fs/promises";
import path from "node:path";
import {tmpdir} from "node:os";
import {mkdtemp,realpath} from "node:fs/promises";
import https from "node:https";
import {fileURLToPath,pathToFileURL} from "node:url";

const repositoryRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const tlsFixture=path.join(repositoryRoot,"tests","fixtures");

const packageRoot=process.argv[2];
if(!packageRoot||!path.isAbsolute(packageRoot))throw new Error("Usage: node scripts/t09-real-package-smoke.mjs <absolute-installed-package-root>");
const realPackageRoot=await realpath(packageRoot);
const packageJson=JSON.parse(await readFile(path.join(realPackageRoot,"package.json"),"utf8"));
assert.equal(packageJson.name,"asen");
assert.match(packageJson.version,/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u);
const cli=path.join(realPackageRoot,"dist","cli.js");
await access(cli);

const root=await realpath(await mkdtemp(path.join(tmpdir(),"asen-t09-real-package-")));
const home=path.join(root,"home"),dataHome=path.join(home,".asen","agent"),restoreHome=path.join(root,"restored-home"),restoreConfig=path.join(root,"restored-config.json");
await mkdir(home,{recursive:true});
const env={};
for(const key of ["PATH","Path","PATHEXT","SystemRoot","WINDIR","COMSPEC","LANG","LC_ALL"]){
 if(process.env[key]!==undefined)env[key]=process.env[key];
}
Object.assign(env,{HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,TEMP:root,TMP:root,TMPDIR:root,NODE_EXTRA_CA_CERTS:path.join(tlsFixture,"t09-loopback-test-ca.pem")});

function run(args){
 const result=execFileSync(process.execPath,[cli,...args],{cwd:root,env,encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:60_000,maxBuffer:2*1024*1024});
 return result;
}
function runAsync(args,timeout=60_000){
 return new Promise((resolve,reject)=>execFile(process.execPath,[cli,...args],{cwd:root,env,encoding:"utf8",timeout,maxBuffer:2*1024*1024},(error,stdout,stderr)=>{
  if(error){error.message+=`\nstdout=${String(stdout)}\nstderr=${String(stderr)}`;reject(error);return;}
  resolve(stdout);
 }));
}
function runEntry(entry,args){
 return execFileSync(process.execPath,[entry,...args],{cwd:root,env,encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:60_000,maxBuffer:2*1024*1024});
}
function report(args){
 const stdout=run(args);
 try{return JSON.parse(stdout);}catch(error){throw new Error(`Expected JSON from ${args.slice(0,2).join(" ")}`,{cause:error});}
}
async function reportAsync(args,timeout){
 const stdout=await runAsync(args,timeout);
 try{return JSON.parse(stdout);}catch(error){throw new Error(`Expected JSON from ${args.slice(0,2).join(" ")}`,{cause:error});}
}
async function serveSignedPackage(packageRoot,manifestPath,signaturePath){
 const manifestText=await readFile(manifestPath,"utf8"),manifest=JSON.parse(manifestText);
 const files={"asen-manifest.json":manifestText,"asen-manifest.sig.json":await readFile(signaturePath,"utf8")};
 for(const file of manifest.files)files[file.sourcePath]=await readFile(path.join(packageRoot,file.sourcePath));
 const requests=[];
 const server=https.createServer({key:await readFile(path.join(tlsFixture,"t09-loopback-test-key.pem")),cert:await readFile(path.join(tlsFixture,"t09-loopback-test-ca.pem"))},(request,response)=>{
  const name=(request.url??"").slice(1);
  requests.push({method:request.method??"",path:name});
  const body=files[name];if(body===undefined){response.writeHead(404);response.end();return;}
  response.writeHead(200,{"content-length":Buffer.byteLength(body)});response.end(body);
 });
 const serverErrors=[];server.on("tlsClientError",error=>serverErrors.push(error.message));server.on("clientError",error=>serverErrors.push(error.message));
 await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
 return {url:`https://127.0.0.1:${server.address().port}/`,requests,serverErrors,close:()=>new Promise(resolve=>{server.closeAllConnections();server.close(()=>resolve());})};
}
const timingStart=process.hrtime.bigint();
let phaseStart=timingStart,currentPhase="signed-install";
const phaseTimings=[];
function recordPhase(name,next){
 const now=process.hrtime.bigint();
 const elapsedMs=Math.round(Number(now-phaseStart)/1e6);
 phaseTimings.push({phase:name,elapsedMs});
 console.log("T09_PHASE_TIMING "+JSON.stringify({phase:name,elapsedMs}));
 phaseStart=now;
 currentPhase=next;
}
let success=false;
try{
 const privateKey=path.join(root,"test-signing-private.pem"),trustAnchor=path.join(root,"test-trust-anchor.pem");
 report(["managed","release","keygen","--private-key",privateKey,"--public-key",trustAnchor]);
 const manifest=path.join(root,"manifest.json"),signature=path.join(root,"signature.json");
 report(["managed","release","manifest","--package-root",realPackageRoot,"--output",manifest]);
 report(["managed","release","sign","--manifest",manifest,"--private-key",privateKey,"--output",signature]);

 const installed=report(["managed","install","--manifest",manifest,"--signature",signature,"--package-root",realPackageRoot,"--trust-anchor",trustAnchor,"--yes"]);
 assert.equal(installed.status,"installed");
 assert.equal(installed.activeVersion,packageJson.version);
 assert.equal(installed.prerequisites.ok,true);

 const doctor=report(["doctor"]);
 assert.equal(doctor.collection.status,"complete");
 assert.equal(doctor.managed.inspection.status,"owned");
 assert.equal(doctor.managed.inspection.activeVersion,packageJson.version);
 assert.equal(doctor.runtimeReady,false,"doctor remains metadata-only");

 const installedCli=path.join(home,".asen","install","versions",packageJson.version,"dist","cli.js");
 assert.equal(runEntry(installedCli,["--version"]).trim(),packageJson.version);
 await mkdir(dataHome,{recursive:true});
 const personalData=path.join(dataHome,"t09-smoke-data.json");
 await writeFile(personalData,JSON.stringify({id:"t09-real-package",value:"preserve across HTTPS upgrade and rollback"})+"\n");
 const config=path.join(home,".asen","config.json"),sqlitePath=path.join(dataHome,"memory.db");
 const {DatabaseSync}=await import("node:sqlite");
 const initialSqlite=new DatabaseSync(sqlitePath);
 try{
  initialSqlite.exec("CREATE TABLE entries(value TEXT NOT NULL); INSERT INTO entries VALUES('committed-before-package-upgrade');");
 }finally{initialSqlite.close();}
 const userFiles=[personalData,config,sqlitePath];
 const readUserFiles=()=>Promise.all(userFiles.map(file=>readFile(file)));
 const beforeUpgrade=await readUserFiles();
 recordPhase("signed-install","https-upgrade-rollback");

 // Exercise the public acquisition/update path with the real npm-packed product tree.
 // The candidate release is an isolated versioned copy; only package and compiled CLI versions change.
 const nextVersion=packageJson.version.replace(/(\d+)$/u,(_,patch)=>String(Number(patch)+1));
 assert.notEqual(nextVersion,packageJson.version);
 const nextPackageRoot=path.join(root,"release-v2");await cp(realPackageRoot,nextPackageRoot,{recursive:true,errorOnExist:true,force:false});
 const nextPackage=JSON.parse(await readFile(path.join(nextPackageRoot,"package.json"),"utf8"));nextPackage.version=nextVersion;
 await writeFile(path.join(nextPackageRoot,"package.json"),JSON.stringify(nextPackage,null,2)+"\n");
 const nextCli=path.join(nextPackageRoot,"dist","cli.js"),cliText=await readFile(nextCli,"utf8"),versionOccurrences=cliText.split(packageJson.version).length-1;
 assert.equal(versionOccurrences,2,"compiled lifecycle metadata and --version output must both bind the package version");
 await writeFile(nextCli,cliText.replaceAll(packageJson.version,nextVersion));
 const nextManifest=path.join(root,"manifest-v2.json"),nextSignature=path.join(root,"signature-v2.json");
 report(["managed","release","manifest","--package-root",nextPackageRoot,"--output",nextManifest]);
 report(["managed","release","sign","--manifest",nextManifest,"--private-key",privateKey,"--output",nextSignature]);
 const releaseServer=await serveSignedPackage(nextPackageRoot,nextManifest,nextSignature);
 try{
  let upgraded;
  // The signed Windows packed release rechecks each copied file and directory.
  // Preserve a finite process timeout without killing the 60-second copy stage.
  // macOS puede tardar más en completar la copia HTTPS del paquete firmado.
  // Mantener un límite finito sin cortar una ejecución válida.
  const upgradeProcessDeadlineMs=process.platform==="win32"||process.platform==="darwin"?150_000:75_000;
  try{upgraded=await reportAsync(["managed","upgrade","--source-url",releaseServer.url,"--trust-anchor",trustAnchor,"--yes"],upgradeProcessDeadlineMs);}
  catch(error){error.message+=`\nloopback requests=${JSON.stringify(releaseServer.requests)}\nTLS/server errors=${JSON.stringify(releaseServer.serverErrors)}`;throw error;}
  assert.deepEqual(releaseServer.requests.map(request=>request.path),["asen-manifest.json","asen-manifest.sig.json",...JSON.parse(await readFile(nextManifest,"utf8")).files.map(file=>file.sourcePath)]);
  assert.equal(upgraded.status,"upgraded");assert.equal(upgraded.activeVersion,nextVersion);
  const upgradedCli=path.join(home,".asen","install","versions",nextVersion,"dist","cli.js");
  assert.equal(runEntry(upgradedCli,["--version"]).trim(),nextVersion);
  assert.deepEqual(await readUserFiles(),beforeUpgrade,"la actualización no cambia los archivos de usuario byte a byte");
  const rolledBack=report(["managed","rollback","--expected-current",nextVersion,"--to",packageJson.version,"--yes"]);
  assert.equal(rolledBack.status,"rolled-back");
  assert.equal((await report(["doctor"])).managed.inspection.activeVersion,packageJson.version);
  assert.deepEqual(await readUserFiles(),beforeUpgrade,"la vuelta atrás no cambia los archivos de usuario byte a byte");
 }finally{await releaseServer.close();}
 recordPhase("https-upgrade-rollback","sqlite-backup-restore");

 const liveSqlite=new DatabaseSync(sqlitePath);
 liveSqlite.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; INSERT INTO entries VALUES('committed-before-packed-backup');");
 assert.ok((await stat(`${sqlitePath}-wal`)).size>0,"committed SQLite pages stay in the live WAL while the real packed CLI creates the backup");
 const backup=path.join(root,"home.backup");
 const made=report(["backup","home","--destination",backup]);
 const verified=report(["backup","verify","--file",backup]);
 assert.equal(made.status,"created");
 assert.equal(verified.schema,"asen.home-backup-verification/v1");
 assert.equal(verified.sha256,made.sha256);
 liveSqlite.prepare("INSERT INTO entries VALUES(?)").run("committed-after-packed-backup");liveSqlite.close();
 const corruptBackup=path.join(root,"corrupt.backup"),corruptBytes=Buffer.from(await readFile(backup));
 corruptBytes[corruptBytes.length-1]^=1;await writeFile(corruptBackup,corruptBytes);
 assert.throws(()=>run(["restore","home","--backup",corruptBackup,"--target-home",restoreHome,"--target-config",restoreConfig,"--yes"]),error=>String(error.stderr).includes("BACKUP_CORRUPT"));
 await assert.rejects(access(restoreHome),{code:"ENOENT"});await assert.rejects(access(restoreConfig),{code:"ENOENT"});
 const restored=report(["restore","home","--backup",backup,"--target-home",restoreHome,"--target-config",restoreConfig,"--yes"]);
 assert.equal(restored.status,"restored");
 assert.equal(await readFile(path.join(restoreHome,"t09-smoke-data.json"),"utf8"),await readFile(personalData,"utf8"));
 assert.equal(await readFile(restoreConfig,"utf8"),await readFile(path.join(home,".asen","config.json"),"utf8"));
 const restoredSqlite=new DatabaseSync(path.join(restoreHome,"memory.db"));
 try{
  assert.equal(restoredSqlite.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  assert.deepEqual(restoredSqlite.prepare("SELECT value FROM entries ORDER BY rowid").all().map(row=>row.value),["committed-before-package-upgrade","committed-before-packed-backup"]);
 }finally{restoredSqlite.close();}
 recordPhase("sqlite-backup-restore","crash-recovery");

 const interruptedHome=path.join(root,"interrupted-restore-home"),interruptedConfig=path.join(root,"interrupted-restore-config.json");
 const restoreModule=pathToFileURL(path.join(realPackageRoot,"dist","runtime","lifecycle","home-backup.js")).href;
 const restoreSource=`import {restoreHomeBackup} from ${JSON.stringify(restoreModule)};await restoreHomeBackup({backup:${JSON.stringify(backup)},targetHome:${JSON.stringify(interruptedHome)},targetConfig:${JSON.stringify(interruptedConfig)},replace:true,confirmed:true,hooks:{afterStagedConfigCreate(){process.stdout.write("CONFIG_STAGE_CREATED\\n");return new Promise(()=>setInterval(()=>undefined,1000));}}});`;
 const restoreChild=spawn(process.execPath,["--input-type=module","-e",restoreSource],{cwd:root,env,stdio:["ignore","pipe","pipe"],windowsHide:true});let restoreOutput="",restoreErrors="";
 restoreChild.stdout.setEncoding("utf8").on("data",chunk=>restoreOutput+=chunk);restoreChild.stderr.setEncoding("utf8").on("data",chunk=>restoreErrors+=chunk);
 const restoreClosed=new Promise((resolve,reject)=>{restoreChild.once("error",reject);restoreChild.once("close",(code,signal)=>resolve({code,signal}));});
 let restoreStopped,restoreOwner;
 try{
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{restoreChild.kill();reject(new Error("packed restore child did not reach staged config creation"));},30_000);const ready=()=>{if(restoreOutput.includes("CONFIG_STAGE_CREATED")){clearTimeout(timer);restoreChild.stdout.off("data",ready);resolve();}};restoreChild.stdout.on("data",ready);restoreChild.once("close",()=>{clearTimeout(timer);reject(new Error(`packed restore child exited before config staging: ${restoreErrors}`));});});
  restoreOwner=JSON.parse(await readFile(`${interruptedHome}.restore-owner.json`,"utf8"));
  assert.equal(restoreOwner.stagedConfig.identity,undefined,"the packed recovery marker records the config temp path before the temp is created");
  assert.equal((await stat(restoreOwner.stagedConfig.path)).size,0);
  restoreChild.kill("SIGKILL");
  restoreStopped=await restoreClosed;
 }finally{
  if(restoreChild.exitCode===null&&restoreChild.signalCode===null)restoreChild.kill("SIGKILL");
  restoreStopped??=await restoreClosed;
 }
 assert.notEqual(restoreStopped.code,0,"the packed restore child was forcibly terminated");
 const {restoreHomeBackup}=await import(restoreModule);
 const recovered=await restoreHomeBackup({backup,targetHome:interruptedHome,targetConfig:interruptedConfig,replace:true,confirmed:true});
 assert.equal(recovered.configRestored,true);
 assert.equal(await readFile(interruptedConfig,"utf8"),await readFile(path.join(home,".asen","config.json"),"utf8"));
 assert.equal(await readFile(path.join(interruptedHome,"t09-smoke-data.json"),"utf8"),await readFile(personalData,"utf8"));
 await assert.rejects(access(restoreOwner.stagedConfig.path),{code:"ENOENT"},"packed recovery removes its abandoned staged config");
 await assert.rejects(access(`${interruptedHome}.restore-owner.json`),{code:"ENOENT"},"packed recovery clears its marker after retry");
 recordPhase("crash-recovery","managed-uninstall");

 const software=path.join(home,".asen","install"),selector=path.join(software,"current");
 const before=await readUserFiles();
 const selectedBefore=await readFile(selector);
 const preview=run(["managed","uninstall","--dry-run"]);
 assert.match(preview,/desinstalación · sin cambios/u);
 assert.deepEqual(await readFile(selector),selectedBefore);
 assert.deepEqual(await readUserFiles(),before);
 const foreign=path.join(software,"nota-ajena.txt");await writeFile(foreign,"debe conservarse\n");
 assert.throws(()=>run(["managed","uninstall","--yes"]),error=>{
  assert.equal(error.status,1);
  const partial=JSON.parse(String(error.stdout));
  assert.equal(partial.status,"partial");assert.equal(partial.userDataTouched,false);
  assert.match(String(error.stderr),/Desinstalación parcial/u);
  return true;
 });
 assert.equal(await readFile(foreign,"utf8"),"debe conservarse\n");
 assert.deepEqual(await readUserFiles(),before);
 await rm(foreign); // Retira sólo el archivo creado por este fixture.
 const removed=report(["managed","uninstall","--yes"]);
 assert.equal(removed.status,"removed");assert.equal(removed.userDataTouched,false);
 assert.deepEqual(await readUserFiles(),before);
 await assert.rejects(access(software),{code:"ENOENT"});
 recordPhase("managed-uninstall","complete");
 success=true;
 console.log(JSON.stringify({schema:"asen.t09-real-package-smoke/v1",status:"passed",packageVersion:packageJson.version,updatedVersion:nextVersion,trust:"ephemeral-explicit-ed25519-anchor-and-verified-loopback-tls",operations:["npm-packed-package","signed-install","metadata-doctor","installed-cli-version","real-package-https-upgrade","updated-cli-version","user-data-preserved-across-update","rollback-to-original","user-data-preserved-across-rollback","backup","active-sqlite-wal-backup","backup-verify","corrupt-restore-no-effects","clean-target-restore-recovery","sqlite-integrity-and-snapshot-time-data-restore","sigkill-during-staged-config-creation","staged-config-recovery-and-retry","managed-uninstall","user-data-preserved"]}));
}catch(error){
 console.error(`T09 real package smoke failed; disposable state retained at ${root}: ${error instanceof Error?error.stack:String(error)}`);
 throw error;
}finally{
 const totalElapsedMs=Math.round(Number(process.hrtime.bigint()-timingStart)/1e6);
 const timingReceipt={
  schema:"asen.t09-phase-timings/v1",
  candidateSha:process.env.ASEN_EXPECTED_SHA??null,
  platform:process.platform,
  status:success?"PASS":"FAIL",
  incompletePhase:success?null:currentPhase,
  totalElapsedMs,
  phases:phaseTimings,
 };
 console.log("T09_PHASE_SUMMARY "+JSON.stringify(timingReceipt));
 if(process.env.ASEN_T09_TIMING_PATH){
  await writeFile(process.env.ASEN_T09_TIMING_PATH,JSON.stringify(timingReceipt,null,2)+"\n");
 }
 if(success)await rm(root,{recursive:true,force:true});
}
