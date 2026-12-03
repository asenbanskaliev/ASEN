// T16 comparable-subset manifest: hashes only. Used by the pinned native RPC runner and probe.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
export const LIGHTNING="nvidia/nemotron-3.5-lightning-30b-a3b";
export const PROTOCOL="asen.t16.comparable-two-scenario/v1";
export const MAX_ATTEMPTS=24;
export const CASES=Object.freeze({
 directo:Object.freeze({
   prompt:"Calcula 17 + 26. Responde solo con el número. No uses herramientas ni modifiques archivos.",
   answer:"43",files:Object.freeze({}),mockCalls:1,maxCalls:1
 }),
 investigacion:Object.freeze({
   prompt:"Lee data/reglas.txt y data/solicitud.txt. Selecciona la primera salida con capacidad suficiente. Responde solo en formato ID HH:MM sin modificar archivos.",
   answer:"B 07:40",files:Object.freeze({"data/reglas.txt":"B: salida 07:40; capacidad 12.\nA: salida 07:20; capacidad 5.\n","data/solicitud.txt":"Pasajeros: 9.\n"}),mockCalls:2,maxCalls:3
 })
});
export function stable(value) {
  if(value===null||typeof value==="string"||typeof value==="boolean"||typeof value==="number"&&Number.isFinite(value))return value;
  if(Array.isArray(value))return value.map(stable);
  assert.ok(value&&Object.getPrototypeOf(value)===Object.prototype,"non-JSON descriptor");
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));
}
export const digest=value=>createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
export const shaBytes=value=>createHash("sha256").update(value).digest("hex");
export function runtimeView(pi,expected) {
  const all=pi.getAllTools(),active=pi.getActiveTools();
  assert.ok(Array.isArray(all)&&Array.isArray(active));
  assert.deepEqual(active,expected);assert.deepEqual(all.map(x=>x.name),expected);
  // Preserve actual literal descriptions and the full JSON schema; aliases are not normalized.
  const tools=all.map(t=>{
    assert.equal(typeof t.description,"string");
    assert.ok(t.parameters&&Object.getPrototypeOf(t.parameters)===Object.prototype);
    return {name:t.name,description:t.description,schema:stable(t.parameters),
      promptGuidelines:t.promptGuidelines??null,exposure:t.exposure??null,namespace:t.namespace??null,
      annotations:t.annotations??null,reachesTools:t.reachesTools??null};
  });
  return {active,tools};
}
export function wireView(value,expected) {
  assert.ok(value===undefined||Array.isArray(value));
  const tools=(value??[]).map(t=>{
    assert.ok(t&&t.type==="function"&&t.function&&typeof t.function.description==="string");
    assert.ok(t.function.parameters&&Object.getPrototypeOf(t.function.parameters)===Object.prototype);
    assert.ok(Object.keys(t.function).every(k=>["name","description","parameters","strict"].includes(k)));
    assert.ok(t.function.strict===undefined||typeof t.function.strict==="boolean");
    return {name:t.function.name,description:t.function.description,schema:stable(t.function.parameters),strict:t.function.strict??null};
  });
  assert.deepEqual(tools.map(t=>t.name),expected);
  return tools;
}
export function authority(scenario) {
  assert.ok(Object.hasOwn(CASES,scenario));
  return {allowedReads:Object.keys(CASES[scenario].files),nativeToolRouteOnly:true,fixtureFilesMode0400:true,
   writes:false,shell:false,agentNetwork:false,children:0,nativeFallback:false,retries:0,
   handoff:false,attachFiles:false,readOverrides:false};
}
export function externalInput(scenario) {
 const x=CASES[scenario];assert.ok(x);
 return digest({protocol:PROTOCOL,scenario,promptUtf8:shaBytes(x.prompt),
  files:Object.entries(x.files).map(([path,value])=>[path,shaBytes(value)])});
}
export function requirePairShape(a,b,scenario,repeat) {
 assert.equal(a.scenario,scenario);assert.equal(b.scenario,scenario);
 assert.equal(a.repetition,repeat);assert.equal(b.repetition,repeat);
 assert.notEqual(a.arm,b.arm);assert.notEqual(a.processId,b.processId);
 assert.equal(a.inputDigest,externalInput(scenario));assert.equal(b.inputDigest,a.inputDigest);
 for(const k of ["registryDigest","activeDigest","wireDigest","permissionsDigest","platform","hostPi","model","thinking","observedSubagentToolDispatches"]){
  assert.ok(a[k]!==undefined&&b[k]!==undefined);assert.deepEqual(a[k],b[k]);
 }
 for(const x of [a,b])for(const k of ["registryDigest","activeDigest","wireDigest","permissionsDigest"])assert.match(x[k],/^[a-f0-9]{64}$/);
 // Effective hidden/system input is recorded and never substituted for external input.
 for(const x of [a,b])assert.ok(Array.isArray(x.wireSystemDigests)&&x.wireSystemDigests.length>0&&x.wireSystemDigests.every(h=>/^[a-f0-9]{64}$/.test(h)));
 return {scenario,repeat,externalInputEqual:true,effectiveSystemEqual:digest(a.wireSystemDigests)===digest(b.wireSystemDigests),a,b};
}
export function order() {
 return Object.keys(CASES).flatMap((scenario,si)=>[1,2,3].map(repeat=>({scenario,repeat,arms:(si+repeat)%2?["asen","reference"]:["reference","asen"]})));
}
