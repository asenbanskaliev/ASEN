import path from "node:path";
import {performance} from "node:perf_hooks";
import assert from "node:assert/strict";
import {inspectRegisteredCommands} from "../src/runtime/ui/command-palette.js";
import {createNocturnoSkillsPage,projectSkillPage} from "../src/runtime/ui/nocturno-skills-page.js";

// Misma fuente de comandos y metadatos; compara proyecciones, no un arranque Pi.
const measure=(fn:()=>unknown)=>{const start=performance.now();fn();return performance.now()-start;};
const percentiles=(times:number[])=>{
 times.sort((a,b)=>a-b);
 return {medianaMs:+times[Math.floor(times.length/2)]!.toFixed(3),
  p95Ms:+times[Math.ceil(times.length*.95)-1]!.toFixed(3)};
};
const theme={bg:(_role:string,text:string)=>text,fg:(_role:string,text:string)=>text,bold:(text:string)=>text};
const keys={matches:()=>false};
for(const count of [29,200,512]){
 const entries=Array.from({length:count},(_,i)=>({name:"skill-"+i,
  path:path.resolve("proyecto","skill-"+i,"SKILL.md"),description:"Planificación, revisión y pruebas 👩‍💻 · módulo "+i,
  scope:"project" as const,sourceId:"proyecto"}));
 const commands=entries.map(e=>({name:"skill:"+e.name,source:"skill",description:e.description,sourceInfo:{path:e.path,scope:"project"}}));
 const old=()=>inspectRegisteredCommands(()=>commands);
 const fresh=()=>projectSkillPage(()=>commands,{entries,skipped:[]});
 assert.equal(old().entries.length,Math.min(64,count));
 assert.equal(fresh().rows.length,count);
 const a:number[]=[],b:number[]=[],small:number[]=[],large:number[]=[];
 for(let index=0;index<160;index++){
  let previous:number,next:number;
  if(index%2===0){previous=measure(old);next=measure(fresh);}
  else{next=measure(fresh);previous=measure(old);}
  const model=fresh(),page=createNocturnoSkillsPage(model,{theme,keys,rows:()=>24,current:()=>true,redraw(){},complete(){}});
  const compact=measure(()=>page.render(42)),expanded=measure(()=>page.render(160));
  if(index>=20){a.push(previous);b.push(next);small.push(compact);large.push(expanded);}
 }
 console.log(JSON.stringify({filas:count,muestras:140,calentamiento:20,
  paletaAnterior:{filasVisibles:Math.min(count,64),...percentiles(a)},
  proyeccionNueva:{filasInspeccionadas:count,...percentiles(b)},
  dibujo42:percentiles(small),dibujo160:percentiles(large),llamadasModelo:0,lecturasDisco:0}));
}
