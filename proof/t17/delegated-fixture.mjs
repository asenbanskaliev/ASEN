import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {linkSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {dirname,join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath,pathToFileURL} from "node:url";
import {SUBJECT} from "./preflight.mjs";
const SCHEMA="asen.t17.delegated-fixture/v1";
const caps={nativePiConsent:false,independentHumanAcceptance:false,originalT17Admitted:false,
 accepted:false,providerCalls:0,actualWriters:false,actualJudges:false,globalFull:false,automaticMerge:false};
const run=(exe,args,opts)=>spawnSync(exe,args,{encoding:"utf8",stdio:["ignore","pipe","pipe"],maxBuffer:1_048_576,
 timeout:opts.timeout??15_000,killSignal:"SIGKILL",cwd:opts.cwd,env:opts.env});

export function sanitizeDelegatedFixture(raw,product,subject=SUBJECT){
 assert.deepEqual(subject,SUBJECT);
 assert.equal(raw.schema,"asen.p04.dual-recovery/v1");
 assert.equal(raw.sha,subject.sha);
 assert.equal(raw.mode,"fixture-no-provider");
 assert.equal(raw.authorization,"TEST_HOST_ONLY");
 assert.equal(raw.status,"PASS_SIMULATED_TWO_PROCESS_RECOVERY_ONLY");
 assert.equal(raw.stage,"complete");
 assert.equal(raw.failure,null);
 for(const key of ["humanConsent","nativeParentTui","globalFull","autoRetry","autoMerge","billingVerified"])assert.equal(raw[key],false,key);
 for(const key of ["bothAdmitted","bothStoppedAfterWrite","ownerKilled","groupsStopped","changesPreserved","noReplay","successorNotStarted"])
  assert.equal(raw[key],true,key);
 assert.equal(raw.model,null);
 for(const key of ["interrupted","blocked","reopens"])assert.equal(raw[key],2,key);

 // Counterfactual fixture: even supplying otherwise-success-shaped synthetic
 // Writer/judge fields cannot carry delegated authority into the native gate.
 const writers=["a","b"].map((id,i)=>({
  taskId:"fixture-"+id,sessionId:"fixture-"+id,worktree:"fixture/wt/"+id,modelActual:"fixture/mock-"+id,
  candidateSha:subject.sha,authorizedPaths:[id+".txt"],changedPaths:[id+".txt"],
  startedAtMs:i+1,completedAtMs:i+4,piProcessObserved:true,providerReceiptObserved:true,
  humanGrantVerified:false,testsPassed:true,nativeWriteObserved:true,
 }));
 const counterfactual={candidateSha:subject.sha,githubRunId:"9000001",writers,
  review:{modelA:"fixture/mock-judge-a",modelB:"fixture/mock-judge-b",judgeAReceiptObserved:true,
   judgeBReceiptObserved:true,verdictA:"pass",verdictB:"pass",unresolvedFindings:0},
  joinedTestsPassed:true,exactCandidateChecked:true,humanAcceptanceVerified:false,automaticMerge:false};
 const result=product(subject.sha,counterfactual);
 assert.equal(result.status,"blocked");
 assert.equal(result.accepted,false);
 assert.equal(result.blockers.length,2,"counterfactual blocked solely by native grant/acceptance obligations");
 assert.ok(result.blockers.some(x=>x.includes("permiso de Writer")));
 assert.ok(result.blockers.some(x=>x.includes("aceptación")));
 return {schema:SCHEMA,subject,variant:"delegated-synthetic-nonhuman",scope:["a.txt","b.txt"],
  result:"PASS_PROVIDER_FREE_FIXTURE_ONLY",twoFixtureProcesses:true,reopens:2,noReplay:true,
  successorNotStarted:true,nativeGate:result.status,nativeGateReason:"no-native-writer-grants-and-no-final-human-acceptance",...caps};
}

function publish(output,receipt){
 const temporary=mkdtempSync(join(dirname(output),".t17-"));
 try{const source=join(temporary,"receipt.json");writeFileSync(source,JSON.stringify(receipt,null,2)+"\n",{flag:"wx",mode:0o600});linkSync(source,output);}
 finally{rmSync(temporary,{recursive:true,force:true});}
}

export async function executeDelegatedFixture({candidate,output}){
 assert.equal(process.platform,"linux");
 assert.equal(process.version,"v22.19.0");
 // Fail fast if launched in any credential-bearing execution context.
 for(const k of ["NVIDIA_API_KEY","OPENAI_API_KEY","ANTHROPIC_API_KEY","GEMINI_API_KEY","GROQ_API_KEY","OPENROUTER_API_KEY","GH_TOKEN","GITHUB_TOKEN"])
  assert.ok(!process.env[k],"credential-bearing environment not accepted");
 const cwd=resolve(candidate),out=resolve(output),scratch=mkdtempSync(join(tmpdir(),"asen-t17-delegated-"));
 try{
  const path=process.env.PATH??"";
  const env={PATH:path,HOME:scratch,USERPROFILE:scratch,TMPDIR:scratch,GIT_CONFIG_GLOBAL:"/dev/null",
   GIT_CONFIG_NOSYSTEM:"1",GIT_TERMINAL_PROMPT:"0",PI_TELEMETRY:"0",P04_DUAL_REAL:"0",
   ASEN_EXPECTED_SHA:SUBJECT.sha,ASEN_P04_DUAL_REPORT:join(scratch,"private-raw.json")};
  const get=(...args)=>{
   const result=run("git",args,{cwd,env});assert.equal(result.status,0,"Git preflight failed");return result.stdout.trim();
  };
  assert.equal(get("rev-parse","HEAD"),SUBJECT.sha);
  assert.equal(get("rev-parse","HEAD^{tree}"),SUBJECT.tree);
  assert.equal(get("status","--porcelain","--untracked-files=all"),"");
  const executed=run(process.execPath,["--import","tsx","scripts/p04-two-real-writers.mjs"],{cwd,env,timeout:260_000});
  assert.equal(executed.status,0,"Isolated provider-free fixture failed; raw process output is not published");
  assert.equal(get("rev-parse","HEAD"),SUBJECT.sha);
  assert.equal(get("status","--porcelain","--untracked-files=all"),"");
  const raw=JSON.parse(readFileSync(env.ASEN_P04_DUAL_REPORT,"utf8"));
  const file=pathToFileURL(join(cwd,"src/runtime/agents/flow-closure-evidence.ts")).href;
  const {inspectFlow17}=await import(file);
  const receipt=sanitizeDelegatedFixture(raw,inspectFlow17);
  publish(out,receipt);
  console.log("Delegated fixture verified; original T17 blocked, providerCalls=0");
  return receipt;
 }finally{rmSync(scratch,{recursive:true,force:true,maxRetries:3,retryDelay:50});}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 assert.equal(process.argv.length,4,"usage: node --import <pinned tsx> delegated-fixture.mjs <checkout> <output>");
 await executeDelegatedFixture({candidate:process.argv[2],output:process.argv[3]});
}
