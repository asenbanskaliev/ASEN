import test from "node:test";
import assert from "node:assert/strict";
import {setImmediate as tick} from "node:timers/promises";
import {KeybindingsManager,TUI_KEYBINDINGS,visibleWidth} from "@earendil-works/pi-tui";
import {createNocturnoSettingsPage,isNocturnoSettingChoice,type NocturnoSettingsFacts} from "../src/runtime/ui/nocturno-settings-page.js";

const facts={
 appearance:{value:"neutral",source:"default"},position:{value:"auto",source:"default"},density:{value:"comfortable",source:"default"},
 header:{value:"top",source:"saved"},surface:{value:"transparent",source:"saved"},footer:{value:"auto",source:"default"},
} satisfies NocturnoSettingsFacts;
const visual={theme:{fg:(_tone:any,txt:string)=>txt,bg:(_tone:any,txt:string)=>txt,bold:(txt:string)=>txt},
 keys:{matches:(key:string,action:string)=>key==="\r"&&action==="tui.select.confirm"},redraw(){}};

test("Ajustes conserva ancho y foco; elegir con ratón no guarda hasta confirmar",async()=>{
 let height=23,closed=0,current=true,calls:string[][]=[];
 const panel=createNocturnoSettingsPage({...visual,facts,rows:()=>height,current:()=>current,close:()=>closed++,
  async save(setting,value){calls.push([setting,value]);return {...facts,[setting]:{value,source:"saved"}};}});
 const draw=(columns:number)=>{
  const rows=panel.render(columns);
  assert.equal(rows.length,height);
  assert.ok(rows.every(row=>visibleWidth(row)===columns));
  return rows;
 };
 const find=(s:string)=>draw(160).findIndex(row=>row.includes(s));
 const mouse=(phrase:string)=>{
  const y=find(phrase);
  assert.ok(y>=0,phrase);
  const event={x:4,y,screenX:4,screenY:y,height,width:160,button:"left",shift:false,alt:false,ctrl:false} as const;
  panel.handleMouse({...event,type:"press"});
  panel.handleMouse({...event,type:"drag"});
  panel.handleMouse({...event,type:"click"});
 };
 mouse("Densidad del panel:");
 mouse("Compacta");
 assert.deepEqual(calls,[],"ni pulsar ni elegir concede guardado");
 assert.ok(find("Cómoda → Compacta")>=0);
 height=15;
 assert.match(draw(42).join("\n"),/Guardar cambio/u);
 panel.handleInput("\u001b");
 assert.deepEqual(calls,[]);
 assert.match(draw(58).join("\n"),/Compacta/u);
 panel.handleInput("\r");
 draw(105);panel.handleInput("\r");await tick();
 assert.deepEqual(calls,[["density","compact"]]);
 assert.match(draw(105).join("\n"),/Densidad del panel: Compacta/u);
 current=false;
 assert.doesNotMatch(draw(42).join("\n"),/Densidad/u);
 panel.handleInput("\r");
 assert.equal(closed,1);
});

test("El catálogo no habilita permisos, modelos ni acciones ajenas",()=>{
 for(const setting of ["appearance","position","density","header","surface","footer"] as const){
  assert.equal(isNocturnoSettingChoice(setting,"super-yolo"),false);
  assert.equal(isNocturnoSettingChoice(setting,"system; asen-plan"),false);
 }
 assert.equal(isNocturnoSettingChoice("footer","auto"),true);
});

test("Ajustes respeta las flechas deshabilitadas y la confirmación reasignada",()=>{
 const panel=createNocturnoSettingsPage({...visual,facts,rows:()=>15,current:()=>true,close(){},
  keys:new KeybindingsManager(TUI_KEYBINDINGS,{"tui.select.up":[],"tui.select.down":"ctrl+n","tui.select.confirm":"down"}),
  async save(){return assert.fail("abrir una opción no debe guardar");},
 });
 const render=()=>panel.render(105).join("\n");
 assert.match(render(),/› Apariencia/u);
 panel.handleInput("\x0e");assert.match(render(),/› Posición del panel/u);
 panel.handleInput("\x1b[A");assert.match(render(),/› Posición del panel/u);
 panel.handleInput("\r");assert.match(render(),/› Posición del panel/u);
 panel.handleInput("\x1b[B");assert.match(render(),/Coloca el panel lateral/u);
});

test("Buscar ajustes realza densidad y no guarda hasta aplicar",()=>{
 let saves=0;
 const panel=createNocturnoSettingsPage({...visual,facts,rows:()=>15,current:()=>true,close(){},
  keys:new KeybindingsManager(TUI_KEYBINDINGS),
  async save(){saves++;return facts;},
 });
 panel.handleInput("/");
 for(const key of "densidad")panel.handleInput(key);
 const text=panel.render(42).join("\n");
 assert.match(text,/Buscar › densidad/u);
 assert.match(text,/› Densidad del panel/u);
 assert.doesNotMatch(text,/Posición del panel/u);
 panel.handleInput("\r");
 assert.match(panel.render(42).join("\n"),/Compacta/u);
 panel.handleInput("\x1b");panel.handleInput("\x1b");
 assert.match(panel.render(42).join("\n"),/Posición del panel/u);
 assert.equal(saves,0);
});

test("Diagnosticar sólo lee al abrir y descarta resultados tardíos o ajenos",async()=>{
 let calls=0,closed=0,current=true,rows=12;
 let deliver:((value:readonly {name:string;state:"warn"|"fail";detail:string}[])=>void)|undefined;
 const panel=createNocturnoSettingsPage({...visual,facts,rows:()=>rows,current:()=>current,close:()=>closed++,
  keys:new KeybindingsManager(TUI_KEYBINDINGS),
  async save(){return assert.fail("Diagnosticar no guarda");},
  diagnose:()=>{calls++;return new Promise(resolve=>{deliver=resolve;});},
 });
 const draw=(columns:number)=>{
  const frame=panel.render(columns);
  assert.equal(frame.length,rows);assert.ok(frame.every(line=>visibleWidth(line)===columns));
  return frame.join("\n");
 };
 assert.match(draw(58),/Diagnosticar/u);assert.equal(calls,0);
 panel.handleInput("/");
 for(const key of "diagnosticar")panel.handleInput(key);
 draw(58);assert.equal(calls,0);panel.handleInput("\r");panel.handleInput("\r");assert.equal(calls,1);
 assert.match(draw(58),/Comprobando/u);
 deliver?.([{name:"skill-registry",state:"warn",detail:"NO MOSTRAR"},
  {name:"profiles",state:"fail",detail:"NO MOSTRAR"},{name:"NO MOSTRAR",state:"fail",detail:"NO MOSTRAR"}]);await tick();
 const report=draw(58);
 assert.match(report,/Registro de skills observado: Aviso/u);
 assert.match(report,/Perfiles: Fallo/u);assert.doesNotMatch(report,/NO MOSTRAR/u);
 rows=5;draw(42);panel.handleInput("\x1b[B");
 assert.match(draw(42),/Registro de skills observado: Aviso/u);
 panel.handleInput("\x1b");rows=12;draw(58);
 const target={x:2,y:2,screenX:2,screenY:2,width:58,height:rows,button:"left",shift:false,alt:false,ctrl:false} as const;
 panel.handleMouse({...target,type:"press"});assert.equal(calls,1);
 panel.handleMouse({...target,type:"click"});assert.equal(calls,2);
 panel.handleInput("\x1b");deliver?.([]);await tick();assert.match(draw(58),/Diagnosticar/u);
 panel.handleInput("\r");assert.equal(calls,3);
 current=false;deliver?.([]);await tick();assert.equal(closed,1);
 assert.doesNotMatch(draw(58),/Comprobaciones locales/u);
});

test("Preferencias de comunicación y presentación sólo guardan tras confirmar; Atajos es un acceso",async()=>{
 let opened=0;
 const settings={...facts,language:{value:"en",source:"observed",locked:"El idioma está fijado por ASEN_LANG."},
  presentation:{value:"compact",source:"observed"},persona:{value:"professional",source:"default"}} satisfies NocturnoSettingsFacts;
 const saved:[string,string][]=[];
 const panel=createNocturnoSettingsPage({...visual,facts:settings,rows:()=>24,current:()=>true,close(){},
  openKeymaps:()=>opened++,async save(setting,value){saved.push([setting,value]);return {...settings,[setting]:{value,source:"saved"}};}});
 const draw=()=>panel.render(105);
 const click=(needle:string)=>{
  const y=draw().findIndex(row=>row.includes(needle));assert.ok(y>=0,needle);
  panel.handleMouse({type:"click",x:4,y,screenX:4,screenY:y,height:24,width:105,button:"left",shift:false,alt:false,ctrl:false});
 };
 click("Idioma: Inglés");
 assert.match(draw().join("\n"),/fijado por ASEN_LANG/u);
 assert.equal(saved.length,0);
 click("Estilo de respuesta: Profesional");
 click("Sencillo");
 assert.match(draw().join("\n"),/Profesional → Sencillo/u);
 assert.equal(saved.length,0);
 click("Cancelar");panel.handleInput("\u001b");draw();
 assert.equal(saved.length,0);
 click("Presentación: Compacta");click("Completa");click("Guardar cambio");await tick();
 assert.deepEqual(saved,[["presentation","complete"]]);
 assert.match(draw().join("\n"),/Presentación: Completa/u);
 click("Atajos de teclado");assert.equal(opened,1);
});

test("Ajustes sólo abre Permisos con selección explícita sin llamar a guardar",()=>{
 let opened=0;
 const panel=createNocturnoSettingsPage({...visual,facts,rows:()=>24,current:()=>true,close(){},
  openPermissions:()=>opened++,async save(){return assert.fail("abrir permisos no modifica una preferencia");}});
 const y=panel.render(105).findIndex(row=>row.includes("Permisos de la sesión"));
 assert.ok(y>=0);
 const point={x:4,y,screenX:4,screenY:y,height:24,width:105,button:"left",shift:false,alt:false,ctrl:false} as const;
 panel.handleMouse({...point,type:"press"});
 assert.equal(opened,0);
 panel.handleMouse({...point,type:"click"});
 assert.equal(opened,1);
});
