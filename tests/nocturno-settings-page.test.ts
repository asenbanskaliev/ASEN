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
