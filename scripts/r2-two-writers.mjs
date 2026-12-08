#!/usr/bin/env node
/**
 * R2: two real Writers on isolated worktrees, running at the same time.
 *
 * Reuses existing ASEN architecture instead of a parallel implementation:
 * - src/runtime/agents/parallel-worktrees.ts prepares two isolated worktrees
 *   from one pinned commit and burns its allocations at dispatch time.
 * - src/agents/dispatcher.ts performs the exact Writer authorization
 *   (writer admission, apply phase grant, skill evidence, workspace lease).
 * - src/agents/pi-process-runner.ts launches each real Pi child, with the
 *   authority extension and one exact write receipt per file.
 * - src/runtime/lifecycle/workspace-writer-lease.ts is reached through the
 *   Dispatcher (acquireActiveWriterLease) and keeps one writer per worktree.
 *
 * No Proxy wraps the Pi host. No NVIDIA requirement: the model is whatever Pi
 * can route (default openai/gpt-6.1-sol). No commit and no merge is performed.
 *
 * Usage:
 *   node --import tsx scripts/r2-two-writers.mjs --repo <root> [--model <provider/id>]
 *     [--report <file>] [--timeout-ms <n>] [--cleanup] [--prepare-only]
 *
 * Exit code 0 only when both writers overlap in time, each changed exactly its
 * own file with the exact requested bytes, and the source repository is still
 * clean at the original commit. Otherwise exits non-zero with a JSON report.
 */
import {execFileSync} from "node:child_process";
import {createHash,randomUUID} from "node:crypto";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync} from "node:fs";
import {homedir,tmpdir} from "node:os";
import {dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {Dispatcher} from "../src/agents/dispatcher.js";
import {PiProcessRunner,configuredPiProviderCredential} from "../src/agents/pi-process-runner.js";
import {EvidenceStore} from "../src/evidence/store.js";
import {deriveOddFacts,planOddRoute} from "../src/flow/odd-routing.js";
import {buildOrchestrationPlan} from "../src/orchestration/orchestrator.js";
import {decideLifecycleApplicability} from "../src/lifecycle/applicability.js";
import {issueOrganicWriterAdmission} from "../src/lifecycle/skill-lifecycle.js";
import {issueSkillContext} from "../src/skills/context.js";
import {selectSkills} from "../src/skills/registry.js";
import {isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";
import {prepareParallelWorkerWorktrees,dispatchApprovedParallelWorkers} from "../src/runtime/agents/parallel-worktrees.js";
import {sameWorkspaceIdentityPath} from "../src/runtime/workspace-store.js";
import {normalizeT06PiChildSelection} from "../src/runtime/agents/t06-pi-receipt-validator.js";

const DEFAULT_MODEL="openai/gpt-6.1-sol";
const DEFAULT_TIMEOUT_MS=180_000;
const MAX_TIMEOUT_MS=1_800_000;
const WRITE_PATHS=Object.freeze(["a.txt","b.txt"]);
const TASK_IDS=Object.freeze(["r2-a","r2-b"]);
const SESSION_IDS=Object.freeze(["r2-session-a","r2-session-b"]);
// Only the credential names PiProcessRunner accepts. OpenAI is intentionally
// absent: it must be configured in Pi itself, never smuggled through the host.
const CREDENTIAL_BY_PROVIDER=Object.freeze({
  openrouter:"OPENROUTER_API_KEY",llm7:"LLM7_API_KEY",groq:"GROQ_API_KEY",
  nvidia:"NVIDIA_API_KEY",ollama:"OLLAMA_API_KEY"
});
const MODEL_PATTERN=/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._\/-]*$/u;
const SKILL_PATH_PATTERN=/^skills\/asen-[a-z-]+\/SKILL\.md$/u;

class Stop extends Error{}

function sha256(text){return createHash("sha256").update(text).digest("hex");}

function runGit(cwd,...args){
  return execFileSync("git",["-c","core.fsmonitor=false","-C",cwd,...args],{
    encoding:"utf8",env:isolatedGitEnvironment(),stdio:["ignore","pipe","pipe"],
    timeout:20_000,windowsHide:true,maxBuffer:4_000_000
  }).replace(/\r\n/gu,"\n");
}

function git(cwd,...args){return runGit(cwd,...args).trim();}

function gitStatus(root){
  return runGit(root,"status","--porcelain=v1","--untracked-files=all");
}

function changedPaths(root){
  return gitStatus(root)
    .split(/\r?\n/u).filter(Boolean).map(row=>{
      if(row.length<4)throw new Error("git status returned a malformed row");
      if(/[RC]/u.test(row.slice(0,2)))throw new Error("rename/copy is outside the R2 write contract");
      return row.slice(3);
    });
}

// Never emit credential material. Broad shapes first, so a partially matching
// prefix cannot survive: bearer tokens, query credentials and provider keys.
function redact(value){
  return String(value)
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/giu,"Bearer [redacted]")
    .replace(/([?&](?:key|api_key|apikey|apiKey|token|access_token|secret)=)[^&\s"'`]+/giu,"$1[redacted]")
    .replace(/\b(?:sk|pk|rk|nvapi|gsk|xai|hf|key|token)[-_][A-Za-z0-9._-]{6,}/giu,"[redacted]")
    .replace(/\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{6,}/gu,"[redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/gu,"[redacted]");
}

function sanitize(value){
  return redact(value).replace(/[\r\n]+/gu," ").slice(0,600);
}

/** Bounded, redacted child stderr. Never a credentials file's content. */
function boundedStderr(value,limit=2048){
  if(!value)return null;
  const text=redact(value).replace(/\u001b\[[0-9;]*[A-Za-z]/gu,"");
  return text.length<=limit?text:`…${text.slice(-limit)}`;
}

function piConfigDirectory(){
  const override=process.env.PI_CODING_AGENT_DIR;
  const home=process.env.HOME??process.env.USERPROFILE??homedir();
  if(!override)return join(home,".pi","agent");
  if(override.startsWith("file:"))return fileURLToPath(override);
  if(override==="~")return home;
  if(override.startsWith("~/")||override.startsWith("~\\"))return join(home,override.slice(2));
  return resolve(override);
}

/** Which auth the runner will use, by name only: no value, no file content. */
function authMode(credential,model){
  if(credential)return "env";
  try{
    const file=join(piConfigDirectory(),"auth.json");
    if(!existsSync(file))return "missing";
    const parsed=JSON.parse(readFileSync(file,"utf8"));
    if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return "missing";
    const provider=model.slice(0,model.indexOf("/"));
    const entry=Object.hasOwn(parsed,provider)?parsed[provider]:undefined;
    return entry&&typeof entry==="object"?"pi-config":"missing";
  }catch{return "missing";}
}

function classifyWriterOutput(output){
  if(!output)return "writer-error";
  if(/child model selection was not confirmed/iu.test(output))return "model-not-confirmed";
  if(/authority extension/iu.test(output))return "authority-extension";
  if(/skill/iu.test(output))return "skill";
  if(/timed out|timeout/iu.test(output))return "timeout";
  if(/cancelled/iu.test(output))return "cancelled";
  if(/exited with code/iu.test(output))return "process-exit";
  if(/exact write receipt/iu.test(output))return "exact-write-receipt";
  if(/write tools require/iu.test(output))return "write-authority";
  return "writer-error";
}

function parseOptions(argv){
  const options={repo:undefined,model:DEFAULT_MODEL,report:undefined,timeoutMs:DEFAULT_TIMEOUT_MS,cleanup:false,prepareOnly:false,help:false};
  for(let index=0;index<argv.length;index++){
    const argument=argv[index],take=()=>{
      const value=argv[++index];
      if(value===undefined)throw new Error(`Missing value for ${argument}`);
      return value;
    };
    if(argument==="--repo")options.repo=take();
    else if(argument==="--model")options.model=take();
    else if(argument==="--report")options.report=take();
    else if(argument==="--timeout-ms"){
      const value=Number(take());
      if(!Number.isInteger(value)||value<1_000||value>MAX_TIMEOUT_MS)throw new Error(`--timeout-ms must be an integer between 1000 and ${MAX_TIMEOUT_MS}`);
      options.timeoutMs=value;
    }
    else if(argument==="--cleanup")options.cleanup=true;
    else if(argument==="--prepare-only")options.prepareOnly=true;
    else if(argument==="--help"||argument==="-h")options.help=true;
    else throw new Error(`Unknown argument: ${argument}`);
  }
  if(options.help)return options;
  if(!options.repo)throw new Error("--repo <root> is required");
  if(options.model!==options.model.trim()||options.model.length>256||!MODEL_PATTERN.test(options.model))
    throw new Error("--model must be a provider/model identifier");
  return options;
}

function printHelp(){
  process.stdout.write([
    "R2 two real Writers on isolated worktrees.",
    "",
    "Usage: node --import tsx scripts/r2-two-writers.mjs --repo <root> [options]",
    "",
    "  --repo <root>       Exact clean Git repository to branch worktrees from (required).",
    `  --model <id>        Pi-routed model, provider/id (default ${DEFAULT_MODEL}).`,
    "  --report <file>     Also write the JSON report to this private file.",
    `  --timeout-ms <n>    Per-writer timeout, 1000..${MAX_TIMEOUT_MS} (default ${DEFAULT_TIMEOUT_MS}).`,
    "  --cleanup           On PASS, remove the two generated worktrees and prune metadata.",
    "  --prepare-only      Prepare worktrees and Writer authorizations, then stop without a model call.",
    "  --help              Show this help.",
    ""
  ].join("\n"));
}

function providerCredential(model){
  const override=configuredPiProviderCredential(process.env);
  if(override)return override;
  const provider=model.slice(0,model.indexOf("/")),name=CREDENTIAL_BY_PROVIDER[provider];
  return name&&process.env[name]?name:undefined;
}

function piLaunch(){
  if(process.platform!=="win32")return {command:process.env.PI_EXECUTABLE??"pi"};
  return {
    command:process.env.COMSPEC??"cmd.exe",
    rpcArgs:["/d","/s","/c",process.env.PI_EXECUTABLE??"pi.cmd","--mode","rpc"]
  };
}

function buildWorker({allocation,index,model,timeoutMs,scratch,policyRoot,evidence}){
  const path=allocation.writeSurfaces[0];
  const content=index===0?`ASEN-R2-A-${scratch.token}`:`ASEN-R2-B-${scratch.token}`;
  const taskId=TASK_IDS[index],sessionId=SESSION_IDS[index];
  const candidate={
    id:taskId,repository:allocation.root,revision:allocation.baseRevision,createdAt:new Date().toISOString()
  };
  const decision=planOddRoute(deriveOddFacts({
    taskIdentity:taskId,repositoryIdentity:allocation.root,intent:"implementation",
    scope:{kind:"known",expectedPaths:[path]},
    writes:[{path,changeKind:"behavior"}],riskOperations:[],
    session:{estimatedMinutes:15,continuation:false},testing:{kind:"required"},
    review:{kind:"none",estimatedMinutes:0},unresolvedDecisions:[]
  }));
  const plan=buildOrchestrationPlan({
    taskId,repository:allocation.root,prompt:`R2 isolated writer ${taskId}`,candidate
  },decision);
  if(!plan.routeEvidence)throw new Error("R2 orchestration route evidence was not issued");
  const applicability=decideLifecycleApplicability(decision,{
    taskIdentity:taskId,repositoryIdentity:allocation.root,
    candidate:{id:taskId,repository:allocation.root,revision:allocation.baseRevision},
    explicitMode:"organic",affectedSubsystems:["r2-isolated-writer"],
    expectedPaths:[path],requiredArtifacts:[]
  });
  const writerAdmission=issueOrganicWriterAdmission(applicability,[path]);
  const skillContext=issueSkillContext(`${taskId}:worker`,allocation.root,candidate,{
    phase:"apply",codeChange:true,risk:"high"
  });
  const skillPaths=selectSkills(skillContext).map(skill=>skill.path);
  const createdAt=new Date().toISOString();
  evidence.addRouteDecision(candidate,plan.routeEvidence,{
    id:`${taskId}:route`,summary:"R2 harness route for one isolated writer",createdAt
  });
  evidence.add(candidate,{id:`${taskId}:work-unit`,kind:"work-unit",status:"pass",
    summary:"One isolated R2 write unit",createdAt});
  evidence.add(candidate,{id:`${taskId}:scope`,kind:"scope",status:"pass",
    summary:`Only ${path} is authorized`,createdAt});
  evidence.add(candidate,{id:`${taskId}:rollback`,kind:"rollback",status:"pass",
    summary:"Stop without commit or merge; leave the change for review",createdAt});

  const observation={
    pid:null,startedAt:null,finishedAt:null,exitCode:null,signal:null,stderr:null,
    selectedModel:"unknown",writeStarts:0,writeEnds:0,writeErrors:0,toolErrors:0
  };
  const launch=piLaunch();
  const runner=new PiProcessRunner({
    command:launch.command,
    ...(launch.rpcArgs?{rpcArgs:launch.rpcArgs}:{}),
    policyRoot,
    ...(scratch.credential?{providerCredential:scratch.credential}:{}),
    requireChildModelBeforePrompt:true,
    oneShotWritePath:path,
    attributionFile:join(scratch.attributionDir,`${taskId}.json`),
    exactWriteReceipt:{path,fileSha256:sha256(content)},
    timeoutMs,
    // A real Pi RPC turn retains every assistant message_end and tool record.
    // 60 KB aborted healthy writers after their exact write had landed, so the
    // harness uses the runner's own default retained-output bound instead.
    maxOutputBytes:1_000_000,
    maxStreamBytes:8_000_000,
    onProcessStart:pid=>{observation.pid=pid;observation.startedAt=Date.now();},
    onProcessClose:details=>{
      observation.finishedAt=Date.now();
      observation.exitCode=details.code;
      observation.signal=details.signal;
      observation.stderr=boundedStderr(details.stderr);
    },
    onToolExecution:event=>{
      if(event.type==="tool_execution_end"&&event.isError)observation.toolErrors++;
      if(event.toolName==="write"&&event.type==="tool_execution_start")observation.writeStarts++;
      if(event.toolName==="write"&&event.type==="tool_execution_end"){
        observation.writeEnds++;
        if(event.isError)observation.writeErrors++;
      }
    }
  });
  runner.subscribeChildSelection(event=>{
    if(event.sessionId===sessionId&&sameWorkspaceIdentityPath(event.projectId,allocation.root))
      observation.selectedModel=normalizeT06PiChildSelection(event.model,model)??"mismatch";
  });

  const prompt=[
    "ASEN R2 isolated write check.",
    `Use exactly ONE native write call to replace only "${path}".`,
    "Write this exact UTF-8 content with no trailing newline and no extra characters:",
    content,
    "Do not use shell, commands, commits, or any other file. Stop right after writing."
  ].join("\n");

  return {
    taskId,sessionId,path,content,
    allocation,candidate,skillContext,skillPaths,writerAdmission,runner,observation,
    request:{
      id:`${taskId}:worker`,role:"worker",repository:allocation.root,isolationKey:sessionId,
      candidate,writeSurfaces:[path],skillContext,skillPaths,writerAdmission,
      model,thinking:"minimal",prompt
    }
  };
}

function verifyWorker(worker,baseRevision){
  const root=worker.allocation.root;
  const target=join(root,worker.path);
  const present=existsSync(target);
  const observedBytes=present?readFileSync(target,"utf8"):null;
  const changed=changedPaths(root);
  const headPinned=git(root,"rev-parse","HEAD")===baseRevision;
  const exactBytes=present&&observedBytes===worker.content;
  const exactScope=changed.length===1&&changed[0]===worker.path;
  return {
    taskId:worker.taskId,
    worktree:root,
    path:worker.path,
    expectedSha256:sha256(worker.content),
    observedSha256:present?sha256(observedBytes):null,
    exactBytes,
    exactScope,
    changedPaths:changed,
    headPinned
  };
}

function createReport(options){
  return {
    schema:"asen.r2.two-writers/v1",
    status:"FAIL",
    reason:null,
    preparedOnly:false,
    problems:[],
    model:options.model,
    providerCredential:undefined,
    costUnknown:true,
    repo:{root:null,requested:options.repo,baseRevision:null,cleanBefore:null,cleanAfter:null,headAfter:null},
    worktreeParent:null,
    worktrees:[],
    files:[],
    sessions:[],
    overlap:{overlapped:false,overlapMs:null,startsAt:[],endsAt:[]},
    cleanup:"not-run",
    startedAt:new Date().toISOString(),
    finishedAt:null
  };
}

async function main(){
  let options;
  try{options=parseOptions(process.argv.slice(2));}
  catch(error){
    process.stderr.write(`r2-two-writers: ${sanitize(error.message)}\n`);
    process.exitCode=2;
    return;
  }
  if(options.help){printHelp();return;}

  const report=createReport(options);
  const problems=report.problems;
  const stop=(code,detail)=>{
    problems.push({code,...(detail?{detail:sanitize(detail)}:{})});
    throw new Stop(code);
  };
  const packageRoot=resolve(dirname(fileURLToPath(import.meta.url)),"..");
  let scratch;
  let prepared;

  try{
    if(!existsSync(join(packageRoot,"extensions","authority.ts")))
      stop("package-root","The ASEN authority extension is missing under the harness package root");
    const credential=providerCredential(options.model);
    report.providerCredential=credential?`env:${credential}`:"pi-config";

    const requested=resolve(options.repo);
    if(!existsSync(requested))stop("repo-missing",`--repo does not exist: ${requested}`);
    const root=resolve(git(requested,"rev-parse","--show-toplevel"));
    if(!sameWorkspaceIdentityPath(root,requested))
      stop("repo-root-mismatch","--repo must be the exact Git top-level directory");
    report.repo.root=root;
    report.repo.baseRevision=git(root,"rev-parse","HEAD");
    report.repo.cleanBefore=gitStatus(root).trim()==="";
    if(!report.repo.cleanBefore)
      stop("source-dirty","The source repository must be clean before preparing worktrees");

    const base=resolve(mkdtempSync(join(tmpdir(),"asen-r2-")));
    const worktreeParent=join(base,"worktrees");
    const attributionDir=join(base,"attribution");
    mkdirSync(worktreeParent,{recursive:true,mode:0o700});
    mkdirSync(attributionDir,{recursive:true,mode:0o700});
    scratch={base,worktreeParent,attributionDir,token:randomUUID().replace(/-/gu,"").slice(0,8).toUpperCase(),
      credential};
    report.worktreeParent=base;

    const batchId=randomUUID();
    const units=TASK_IDS.map((taskId,index)=>({taskId,writeSurfaces:[WRITE_PATHS[index]]}));
    prepared=await prepareParallelWorkerWorktrees({
      sourceRoot:root,parentDir:worktreeParent,expectedHead:report.repo.baseRevision,
      units,batchId,
      confirm:async summary=>{
        const expected=units.map(unit=>({taskId:unit.taskId,writeSurfaces:unit.writeSurfaces}));
        const actual=summary.scopes.map(scope=>({taskId:scope.taskId,writeSurfaces:[...scope.writeSurfaces]}));
        if(summary.sourceRoot!==root||summary.revision!==report.repo.baseRevision||summary.creates!==2||
          JSON.stringify(actual)!==JSON.stringify(expected))throw new Error("R2 worktree preparation summary changed");
        return true;
      }
    });
    if(prepared.status!=="prepared")
      stop("worktree-preparation-failed","Worktree preparation was declined");

    report.worktrees=prepared.allocations.map(allocation=>({
      taskId:allocation.taskId,root:allocation.root,baseRevision:allocation.baseRevision,
      writeSurface:allocation.writeSurfaces[0]
    }));

    const evidence=new EvidenceStore();
    const workers=prepared.allocations.map((allocation,index)=>buildWorker({
      allocation,index,model:options.model,timeoutMs:options.timeoutMs,
      scratch,policyRoot:packageRoot,evidence
    }));
    for(const worker of workers){
      for(const skillPath of worker.skillPaths){
        if(!SKILL_PATH_PATTERN.test(skillPath))
          stop("skill-path-invalid",`${worker.taskId}: selected skill path is not Pi-native`);
        if(!existsSync(join(worker.allocation.root,skillPath)))
          stop("skill-missing",`${worker.taskId}: ${skillPath} is not present at the pinned commit`);
      }
    }
    if(options.prepareOnly){report.preparedOnly=true;return;}

    const runners=new Map(workers.map(worker=>[worker.allocation.root,worker.runner]));
    const compositeRunner={run:(request,signal)=>{
      const runner=runners.get(request.repository);
      if(!runner)throw new Error("R2 received a writer request without a matching runner");
      return runner.run(request,signal);
    }};
    const dispatcher=new Dispatcher(compositeRunner,evidence,2);
    const outcome=await dispatchApprovedParallelWorkers({
      dispatcher,allocations:prepared.allocations,requests:workers.map(worker=>worker.request)
    });

    for(const worker of workers)report.files.push(verifyWorker(worker,report.repo.baseRevision));

    for(let index=0;index<workers.length;index++){
      const worker=workers[index],result=outcome.results[index];
      const observed=worker.observation;
      worker.dispatchOk=result.ok;
      worker.dispatchReason=result.ok?null:(result.reason??classifyWriterOutput(result.result?.output));
      worker.dispatchDetail=result.ok?null:(result.result?.output?sanitize(result.result.output):null);
      const file=report.files.find(item=>item.taskId===worker.taskId);
      report.sessions.push({
        taskId:worker.taskId,sessionId:worker.sessionId,pid:observed.pid,
        startedAt:observed.startedAt===null?null:new Date(observed.startedAt).toISOString(),
        finishedAt:observed.finishedAt===null?null:new Date(observed.finishedAt).toISOString(),
        durationMs:observed.startedAt!==null&&observed.finishedAt!==null?observed.finishedAt-observed.startedAt:null,
        exitCode:observed.exitCode,signal:observed.signal,
        stderr:observed.stderr,
        requestedModel:options.model,
        effectiveModel:observed.selectedModel,
        auth:authMode(scratch.credential,options.model),
        dispatchOk:worker.dispatchOk,dispatchReason:worker.dispatchReason,
        ...(worker.dispatchDetail?{dispatchDetail:worker.dispatchDetail}:{}),
        write:file?{
          changedPaths:file.changedPaths,
          expectedHashes:{[file.path]:file.expectedSha256},
          actualHashes:{[file.path]:file.observedSha256},
          ok:file.exactBytes&&file.exactScope&&file.headPinned
        }:null
      });
      if(!worker.dispatchOk)
        problems.push({code:"dispatch-failed",taskId:worker.taskId,
          detail:worker.dispatchReason??"Worker dispatch did not complete"});
    }

    for(const worker of workers){
      const observed=worker.observation,file=report.files.find(item=>item.taskId===worker.taskId);
      if(observed.pid===null)problems.push({code:"process-not-started",taskId:worker.taskId});
      if(observed.startedAt===null||observed.finishedAt===null)
        problems.push({code:"process-not-completed",taskId:worker.taskId});
      if(file&&!file.exactBytes)
        problems.push({code:"write-content-mismatch",taskId:worker.taskId,
          detail:`expected ${file.expectedSha256}, observed ${file.observedSha256??"missing"}`});
      if(file&&!file.exactScope)
        problems.push({code:"write-scope-violation",taskId:worker.taskId,
          detail:`changed [${file.changedPaths.join(", ")}]`});
      if(file&&!file.headPinned)
        problems.push({code:"worktree-head-changed",taskId:worker.taskId});
      if(observed.writeStarts!==1||observed.writeEnds!==1)
        problems.push({code:"write-count",taskId:worker.taskId,
          detail:`starts ${observed.writeStarts}, ends ${observed.writeEnds}`});
      if(observed.writeErrors>0||observed.toolErrors>0)
        problems.push({code:"tool-error",taskId:worker.taskId,
          detail:`writeErrors ${observed.writeErrors}, toolErrors ${observed.toolErrors}`});
      if(observed.selectedModel!=="unknown"&&observed.selectedModel!==options.model)
        problems.push({code:"model-mismatch",taskId:worker.taskId,
          detail:`selected ${observed.selectedModel}`});
    }

    const starts=workers.map(worker=>worker.observation.startedAt);
    const ends=workers.map(worker=>worker.observation.finishedAt);
    const complete=starts.every(Number.isFinite)&&ends.every(Number.isFinite);
    const overlapped=complete&&Math.max(...starts)<Math.min(...ends);
    report.overlap={
      overlapped,
      overlapMs:overlapped?Math.min(...ends)-Math.max(...starts):null,
      startsAt:starts.map(value=>value===null?null:new Date(value).toISOString()),
      endsAt:ends.map(value=>value===null?null:new Date(value).toISOString())
    };
    if(!overlapped)
      problems.push({code:"no-overlap",detail:complete?
        "The two writer intervals do not intersect":"One or both writer processes did not complete"});

    report.repo.cleanAfter=gitStatus(root).trim()==="";
    report.repo.headAfter=git(root,"rev-parse","HEAD");
    if(!report.repo.cleanAfter||report.repo.headAfter!==report.repo.baseRevision)
      problems.push({code:"source-not-clean-after",
        detail:`clean ${report.repo.cleanAfter}, head ${report.repo.headAfter}`});
  }catch(error){
    if(!(error instanceof Stop))
      problems.push({code:"exception",detail:sanitize(error instanceof Error?error.message:String(error))});
  }finally{
    report.status=problems.length===0?(options.prepareOnly?"PREPARED":"PASS"):"FAIL";
    report.reason=problems.length?problems[0].code:null;
    report.finishedAt=new Date().toISOString();
    if(options.cleanup&&report.status==="PASS"&&prepared?.status==="prepared"){
      try{
        for(const allocation of prepared.allocations)
          git(report.repo.root,"worktree","remove","--force",allocation.root);
        git(report.repo.root,"worktree","prune");
        report.cleanup="removed";
      }catch(error){
        report.cleanup="failed";
        report.status="FAIL";
        report.reason="cleanup-failed";
        problems.push({code:"cleanup-failed",detail:sanitize(error instanceof Error?error.message:String(error))});
      }
    }else if(options.cleanup){
      report.cleanup="skipped-on-failure";
    }else{
      report.cleanup="kept-for-inspection";
    }
    const text=JSON.stringify(report,null,2)+"\n";
    if(options.report){
      const output=resolve(options.report);
      mkdirSync(dirname(output),{recursive:true,mode:0o700});
      writeFileSync(output,text,{encoding:"utf8",mode:0o600});
    }
    process.stdout.write(text);
    process.exitCode=report.status==="FAIL"?1:0;
  }
}

await main();
