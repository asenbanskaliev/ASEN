import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {visibleWidth} from "@earendil-works/pi-tui";
import {parseNumberedDiff,printNumberedDiffRow} from "../src/runtime/ui/nocturno-numbered-diff.js";
import {createNocturnoChangesPage} from "../src/runtime/ui/nocturno-changes-page.js";
import {previewWorkspaceFileDiff} from "../src/runtime/ui/git-diff-preview.js";

test("los rangos no numeran cabeceras, truncados, combinados ni el marcador de EOF",()=>{
 const source=["--- a/x","+++ b/x","@@ -6,2 +6,2 @@ demo","---- texto","++++ texto"," igual","\\ No newline at end of file",
  "… final","@@@ -10,1 -10,1 +10,1 @@@","+conflicto",
  "@@ -0,0 +1 @@","+primera","@@ -7 +0,0 @@","-séptima","@@ -0 +0,0 @@","+inválida"];
 const diff=parseNumberedDiff(source);
 assert.deepEqual(diff.hunks,[2,10,12]);
 assert.deepEqual(diff.rows[3],{text:"---- texto",mark:"-",previous:6});
 assert.deepEqual(diff.rows[4],{text:"++++ texto",mark:"+",next:6});
 assert.deepEqual(diff.rows[5],{text:" igual",mark:" ",previous:7,next:7});
 for(const x of [0,1,6,7,8,9,14,15])assert.deepEqual(diff.rows[x],{text:source[x]});
 assert.equal(diff.rows[11]?.next,1);
 assert.equal(diff.rows[13]?.previous,7);
 const huge="@@ -9999999999999999999999 +2 @@";
 assert.deepEqual(parseNumberedDiff([huge,"-x"]).hunks,[]);
 const long=parseNumberedDiff(["@@ -1234567890123 +7,0 @@","-x"]);
 assert.equal(printNumberedDiffRow(long.rows[1]!,long.digits,14),"-x");
});
test("un Git real comprueba coordenadas y recorre siete bloques sin lecturas extra ni cambio del diff por defecto",t=>{
 const cwd=mkdtempSync(join(tmpdir(),"asen-git-diff-hunks-"));
 t.after(()=>rmSync(cwd,{recursive:true,force:true}));
 const git=(...args:string[])=>execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
 const before=Array.from({length:110},(_,i)=>"Línea original "+(i+1)),after=[...before];
 const changed=[5,20,35,50,65,80,95];
 for(const index of changed)after[index]="Línea cambiada "+(index+1);
 git("init","-q");const file=join(cwd,"codigo.txt");
 writeFileSync(file,before.join("\n")+"\n");
 git("add","codigo.txt");git("-c","user.name=ASEN","-c","user.email=demo@example.invalid","commit","-qm","Base visual");
 writeFileSync(file,after.join("\n")+"\n");
 const statuses=git("status","--short");
 const source=previewWorkspaceFileDiff(cwd,"codigo.txt").lines;
 const parsed=parseNumberedDiff(source);
 assert.equal(parsed.hunks.length,7);
 let coordinates=0;
 for(const row of parsed.rows){
  if(row.previous!==undefined){assert.equal(before[row.previous-1],row.text.slice(1));coordinates++;}
  if(row.next!==undefined){assert.equal(after[row.next-1],row.text.slice(1));coordinates++;}
 }
 assert.equal(coordinates,98);
 for(const width of [42,58,105,130,160]){
  let count=0,current=true,closed=0;
  const page=createNocturnoChangesPage(["M codigo.txt"],{
   theme:{fg:(_tone,s)=>s,bg:(_tone,s)=>s,bold:s=>s},
   keys:{matches:(data,key)=>data===({ "tui.select.confirm":"\r","tui.select.cancel":"\x1b"} as Record<string,string>)[key]},
   rows:()=>15,current:()=>current,redraw(){},close:()=>{closed++;},total:1,
   read:()=>{count++;return source;},
  });
  page.render(width);page.handleInput("]");assert.equal(count,0);
  page.handleInput("\r");let layout=page.render(width);
  assert.ok(layout.every(row=>visibleWidth(row)===width));
  for (const index of parsed.hunks){
   page.handleInput("]"); layout=page.render(width);
   assert.ok(layout[2]?.includes(source[index]!),"El salto queda arriba y puede verse el último bloque");
  }
  page.handleInput("\x1b[B");
  assert.ok(page.render(width)[2]?.includes(source[parsed.hunks.at(-1)!]!),"Al final no retrocede al pulsar abajo");
  page.handleInput("[");assert.ok(page.render(width)[2]?.includes(source[parsed.hunks.at(-2)!]!));
  for(let i=0;i<5;i++)page.handleInput("[");
  assert.ok(page.render(width)[2]?.includes(source[parsed.hunks[0]!]!));
  const original=page.render(width).slice(2,-1);
  page.handleInput("l");assert.notDeepEqual(page.render(width).slice(2,-1),original);
  page.handleInput("l");assert.deepEqual(page.render(width).slice(2,-1),original);
  assert.equal(count,1);
  current=false;page.handleInput("]");assert.equal(closed,1);
 }
 assert.equal(git("status","--short"),statuses);
});
