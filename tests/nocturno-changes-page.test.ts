import assert from "node:assert/strict";
import test from "node:test";
import {visibleWidth,type TuiMouseEvent} from "@earendil-works/pi-tui";
import {createNocturnoChangesPage} from "../src/runtime/ui/nocturno-changes-page.js";
function fixture(labels=["M archivo-a.txt","?? archivo-b.txt"],roots?:readonly {id:number;label:string}[]){
 let current=true,rows=12,closed=0;
 const read:number[]=[];
 const page=createNocturnoChangesPage(labels,{
  theme:{fg:(_tone,s)=>s,bg:(_tone,s)=>s,bold:s=>s},
  keys:{matches:(data,key)=>data===({"tui.select.confirm":"\r","tui.select.cancel":"\x1b"} as Record<string,string>)[key]},
  rows:()=>rows,current:()=>current,redraw(){},close:()=>{closed++;},total:labels.length,...(roots?{roots}:{}),
  read:index=>{read.push(index);return ["Vista "+index,...Array.from({length:60},(_,i)=>"+línea "+i)];},
 });
 const mouse=(x:number,y:number,type:TuiMouseEvent["type"],wheelDelta?:number)=>page.handleMouse({
  x,y,screenX:x,screenY:y,width:130,height:rows,type,button:"left",shift:false,alt:false,ctrl:false,
  ...(wheelDelta===undefined?{}:{wheelDelta}),
 });
 return {page,read,mouse,setRows:(n:number)=>{rows=n;},expired:()=>{current=false;},closed:()=>closed};
}

test("ancho amplio: lado izquierdo y diff explícito, sin leer al dibujar o mover el foco",()=>{
 const f=fixture(),{page}=f;
 let view=page.render(130).join("\n");
 assert.match(view,/archivo-a.txt.*│ Elige un archivo/u);
 page.handleInput("\x1b[B");page.render(130);assert.deepEqual(f.read,[]);
 page.handleInput("\r");view=page.render(130).join("\n");
 assert.deepEqual(f.read,[1]);
 assert.match(view,/archivo-a.txt.*│Vista 1/u);
 page.handleInput("\x1b[6~");assert.match(page.render(130).join("\n"),/línea 10/u);
 page.handleInput("\t");page.handleInput("\x1b[A");
 assert.doesNotMatch(page.render(130).join("\n"),/Vista 1/u);
 assert.deepEqual(f.read,[1]);
});

test("pantalla estrecha: abrir a la derecha lógica y volver al índice con la misma selección",()=>{
 const f=fixture(),{page}=f;
 page.render(58);page.handleInput("\x1b[B");page.handleInput("\r");
 let view=page.render(58).join("\n");
 assert.match(view,/Vista 1/u);assert.doesNotMatch(view,/archivo-a.txt/u);
 page.handleInput("\x1b");
 view=page.render(58).join("\n");
 assert.match(view,/› \?\? archivo-b.txt/u);
 assert.doesNotMatch(view,/Vista 1/u);
 page.handleInput("\x1b");assert.equal(f.closed(),1);
});

test("ratón: ni press ni drag abren; una sola vista por clic y ámbito viejo no revela diffs",()=>{
 const f=fixture(),{page}=f;
 page.render(130);f.mouse(5,3,"press");f.mouse(5,3,"drag");assert.deepEqual(f.read,[]);
 f.mouse(5,3,"click");assert.deepEqual(f.read,[1]);
 f.expired();
 assert.doesNotMatch(page.render(130).join("\n"),/archivo|Vista 1/u);
 f.mouse(5,3,"click");
 assert.deepEqual(f.read,[1]);assert.equal(f.closed(),1);
});

test("índice vacío y medidas extremas siguen rellenando exactamente la superficie",()=>{
 const f=fixture([]);
 for(const rows of [1,2,4,8,14,24,44]){
  f.setRows(rows);
  for(const columns of [1,8,14,26,42,58,105,110,160]){
   const lines=f.page.render(columns);
   assert.equal(lines.length,rows);assert.ok(lines.every(row=>visibleWidth(row)===columns),`${columns} × ${rows}`);
  }
 }
 f.page.handleInput("\r");assert.deepEqual(f.read,[]);
 assert.match(f.page.render(120).join("\n"),/Sin cambios observados/u);
});

test("Cambios conserva una raíz identificable cuando dos worktrees comparten un archivo largo",()=>{
 const filename="src/modulo-con-un-nombre-muy-largo/segundo-nivel/seguimiento.txt";
 const f=fixture(["M "+filename,"M "+filename],[{id:1,label:"repo"},{id:2,label:"tarea-activa"}]);
 for(const width of [160,105,58,42]){
  const lines=f.page.render(width);
  assert.ok(lines.some(line=>line.includes("#1")&&line.includes("seguimiento.txt")&&line.includes("[repo]")));
  assert.ok(lines.some(line=>line.includes("#2")&&line.includes("seguimiento.txt")&&line.includes("[tarea-activa]")));
  assert.ok(lines.every(line=>visibleWidth(line)===width));
 }
 f.page.handleInput("\x1b[B");f.page.handleInput("\r");
 assert.deepEqual(f.read,[1]);
 assert.match(f.page.render(42)[1]??"",/#2.*seguimiento.txt.*tarea-activa/u);
 assert.match(f.page.render(42).at(-1)??"",/Esc Índice/u);
});
