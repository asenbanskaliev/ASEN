import assert from "node:assert/strict";
import test from "node:test";
import {spawnSync} from "node:child_process";
import {existsSync} from "node:fs";
// @ts-expect-error CI-only evidence recorder.
import {admitTapResult,collectPreflightReceipts} from "../scripts/ecosystem-execution-receipts.mjs";

test("receipt admission requires a completed positive TAP summary with no skips",()=>{
 assert.doesNotThrow(()=>admitTapResult({status:0,signal:null,stdout:'# tests 2\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n'}));
 for(const result of [
  {status:124,signal:null,stdout:'# pass 2\n'},
  {status:0,signal:null,stdout:'# tests 0\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 0\n'},
  {status:0,signal:null,stdout:'# tests 2\n# pass 1\n# fail 0\n# cancelled 0\n# skipped 1\n'},
  {status:null,signal:'SIGTERM',stdout:''},
 ])assert.throws(()=>admitTapResult(result));
});

test("el diagnóstico distingue tiempo, señal y error sin copiar salida del hijo",()=>{
 const privateText="C:\\Users\\privado\\NVIDIA_API_KEY=sentinela-privada";
 const stdout=`TAP version 13\r\n# Subtest: ${privateText}\r\nok 1 - ${privateText}\r\nnot ok 2 - ${privateText}\r\n# pass 1\r\n# pass ${privateText}\r\n`;
 assert.throws(()=>admitTapResult({
  status:null,signal:"SIGTERM",error:Object.assign(Error(privateText),{code:"ETIMEDOUT"}),
  stdout,stderr:privateText.repeat(80),
 }),error=>{
  const message=(error as Error).message;
  assert.match(message,/"status":null/);
  assert.match(message,/"signal":"SIGTERM"/);
  assert.match(message,/"errorCode":"ETIMEDOUT"/);
  assert.match(message,/"topLevelPassed":1/);
  assert.match(message,/"topLevelFailed":1/);
  assert.match(message,/"pass":1/);
  assert.doesNotMatch(message,/privado|sentinela|NVIDIA_API_KEY/);
  assert.ok(message.length<500);
  return true;
 });
 for(const [code,expected] of [["ENOBUFS","ENOBUFS"],["ENOENT","ENOENT"],[privateText,"UNKNOWN"]]){
  assert.throws(()=>admitTapResult({status:null,signal:null,error:{code},stdout:null,stderr:null}),
   new RegExp(`"errorCode":"${expected}"`));
 }
});

test("el recibo rechaza un TAP incompleto o repetido, aunque Node devuelva cero",()=>{
 const full="# tests 2\r\n# pass 2\r\n# fail 0\r\n# cancelled 0\r\n# skipped 0\r\n";
 assert.equal(admitTapResult({status:0,signal:null,stdout:full}),2);
 assert.throws(()=>admitTapResult({status:0,signal:null,stdout:full+full}),/TAP/);
 assert.throws(()=>admitTapResult({status:0,signal:null,stdout:"# pass 2\n"}),/TAP/);
});

test("una sola corrida respalda los cuatro recibos con subtests PASS exactos",()=>{
 const names=[
  "factory waits for initialized public inventories then registers one collision-free extension",
  "command and tool collisions stop every registration before host mutation",
  "partial host registration remains inert and requires a controlled Pi reload",
  "preflight rejection retries on a later session after the collision is removed",
 ];
 const summary="# tests 4\n# pass 4\n# fail 0\n# cancelled 0\n# skipped 0\n";
 const records=names.map((name,index)=>`ok ${index+1} - ${name}\n`);
 const stdout="TAP version 13\n"+records.join("")+summary;
 let calls=0,home:string|undefined;
 const receipts=collectPreflightReceipts((command:string,args:string[],options:{timeout:number,env:NodeJS.ProcessEnv})=>{
  calls++;
  assert.equal(command,process.execPath);
  assert.deepEqual(args,["--import","tsx","--test","--test-reporter=tap","tests/pi-host-preflight.test.ts"]);
  assert.equal(options.timeout,120_000);
  home=options.env.HOME;
  assert.ok(home&&existsSync(home));
  assert.equal(home,options.env.USERPROFILE);
  assert.equal(home,options.env.TMP);
  assert.equal(options.env.PI_OFFLINE,"1");
  assert.equal(options.env.ASEN_NO_SKILL_REGISTRY,"1");
  assert.equal(options.env.NVIDIA_API_KEY,undefined);
  return {status:0,signal:null,stdout,stderr:"no conservar rutas o mensajes de stderr"};
 });
 assert.equal(calls,1);
 assert.ok(home&&!existsSync(home));
 assert.deepEqual(receipts.map((receipt:{kind:string})=>receipt.kind),["positive","negative","failure","recovery"]);
 for(const [index,receipt] of receipts.entries()){
  assert.equal(receipt.log,stdout);
  assert.ok(receipt.observation.includes("Ejecución compartida de preflight"));
  assert.ok(receipt.observation.endsWith(names[index]!));
 }
 for(const injected of [
  `# Subtest: ${names[0]}\nok 1 - otro\n`,
  `not ok 1 - ${names[0]}\n`,
  `ok 1 - ${names[0]} sufijo\n`,
  `ok 1 - ${names[0]} # SKIP\n`,
  records[0]!.repeat(2),
 ]){
  assert.throws(()=>collectPreflightReceipts(()=>({
   status:0,signal:null,stdout:"TAP version 13\n"+injected+records.slice(1).join("")+summary,
  })),/falta un subtest PASS exacto: positive/u);
 }
});

test("un subprocess vencido de verdad no se confunde con un fallo TAP",()=>{
 const child=spawnSync(process.execPath,["-e","setInterval(()=>{},1000)"],{encoding:"utf8",timeout:250});
 assert.equal((child.error as NodeJS.ErrnoException)?.code,"ETIMEDOUT");
 assert.throws(()=>admitTapResult(child),/"errorCode":"ETIMEDOUT"/u);
});
