import test from "node:test";
import assert from "node:assert/strict";
import {visibleWidth} from "@earendil-works/pi-tui";
import {projectNocturnoActivity,projectNocturnoPlan} from "../src/runtime/ui/nocturno-plan-activity.js";
import {createNocturnoInspectionPage} from "../src/runtime/ui/nocturno-inspection-page.js";
import {createNativeWorkPanel} from "../src/runtime/ui/native-work-panel.js";
import type {AsenPanelSnapshot} from "../src/runtime/ui/ide-panel.js";

const scope={projectId:"/proyecto",sessionId:"prueba"},at="2026-12-10T12:06:00.000Z";
const row=(taskId:string,title:string,state:AsenPanelSnapshot["todos"][number]["current"]["state"],dependsOn:string[]=[])=>({
 taskId,title,dependsOn,events:[],current:{...scope,taskId,state,at,revision:1},
});
const sessionAgent=(id:string,state:AsenPanelSnapshot["agents"][number]["state"])=>({
 id,role:"explorer",owner:{kind:"user" as const,id:"NO MOSTRAR PROPIETARIO"},createdAt:at,updatedAt:at,summary:"NO MOSTRAR RESUMEN",
 ...scope,state,
});
const snapshot:AsenPanelSnapshot={todosObserved:true,todos:[
 row("a","Leer ajustes","running"),row("b","Leer pruebas","planned"),
 row("c","Combinar lecturas","planned",["a","b","otra"]),row("d","Verificar permisos","blocked"),
 row("e","Confirmar referencia","done"),{...row("otra","TAREA AJENA","done"),current:{...scope,taskId:"otra",state:"done",at,revision:1,sessionId:"otra"}},
 ],agents:[sessionAgent("lector-a","running"),sessionAgent("lector-b","queued"),sessionAgent("lector-c","interrupted"),
   {...sessionAgent("AGENTE AJENO","running"),projectId:"/otro"}],
 jobs:[{...scope,id:"proceso-1",command:"NO MOSTRAR COMANDO",args:["NO MOSTRAR ARGUMENTOS"],mode:"background",state:"running",createdAt:at,
  updatedAt:at,exitCode:null,eventCount:11,tail:Array.from({length:11},(_,i)=>"Línea retenida "+i)},
  {id:"TRABAJO AJENO",projectId:"/otro",sessionId:scope.sessionId,command:"oculto",mode:"monitor",state:"running",createdAt:at,
   updatedAt:at,exitCode:null,eventCount:0,tail:[]}],
};
const options={theme:{fg:(_tone:any,line:string)=>line,bg:(_tone:any,line:string)=>line,bold:(line:string)=>line},
 keys:{matches:(data:string,key:string)=>data==="\r"&&key==="tui.select.confirm"},current:()=>true,redraw(){},close(){}};

test("Plan prioriza bloqueos y ejecución, y no inventa aprobación, dependencia ni alcance",()=>{
 const before=structuredClone(snapshot),plan=projectNocturnoPlan(snapshot,scope).groups[0]!;
 assert.deepEqual(plan.rows.map(r=>r.label),[
  "Bloqueada · Verificar permisos","En ejecución · Leer ajustes","Planificada · Leer pruebas",
  "Planificada · Combinar lecturas","Terminada · Confirmar referencia",
 ]);
 const details=plan.rows[3]!.lines.join("\n");
 for(const cue of ["dependencias pendientes","Leer ajustes","Leer pruebas","Dependencia sin estado observado"])
  assert.ok(details.includes(cue),cue);
 assert.doesNotMatch(JSON.stringify(plan),/TAREA AJENA|autorizada|lista para ejecutar/u);
 const completed=[row("a","Lectura ejecutada","succeeded"),row("b","Lectura terminada","done"),
  row("c","Combinar lecturas","planned",["a","b","no-observada"])];
 const ready=projectNocturnoPlan({...snapshot,todos:completed},scope).groups[0]!.rows.find(r=>r.label.includes("Combinar"))!.lines;
 assert.match(ready[1]!,/estado parcial/u);
 assert.doesNotMatch(ready[1]!,/dependencias pendientes/u);
 assert.ok(ready.some(line=>line.includes("Pendiente de revisión")),"succeeded cumple la dependencia sin declarar revisión");

 assert.equal(projectNocturnoPlan({...snapshot,activityUnavailable:true},scope).groups[0]!.rows.length,0);
 assert.match(projectNocturnoPlan({...snapshot,todosObserved:false},scope).groups[0]!.summary,/no disponible/u);
 assert.deepEqual(snapshot,before);
});

test("Actividad no mezcla ámbitos ni filtra resultados o comandos; distingue espera e interrupción",()=>{
 const [agents,jobs]=projectNocturnoActivity(snapshot,scope,"agents",true).groups;
 assert.deepEqual(agents.rows.map(r=>r.label),["En ejecución · Explorador · lector-a","En espera · Explorador · lector-b","Interrumpido · Explorador · lector-c"]);
 assert.match(agents.summary,/Hijos enlazados: sin observación/u);
 const serialized=JSON.stringify([agents,jobs]);
 assert.doesNotMatch(serialized,/AJENA|AJENO|NO MOSTRAR|retenida 0/u);
 assert.match(serialized,/retenida 10/u);
 assert.equal(projectNocturnoActivity(snapshot,scope,"jobs",false).initial,1);
 assert.match(projectNocturnoActivity(snapshot,scope,"agents",false).groups[0].summary,/no disponible/u);
});

test("La página conserva selección al estrechar y cambiar pestaña, sin ejecutar ni mostrar ámbito viejo",()=>{
 let height=23,closed=0,current=true;
 const page=createNocturnoInspectionPage(projectNocturnoActivity(snapshot,scope,"agents",true),
  {...options,rows:()=>height,current:()=>current,close:()=>closed++});
 const fit=(width:number)=>{
  const lines=page.render(width);
  assert.equal(lines.length,height);
  assert.ok(lines.every(line=>visibleWidth(line)===width));
  return lines;
 };
 fit(160);page.handleInput("\x1b[B");
 const wide=fit(105),y=wide.findIndex(line=>line.includes("En espera")&&line.includes("lector-b"));
 assert.ok(y>0);
 const mouse={x:4,y,screenX:4,screenY:y,width:105,height,button:"left",shift:false,alt:false,ctrl:false} as const;
 page.handleMouse({...mouse,type:"press"});
 assert.doesNotMatch(fit(105).join("\n"),/Registro: lector-b/u);
 page.handleMouse({...mouse,type:"drag"});
 assert.doesNotMatch(fit(105).join("\n"),/Registro: lector-b/u);
 page.handleMouse({...mouse,type:"click"});
 assert.match(fit(105).join("\n"),/Registro: lector-b/u);
 page.handleInput("\t");
 assert.match(fit(105).join("\n"),/proceso-1/u);
 page.handleInput("\t");
 height=15;fit(58);
 assert.match(fit(42).join("\n"),/Registro: lector-b/u);
 page.handleInput("\x1b");
 assert.match(fit(42).join("\n"),/› En espera · Explorador · lector-b/u);
 current=false;
 assert.doesNotMatch(fit(42).join("\n"),/lector-b/u);
 page.handleInput("\r");assert.equal(closed,1);
});

test("Clic sobre Abrir Plan y teclado en Jobs sólo piden navegación al host",()=>{
 const sections:string[]=[];
 const panel=()=>createNativeWorkPanel(snapshot,{requestRender(){},close(){},terminalRows:()=>40,pointer:true,openWorkPage:s=>sections.push(s)});
 const p=panel(),y=p.render(105).findIndex(line=>line.includes("Abrir Plan"));
 assert.ok(y>0);
 const mouse={x:4,y,screenX:4,screenY:y,width:105,height:36,button:"left",shift:false,alt:false,ctrl:false} as const;
 p.handleMouse({...mouse,type:"press"});p.handleMouse({...mouse,type:"drag"});assert.deepEqual(sections,[]);
 p.handleMouse({...mouse,type:"click"});p.handleMouse({...mouse,type:"click"});assert.deepEqual(sections,["TODOS"]);
 const keys=panel();keys.handleInput("\t");keys.handleInput("\r");assert.deepEqual(sections,["TODOS","JOBS"]);
});
