/**
 * Sustitución del checkpoint firmado entre la comprobación de ruta y la lectura.
 *
 * El lector comprueba la ruta con `lstat` y después lee por nombre. En esa
 * ventana puede colocarse otro checkpoint auténtico de la misma clave: el HMAC
 * valida y el lector acepta una fase que no era la comprobada.
 *
 * La prueba usa un proceso hijo que parchea `readFile`/`open` ANTES de importar
 * el módulo (tsx captura el enlace al importar), de modo que el cambio ocurre
 * exactamente dentro de la ventana.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";

const hash="a".repeat(64);

function run(substitute:boolean){
 const dir=mkdtempSync(join(tmpdir(),`asen-checkpoint-substitution-${substitute?"si":"no"}-`));
 try{
  const projectId=join(dir,"project"),sessionId="sesión";
  const moduleUrl=pathToFileURL(join(process.cwd(),"src/runtime/lifecycle/native-integration-review.ts")).href;
  const keyUrl=pathToFileURL(join(process.cwd(),"src/evidence/review-receipt.ts")).href;
  const script=`
import fs from "node:fs";
import {syncBuiltinESMExports} from "node:module";
import {createHash,createHmac} from "node:crypto";
import {join} from "node:path";
const dir=process.env.ASEN_DIR,projectId=process.env.ASEN_PROJECT,sessionId=process.env.ASEN_SESSION;
const commit="a".repeat(40),tree="b".repeat(40),batchId="sustitucion";
const key=JSON.stringify([batchId,projectId,commit,tree,sessionId]);
const name="native-review-"+createHash("sha256").update(key).digest("hex")+".json";
const target=join(dir,name),outside=dir+"-replacement.json";
let swapped=false;
const swap=()=>{if(swapped)return;swapped=true;fs.renameSync(outside,target);};
if(process.env.ASEN_SUBSTITUTE==="1"){
 const originalOpen=fs.promises.open,originalReadFile=fs.promises.readFile;
 // El lector actual usa readFile; el corregido abrirá un descriptor. Se
 // interceptan ambos para que la sustitución ocurra en la ventana en los dos.
 fs.promises.open=async function(path,...rest){if(path===target)swap();return originalOpen.call(this,path,...rest);};
 fs.promises.readFile=async function(path,...rest){if(path===target)swap();return originalReadFile.call(this,path,...rest);};
 syncBuiltinESMExports();
}
const {loadReceiptSigningKey}=await import(process.env.ASEN_KEY_MODULE);
const signingKey=await loadReceiptSigningKey(dir);
const judgeA={route:"nvidia/judge-a",evidence:"provider-response-match",verdict:"pass"};
const judgeB={route:"nvidia/judge-b",evidence:"provider-response-match",verdict:"fail"};
const body=(phase,findingsCount,judges)=>JSON.stringify({schema:"asen.native-review/v1",key,policyHash:"${hash}",receiptSignature:"${hash}",phase,findingsCount,attemptStarted:true,judges});
const seal=value=>createHmac("sha256",signingKey).update("asen.native-review/v1\\0"+value).digest("hex");
const original=body("dual-reviewed",0,[judgeA,{...judgeB,verdict:"pass"}]);
fs.writeFileSync(target,JSON.stringify({body:original,mac:seal(original)}),{mode:0o600});
const replacement=body("dual-findings",1,[judgeA,judgeB]);
fs.writeFileSync(outside,JSON.stringify({body:replacement,mac:seal(replacement)}),{mode:0o600});
const {readNativeReviewMetrics}=await import(process.env.ASEN_MODULE);
const metrics=await readNativeReviewMetrics(dir,{projectId,sessionId});
console.log(JSON.stringify({phases:metrics.reviews.map(row=>row.phase),unavailable:metrics.unavailable,swapped}));`;
  const result=spawnSync(process.execPath,["--import","tsx","--input-type=module","-e",script],{
   encoding:"utf8",timeout:120000,stdio:["ignore","pipe","pipe"],
   env:{...process.env,ASEN_DIR:dir,ASEN_PROJECT:projectId,ASEN_SESSION:sessionId,
    ASEN_MODULE:moduleUrl,ASEN_KEY_MODULE:keyUrl,ASEN_SUBSTITUTE:substitute?"1":"0"}
  });
  assert.equal(result.status,0,`${result.stderr||result.error?.message||"sin salida"}`);
  return JSON.parse(result.stdout) as {phases:string[];unavailable:number;swapped:boolean};
 }finally{rmSync(dir,{recursive:true,force:true});}
}

test("el fixture firmado se lee como revisión completa",()=>{
 const observed=run(false);
 assert.deepEqual(observed.phases,["dual-reviewed"]);
 assert.equal(observed.unavailable,0);
});

test("un checkpoint sustituido en la ventana no se acepta como la fase comprobada",()=>{
 const observed=run(true);
 assert.equal(observed.swapped,true,"la sustitución debe haberse aplicado");
 assert.ok(!observed.phases.includes("dual-findings"),
  `se aceptó la fase sustituida: ${observed.phases.join(",")}`);
 assert.equal(observed.unavailable,1,`la lectura debe fallar cerrada: ${JSON.stringify(observed)}`);
});

