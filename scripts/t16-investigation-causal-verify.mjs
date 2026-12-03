// Separate artifact verifier: no native client, model transport or credentials.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readdirSync,readFileSync} from "node:fs";
import {join} from "node:path";
const bytes=x=>createHash("sha256").update(x).digest("hex");
const canon=x=>x===null||typeof x!=="object"?x:Array.isArray(x)?x.map(canon):
 Object.fromEntries(Object.keys(x).sort().map(k=>[k,canon(x[k])]));
const d=x=>bytes(JSON.stringify(canon(x)));
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/u.test(x);
const ROOT=process.argv[2];
const known=[
 ["data/reglas.txt","B: salida 07:40; capacidad 12.\nA: salida 07:20; capacidad 5.\n"],
 ["data/solicitud.txt","Pasajeros: 9.\n"]
];
function folder(arm,mode){
 const p=join(ROOT,arm+"-"+mode);
 return {list:readdirSync(p).sort(),load:f=>JSON.parse(readFileSync(join(p,f),"utf8"))};
}
const positives=[],negatives=[];
for(const [arm,negativeMode] of [["asen","wire-bytes"],["reference","wire-id"]]){
 const {list,load}=folder(arm,"positive");
 const want=["campaign.started","campaign.terminal",...Array.from({length:3},(_,i)=>
     ["reserved","reply-prepared",...(i<2?["native-bound"]:[])].map(k=>"turn-"+(i+1)+"."+k)).flat()];
 assert.deepEqual(list,want.sort());
 const terminal=load("campaign.terminal");
 assert.equal(terminal.arm,arm);assert.equal(terminal.phase,"complete");assert.equal(terminal.providerCalls,0);
 assert.equal(terminal.actualProviderReceiptObserved,false);assert.equal(terminal.verifiedReads,2);
 const previous=[null,...[1,2].map(n=>d(load("turn-"+n+".native-bound")))];
 const nativeDigests=[];
 for(let n=1;n<=3;n++){
   const reserve=load("turn-"+n+".reserved"),reply=load("turn-"+n+".reply-prepared");
   assert.equal(reserve.ordinal,n);assert.equal(reserve.arm,arm);assert.equal(reserve.fixture,true);
   assert.equal(reserve.providerContact,false);assert.equal(reserve.previousNativeReadBindingSha256,previous[n-1]);
   assert.equal(reply.ordinal,n);assert.equal(reply.arm,arm);assert.equal(reply.requestSha256,reserve.publicBodySha256);
   assert.equal(reply.actualProviderReceiptObserved,false);assert.ok(hex(reserve.publicBodySha256));
   if(n<3){
     const bound=load("turn-"+n+".native-bound");
     assert.equal(bound.arm,arm);assert.equal(bound.ordinal,n);assert.equal(bound.fixture,true);
     assert.equal(bound.providerContact,false);assert.ok(hex(bound.nativeWireSha256));
     assert.equal(bound.toolIdSha256,reply.toolIdSha256);assert.ok(hex(bound.toolIdSha256));
     assert.equal(bound.pathSha256,reply.pathSha256);assert.equal(bound.pathSha256,bytes(known[n-1][0]));
     assert.equal(bound.readSha256,bytes(known[n-1][1]));
     nativeDigests.push(bound.toolIdSha256);
   }
 }
 assert.equal(new Set(nativeDigests).size,2);
 positives.push({arm,fixtureTurns:3,nextReservationsBound:2,priorBindingHashes:previous.slice(1)});
 const neg=folder(arm,negativeMode);
 assert.deepEqual(neg.list,["campaign.started","causal-negative.json","turn-1.reply-prepared","turn-1.reserved"]);
 const stop=neg.load("causal-negative.json"),first=neg.load("turn-1.reserved");
 assert.equal(stop.schema,"asen.t16.dry.investigation-causal-negative/v1");
 assert.equal(stop.arm,arm);assert.equal(stop.mode,negativeMode);assert.equal(first.arm,arm);
 assert.equal(first.previousNativeReadBindingSha256,null);assert.equal(first.ordinal,1);
 assert.equal(stop.observedNativeRead,true);assert.equal(stop.originalMatches,true);
 assert.equal(stop.gateRefused,true);assert.equal(stop.prospectiveTurns,1);assert.equal(stop.providerContact,false);
 assert.equal(stop.actualNativeResultSha256,bytes(known[0][1]));
 assert.ok(hex(stop.observedWireSha256)&&hex(stop.mutatedWireSha256));assert.notEqual(stop.observedWireSha256,stop.mutatedWireSha256);
 negatives.push({arm,altered:negativeMode,secondReservationObserved:false,observedNativeReadBeforeRefusal:true});
}
console.log(JSON.stringify({schema:"asen.t16.dry.investigation-causal-proof/v1",positives,negatives,
 actualProviderCalls:0,realPairsObserved:0,providerLatencyMeasured:false}));
