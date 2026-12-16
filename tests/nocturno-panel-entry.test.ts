import test from "node:test";
import assert from "node:assert/strict";
import type {TuiMouseEvent} from "@earendil-works/pi-tui";
import {createPanelEntry} from "../src/runtime/ui/m1-readonly-rail.js";
import {visibleWidth} from "../src/runtime/responsive-layout.js";

test("el acceso visual sólo abre al hacer clic dentro del botón vivo",()=>{
 let visible=true,opened=0;
 const entry=createPanelEntry({todos:[],agents:[],jobs:[]},()=>visible,()=>{opened++;});
 const mouse=(type:TuiMouseEvent["type"],x=1,y=0,button:TuiMouseEvent["button"]="left")=>
  entry.handleMouse({type,x,y,button} as TuiMouseEvent);
 assert.equal(mouse("click"),undefined,"nunca accionar con coordenadas sin dibujo");
 assert.deepEqual(entry.render(6),[]);
 assert.ok(entry.render(35)[0]?.startsWith("[Panel]"));
 assert.ok(visibleWidth(entry.render(35)[0]!)<=35);
 assert.equal(mouse("press"),undefined);
 assert.equal(mouse("drag"),undefined);
 assert.equal(mouse("click",1,0,"right"),undefined);
 assert.equal(mouse("click",7),undefined);
 assert.equal(mouse("click",1,1),undefined);
 assert.deepEqual(mouse("click"),{handled:true});
 assert.equal(opened,1);
 visible=false;
 assert.equal(mouse("click"),undefined,"no usa una fila tapada por el lateral");
 visible=true;entry.dispose();
 assert.equal(mouse("click"),undefined,"no usa una fila destruida");
 assert.equal(opened,1);
});
