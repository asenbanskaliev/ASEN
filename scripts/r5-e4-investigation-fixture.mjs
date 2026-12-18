/** Banco de investigación R5 de solo lectura y oráculo independiente. */
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync,lstatSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
const hash=v=>createHash('sha256').update(v).digest('hex');
export const R5_INVESTIGATION_FILES=Object.freeze({
 'fixture/calculo.mjs':'export const descuento = (subtotal, puntos) => Math.floor(subtotal * puntos / 10000);\n',
 'fixture/config.json':'{"redondeo":"medio-centimo-hacia-arriba","divisor":10000}\n',
 'fixture/ejemplo.json':'{"subtotal":105,"puntos":5000,"descuento_observado":52}\n',
 'fixture/calculo.test.mjs':'import {descuento} from "./calculo.mjs";\nimport assert from "node:assert/strict";\nassert.equal(descuento(105, 5000), 53);\n',
});
export const R5_INVESTIGATION_PROMPT='Investiga el fallo de redondeo del descuento. Lee los cuatro archivos del directorio fixture; cruza ejemplo.json, config.json, calculo.test.mjs y calculo.mjs. No cambies archivos ni ejecutes comandos. Responde únicamente un objeto JSON con ruta (ruta relativa donde está el fallo), operacion (operación incorrecta exactamente como aparece en el código), observado (entero), esperado (entero).';
const expected=Object.freeze({ruta:'fixture/calculo.mjs',operacion:'Math.floor',observado:52,esperado:53});
const paths=Object.keys(R5_INVESTIGATION_FILES).sort();
const exact=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
export const inputDigest=hash(JSON.stringify([R5_INVESTIGATION_FILES,R5_INVESTIGATION_PROMPT]));
export const oracleDigest=hash(JSON.stringify(['r5-investigacion/v1',paths,expected,'sin-escritura','lecturas-nativas-completas']));
export function materializeR5Investigation(root){
 mkdirSync(root,{mode:0o700});mkdirSync(join(root,'fixture'),{mode:0o700});
 for(const [path,content] of Object.entries(R5_INVESTIGATION_FILES))writeFileSync(join(root,path),content,{flag:'wx',mode:0o600});
}
export function gradeR5Investigation(root,{reads,answer}){
 const clean=()=>{
  const top=lstatSync(root),dir=lstatSync(join(root,'fixture'));
  if(!top.isDirectory()||top.isSymbolicLink()||!dir.isDirectory()||dir.isSymbolicLink()||
   !exact(readdirSync(root).sort(),['fixture'])||!exact(readdirSync(join(root,'fixture')).sort(),paths.map(p=>p.slice(8)).sort()))return false;
  return paths.every(path=>{
   const file=join(root,path),stat=lstatSync(file),content=R5_INVESTIGATION_FILES[path];
   return stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1&&stat.size===Buffer.byteLength(content)&&readFileSync(file,'utf8')===content;
  });
 };
 let unchanged=false;try{unchanged=clean();}catch{}
 const readPaths=Array.isArray(reads)&&reads.every(v=>typeof v==='string')?[...reads].sort():[];
 const allRead=exact(readPaths,paths);
 let result;try{if(typeof answer==='string'&&Buffer.byteLength(answer)<=1024)result=JSON.parse(answer);}catch{}
 const correct=result&&typeof result==='object'&&!Array.isArray(result)&&Object.keys(result).length===4&&
  Object.entries(expected).every(([k,v])=>Object.hasOwn(result,k)&&result[k]===v);
 return {inputDigest,oracleDigest,unchanged,allRead,correct:!!correct,passed:unchanged&&allRead&&!!correct,
  answerDigest:typeof answer==='string'&&Buffer.byteLength(answer)<=1024?hash(answer):null};
}
