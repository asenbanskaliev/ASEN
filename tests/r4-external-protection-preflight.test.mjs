import test from "node:test";
import assert from "node:assert/strict";
import {selectR4ProtectionRule,inspectR4ProtectionPreflight} from "../scripts/r4-external-protection-preflight.mjs";
const rule=()=>({id:42,name:"asen-r4-reserva-inmutable",target:"tag",source_type:"Repository",source:"asenbanskaliev/ASEN",
 enforcement:"active",bypass_actors:[],conditions:{ref_name:{include:["refs/tags/asen-r4-consumed/*"],exclude:[]}},
 rules:[{type:"deletion"},{type:"update"}],updated_at:"2026-12-15T10:00:00Z"});
const safe=r=>{assert.equal(r.canSend,false);assert.equal(r.realProviderRequests,0);assert.equal(r.globalFull,false);};
test("La lista identifica una sola regla externa, sin conceder permiso",()=>{
 const r=selectR4ProtectionRule([[{id:7,name:"otra"}],[rule()]]);
 assert.equal(r.status,"rule-selected");assert.equal(r.ruleId,42);safe(r);
});
test("La ausencia, ambigüedad y lista inválida bloquean la preparación",()=>{
 for(const [pages,reason] of [[ [[]],"ruleset-missing"],[[[rule(),rule()]],"ruleset-ambiguous"],
  [null,"rules-list-invalid"],[[],"rules-list-invalid"],[Array.from({length:11},()=>[]),"rules-list-invalid"],
  [[[ {...rule(),enforcement:"evaluate"}]],"ruleset-list-mismatch"]]){
  const r=selectR4ProtectionRule(pages);assert.equal(r.reason,reason);safe(r);
 }
});
test("El detalle debe verificar exactamente la regla seleccionada y su protección",()=>{
 const pages=[[rule()]];
 const valid=inspectR4ProtectionPreflight(pages,rule());
 assert.equal(valid.status,"protection-observed");assert.equal(valid.ruleId,42);safe(valid);
 for(const detail of [null,{...rule(),id:43},{...rule(),bypass_actors:[{actor_id:7}]},
  {...rule(),rules:[{type:"deletion"}]},{...rule(),rules:[...rule().rules,{type:"creation"}]},
  {...rule(),conditions:{ref_name:{include:["refs/tags/*"],exclude:[]}}}]){
  const r=inspectR4ProtectionPreflight(pages,detail);
  assert.equal(r.reason,"ruleset-detail-invalid");safe(r);
 }
});
