import test from "node:test";
import assert from "node:assert/strict";
import {KeybindingsManager,TUI_KEYBINDINGS,visibleWidth} from "@earendil-works/pi-tui";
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
 keys:new KeybindingsManager(TUI_KEYBINDINGS),current:()=>true,redraw(){},close(){}};

test("Plan separa decisión, espera y cerradas sin conceder autorización",()=>{
 const before=structuredClone(snapshot),[plan,closed]=projectNocturnoPlan(snapshot,scope).groups;
 assert.deepEqual(plan.rows.map(r=>r.label),[
  "Bloqueada · Verificar permisos","En ejecución · Leer ajustes","Siguiente · Leer pruebas",
  "En espera · Combinar lecturas",
 ]);
 assert.deepEqual(closed?.rows.map(r=>r.label),["Terminada · Confirmar referencia"]);
 assert.match(plan.summary,/Siguiente: Leer pruebas/u);
 const details=plan.rows[3]!.lines.join("\n");
 for(const cue of ["dependencias pendientes","Leer ajustes","Leer pruebas","Dependencia sin estado observado"])
  assert.ok(details.includes(cue),cue);
 assert.doesNotMatch(JSON.stringify(plan),/TAREA AJENA|autorizada|lista para ejecutar/u);
 const completed=[row("a","Lectura ejecutada","succeeded"),row("b","Lectura terminada","done"),
  row("c","Combinar lecturas","planned",["a","b","no-observada"])];
 const next=projectNocturnoPlan({...snapshot,todos:completed},scope).groups[0]!;
 const waiting=next.rows.find(r=>r.label.includes("Combinar"))!;
 assert.match(waiting.label,/Por verificar/u);
 assert.match(waiting.lines[1]!,/estado parcial/u);
 assert.doesNotMatch(waiting.lines[1]!,/dependencias pendientes/u);
 assert.ok(waiting.lines.some(line=>line.includes("Pendiente de revisión")),"succeeded cumple la dependencia sin declarar revisión");
 assert.doesNotMatch(next.summary,/Siguiente:/u);

 const available=projectNocturnoPlan({...snapshot,todos:[...completed,row("d","Siguiente real","planned",["a","b"])]},scope);
 assert.match(available.groups[0].summary,/Siguiente: Siguiente real/u);
 assert.equal(available.groups[0].rows.filter(r=>r.label.startsWith("Siguiente ·")).length,1);
 assert.equal(projectNocturnoPlan({...snapshot,activityUnavailable:true},scope).groups[0]!.rows.length,0);
 assert.match(projectNocturnoPlan({...snapshot,todosObserved:false},scope).groups[0]!.summary,/no disponible/u);
 assert.deepEqual(snapshot,before);
});

test("El detalle de Plan distingue el motivo y mantiene las cerradas en otra pestaña",()=>{
 const plan=projectNocturnoPlan(snapshot,scope);
 const page=createNocturnoInspectionPage(plan,{...options,rows:()=>15});
 for(const width of [160,105,58,42]){
  let frame=page.render(width);
  assert.ok(frame.every(line=>visibleWidth(line)===width));
  assert.doesNotMatch(frame.join("\n"),/Confirmar referencia/u);
  page.handleInput("\t");frame=page.render(width);
  assert.match(frame.join("\n"),/Confirmar referencia/u);
  page.handleInput("\t");
 }
});

test("Actividad no mezcla ámbitos ni filtra resultados o comandos; distingue espera e interrupción",()=>{
 const [agents,jobs]=projectNocturnoActivity(snapshot,scope,"agents",true).groups;
 assert.deepEqual(agents.rows.map(r=>r.label),["Interrumpido · Explorador · lector-c","En ejecución · Explorador · lector-a","En espera · Explorador · lector-b"]);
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
 fit(160);page.handleInput("\x1b[B");page.handleInput("\x1b[B");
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
 assert.match(fit(105).join("\n"),/retenida 10/u);
 assert.doesNotMatch(fit(58).join("\n"),/retenida/u);
 page.handleInput("\r");assert.match(fit(58).join("\n"),/retenida/u);
 page.handleInput("\x1b");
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

test("Fuzz reproducible de Plan: Unicode, controles, dependencias parciales y redimensionado",()=>{
 let seed=18042;
 const rnd=(n:number)=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 const states=["blocked","planned","running","succeeded","done","cancelled"] as const;
 const pieces=["Verificar 👩‍💻", "東京", "cafe\u0301", "\x1b[31m", "\u202e", "\u009b31m"," "];
 for(let i=0;i<120;i++){
  const todos=Array.from({length:12},(_,j)=>row("t"+j,Array.from({length:1+rnd(10)},()=>pieces[rnd(pieces.length)]).join(""),
   states[rnd(states.length)]!,rnd(2)?["t"+rnd(14)]:[]));
  const result=projectNocturnoPlan({...snapshot,todos},scope);
  const knownOpen=result.groups[0].rows.map(r=>r.label).filter(l=>l.startsWith("Siguiente ·"));
  assert.ok(knownOpen.length<=1);
  let rows=10+rnd(16);
  const pane=createNocturnoInspectionPage(result,{...options,rows:()=>rows});
  for(const width of [160,105,58,42]){
   const lines=pane.render(width);
   assert.equal(lines.length,rows);
   assert.ok(lines.every(line=>visibleWidth(line)===width&&!/[\x1b\u009b\u202e]/u.test(line)));
   pane.handleInput(i%2?"\t":"\x1b[B");
   rows=10+rnd(16);
  }
 }
});

test("Trabajos muestra la última línea con un gesto a 42×9, sin perder procedencia",()=>{
 const done={...snapshot.jobs[0]!,state:"completed" as const, exitCode:0,recoveredAt:at};
 const projected=projectNocturnoActivity({...snapshot,jobs:[done,snapshot.jobs[1]!]},scope,"jobs",true);
 const row=projected.groups[1]!.rows[0]!;
 assert.match(row.label,/Histórico · Terminado/u);
 assert.match(projected.groups[1]!.summary,/0 activos/u);
 assert.ok(row.lines.includes("Código de salida: 0"));
 assert.doesNotMatch(JSON.stringify(projected),/NO MOSTRAR|AJENO|retenida 0/u);
 const page=createNocturnoInspectionPage(projected,{...options,rows:()=>9});
 page.render(42);
 page.handleInput("\r");
 const frame=page.render(42);
 assert.equal(frame.length,9);
 assert.ok(frame.every(line=>visibleWidth(line)===42));
 assert.match(frame.join("\n"),/Salida retenida · reciente primero/u);
 assert.match(frame.join("\n"),/Línea retenida 10/u);
 assert.ok(row.lines.indexOf("  Línea retenida 10")<row.lines.indexOf("  Línea retenida 9"));
});

test("Plan conserva el motivo y separa revisión, cierre y dependientes observados",()=>{
 const blocked=row("r","Preparar índice","blocked");
 const tasks=[
  {...blocked,current:{...blocked.current,reason:"\u001b[33mFalta definir la zona horaria.\u001b[0m"}},
  row("linked","Combinar lecturas","planned",["r"]),
  row("review","Prueba ejecutada","succeeded"),
  row("done","Referencia contrastada","done"),
  row("cancel","Consulta duplicada","cancelled"),
  {...row("alien","DEPENDIENTE AJENA","planned",["r"]),current:{...scope,taskId:"alien",state:"planned" as const,at,revision:1,sessionId:"ajena"}},
 ];
 const [open,closed]=projectNocturnoPlan({...snapshot,todos:tasks},scope).groups;
 assert.match(open.summary,/1 por revisar/u);
 assert.match(open.summary,/1 planificada/u);
 assert.match(closed!.summary,/1 terminada · 1 cancelada/u);
 assert.match(open.rows[0]!.lines.slice(0,4).join("\n"),/Motivo registrado: Falta definir la zona horaria/u);
 assert.match(open.rows[0]!.lines.join("\n"),/Dependen de esta tarea · 1\n  · Combinar lecturas · Planificada/u);
 assert.doesNotMatch(JSON.stringify(open),/DEPENDIENTE AJENA|Subtarea|\\u001b/u);
 assert.match(open.rows[1]!.label,/Pendiente de revisión/u);
 assert.deepEqual(closed!.rows.map(x=>x.label),["Terminada · Referencia contrastada","Cancelada · Consulta duplicada"]);
 for(const width of [42,58]){
  const page=createNocturnoInspectionPage({title:"Plan",groups:[open,closed!]},{...options,rows:()=>12});
  page.render(width);page.handleInput("\r");
  const frame=page.render(width);
  assert.ok(frame.every(line=>visibleWidth(line)===width));
  const content=frame.join("\n");
  assert.match(content,/Motivo registrado: Falta definir la zona\s+horaria/u);
  assert.match(content,/Dependen de esta tarea/u);
  assert.doesNotMatch(content,/Todo:/u,"el identificador técnico queda debajo del primer vistazo");
 }
});

test("Actividad no presenta una parada solicitada como terminación observada",()=>{
 const stopped={...snapshot.jobs[0]!,state:"stopped" as const,exitCode:null};
 const activity=projectNocturnoActivity({...snapshot,jobs:[stopped]},scope,"jobs",true);
 const job=activity.groups[1]!.rows[0]!;
 assert.match(job.label,/Parada solicitada/u);
 assert.doesNotMatch(job.label,/Detenido|Terminado/u);
});

test("Plan indica sólo la espera observada de lecturas ya delegadas",()=>{
 const read=(id:string,title:string)=>({
  ...row(id,title,"running"),requestId:"asen-plan:"+id,plan:{role:"explorer" as const,skillPaths:[],skillSelection:{phase:"explore" as const}},
 });
 const local=read("lectura","Explorar cambios de configuración");
 const other=read("fondo","Buscar referencia");
 const dep=row("espera","Aplicar decisión", "planned",["lectura","no-observada"]);
 const snapshotBefore={...snapshot,todos:[local,other,dep,
  row("cerrada","Sin espera real","done",["fondo"]),
  {...row("ajena","AJENA","planned",["fondo"]),current:{...scope,taskId:"ajena",state:"planned" as const,at,revision:1,projectId:"/ajeno"}},
  {...row("simil", "Referencia manual","running"),plan:{role:"explorer" as const,skillPaths:[]}},
 ]};
 const plan=projectNocturnoPlan(snapshotBefore,scope);
 const items=plan.groups[0].rows;
 const detailed=(name:string)=>items.find(r=>r.label.includes(name))!.lines.join("\n");
 assert.match(detailed("Explorar"),/1 tarea planificada espera esta lectura/u);
 assert.match(detailed("Explorar"),/Plazo sin confirmar/u);
 assert.match(detailed("Buscar"),/Ninguna tarea planificada espera esta lectura/u);
 assert.doesNotMatch(detailed("Buscar"),/independiente|AJENA/u);
 assert.match(detailed("Aplicar"),/Espera 1 lectura en ejecución/u);
 assert.match(detailed("Aplicar"),/estado parcial/u);
 assert.doesNotMatch(detailed("Referencia manual"),/Plazo sin confirmar|espera esta lectura/u);
 const reviewed={...local,current:{...local.current,state:"succeeded" as const}};
 const after=projectNocturnoPlan({...snapshotBefore,todos:[reviewed,dep]},scope);
 assert.match(after.groups[0].rows[0]!.label,/Pendiente de revisión/u);
 assert.doesNotMatch(after.groups[0].rows[0]!.lines.join("\n"),/Plazo sin confirmar|espera esta lectura/u);
 assert.doesNotMatch(after.groups[0].rows[1]!.lines.join("\n"),/Espera 1 lectura/u);
 assert.equal(after.groups[1]!.rows.length,0,"succeeded no se incluye en Terminadas");
 for(const width of [42,58]){
  const page=createNocturnoInspectionPage(plan,{...options,rows:()=>12});
  page.render(width);page.handleInput("\r");
  const frame=page.render(width);
  assert.match(frame.join("\n"),/1 tarea planificada espera esta lectura/u);
  assert.match(frame.join("\n"),/Plazo sin confirmar/u);
  assert.ok(frame.every(line=>visibleWidth(line)===width));
 }
});
