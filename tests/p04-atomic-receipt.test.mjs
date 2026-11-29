import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtempSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {publishReceipt} from "../scripts/p04-atomic-receipt.mjs";

function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),"asen-p04-receipt-test-"));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return {dir,file:join(dir,"checkpoint.json")};
}
test("P04 publica un recibo JSON completo sin temporal visible al terminar",t=>{
 const {dir,file}=fixture(t),value={state:"complete",payload:"x".repeat(65536)};
 publishReceipt(file,value);
 assert.deepEqual(JSON.parse(readFileSync(file,"utf8")),value);
 assert.deepEqual(readdirSync(dir),["checkpoint.json"]);
 if(process.platform!=="win32")assert.equal(statSync(file).mode&0o777,0o600);
});
test("P04 conserva el recibo previo incluso ante una segunda publicación",t=>{
 const {dir,file}=fixture(t);
 writeFileSync(file,"original\n");
 assert.throws(()=>publishReceipt(file,{replaced:true}),{code:"EEXIST"});
 assert.equal(readFileSync(file,"utf8"),"original\n");
 assert.deepEqual(readdirSync(dir),["checkpoint.json"]);
});
test("P04 no publica ni deja temporales ante datos no serializables",t=>{
 const {dir,file}=fixture(t);
 assert.throws(()=>publishReceipt(file,undefined),/no serializable/);
 const circular={};circular.self=circular;
 assert.throws(()=>publishReceipt(file,circular),TypeError);
 assert.deepEqual(readdirSync(dir),[]);
});
