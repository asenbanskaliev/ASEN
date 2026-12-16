import assert from "node:assert/strict";
import {generateKeyPairSync,sign,type KeyObject} from "node:crypto";
import test from "node:test";
import {createLiveFixConsentVerifier,createFixConsentVerifier,FIX_CONSENT_SCHEMA,type FixConsentClaim,type FixConsentPurpose,type FixConsentScope} from "../src/review/fix-run-consent.js";

const TIME=1_000_000;
const PLAN="save-odd-fix-plan",WRITER="authorize-fix-writer";
const scope:FixConsentScope={
 repository:"fixture/r3",sessionId:"session-r3",taskId:"todo-r3",proposalId:"a".repeat(64),
 baseRevision:"b".repeat(40),candidateRevision:"c".repeat(40),candidateTree:"d".repeat(40),
 planDigest:"e".repeat(64),writePaths:["fixture/calculator.ts"]
};
interface Body extends FixConsentClaim{
 readonly schema:typeof FIX_CONSENT_SCHEMA;
 readonly scope:FixConsentScope;
}
function body(purpose:FixConsentPurpose=WRITER,nonce="f".repeat(64)):Body{
 return {schema:FIX_CONSENT_SCHEMA,purpose,scope,nonce,notBefore:TIME-100,expiresAt:TIME+100};
}
/** Firmante exclusivo de este fixture: no exportar la clave privada. */
function encode(privateKey:KeyObject,value:Body){
 const signature=sign(null,Buffer.from(FIX_CONSENT_SCHEMA+"\0"+JSON.stringify(value),"utf8"),privateKey).toString("hex");
 return JSON.stringify({...value,signature});
}
function fixture(){
 const keys=generateKeyPairSync("ed25519");
 let now=TIME,calls=0;
 const claimed=new Set<string>();
 const verify=createFixConsentVerifier({publicKey:keys.publicKey,clock:()=>now,journal:{async claimFreshNonce(claim){
  calls++;
  if(now<claim.notBefore||now>=claim.expiresAt||claimed.has(claim.nonce))return false;
  claimed.add(claim.nonce);return true;
 }}});
 return {verify,setTime:(value:number)=>{now=value;},calls:()=>calls,claimed,keys,
  issue:(document:Body=body())=>encode(keys.privateKey,document)};
}

test("plan y Writer requieren firmas separadas y ninguno concede autoridad ni despacha",async()=>{
 const f=fixture();
 const plan=body(PLAN);
 const receipt=await f.verify(f.issue(plan),{purpose:PLAN,scope});
 assert.deepEqual(receipt,{status:"verified-and-consumed",purpose:PLAN,nonce:plan.nonce,writerAuthority:false,dispatch:false});
 const writer=body(WRITER,"1".repeat(64));
 const admissionEvidence=await f.verify(f.issue(writer),{purpose:WRITER,scope});
 assert.equal(admissionEvidence.writerAuthority,false);
 assert.equal(admissionEvidence.dispatch,false);
 assert.equal(f.claimed.size,2);
});
test("no se acepta una firma de planificación como consentimiento Writer",async()=>{
 const f=fixture();
 await assert.rejects(f.verify(f.issue(body(PLAN)),{purpose:WRITER,scope}),/propósito/u);
 assert.equal(f.calls(),0);
});
test("clave no fijada y datos modificados se rechazan antes del diario",async()=>{
 const f=fixture(),other=generateKeyPairSync("ed25519");
 await assert.rejects(f.verify(encode(other.privateKey,body()),{purpose:WRITER,scope}),/firma/u);
 const modified=f.issue().replace(TIME+100+"",TIME+99+"");
 await assert.rejects(f.verify(modified,{purpose:WRITER,scope}),/firma/u);
 assert.equal(f.calls(),0);
});
test("la clave fijada debe ser pública Ed25519",()=>{
 const f=fixture();
 const journal={claimFreshNonce:async()=>false};
 assert.throws(()=>createFixConsentVerifier({publicKey:f.keys.privateKey,journal}),/Ed25519/u);
 const other=generateKeyPairSync("ec",{namedCurve:"prime256v1"});
 assert.throws(()=>createFixConsentVerifier({publicKey:other.publicKey,journal}),/Ed25519/u);
});
test("se comprueban repositorio, sesión, tarea, propuesta, base, SHA, árbol, plan y rutas",async()=>{
 const f=fixture(),raw=f.issue();
 const mutations:Partial<FixConsentScope>[]=[
  {repository:"fixture/otro"},{sessionId:"otra-sesion"},{taskId:"otra-tarea"},
  {proposalId:"0".repeat(64)},{baseRevision:"0".repeat(40)},{candidateRevision:"0".repeat(40)},
  {candidateTree:"0".repeat(40)},{planDigest:"0".repeat(64)},{writePaths:["fixture/otro.ts"]},
 ];
 for(const change of mutations)await assert.rejects(f.verify(raw,{purpose:WRITER,scope:{...scope,...change}}),/ámbito/u);
 assert.equal(f.calls(),0);
});
test("rutas no canónicas, duplicadas o sensibles no llegan al diario",async()=>{
 const f=fixture();
 for(const writePaths of [["z.ts","a.ts"],["a.ts","a.ts"],[".env"],["../otro.ts"]]){
  await assert.rejects(f.verify(f.issue({...body(),scope:{...scope,writePaths}}),{purpose:WRITER,scope}),/rutas|path/u);
 }
 assert.equal(f.calls(),0);
});
test("el JSON inválido, no canónico o con campos adicionales queda bloqueado",async()=>{
 const f=fixture(),raw=f.issue(),expected={purpose:WRITER,scope} as const;
 await assert.rejects(f.verify("{",expected),/JSON inválido/u);
 await assert.rejects(f.verify(raw+"\n",expected),/canónico/u);
 await assert.rejects(f.verify(raw.replace('"schema":','"schema":"duplicado","schema":'),expected),/canónico/u);
 await assert.rejects(f.verify(raw.replace('"schema":','"keyId":"no confiable","schema":'),expected),/Forma/u);
 await assert.rejects(f.verify("0".repeat(16_385),expected),/Tamaño/u);
 assert.equal(f.calls(),0);
});
test("el inicio es inclusivo, el vencimiento es exclusivo y el plazo tiene máximo",async()=>{
 const f=fixture(),value=body(),raw=f.issue(value),expected={purpose:WRITER,scope} as const;
 f.setTime(value.notBefore-1);
 await assert.rejects(f.verify(raw,expected),/vigente/u);
 f.setTime(value.expiresAt);
 await assert.rejects(f.verify(raw,expected),/vigente/u);
 await assert.rejects(f.verify(f.issue({...value,expiresAt:value.notBefore+600_001}),expected),/vigencia/u);
 assert.equal(f.calls(),0);
 f.setTime(value.notBefore);
 await f.verify(raw,expected);
 assert.equal(f.calls(),1);
});
test("la reclamación atómica admite a un ganador y el nonce no se reutiliza por propósito",async()=>{
 const f=fixture(),value=body(),raw=f.issue(value),expected={purpose:WRITER,scope} as const;
 const outcomes=await Promise.allSettled([f.verify(raw,expected),f.verify(raw,expected)]);
 assert.equal(outcomes.filter(result=>result.status==="fulfilled").length,1);
 await assert.rejects(f.verify(f.issue(body(PLAN,value.nonce)),{purpose:PLAN,scope}),/nonce/u);
 assert.equal(f.claimed.size,1);
});
test("un fallo del diario o una respuesta después del vencimiento bloquean el recibo",async()=>{
 const f=fixture(),value=body(),raw=f.issue(value),expected={purpose:WRITER,scope} as const;
 let clock=TIME;
 const fail=createFixConsentVerifier({publicKey:f.keys.publicKey,clock:()=>clock,
  journal:{claimFreshNonce:async()=>{throw new Error("diario no disponible");}}});
 await assert.rejects(fail(raw,expected),/diario no disponible/u);
 const delayed=createFixConsentVerifier({publicKey:f.keys.publicKey,clock:()=>clock,
  journal:{claimFreshNonce:async()=>{clock=value.expiresAt;return true;}}});
 await assert.rejects(delayed(raw,expected),/vigente/u);
});

test("ámbito vivo estable: dos lecturas independientes y recibo sin autoridad",async()=>{
 const f=fixture();
 let reads=0,claims=0;
 const verify=createLiveFixConsentVerifier({publicKey:f.keys.publicKey,clock:()=>TIME,
  journal:{claimFreshNonce:async()=>{assert.equal(reads,1);claims++;return true;}}},
  async()=>{reads++;return {todoRevision:7,scope:{...scope,writePaths:[...scope.writePaths]}};});
 const result=await verify(f.issue(),WRITER);
 assert.equal(reads,2);
 assert.equal(claims,1);
 assert.equal(result.writerAuthority,false);
 assert.equal(result.dispatch,false);
});

test("el lector del host fija el ámbito antes del diario, no el documento firmado",async()=>{
 const f=fixture();
 let claims=0;
 const verify=createLiveFixConsentVerifier({publicKey:f.keys.publicKey,clock:()=>TIME,
  journal:{claimFreshNonce:async()=>{claims++;return true;}}},
  async()=>({todoRevision:7,scope:{...scope,candidateTree:"1".repeat(40)}}));
 await assert.rejects(verify(f.issue(),WRITER),/ámbito/u);
 assert.equal(claims,0);
});

test("cambios de CAS, árbol, plan o rutas tras el consumo bloquean y no devuelven el nonce",async()=>{
 for(const next of [
  {todoRevision:8,scope},
  {todoRevision:7,scope:{...scope,candidateTree:"1".repeat(40)}},
  {todoRevision:7,scope:{...scope,planDigest:"1".repeat(64)}},
  {todoRevision:7,scope:{...scope,writePaths:["fixture/otra.ts"]}},
 ]){
  const f=fixture(),raw=f.issue();
  const used=new Set<string>();
  const before={todoRevision:7,scope};
  let current=before;
  const verify=createLiveFixConsentVerifier({publicKey:f.keys.publicKey,clock:()=>TIME,
   journal:{claimFreshNonce:async({nonce})=>{
    if(used.has(nonce))return false;
    used.add(nonce);current=next;return true;
   }}},async()=>current);
  await assert.rejects(verify(raw,WRITER),/cambió/u);
  current=before;
  await assert.rejects(verify(raw,WRITER),/nonce/u);
  assert.equal(used.size,1);
 }
});

test("caducidad durante la segunda lectura y fallo de lectura bloquean el recibo",async()=>{
 for(const failedRead of [false,true]){
  const f=fixture(),value=body();
  let time=TIME,reads=0;
  const verify=createLiveFixConsentVerifier({publicKey:f.keys.publicKey,clock:()=>time,
   journal:{claimFreshNonce:async()=>true}},async()=>{
    if(++reads===2){
     if(failedRead)throw Error("candidato no disponible");
     time=value.expiresAt;
    }
    return {todoRevision:7,scope};
   });
  await assert.rejects(verify(f.issue(value),WRITER),failedRead?/no disponible/u:/vigente/u);
 }
});

test("admite objetos Git SHA-256 sin aceptar formatos de objetos mezclados",async()=>{
 const sha256Scope={...scope,baseRevision:"b".repeat(64),candidateRevision:"c".repeat(64),candidateTree:"d".repeat(64)};
 const f=fixture();
 const signed=f.issue({...body(),scope:sha256Scope});
 assert.equal((await f.verify(signed,{purpose:WRITER,scope:sha256Scope})).writerAuthority,false);
 const mixed={...sha256Scope,candidateTree:scope.candidateTree};
 await assert.rejects(f.verify(f.issue({...body(),scope:mixed}),{purpose:WRITER,scope:mixed}),/Ámbito inválido/u);
 assert.equal(f.calls(),1);
});

test("admite el ámbito Fix íntegro de 65 y 100 rutas; rechaza 101 sin consumir el nonce",async()=>{
 const paths=Array.from({length:101},(_,index)=>"fixture/f"+String(index).padStart(3,"0")+".ts");
 for(const count of [65,100]){
  const f=fixture(),wideScope={...scope,writePaths:paths.slice(0,count)};
  const raw=f.issue({...body(),scope:wideScope});
  let reads=0;
  const verify=createLiveFixConsentVerifier({publicKey:f.keys.publicKey,clock:()=>TIME,
   journal:{claimFreshNonce:async claim=>{assert.equal(reads,1);f.claimed.add(claim.nonce);return true;}}},
   async()=>{reads++;return {todoRevision:7,scope:wideScope};});
  const receipt=await verify(raw,WRITER);
  assert.equal(receipt.writerAuthority,false);
  assert.equal(receipt.dispatch,false);
  assert.equal(reads,2);
  assert.equal(f.claimed.size,1);
 }
 const f=fixture(),overscope={...scope,writePaths:paths};
 await assert.rejects(f.verify(f.issue({...body(),scope:overscope}),{purpose:WRITER,scope:overscope}),/Ámbito inválido/u);
 assert.equal(f.calls(),0);
});
test("el ámbito amplio sigue ligado a cada ruta y a la cota de 16 KiB",async()=>{
 const paths=Array.from({length:65},(_,index)=>"fixture/f"+String(index).padStart(3,"0")+".ts");
 const f=fixture(),wideScope={...scope,writePaths:paths};
 await assert.rejects(f.verify(f.issue({...body(),scope:wideScope}),{purpose:WRITER,scope:{...wideScope,writePaths:paths.slice(0,-1)}}),/ámbito/u);
 const longScope={...scope,writePaths:paths.map(path=>path+"/"+ "a".repeat(300)+".ts")};
 const oversized=f.issue({...body(),scope:longScope});
 assert.ok(Buffer.byteLength(oversized,"utf8")>16_384);
 await assert.rejects(f.verify(oversized,{purpose:WRITER,scope:longScope}),/Tamaño/u);
 assert.equal(f.calls(),0);
});
