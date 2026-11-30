import test from "node:test";
import assert from "node:assert/strict";
import {registerP04Child,possiblyLiveGroup,waitP04GroupsGone} from "../scripts/p04-dual-cleanup.mjs";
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
 assert.equal(await waitP04GroupsGone(groups,100,()=>{throw Error("no debe consultar");},()=>time),false);
});

test("P04 una consulta asíncrona rechazada no acredita ausencia",async()=>{
 let time=0;
 assert.equal(await waitP04GroupsGone([123],50,async()=>{throw Error("probe");},()=>time,async ms=>{time+=ms;}),false);
});
