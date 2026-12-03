import test from "node:test";
import assert from "node:assert/strict";
import {registerP04Child,possiblyLiveGroup,waitP04GroupsGone,boundedP04Probe,boundedP04Git,assertUnusedP04Report,assertDistinctP04Receipts,observeP04HostExit,resolveP04Python,P04_ADMISSION_WINDOW_MS,P04_CANCEL_READY_WINDOW_MS} from "../scripts/p04-dual-cleanup.mjs";
import {chmodSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter,join} from "node:path";
test("P04 selecciona Python ejecutable de PATH y no busca en directorios relativos", {skip:process.platform==="win32"}, t=>{
 const sandbox=mkdtempSync(join(tmpdir(),"p04-python-path-"));
 t.after(()=>rmSync(sandbox,{recursive:true,force:true}));
 const first=join(sandbox,"first"),second=join(sandbox,"second");
 mkdirSync(first);mkdirSync(second);
 writeFileSync(join(first,"python3"),"",{mode:0o600});
 const expected=join(second,"python3");
 writeFileSync(expected,"",{mode:0o700});chmodSync(expected,0o700);
 assert.equal(resolveP04Python(["", ".", first, second].join(delimiter)),expected);
 assert.throws(()=>resolveP04Python(["", ".", first].join(delimiter)),/falta un Python 3 ejecutable/);
});
test("P04 espera de cancelación abarca preparación y admisión",()=>{
 assert.equal(P04_ADMISSION_WINDOW_MS,90_000);
 assert.ok(P04_CANCEL_READY_WINDOW_MS>=P04_ADMISSION_WINDOW_MS+100_000);
});
test("P04 acuse fallido conserva PID de limpieza pero no admite arranque",()=>{
 const verified=new Map(),acknowledged=new Set(),receipt={pid:123};
 assert.throws(()=>registerP04Child(verified,acknowledged,"a.txt",receipt,()=>{throw Error("fallo");}),/fallo/);
 assert.equal(verified.get("a.txt"),receipt);assert.equal(acknowledged.size,0);
 registerP04Child(verified,acknowledged,"b.txt",{pid:124},()=>{});
 assert.equal(verified.size,2);assert.deepEqual([...acknowledged],["b.txt"]);
});
test("P04 una consulta fallida no confirma cierre ni interrumpe el inventario",()=>{
 const probes=[];
 const probe=pid=>{probes.push(pid);if(pid===123)throw Error("fallo");return false;};
 assert.deepEqual([123,124].map(pid=>possiblyLiveGroup(pid,probe)),[true,false]);
 assert.deepEqual(probes,[123,124]);
 assert.equal(possiblyLiveGroup(123,()=>false),false);
});

test("P04 limpieza observa también grupos no admitidos y respeta el tiempo común",async()=>{
 let time=0;const seen=[],budgets=[];const groups=new Set([123,124]);
 assert.equal(await waitP04GroupsGone(groups,100,async(pid,ms)=>{seen.push(pid);budgets.push({ms,remaining:100-time});return pid===124;},()=>time,async ms=>{time+=ms;}),false);
 assert.deepEqual(seen,[123,124,123,124]);
 assert.ok(budgets.every(({ms,remaining})=>ms>0&&ms<=remaining));
 assert.equal(await waitP04GroupsGone(groups,200,()=>false,()=>time),true);
 let expiredProbeCalls=0;
 assert.equal(await waitP04GroupsGone(groups,100,()=>{expiredProbeCalls++;throw Error("no debe consultar");},()=>time),false);
 assert.equal(expiredProbeCalls,0,"El plazo vencido impide iniciar cualquier consulta");
});

test("P04 una consulta asíncrona rechazada no acredita ausencia",async()=>{
 let time=0;
 assert.equal(await waitP04GroupsGone([123],50,async()=>{throw Error("probe");},()=>time,async ms=>{time+=ms;}),false);
});

test("P04 consulta bloqueada se cancela sin señalar al proceso consultado",async()=>{
 let killed=false;
 const result=await boundedP04Probe(["-p","123"],5,(command,args)=>{
  assert.equal(command,"ps");assert.deepEqual(args,["-p","123"]);
  return {kill(signal){assert.equal(signal,"SIGKILL");killed=true;},unref(){}};
 });
 assert.equal(result,undefined);assert.equal(killed,true);
});
test("P04 destino de recibo ocupado incluso con enlace roto",async()=>{
 const {mkdtemp,symlink,rm}=await import("node:fs/promises"),{tmpdir}=await import("node:os"),{join}=await import("node:path");
 const dir=await mkdtemp(join(tmpdir(),"p04-report-"));
 try{const file=join(dir,"receipt");assert.doesNotThrow(()=>assertUnusedP04Report(file));await symlink(join(dir,"absent"),file);assert.throws(()=>assertUnusedP04Report(file),/ruta de recibo no utilizada/);}finally{await rm(dir,{recursive:true,force:true});}
});

test("P04 no admite dos recibos en el mismo destino físico",{skip:process.platform!=="linux"},async()=>{
 const {mkdtemp,symlink,rm}=await import("node:fs/promises"),{tmpdir}=await import("node:os"),{join}=await import("node:path");
 const root=await mkdtemp(join(tmpdir(),"p04-recibos-")),alias=root+"-alias";
 try{
  await symlink(root,alias,"dir");
  assert.throws(()=>assertDistinctP04Receipts(join(root,"result"),join(alias,"result")),/destinos distintos/);
  assert.doesNotThrow(()=>assertDistinctP04Receipts(join(root,"result"),join(alias,"ready")));
 }finally{await rm(alias,{force:true});await rm(root,{recursive:true,force:true});}
});
test("P04 un error de señal no acredita salida del anfitrión iniciado",async()=>{
 const {EventEmitter}=await import("node:events");
 const host=Object.assign(new EventEmitter(),{pid:123});
 const state=observeP04HostExit(host);
 host.emit("error",Error("signal"));
 assert.equal(state.exited,false);assert.equal(state.signal,null);assert.ok(state.error);
 host.emit("exit",null,"SIGKILL");await state.closed;
 assert.equal(state.exited,true);assert.equal(state.signal,"SIGKILL");
 const missing=new EventEmitter(),failed=observeP04HostExit(missing);
 missing.emit("error",Error("spawn"));await failed.closed;
 assert.equal(failed.exited,true);assert.equal(failed.signal,null);
});

test("P04 Git acotado: éxito exacto, error y consulta bloqueada",async()=>{
 const env={GIT_CONFIG_NOSYSTEM:"1"};let killed=0;
 const args=["status","--porcelain"],cwd="/fixture";
 const result=await boundedP04Git(cwd,args,env,50,(command,actual,options,callback)=>{
  assert.equal(command,"git");assert.deepEqual(actual,["-C",cwd,...args]);assert.equal(options.env,env);callback(null,"M a.txt\n");return {};
 });
 assert.equal(result,"M a.txt\n");
 assert.equal(await boundedP04Git(cwd,args,env,50,(_c,_a,_o,callback)=>{callback(Error("fallo"),"");return {};}),undefined);
 assert.equal(await boundedP04Git(cwd,args,env,5,()=>({kill(signal){assert.equal(signal,"SIGKILL");killed++;},unref(){}})),undefined);
 assert.equal(killed,1);
});
