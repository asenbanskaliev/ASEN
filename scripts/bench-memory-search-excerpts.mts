/** Banco offline: node --import tsx scripts/bench-memory-search-excerpts.mts */
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {SqliteMemoryStore} from "../src/memory/sqlite-store.js";
import {createMemoryContext} from "../src/memory/context.js";
for(const size of [1000,10000]){
 const s=new SqliteMemoryStore(":memory:");
 const rows=[];
 for(const pos of ["inicio","medio","final"] as const)for(const kind of ["simple","acentos","ruido","largo","cjk"] as const){
  const project=`${pos}-${kind}`;
  const c=createMemoryContext(s,{explicit:project},"sesion-"+project);
  const needle=({simple:"orquídea",acentos:"azúcar",ruido:"alondra",largo:"x".repeat(240)+"meridiano",cjk:"計算機語"})[kind];
  const query=kind==="acentos"?"azucar":kind==="ruido"?"tramo alondra":needle;
  const target=`${needle} dato-731`;
  const filler="tramo previo y documentación neutra ".repeat(24);
  const body=pos==="inicio"?target+" "+filler:pos==="medio"?filler+" "+target+" "+filler:filler+" "+target;
  c.remember({id:project,kind:"decision",title:"Regla de prueba",content:body,createdAt:"1"});
  rows.push({project,query});
 }
 const noise=createMemoryContext(s,{explicit:"otro"},"sesion-otro");
 for(let i=0;i<size;i++)noise.remember({id:"ruido-"+i,kind:"observation",content:`Registro ${i} de la documentación de pruebas. ${i%97===0?"tramo alondra azúcar":""}`,createdAt:"2"});
 let hits=[0,0],bytes=[0,0];const timings:number[][]=[[],[]], losses:string[]=[];
 for(const r of rows){
  const results=[false,true].map(preferMatch=>s.searchPreviews(r.project,r.query,{matchMode:"any",limit:5,preferMatch}));
  assert.deepEqual(results[0]!.map(x=>x.id),results[1]!.map(x=>x.id));
  for(let mode=0;mode<2;mode++)for(const x of results[mode]!){assert.ok(Array.from(x.preview).length<=300);hits[mode]!+=Number(x.preview.includes("dato-731"));bytes[mode]!+=Buffer.byteLength(x.preview);}
  if(!results[1]![0]?.preview.includes("dato-731"))losses.push(r.project);
  for(let i=0;i<53;i++)for(const m of i%2?[1,0]:[0,1]){
   const start=performance.now();s.searchPreviews(r.project,r.query,{matchMode:"any",limit:5,preferMatch:!!m});
   if(i>=3)timings[m]!.push(performance.now()-start);
  }
 }
 const q=(values:number[],p:number)=>values.sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]!.toFixed(3);
 console.log(JSON.stringify({size,scenarios:rows.length,hits,bytes,losses,median:timings.map(t=>q(t,.5)),p95:timings.map(t=>q(t,.95))}));
 s.close();
}
