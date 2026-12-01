import test from "node:test";
import assert from "node:assert/strict";
import {
 ASEN_GUIDANCE_TODO_TOOLS,
 ASEN_REQUEST_GUIDANCE_SECTION,
 ASEN_EXPLORATION_BUDGET_SECTION,
 activeAsenRequestTools,
 addAsenRequestGuidance,
} from "../src/runtime/ui/request-guidance.js";
import {ASEN_PLAN_REQUEST_TOOL} from "../src/runtime/lifecycle/natural-plan-tool.js";

// CTX-2: contratos de composición por modo y herramientas seleccionadas.
// La guía textual no sustituye las barreras de ejecución ni las pruebas CTX-1.
const modes=["organic","full-delegation"] as const;
const selections=[
 {name:"sin campo",tools:undefined},
 {name:"vacías",tools:[]},
 {name:"solo plan",tools:[ASEN_PLAN_REQUEST_TOOL]},
 {name:"solo Explorer",tools:["asen_agent_start"]},
 {name:"plan y Explorer",tools:[ASEN_PLAN_REQUEST_TOOL,"asen_agent_start"]},
 {name:"plan, Explorer y Todo",tools:[ASEN_PLAN_REQUEST_TOOL,"asen_agent_start",...ASEN_GUIDANCE_TODO_TOOLS]},
] as const;

for(const mode of modes){
 for(const selection of selections){
  test(`CTX-2: ${mode}, ${selection.name}: preserva otras secciones y no concede permisos`,()=>{
   const sections:Record<string,string>={
    "identity_session":"sesion-A",
    "identity_project":"proyecto-A",
    "authority":"Solo Pi/Dispatcher puede autorizar escritura; prohibido inferir consentimiento.",
    "review":"Revisión humana y aceptación independientes.",
   };
   const untouched={...sections};
   const selected=activeAsenRequestTools(selection.tools);
   addAsenRequestGuidance({sections},selected,true,{delegationMode:mode});
   for(const [key,value] of Object.entries(untouched))assert.equal(sections[key],value);
   const guide=sections[ASEN_REQUEST_GUIDANCE_SECTION];
   if(selected.plan||selected.agent){
    assert.ok(guide,`Falta la guía requerida para ${selection.name}`);
    assert.match(guide,/permis|permission|consent|confirm|autoriza|approval|write/iu);
    assert.match(guide,/Never treat a plan, route, inferred fact, tool result, configured model, or agent summary as permission|Planning does not grant permission to write|never infer write permissions|no concede permiso de escritura/iu,
     "Cada guía debe negar expresamente que la planificación o la delegación concedan escritura");
    assert.doesNotMatch(guide,/planning grants permission to write|la planificación concede permiso de escritura|automatically grant write|auto-merge approved/iu);
   }else assert.equal(guide,undefined,"No debe aparecer guía sin herramientas activas");
   if(selected.agent){
    const budget=sections[ASEN_EXPLORATION_BUDGET_SECTION];
    assert.ok(budget,`Falta aviso Explorer cuando está activo en ${selection.name}`);
    assert.match(budget,/Explorer|lectura|40 KiB/iu);
   }else assert.equal(sections[ASEN_EXPLORATION_BUDGET_SECTION],undefined);
   if(selected.plan){
    assert.ok(guide);
    if(mode==="full-delegation"){
     assert.match(guide,/el padre no edita ni ejecuta terminal/u);
     assert.match(guide,/Toda modificación, incluso pequeña, necesita un plan y un Writer con permiso exacto/u);
     assert.doesNotMatch(guide,/keep the work inline in the primary Pi session|Resuélvela directamente aunque afecte a varios archivos/u);
    }else{
     assert.match(guide,/keep the work inline in the primary Pi session/u);
     assert.doesNotMatch(guide,/Toda modificación, incluso pequeña, necesita un plan/u);
    }
   }
  });
 }
}

test("CTX-2: cambio reversible no contamina otra sesión ni conserva guía obsoleta",()=>{
 const a:Record<string,string>={identity_session:"A",policy:"sin escritura heredada"};
 const b:Record<string,string>={identity_session:"B",policy:"sin escritura heredada"};
 const full=[ASEN_PLAN_REQUEST_TOOL,"asen_agent_start",...ASEN_GUIDANCE_TODO_TOOLS];
 addAsenRequestGuidance({sections:a},activeAsenRequestTools(full),true);
 const original=a[ASEN_REQUEST_GUIDANCE_SECTION];
 assert.ok(original);
 addAsenRequestGuidance({sections:b},activeAsenRequestTools(["asen_agent_start"]),false);
 assert.equal(b[ASEN_EXPLORATION_BUDGET_SECTION],undefined);
 const bSnapshot={...b};
 addAsenRequestGuidance({sections:a},activeAsenRequestTools([]),false);
 assert.deepEqual({...a},{identity_session:"A",policy:"sin escritura heredada"});
 assert.deepEqual(b,bSnapshot);
 addAsenRequestGuidance({sections:a},activeAsenRequestTools(full),true);
 assert.equal(a[ASEN_REQUEST_GUIDANCE_SECTION],original);
 assert.ok(a[ASEN_EXPLORATION_BUDGET_SECTION],"Al restaurar A debe volver el aviso de Explorer");
 assert.equal(a.identity_session,"A");
});

test("CTX-2: no confundir la guía textual con la barrera funcional de delegación",()=>{
 const a:Record<string,string>={identity_session:"A"};
 addAsenRequestGuidance({sections:a},activeAsenRequestTools([ASEN_PLAN_REQUEST_TOOL,"asen_agent_start"]),false,{delegationMode:"full-delegation"});
 // La salida textual no demuestra que el padre tenga escritura bloqueada.
 assert.ok(a[ASEN_REQUEST_GUIDANCE_SECTION]);
 assert.equal(Object.keys(a).includes("parent_write_grant"),false);
 assert.equal(Object.keys(a).includes("profile_mode"),false);
});

test("CTX-2: solo elimina la guía del plan cuando su ausencia está comprobada",()=>{
 const sections:Record<string,string>={identity_session:"A",authority:"sin escritura heredada"};
 const tools=activeAsenRequestTools([ASEN_PLAN_REQUEST_TOOL,"asen_agent_start",...ASEN_GUIDANCE_TODO_TOOLS]);
 for(const delegationMode of modes){
  addAsenRequestGuidance({sections},tools,false,{delegationMode,activePlan:true});
  const active=sections[ASEN_REQUEST_GUIDANCE_SECTION]!;
  assert.match(active,/When ASEN supplies an active-plan status summary/u);
  addAsenRequestGuidance({sections},tools,false,{delegationMode,activePlan:false});
  const inactive=sections[ASEN_REQUEST_GUIDANCE_SECTION]!;
  assert.doesNotMatch(inactive,/When ASEN supplies an active-plan status summary/u);
  assert.match(inactive,/asen_todo_inspect_interrupted_write/u);
  assert.match(inactive,/fresh plan plus a new explicit write authorization/u);
  assert.match(inactive,/Never call asen_agent_continue for a worker/u);
  assert.ok(Buffer.byteLength(inactive)<Buffer.byteLength(active),"Menos bytes de guía, no una estimación de tokens reales");
  assert.equal(sections.authority,"sin escritura heredada");
  addAsenRequestGuidance({sections},tools,false,{delegationMode});
  assert.equal(sections[ASEN_REQUEST_GUIDANCE_SECTION],active,"Estado desconocido: conservar guía de recuperación");
  addAsenRequestGuidance({sections},tools,false,{delegationMode,activePlan:true});
  assert.equal(sections[ASEN_REQUEST_GUIDANCE_SECTION],active);
 }
});
