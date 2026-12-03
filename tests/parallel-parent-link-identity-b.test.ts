import test from "node:test";
import assert from "node:assert/strict";
import {enlacePiHijoIntacto,exactChildDispatchProject,classifyChildDispatchBlock} from "../src/runtime/agents/parallel-parent-supervisor.js";
import {mkdtempSync,mkdirSync,rmSync,realpathSync,existsSync,symlinkSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

type Enlaces=Parameters<typeof enlacePiHijoIntacto>[0];
const enlace={
 batchId:"lote-1",sourceTodoId:"origen-1",sourceRequestId:"peticion-1",
 sourceTodoRevision:2,sourceHead:"a".repeat(40),
 sourceSessionId:"pi-padre",sourceProjectId:"/origen",
 childSessionId:"pi-hijo-1",childProjectId:"/hijo",
 authority:"none",autoDispatch:false,autoMerge:false
};
const comoEnlaces=(items:readonly object[])=>items as unknown as Enlaces;

test("B: solo el enlace Pi exacto mantiene la identidad autorizada",()=>{
 const huella=JSON.stringify(enlace);
 assert.equal(enlacePiHijoIntacto(comoEnlaces([enlace]),"lote-1","origen-1",huella),true);
 for(const cambio of [
  {childSessionId:"pi-hijo-2"},{childProjectId:"/otro-hijo"},
  {sourceRequestId:"otra-peticion"},{sourceTodoRevision:3},
  {sourceHead:"b".repeat(40)},{sourceSessionId:"otro-padre"},
  {authority:"writer"},{autoDispatch:true},{autoMerge:true}
 ]){
  assert.equal(enlacePiHijoIntacto(comoEnlaces([{...enlace,...cambio}]),
   "lote-1","origen-1",huella),false,JSON.stringify(cambio));
 }
 assert.equal(enlacePiHijoIntacto(comoEnlaces([enlace,enlace]),
  "lote-1","origen-1",huella),false);
 assert.equal(enlacePiHijoIntacto(comoEnlaces([]),
  "lote-1","origen-1",huella),false);
 assert.equal(enlacePiHijoIntacto(comoEnlaces([enlace]),
  "otro-lote","origen-1",huella),false);
});

test("P04 conserva el candidato exacto y rechaza una raíz física distinta",t=>{
 const base=realpathSync.native(mkdtempSync(join(tmpdir(),"asen-p04-identidad-")));
 t.after(()=>rmSync(base,{recursive:true,force:true}));
 const root=join(base,"ProyectoP04"),other=join(base,"Otro");
 mkdirSync(root);mkdirSync(other);
 const canonical=realpathSync.native(root);
 assert.equal(exactChildDispatchProject(root,canonical),root);
 assert.equal(exactChildDispatchProject(other,canonical),undefined);
 assert.equal(exactChildDispatchProject(join(base,"ausente"),canonical),undefined);
 assert.equal(exactChildDispatchProject("ProyectoP04",canonical),undefined);
});
test("P04 Windows conserva la grafía del candidato ya verificado",{skip:process.platform!=="win32"},t=>{
 const base=realpathSync.native(mkdtempSync(join(tmpdir(),"asen-p04-grafia-")));
 t.after(()=>rmSync(base,{recursive:true,force:true}));
 const root=join(base,"ProyectoP04");mkdirSync(root);
 const alternate=join(base,"proyectop04");
 if(!existsSync(alternate)){t.skip("Volumen sensible a mayúsculas");return;}
 const canonical=realpathSync.native(root);
 assert.notEqual(alternate,canonical);
 assert.equal(exactChildDispatchProject(alternate,canonical),alternate);
});
test("P04 motivo de rechazo acotado, sin copiar datos privados",()=>{
 assert.equal(classifyChildDispatchBlock("The persisted worker candidate belongs to another project; rebuild the plan."),"candidate-identity");
 assert.equal(classifyChildDispatchBlock("Pi user declined the exact scoped write authorization; the plan was not changed."),"worker-consent");
 assert.equal(classifyChildDispatchBlock("secret-token"),"unknown");
});

test("P04 Windows rechaza una unión de directorio antes de consumir el lote",{skip:process.platform!=="win32"},t=>{
 const base=realpathSync.native(mkdtempSync(join(tmpdir(),"asen-p04-union-")));
 t.after(()=>rmSync(base,{recursive:true,force:true}));
 const root=join(base,"ProyectoP04"),alias=join(base,"AliasP04");
 mkdirSync(root);symlinkSync(root,alias,"junction");
 assert.equal(realpathSync.native(alias),realpathSync.native(root));
 assert.equal(exactChildDispatchProject(alias,realpathSync.native(root)),undefined);
 assert.equal(exactChildDispatchProject(root,realpathSync.native(root)),root);
});
