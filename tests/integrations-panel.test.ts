import assert from "node:assert/strict";
import test from "node:test";
import {inspectIntegrationProfiles} from "../src/runtime/ui/integration-profile-inspection.js";
import {integrationPage,integrationPanel} from "../src/runtime/ui/integrations-panel.js";
import {visibleWidth} from "../src/runtime/responsive-layout.js";

test("integrations panel reports unavailable truthfully", () => {
 const result = inspectIntegrationProfiles({});
 const rows = integrationPanel(result, 80);
 assert.match(rows.join("\n"), /no disponible/);
});

test("integrations panel projects entries without claiming connection", () => {
 const result = inspectIntegrationProfiles({getAllTools:()=>[{name:"lookup",namespace:{name:"mcp__docs"},sourceInfo:{scope:"user",origin:"package"}}]});
 const rows = integrationPanel(result, 120);
 assert.match(rows.join("\n"), /lookup — \(mcp__docs\) — registered · conexión unknown/);
 assert.match(rows.join("\n"), /procedencia unknown\/user\/package/);
});

test("integrations panel continues rejecting invalid content widths without changing observations", () => {
 const result = inspectIntegrationProfiles({});
 const before = structuredClone(result);
 for (const width of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
  assert.throws(() => integrationPanel(result, width), /Integration panel width/u);
  assert.deepEqual(result, before);
 }
});

test("integrations panel clips controls", () => {
 const rows = integrationPanel(inspectIntegrationProfiles({}), 48);
 assert.ok(rows.every(row => row.length <= 48 || row.endsWith("…")));
});

test("la portada diferencia inventario parcial, vacío y lectura fallida", () => {
 const entries=Array.from({length:40},(_,i)=>({name:`tool-${i}`}));
 const partial=inspectIntegrationProfiles({getAllTools:()=>entries,getCommands:()=>[]});
 const cover=integrationPage(partial,58).join("\n");
 assert.match(cover,/Comandos +0 reportados/u);
 assert.match(cover,/Herramientas +≥32 · parcial/u);
 assert.match(cover,/Perfiles +sin lectura/u);
 const invalid=inspectIntegrationProfiles({getAllTools:()=>[{name:"\x1b[31m"}]});
 assert.match(integrationPage(invalid,58).join("\n"),/parcial · sin filas visibles/u);
 for(let columns=1;columns<=160;columns++){
  for(const destination of [undefined,"comandos","herramientas","perfiles"] as const){
   for(const row of integrationPage(partial,columns,destination)){
    assert.ok(visibleWidth(row)<=columns,`columna ${columns}, fila ${row}`);
    assert.doesNotMatch(row,/[\p{Cc}\p{Cf}]/u);
   }
  }
 }
});
