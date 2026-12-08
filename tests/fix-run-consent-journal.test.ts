import {execFile} from "node:child_process";
import assert from "node:assert/strict";
import {chmod,mkdir,mkdtemp,realpath,readdir,rename,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test,{type TestContext} from "node:test";
import {promisify} from "node:util";
import {rm} from "node:fs/promises";
import {openFixConsentJournal} from "../src/review/fix-run-consent-journal.js";

const posix=process.platform==="linux"||process.platform==="darwin",now=123000;
const claim={nonce:"1".repeat(64),purpose:"authorize-fix-writer",notBefore:now-50,expiresAt:now+50} as const;
const mode={skip:posix?false:"El almacenamiento durable en este sistema aún no está admitido"};
async function scratch(t:TestContext){
 const root=await realpath(await mkdtemp(join(tmpdir(),"asen-fix-nonce-")));
 t.after(()=>rm(root,{recursive:true,force:true}));
 return root;
}
const run=promisify(execFile),moduleUrl=new URL("../src/review/fix-run-consent-journal.ts",import.meta.url).href;
const child=`const {openFixConsentJournal}=await import(${JSON.stringify(moduleUrl)});
const [path,raw]=process.argv.slice(1);
const journal=await openFixConsentJournal({storageDir:path,clock:()=>123000});
process.stdout.write(String(await journal.claimFreshNonce(JSON.parse(raw))));`;
async function claimInProcess(root:string,value:typeof claim|Omit<typeof claim,"purpose">&{purpose:"save-odd-fix-plan"}){
 const result=await run(process.execPath,["--import","tsx","--input-type=module","-e",child,root,JSON.stringify(value)],{timeout:12_000});
 assert.equal(result.stderr,"");
 return result.stdout;
}

test("un único ganador entre cuatro procesos; reiniciar y cambiar de propósito no reciclan el nonce",mode,async t=>{
 const root=await scratch(t);
 const attempts=await Promise.all(Array.from({length:4},()=>claimInProcess(root,claim)));
 assert.equal(attempts.filter(x=>x==="true").length,1);
 assert.equal(attempts.filter(x=>x==="false").length,3);
 assert.equal(await claimInProcess(root,{...claim,purpose:"save-odd-fix-plan"}),"false");
 assert.deepEqual(await readdir(root),[claim.nonce+".claimed"]);
});
test("fuera de vigencia no se reserva; un marcador existente siempre bloquea",mode,async t=>{
 const root=await scratch(t);
 let time=claim.expiresAt;
 const journal=await openFixConsentJournal({storageDir:root,clock:()=>time});
 assert.equal(await journal.claimFreshNonce(claim),false);
 assert.deepEqual(await readdir(root),[]);
 time=now;
 await writeFile(join(root,claim.nonce+".claimed"),"",{flag:"wx",mode:0o600});
 assert.equal(await journal.claimFreshNonce(claim),false);
});
test("prerrequisitos de almacenamiento y nonce se rechazan sin escribir",mode,async t=>{
 const root=await scratch(t);
 await chmod(root,0o755);
 await assert.rejects(openFixConsentJournal({storageDir:root}),/privado/u);
 await chmod(root,0o700);
 const journal=await openFixConsentJournal({storageDir:root,clock:()=>now});
 await assert.rejects(journal.claimFreshNonce({...claim,nonce:"no-canonico"}),/inválida/u);
 assert.deepEqual(await readdir(root),[]);
 await assert.rejects(openFixConsentJournal({storageDir:"relativo"}),/absoluta/u);
});
test("cambiar el directorio después de abrirlo no se admite",mode,async t=>{
 const root=await scratch(t),path=join(root,"host"),backup=join(root,"previo");
 await mkdir(path,{mode:0o700});
 const journal=await openFixConsentJournal({storageDir:path,clock:()=>now});
 await rename(path,backup);
 await mkdir(path,{mode:0o700});
 await assert.rejects(journal.claimFreshNonce(claim),/identidad/u);
 assert.deepEqual(await readdir(path),[]);
});
test("rechaza sistemas sin garantía de persistencia implementada",{skip:posix},async()=>{
 await assert.rejects(openFixConsentJournal({storageDir:"no consultado"}),/sistema/u);
});
