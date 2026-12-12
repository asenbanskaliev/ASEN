import test from "node:test";
import assert from "node:assert/strict";
import {inspectIntegrationProfiles} from "../src/runtime/ui/integration-profile-inspection.js";
import {projectAsenEditorialRail,renderAsenPanelSection,type AsenPanelSnapshot} from "../src/runtime/ui/ide-panel.js";

type State=AsenPanelSnapshot["todos"][number]["current"]["state"];
const todo=(title:string,state:State)=>({title,taskId:title,current:{state,reason:"Diagnóstico largo que vive sólo en el detalle"}} as AsenPanelSnapshot["todos"][number]);
const agent=(role:string,state:AsenPanelSnapshot["agents"][number]["state"])=>({role,state} as AsenPanelSnapshot["agents"][number]);
const job=(id:string,state:AsenPanelSnapshot["jobs"][number]["state"]):AsenPanelSnapshot["jobs"][number]=>({
 id,state,sessionId:"s",projectId:"p",mode:"background",createdAt:"2026-01-01T00:00:00.000Z",
 updatedAt:"2026-01-01T00:00:00.000Z",exitCode:null,eventCount:1,
 command:"no mostrar comando",tail:["no mostrar log"],
});

test("El resumen prioriza bloqueo y revisión sin copiar comandos, razones o logs",()=>{
 const snapshot:AsenPanelSnapshot={
  todosObserved:true,todos:[todo("Activa","running"),todo("Programada","planned"),todo("Bloqueada","blocked"),todo("Completa","done"),todo("Para revisar","succeeded")],
  agents:[agent("ejecutor","running"),agent("espera","queued"),agent("interrumpido","interrupted"),agent("terminado","completed")],
  jobs:[job("actual","running"),job("fallido","failed"),job("terminado","completed")],
  review:{pending:1},
 };
 const [todos,jobs,agents,,review]=projectAsenEditorialRail(snapshot);
 assert.deepEqual(todos!.rows.map(row=>row.text),["! Bloqueada","◇ Para revisar","◐ Activa","○ Programada"]);
 assert.equal(todos!.summary.tone,"warning");
 assert.deepEqual(jobs!.rows.map(row=>row.text),["! fallido · falló","◐ actual · en marcha"]);
 assert.deepEqual(agents!.rows.map(row=>row.text),["! interrumpido · interrumpido","◐ ejecutor · en marcha","○ espera · en cola"]);
 assert.match(review!.summary.text,/1 por revisar/u);
 assert.doesNotMatch(JSON.stringify(projectAsenEditorialRail(snapshot)),/Diagnóstico largo|no mostrar|\/asen-/u);
 assert.match(renderAsenPanelSection(snapshot,"TODOS",96,true).join("\\n"),/Diagnóstico largo/u,
  "el detalle original conserva la razón completa");
});

test("La falta de fuente invalida trabajo antiguo sin llevar los desconocidos a cero",()=>{
 const snapshot:AsenPanelSnapshot={activityUnavailable:true,todosObserved:true,todos:[todo("No mostrar","blocked")],
  jobs:[job("No mostrar","running")],agents:[agent("No mostrar","running")],review:{pending:18}};
 const result=projectAsenEditorialRail(snapshot);
 assert.deepEqual(result.map(x=>x.summary.text),["tareas ?","procesos ?","local ? · hijos ?","Git ?","Sin verificar","Sin observar"]);
 assert.deepEqual(result.flatMap(x=>x.rows).map(row=>row.text),["Actividad no disponible"]);
 assert.doesNotMatch(JSON.stringify(result),/No mostrar|18|0 activos|Sin cambios|Sin pendientes/u);
});

test("Un inventario parcial conserva sólo un contador y no inventa herramientas",()=>{
 const inventory=inspectIntegrationProfiles({
  getCommands:()=>Array.from({length:40},(_,i)=>({name:"comando-"+i,source:"extension"})),
 });
 const snapshot:AsenPanelSnapshot={todos:[],jobs:[],agents:[],integrationInspection:inventory};
 const integrations=projectAsenEditorialRail(snapshot).at(-1)!;
 assert.equal(integrations.summary.text,"Parcial");
 assert.deepEqual(integrations.rows,[{text:"Comandos: ≥32 · Herram.: ?",tone:"muted"}]);
 assert.doesNotMatch(JSON.stringify(integrations),/comando-1|\/asen-integrations/u);
 const unknown=projectAsenEditorialRail({...snapshot,integrationInspection:inspectIntegrationProfiles({})}).at(-1)!;
 assert.equal(unknown.summary.text,"Sin observar");
 assert.deepEqual(unknown.rows,[]);
});
