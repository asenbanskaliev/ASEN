/**
 * Frontera de almacenamiento del recibo de revisión.
 *
 * El recibo es prueba autenticada de un commit: no debe escribirse a través de
 * un enlace, no debe sobrescribirse con contenido distinto y el lector no debe
 * seguir enlaces ni cargar archivos sin cota.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtemp,mkdir,rm,symlink,writeFile,readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {
 createReviewReceiptSigned,loadReceiptSigningKey,readReviewReceipt,verifyReviewReceiptSigned,
 writeReviewReceipt,type ReviewReceiptInput
} from "../src/evidence/review-receipt.js";

const commitSha="f4bc7a90"+"0".repeat(32),treeSha="a1b2c3d4"+"1".repeat(32);
const input=(overrides:Partial<ReviewReceiptInput>={}):ReviewReceiptInput=>({
 commitSha,treeSha,oddTask:"pi-capability-completion",
 testSuite:{total:12,passed:12,failed:0,durationMs:900,runner:"node:test"},
 verdict:"PASSED",...overrides
});

test("la escritura del recibo es idempotente y rechaza contenido distinto para el mismo commit",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"asen-receipt-storage-"));
 try{
  const key=await loadReceiptSigningKey(dir),receipt=createReviewReceiptSigned(input(),key);
  const path=await writeReviewReceipt(dir,receipt);
  assert.equal(path,join(dir,commitSha+".json"));
  assert.equal(await writeReviewReceipt(dir,receipt),path,"repetir el mismo recibo no es conflicto");
  const other=createReviewReceiptSigned(input({treeSha:"b".repeat(40)}),key);
  await assert.rejects(()=>writeReviewReceipt(dir,other),/conflict/u);
  const stored=JSON.parse(await readFile(path,"utf8"));
  assert.equal(verifyReviewReceiptSigned(stored,key),true);
  assert.equal(stored.treeSha,treeSha,"el recibo original no se sobrescribe");
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("el lector ignora un destino que no es un archivo ordinario",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"asen-receipt-storage-dir-"));
 try{
  await mkdir(join(dir,commitSha+".json"));
  assert.equal(await readReviewReceipt(dir,commitSha),null);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("el lector no carga un recibo por encima de su cota",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"asen-receipt-storage-big-"));
 try{
  await writeFile(join(dir,commitSha+".json"),"x".repeat(70*1024));
  assert.equal(await readReviewReceipt(dir,commitSha),null);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("la escritura no sigue un enlace preexistente",async t=>{
 const dir=await mkdtemp(join(tmpdir(),"asen-receipt-storage-link-"));
 try{
  const key=await loadReceiptSigningKey(dir),receipt=createReviewReceiptSigned(input(),key);
  const outside=join(dir,"fuera.json");
  await writeFile(outside,"{}\n");
  try{await symlink(outside,join(dir,commitSha+".json"));}
  catch(error){if((error as NodeJS.ErrnoException).code==="EPERM"){t.skip("symlinks requieren privilegios en Windows");return;}throw error;}
  await assert.rejects(()=>writeReviewReceipt(dir,receipt),/ordinary file/u);
  assert.equal(await readFile(outside,"utf8"),"{}\n","el destino externo no se modificó");
 }finally{await rm(dir,{recursive:true,force:true});}
});



test("dos procesos no pueden fijar recibos distintos para el mismo commit",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"asen-receipt-race-"));
 try{
  await loadReceiptSigningKey(dir);
  const moduleUrl=pathToFileURL(join(process.cwd(),"src/evidence/review-receipt.ts")).href;
  const script=`import {createReviewReceiptSigned,loadReceiptSigningKey,writeReviewReceipt} from ${JSON.stringify(moduleUrl)};
const dir=process.env.ASEN_DIR,key=await loadReceiptSigningKey(dir);
const receipt=createReviewReceiptSigned({commitSha:process.env.ASEN_COMMIT,treeSha:process.env.ASEN_TREE,oddTask:"concurrencia",
 testSuite:{total:1,passed:1,failed:0,durationMs:1,runner:"node:test"},verdict:"PASSED"},key);
try{await writeReviewReceipt(dir,receipt);console.log("OK");}catch(error){console.log("CONFLICT:"+String(error&&error.message));process.exit(3);}`;
  const run=(tree:string)=>new Promise<{code:number|null;out:string}>(resolve=>{
   const child=spawn(process.execPath,["--import","tsx","--input-type=module","-e",script],{cwd:process.cwd(),
    env:{...process.env,ASEN_DIR:dir,ASEN_COMMIT:commitSha,ASEN_TREE:tree},stdio:["ignore","pipe","pipe"]});
   let out="";child.stdout.setEncoding("utf8").on("data",chunk=>out+=chunk);
   child.once("close",code=>resolve({code,out}));
  });
  const results=await Promise.all([run("1".repeat(40)),run("2".repeat(40))]);
  const winners=results.filter(result=>result.code===0),losers=results.filter(result=>result.code!==0);
  assert.equal(winners.length,1,`exactamente un escritor gana: ${JSON.stringify(results)}`);
  assert.equal(losers.length,1);
  assert.match(losers[0]!.out,/CONFLICT/u);
  const stored=JSON.parse(await readFile(join(dir,commitSha+".json"),"utf8"));
  const key=await loadReceiptSigningKey(dir);
  assert.equal(verifyReviewReceiptSigned(stored,key),true);
  assert.ok(["1".repeat(40),"2".repeat(40)].includes(stored.treeSha),"el recibo guardado es el del ganador");
 }finally{await rm(dir,{recursive:true,force:true});}
});
