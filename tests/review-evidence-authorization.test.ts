import assert from "node:assert/strict";
import test,{type TestContext} from "node:test";
import {spawn} from "node:child_process";
import {createHmac,randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {loadReceiptSigningKey} from "../src/evidence/review-receipt.js";
import {loadEvidenceAuthorization,assertEvidenceAuthorization,consumeEvidenceAuthorization} from "../src/review/evidence-authorization.js";
import {registerOrdinaryReviewCommand} from "../src/review/ordinary-review-command.js";
import type {PiReviewRegistry,PiReviewerModel} from "../src/review/pi-model-reviewer.js";

type Command=Parameters<Parameters<typeof registerOrdinaryReviewCommand>[0]>[1];

const SCHEMA="asen.evidence-authorization/v1",JOURNAL="evidence-authorizations.json";
interface AuthBody{
 schema:string;authorizationId:string;createdAt:string;expiresAt:string;purpose:string;
 repositoryRoot:string;candidateRevision:string;judges:string[];nonce:string;
}
/** The canonical signed body: exactly the schema fields, in schema order, without `signature`. */
function canonical(fields:AuthBody):string{
 return JSON.stringify({schema:fields.schema,authorizationId:fields.authorizationId,createdAt:fields.createdAt,
  expiresAt:fields.expiresAt,purpose:fields.purpose,repositoryRoot:fields.repositoryRoot,
  candidateRevision:fields.candidateRevision,judges:fields.judges,nonce:fields.nonce});
}
function mac(key:Buffer,fields:AuthBody):string{
 return "hmac-sha256:"+createHmac("sha256",key).update(`asen.evidence-authorization/v1\0${canonical(fields)}`).digest("hex");
}
function scratch(t:TestContext):string{
 const root=realpathSync(mkdtempSync(join(tmpdir(),"asen-evidence-authorization-")));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 return root;
}
async function issue(storageDir:string,overrides:Partial<AuthBody>={},signatureOverride?:string):Promise<{file:string;fields:AuthBody;signature:string}>{
 const fields:AuthBody={schema:SCHEMA,authorizationId:"auth-"+randomUUID(),createdAt:new Date(Date.now()-60000).toISOString(),
  expiresAt:new Date(Date.now()+600000).toISOString(),purpose:"dual-review",repositoryRoot:storageDir,
  candidateRevision:"a".repeat(40),judges:["openai/judge-a","openai/judge-b"],nonce:"nonce-"+randomUUID(),...overrides};
 const signature=signatureOverride??mac(await loadReceiptSigningKey(storageDir),fields),file=join(storageDir,`authorization-${randomUUID()}.json`);
 writeFileSync(file,JSON.stringify({...fields,signature}));
 return {file,fields,signature};
}
function envFor(storageDir:string,file:string):Record<string,string>{
 return {ASEN_STORAGE_DIR:storageDir,ASEN_EVIDENCE_AUTHORIZATION:file};
}
function expectation(fields:AuthBody){
 return {repositoryRoot:fields.repositoryRoot,candidateRevision:fields.candidateRevision,judges:fields.judges};
}

test("a valid authorization for the exact candidate and judges permits execution and leaves a durable record",async t=>{
 const storage=scratch(t),{file,fields}=await issue(storage);
 const authorization=await loadEvidenceAuthorization(envFor(storage,file));
 assert.ok(authorization);
 assert.doesNotThrow(()=>assertEvidenceAuthorization(authorization,expectation(fields)));
 const record=await consumeEvidenceAuthorization(authorization,envFor(storage,file));
 assert.equal(record.authorizationId,fields.authorizationId);assert.equal(record.nonce,fields.nonce);
 assert.equal(record.candidateRevision,fields.candidateRevision);assert.deepEqual([...record.judges],fields.judges);
 assert.match(record.consumedAt,/^\d{4}-\d{2}-\d{2}T/u);
 const journal=JSON.parse(readFileSync(join(storage,JOURNAL),"utf8"));
 assert.equal(journal.schema,"asen.evidence-authorization-consumptions/v1");assert.equal(journal.revision,1);
 assert.deepEqual(journal.records.map((row:{authorizationId:string})=>row.authorizationId),[fields.authorizationId]);
 assert.equal(journal.records[0]?.nonce,fields.nonce);
});

test("a wrong signature blocks instead of trusting the declared evidence",async t=>{
 const storage=scratch(t),{file}=await issue(storage,{},"hmac-sha256:"+"0".repeat(64));
 await assert.rejects(loadEvidenceAuthorization(envFor(storage,file)),/signature/u);
});

test("a tampered body that keeps the old signature blocks",async t=>{
 const storage=scratch(t),{file,fields,signature}=await issue(storage);
 writeFileSync(file,JSON.stringify({...fields,nonce:"nonce-tampered-0123456789",signature}));
 await assert.rejects(loadEvidenceAuthorization(envFor(storage,file)),/signature/u);
});

test("an expired authorization blocks",async t=>{
 const storage=scratch(t),{file}=await issue(storage,{createdAt:new Date(Date.now()-7200000).toISOString(),expiresAt:new Date(Date.now()-3600000).toISOString()});
 await assert.rejects(loadEvidenceAuthorization(envFor(storage,file)),/expired/u);
});

test("an authorization that is not yet valid blocks",async t=>{
 const storage=scratch(t),{file}=await issue(storage,{createdAt:new Date(Date.now()+3600000).toISOString(),expiresAt:new Date(Date.now()+7200000).toISOString()});
 await assert.rejects(loadEvidenceAuthorization(envFor(storage,file)),/not yet valid|expired/u);
});

test("a different candidate revision blocks",async t=>{
 const storage=scratch(t),{file,fields}=await issue(storage);
 const authorization=await loadEvidenceAuthorization(envFor(storage,file));
 assert.throws(()=>assertEvidenceAuthorization(authorization,{...expectation(fields),candidateRevision:"b".repeat(40)}),/candidate/u);
});

test("different or reordered judges block",async t=>{
 const storage=scratch(t),{file,fields}=await issue(storage);
 const authorization=await loadEvidenceAuthorization(envFor(storage,file));
 assert.throws(()=>assertEvidenceAuthorization(authorization,{...expectation(fields),judges:["openai/judge-b","openai/judge-a"]}),/judges/u);
 assert.throws(()=>assertEvidenceAuthorization(authorization,{...expectation(fields),judges:["openai/judge-a","openai/other"]}),/judges/u);
 assert.throws(()=>assertEvidenceAuthorization(authorization,{...expectation(fields),judges:["openai/judge-a"]}),/judges/u);
});

test("a different repository root blocks",async t=>{
 const storage=scratch(t),{file,fields}=await issue(storage);
 const authorization=await loadEvidenceAuthorization(envFor(storage,file));
 assert.throws(()=>assertEvidenceAuthorization(authorization,{...expectation(fields),repositoryRoot:realpathSync(tmpdir())}),/repository/u);
});

test("without the authorization variable the current interactive behavior is preserved",async t=>{
 const storage=scratch(t);
 assert.equal(await loadEvidenceAuthorization({ASEN_STORAGE_DIR:storage}),undefined);
 assert.throws(()=>assertEvidenceAuthorization(undefined,{repositoryRoot:storage,candidateRevision:"a".repeat(40),judges:["openai/judge-a","openai/judge-b"]}),/required/u);
});

test("format violations, including a missing nonce, block",async t=>{
 const storage=scratch(t);
 const cases:[string,Record<string,unknown>][]=[
  ["schema",{schema:"asen.evidence-authorization/v2"}],
  ["purpose",{purpose:"single-review"}],
  ["shape",{nonce:undefined}],
  ["nonce",{nonce:"short"}],
  ["candidate revision",{candidateRevision:"not-a-revision"}],
  ["judges",{judges:["openai/judge-a"]}],
  ["judges",{judges:["openai/judge-a","openai/judge-a"]}],
  ["repository root",{repositoryRoot:"relative/path"}]
 ];
 for(const [label,patch] of cases){
  const {file,fields}=await issue(storage);
  writeFileSync(file,JSON.stringify({...fields,...patch,signature:mac(await loadReceiptSigningKey(storage),fields)}));
  await assert.rejects(loadEvidenceAuthorization(envFor(storage,file)),new RegExp(label,"u"),label);
 }
});

test("the same nonce cannot be consumed twice",async t=>{
 const storage=scratch(t),{file}=await issue(storage),env=envFor(storage,file);
 const first=await loadEvidenceAuthorization(env);
 await consumeEvidenceAuthorization(first,env);
 const second=await loadEvidenceAuthorization(env);
 assert.ok(second);
 await assert.rejects(consumeEvidenceAuthorization(second,env),/already consumed/u);
});

test("two real concurrent processes consume exactly one authorization",async t=>{
 const storage=scratch(t),{file}=await issue(storage);
 const moduleUrl=pathToFileURL(join(process.cwd(),"src/review/evidence-authorization.ts")).href;
 const script=`import {loadEvidenceAuthorization,consumeEvidenceAuthorization} from ${JSON.stringify(moduleUrl)};
const authorization=await loadEvidenceAuthorization(process.env);
await new Promise(resolve=>setTimeout(resolve,300));
try{const record=await consumeEvidenceAuthorization(authorization,process.env);console.log("consumed "+record.authorizationId);}
catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}`;
 const run=()=>new Promise<{code:number|null;stdout:string;stderr:string}>((resolve,reject)=>{
  const child=spawn(process.execPath,["--import","tsx","--input-type=module","-e",script],{cwd:process.cwd(),env:{...process.env,...envFor(storage,file)},stdio:["ignore","pipe","pipe"]});
  let stdout="",stderr="";child.stdout.setEncoding("utf8").on("data",chunk=>{stdout+=chunk;});child.stderr.setEncoding("utf8").on("data",chunk=>{stderr+=chunk;});
  child.once("error",reject);child.once("close",code=>resolve({code,stdout,stderr}));
 });
 const results=await Promise.all([run(),run()]);
 const winners=results.filter(result=>result.code===0),losers=results.filter(result=>result.code!==0);
 assert.equal(winners.length,1,results.map(result=>`${result.code}:${result.stdout}:${result.stderr}`).join("\n"));
 assert.equal(losers.length,1);assert.match(losers[0]!.stderr,/already consumed/u);
 const journal=JSON.parse(readFileSync(join(storage,JOURNAL),"utf8"));
 assert.equal(journal.records.length,1);
});

test("a corrupt journal blocks instead of being treated as an empty store",async t=>{
 const storage=scratch(t),{file}=await issue(storage),env=envFor(storage,file);
 const authorization=await loadEvidenceAuthorization(env);
 for(const corrupt of ["{broken",JSON.stringify({schema:"asen.evidence-authorization-consumptions/v1",revision:1,records:[{authorizationId:"only-one"}]})]){
  writeFileSync(join(storage,JOURNAL),corrupt);
  await assert.rejects(consumeEvidenceAuthorization(authorization,env),/journal is corrupt/u,corrupt.slice(0,40));
 }
});

/* --- Public command integration: Judgment Day uses declared evidence, never a dialog. --- */

const author={provider:"author-provider",id:"writer"},reviewerA={provider:"review-provider",id:"reviewer-one"},reviewerB={provider:"review-provider",id:"reviewer-two"};
function git(root:string,...args:string[]):string{return execFileSync("git",["-C",root,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();}
function judgmentDayHarness(t:TestContext){
 const root=realpathSync(mkdtempSync(join(tmpdir(),"asen-evidence-command-")));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 git(root,"init","-q");git(root,"-c","user.name=ASEN test","-c","user.email=asen@example.invalid","commit","-q","--allow-empty","-m","base");
 writeFileSync(join(root,"target.txt"),"committed base\n");git(root,"add","target.txt");
 git(root,"-c","user.name=ASEN test","-c","user.email=asen@example.invalid","commit","-q","-m","track target");
 writeFileSync(join(root,"target.txt"),"candidate\n");
 const commands=new Map<string,Command>(),consent:Array<{title:string;message:string}>=[],modelCalls:string[]=[];
 const control={async observe(){return Object.freeze({operation:"assess",status:"unavailable",reason:"unconfigured",reviewAuthority:false,deliveryAuthority:false});}};
 registerOrdinaryReviewCommand((name,command)=>commands.set(name,command),control as never);
 const registry={getAvailable:()=>[author,reviewerA,reviewerB],hasConfiguredAuth:(model:PiReviewerModel)=>model.provider!=="author-provider",
  streamSimple:(model:PiReviewerModel)=>{
   modelCalls.push(model.provider+"/"+model.id);
   const answer={verdict:"pass",summary:"Reviewed the exact diff",findings:[]};
   return (async function*(){yield {type:"done" as const,reason:"stop" as const,message:{content:[{type:"text",text:JSON.stringify(answer)}],role:"assistant",provider:model.provider}};})();
  }} as unknown as PiReviewRegistry;
 const context={cwd:root,hasUI:true,modelRegistry:registry,model:author,sessionManager:{getSessionId:()=>"session-evidence"},
  ui:{notify:()=>{},select:async(_title:string,options:string[])=>options[0],
   editor:async(title:string)=>title.includes("untracked")?"[]":title.includes("Rutas exactas")?'["target.txt"]':"Check the task requirements",
   confirm:async(title:string,message:string)=>{consent.push({title,message});return true;}}};
 return {handler:commands.get("asen-review")!.handler,context,consent,modelCalls,root};
}
async function withEnvironment(overrides:Record<string,string|undefined>,body:()=>Promise<void>):Promise<void>{
 const keys=Object.keys(overrides),previous=keys.map(key=>[key,process.env[key]] as const);
 try{for(const key of keys){const value=overrides[key];if(value===undefined)delete process.env[key];else process.env[key]=value;}await body();}
 finally{for(const [key,value] of previous){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
}

test("judgment-day records the declared authorization without calling the consent dialog",async t=>{
 const state=judgmentDayHarness(t),storage=scratch(t);
 await withEnvironment({ASEN_EVIDENCE_AUTHORIZATION:undefined,ASEN_STORAGE_DIR:undefined},async()=>{
  const first=await state.handler("workspace judgment-day",state.context) as {status:string;candidate:{revision:string}};
  assert.equal(first.status,"analysis-complete");assert.equal(state.consent.length,1,"the unchanged path still requires consent");
  assert.equal("authorization" in first,false);
  const {file}=await issue(storage,{authorizationId:"authorization-1",repositoryRoot:state.root,candidateRevision:first.candidate.revision,
   judges:["review-provider/reviewer-one","review-provider/reviewer-two"]});
  await withEnvironment({ASEN_EVIDENCE_AUTHORIZATION:file,ASEN_STORAGE_DIR:storage},async()=>{
   const second=await state.handler("workspace judgment-day",state.context) as {
    status:string;acceptance:string;deliveryAuthority:boolean;fixAgent:string;
    authorization:{authorizationId:string;mode:string};
   };
   assert.equal(second.status,"analysis-complete");
   assert.deepEqual(second.authorization,{authorizationId:"authorization-1",mode:"evidence-declared"});
   assert.equal(state.consent.length,1,"declared evidence must not open the consent dialog");
   assert.equal(second.acceptance,"not-accepted");assert.equal(second.deliveryAuthority,false);assert.equal(second.fixAgent,"not-launched");
   const journal=JSON.parse(readFileSync(join(storage,JOURNAL),"utf8"));
   assert.deepEqual(journal.records.map((row:{authorizationId:string})=>row.authorizationId),["authorization-1"]);
  });
 });
});
