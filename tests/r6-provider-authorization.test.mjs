import test from "node:test";
import assert from "node:assert/strict";
import {MODEL,EXPECTED,sha256,upstreamBody,simulatedResponse} from "../scripts/r6-provider-relay.mjs";
import {inspectR6Authorization,verifyLinuxChildIdentity,createR6HostCell} from "../scripts/r6-provider-authorization.mjs";

const SHA="a".repeat(40),repo="asenbanskaliev/ASEN",head="work/asen-candidato-integral-20261216",base="work/asen-r3-host-diario-20261209";
function setup(){
 const branch=(ref,sha)=>({ref,sha,repo:{full_name:repo}});
 const pull={number:208,state:"open",head:branch(head,SHA),base:branch(base,"b".repeat(40)),labels:[{name:"asen-r6-"+SHA}]};
 const run={id:100,name:"R6 NVIDIA real aislado",actor:{login:"asenbanskaliev"},event:"pull_request",run_attempt:1,
  head_sha:SHA,head_branch:head,path:".github/workflows/asen-r6-live.yml",created_at:"2026-12-16T12:00:00Z"};
 const event={action:"labeled",label:{name:"asen-r6-"+SHA},sender:{login:"asenbanskaliev"},repository:{full_name:repo},pull_request:pull};
 const gates=[["CI",".github/workflows/ci.yml"],["Release Gate",".github/workflows/release-gate.yml"],["R6 Pi 1.8 con relé simulado",".github/workflows/asen-r6-pi18-relay.yml"]]
  .map(([name,path],i)=>({id:i+1,name,path,head_sha:SHA,head_branch:head,status:"completed",conclusion:"success",
   created_at:"2026-12-16T10:00:00Z",updated_at:"2026-12-16T11:00:00Z"}));
 const jobs=["modos (ubuntu-24.04)","modos (windows-latest)","modos (macos-latest)","matriz"].map(name=>({name,conclusion:"success",steps:[
  {name:name==="matriz"?"Exigir doce celdas exclusivas del candidato":"Cuatro procesos Pi reales sin proveedor externo",conclusion:"success"}, ...(name==="modos (ubuntu-24.04)"?[{name:"Comprobar separación Linux del futuro anfitrión sin credenciales",conclusion:"success"}]:[])]}));
 const accountReceipt={candidateSha:SHA,model:MODEL,endpoint:"https://integrate.api.nvidia.com/v1/chat/completions",
  mode:"incremental-zero",verificationSource:"owner-account-console",verifiedAt:"2026-12-16T11:30:00Z"};
 return {pull,run,event,history:{total_count:3,workflow_runs:gates},labJobs:{runId:3,total_count:4,jobs},accountReceipt,platform:"linux"};
}
test("R6 prepara límites exactos aunque todos los datos consten: nunca abre el proveedor",()=>{
 const r=inspectR6Authorization(setup());
 assert.equal(r.status,"prepared-not-activated");assert.equal(r.authorizedToExecute,false);
 assert.equal(r.maxRequestsPerCell,1);assert.equal(r.maxPlatformRequests,4);assert.equal(r.maxRequiredRequests,12);
 assert.equal(r.maxRequiredOutputTokens,6144);assert.equal(r.billingVerifiedByWorkflow,false);assert.equal(r.globalFull,false);
});
test("R6 bloquea SHA, dueño, reintento, etiqueta, puerta omitida y recibos de otro run",()=>{
 for(const patch of [x=>x.pull.head.sha="b".repeat(40),x=>x.event.sender.login="otro",x=>x.run.run_attempt=2,
  x=>x.event.label.name="otro",x=>x.history.workflow_runs[2].updated_at=x.run.created_at,
  x=>x.history.workflow_runs[0].conclusion="skipped",x=>x.history.total_count=4,
  x=>x.labJobs.jobs[0].steps[0].conclusion="skipped",x=>x.labJobs.runId=29]){
  const x=setup();patch(x);assert.equal(inspectR6Authorization(x).status,"blocked");
 }
});
test("Sin cuenta acreditada o aislador de Windows/macOS se detiene el carril afectado",()=>{
 for(const patch of [x=>delete x.accountReceipt,x=>x.accountReceipt.mode="desconocido",
  x=>x.accountReceipt.verifiedAt="2026-12-14T11:00:00Z",x=>x.accountReceipt.model="otro"]){
  const x=setup();patch(x);assert.equal(inspectR6Authorization(x).reason,"account");
 }
 for(const platform of ["darwin","win32"])assert.equal(inspectR6Authorization({...setup(),platform}).reason,"identity-adapter-not-implemented");
});
test("La identidad Linux exige usuario sin privilegios, grupos acotados, sin capacidades ni variables de credencial",()=>{
 const witness={platform:"linux",uid:65534,gid:65534,groups:[65534],noNewPrivileges:true,effectiveCapabilities:"0",
  environmentNames:["HOME","PATH","ASEN_EXPECTED_SHA","NODE_CHANNEL_FD"]};
 assert.ok(verifyLinuxChildIdentity(witness));
 for(const patch of [{uid:0},{gid:0},{groups:[0,65534]},{noNewPrivileges:false},{effectiveCapabilities:"1"},
  {environmentNames:[...witness.environmentNames,"NVIDIA_API_KEY"]},{environmentNames:["GITHUB_TOKEN"]},{platform:"darwin"}])
  assert.equal(verifyLinuxChildIdentity({...witness,...patch}),false);
});
test("El agente sin privilegios no puede desviar ni repetir la solicitud del anfitrión",async()=>{
 let sends=0;
 const host=createR6HostCell({transport:async body=>{sends++;return simulatedResponse(body);}});
 assert.equal(await host.request({...upstreamBody(),model:"otro"}),null);
 assert.equal(await host.request(upstreamBody()),null);assert.equal(sends,0);
 const fresh=createR6HostCell({transport:async body=>{sends++;return simulatedResponse(body);}});
 assert.equal((await fresh.request(upstreamBody())).body.choices[0].message.content,EXPECTED);
 assert.equal(fresh.receipt().responseSha256,sha256(EXPECTED));assert.equal(await fresh.request(upstreamBody()),null);
 assert.equal(sends,1);assert.equal(fresh.receipt().phase,"blocked");
});

test("Comprobador independiente rechaza modificación, rutas adicionales y enlaces",async t=>{
 if(process.platform==="win32")return; // El aislador se acredita únicamente en Linux.
 const {checkFixture}=await import("../scripts/r6-linux-isolated-disk.mjs");
 const {mkdtempSync,mkdirSync,writeFileSync,unlinkSync,symlinkSync,rmSync,realpathSync}=await import("node:fs");
 const {tmpdir}=await import("node:os");const {join}=await import("node:path");const {execFileSync}=await import("node:child_process");
 const base=realpathSync(mkdtempSync(join(tmpdir(),"asen-r6-disk-test-")));t.after(()=>rmSync(base,{recursive:true,force:true}));
 const work=join(base,"rpc","work");mkdirSync(work,{recursive:true});
 const git=(...args)=>execFileSync("git",args,{cwd:work,stdio:"ignore"});
 git("init","-q");const file=join(work,"fixture.txt");writeFileSync(file,"R6 lectura\n");
 git("add","fixture.txt");git("-c","user.name=R6","-c","user.email=r6@example.invalid","commit","-qm","fixture");
 assert.ok(checkFixture(base,"rpc"));
 writeFileSync(file,"otro");assert.equal(checkFixture(base,"rpc"),false);
 writeFileSync(file,"R6 lectura\n");writeFileSync(join(work,"otro"),"dato");assert.equal(checkFixture(base,"rpc"),false);
 unlinkSync(join(work,"otro"));unlinkSync(file);writeFileSync(join(base,"target"),"R6 lectura\n");symlinkSync(join(base,"target"),file);
 assert.equal(checkFixture(base,"rpc"),false);
});
