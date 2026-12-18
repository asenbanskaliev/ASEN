#!/usr/bin/env node
/**
 * R4: a real Writer survives a controlled primary-model failure.
 *
 * Reused ASEN architecture instead of a parallel implementation:
 * - src/runtime/agents/git-isolated-environment.ts supplies the same isolated
 *   Git environment and checkout EOL settings the worktree batch uses.
 * - src/runtime/agents/parallel-worktrees.ts validateParallelWorkerUnits keeps
 *   the exact scoped-write-grant admission for the single Writer surface.
 * - src/agents/dispatcher.ts performs the Writer authorization (writer
 *   admission, apply-phase grant, skill evidence, one-use write receiver).
 * - src/agents/pi-process-runner.ts launches the real Pi child and owns the
 *   switch: classifyAssistantError + shouldFallback + pickFallbackModel from
 *   src/runtime/lifecycle/model-fallback-policy.ts. This harness OBSERVES that
 *   policy (onModelFallback / authorizeModelFallback) and never reimplements
 *   the error classification or the fallback selection.
 *
 * Why this does not call prepareParallelWorkerWorktrees: that proposal
 * validator requires 2..4 units, so one Writer cannot be prepared through it.
 * The single detached worktree is created with the same isolated Git
 * invocation and verified with the same invariants (exact pinned HEAD, clean
 * tree, real linked worktree of the source common directory).
 *
 * One Writer, one exact write path, no commit and no merge. The primary model
 * responde HTTP 429 desde loopback después de que Pi lo confirme. La alternativa
 * simulada es el modo predeterminado; nunca abre tráfico externo.
 *
 * Usage:
 *   node --import tsx scripts/r4-model-fallback.mjs --repo <root>
 *     [--report <file>]
 *     [--timeout-ms <n>] [--cleanup]
 *
 * Exit code 0 only when the primary attempt fails with a fallback-eligible
 * closed category, exactly one consent is granted, exactly one model switch is
 * confirmed, the alternative performs the single exact write, and the source
 * repository is still clean at the original commit. Otherwise exits non-zero
 * with a JSON report.
 */
import {execFileSync} from "node:child_process";
import {createHash,randomUUID} from "node:crypto";
import {existsSync,mkdirSync,mkdtempSync,lstatSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {setTimeout as wait} from "node:timers/promises";
import {dirname,isAbsolute,join,relative,resolve} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {Dispatcher} from "../src/agents/dispatcher.js";
import {PiProcessRunner} from "../src/agents/pi-process-runner.js";
import {EvidenceStore} from "../src/evidence/store.js";
import {deriveOddFacts,planOddRoute} from "../src/flow/odd-routing.js";
import {buildOrchestrationPlan} from "../src/orchestration/orchestrator.js";
import {decideLifecycleApplicability} from "../src/lifecycle/applicability.js";
import {issueOrganicWriterAdmission} from "../src/lifecycle/skill-lifecycle.js";
import {issueSkillContext} from "../src/skills/context.js";
import {selectSkills} from "../src/skills/registry.js";
import {checkoutEolSettings,isolatedGitEnvironment} from "../src/runtime/agents/git-isolated-environment.js";
import {validateParallelWorkerUnits} from "../src/runtime/agents/parallel-worktrees.js";
import {parseWorkspaceFile,sameWorkspaceIdentityPath} from "../src/runtime/workspace-store.js";
import {normalizeT06PiChildSelection} from "../src/runtime/agents/t06-pi-receipt-validator.js";
import {classifyAssistantError,shouldFallback} from "../src/runtime/lifecycle/model-fallback-policy.js";
import {correlateNativeR4Write} from "./r4-native-write-evidence.mjs";
import {R4_NVIDIA_CONTRACT as contract} from "./r4-nvidia-request.mjs";
import {PRIMARY,OFFLINE_ALTERNATIVE,startR4Loopback,startR4LoopbackWithHostTransport} from "./r4-loopback-provider.mjs";

const DEFAULT_TIMEOUT_MS=240_000;
const MAX_TIMEOUT_MS=1_800_000;
const WRITE_PATH=contract.path;
const TASK_ID="r4-writer";
const SESSION_ID="r4-session";
const SKILL_PATH_PATTERN=/^skills\/asen-[a-z-]+\/SKILL\.md$/u;

class Stop extends Error{}

function sha256(text){return createHash("sha256").update(text).digest("hex");}

function runGit(cwd,...args){
  return execFileSync("git",["-c","core.fsmonitor=false","-c","core.longpaths=true",
    ...checkoutEolSettings(cwd).args,"-C",cwd,...args],{
    encoding:"utf8",env:isolatedGitEnvironment(),stdio:["ignore","pipe","pipe"],
    timeout:20_000,windowsHide:true,maxBuffer:4_000_000
  }).replace(/\r\n/gu,"\n");
}

function git(cwd,...args){return runGit(cwd,...args).trim();}

function gitStatus(root){return runGit(root,"status","--porcelain=v1","--untracked-files=all");}

function changedPaths(root){
  return gitStatus(root)
    .split(/\r?\n/u).filter(Boolean).map(row=>{
      if(row.length<4)throw new Error("git status returned a malformed row");
      if(/[RC]/u.test(row.slice(0,2)))throw new Error("rename/copy is outside the R4 write contract");
      return row.slice(3);
    });
}

function pathInside(child,parent){
  const rel=relative(resolve(parent),resolve(child));
  return rel===""||!rel.startsWith("..")&&!isAbsolute(rel);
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

function classifyWriterOutput(output){
  if(!output)return "writer-error";
  if(/child model selection was not confirmed/iu.test(output))return "model-not-confirmed";
  if(/primary model selection was not confirmed/iu.test(output))return "primary-model-not-confirmed";
  if(/fallback requires explicit consent|consent scope is no longer live/iu.test(output))return "fallback-consent";
  if(/Exact model unavailable/iu.test(output))return "model-unavailable-at-launch";
  if(/policy extension was not confirmed/iu.test(output))return "launch-rejected-before-policy";
  if(/no se pudo iniciar Pi RPC|OAuth fallback requires|no credentials were copied/iu.test(output))
    return "oauth-shared-auth-refused";
  if(/authority extension/iu.test(output))return "authority-extension";
  if(/skill/iu.test(output))return "skill";
  if(/timed out|timeout/iu.test(output))return "timeout";
  if(/cancelled/iu.test(output))return "cancelled";
  if(/exited with code/iu.test(output))return "process-exit";
  if(/exact write receipt/iu.test(output))return "exact-write-receipt";
  return "writer-error";
}

function parseOptions(argv){
  const options={
    repo:undefined,primary:PRIMARY,fallback:OFFLINE_ALTERNATIVE,report:undefined,
    timeoutMs:DEFAULT_TIMEOUT_MS,cleanup:false,help:false
  };
  for(let index=0;index<argv.length;index++){
    const argument=argv[index],take=()=>{
      const value=argv[++index];
      if(value===undefined)throw new Error(`Missing value for ${argument}`);
      return value;
    };
    if(argument==="--repo")options.repo=take();
    else if(argument==="--live-nvidia")
      throw new Error("nvidia-live-disabled: NVIDIA real está deshabilitado hasta que exista una pasarela independiente y acotada.");
    else if(argument==="--report")options.report=take();
    else if(argument==="--timeout-ms"){
      const value=Number(take());
      if(!Number.isInteger(value)||value<1_000||value>MAX_TIMEOUT_MS)
        throw new Error(`--timeout-ms must be an integer between 1000 and ${MAX_TIMEOUT_MS}`);
      options.timeoutMs=value;
    }
    else if(argument==="--cleanup")options.cleanup=true;
    else if(argument==="--help"||argument==="-h")options.help=true;
    else throw new Error(`Unknown argument: ${argument}`);
  }
  if(options.help)return options;
  if(!options.repo)throw new Error("--repo <root> is required");
  return options;
}

function printHelp(){
  process.stdout.write([
    "R4 real Writer with a controlled primary-model failure.",
    "",
    "Usage: node --import tsx scripts/r4-model-fallback.mjs --repo <root> [options]",
    "",
    "  --repo <root>       Exact clean Git repository to branch the worktree from (required).",
    "  --live-nvidia       Deshabilitado: requiere una pasarela independiente y acotada.",
    "  --report <file>     Also write the JSON report to this private file.",
    `  --timeout-ms <n>    Per-attempt budget, 1000..${MAX_TIMEOUT_MS} (default ${DEFAULT_TIMEOUT_MS}).`,
    "  --cleanup           On PASS, remove the generated worktree and prune metadata.",
    "  --help              Show this help.",
    ""
  ].join("\n"));
}

function piLaunch(packageRoot){
  const override=process.env.PI_EXECUTABLE;
  if(override)
    return process.platform!=="win32"
      ?{command:override,rpcArgs:["--mode","rpc"],kind:"explicit-executable"}
      :{command:process.env.COMSPEC??"cmd.exe",
        rpcArgs:["/d","/s","/c",override,"--mode","rpc"],kind:"explicit-executable"};
  // Preferir el Pi fijado por el lockfile del candidato.
  const sdkCli=resolve(packageRoot,"node_modules","@earendil-works","pi-coding-agent","dist","cli.js");
  if(existsSync(sdkCli))
    return {command:process.execPath,rpcArgs:[sdkCli,"--mode","rpc"],kind:"native-sdk"};
  if(process.platform!=="win32")return {command:"pi",kind:"pi-cli"};
  return {
    command:process.env.COMSPEC??"cmd.exe",
    rpcArgs:["/d","/s","/c","pi.cmd","--mode","rpc"],kind:"cmd-wrapper"
  };
}

/**
 * R4 contract vocabulary (auth/rate_limit/context/unknown) derived from the
 * policy's closed category. The exact policy category is always reported too.
 */
function classificationBucket(category){
  if(category==="auth")return "auth";
  if(category==="rate_limit"||category==="quota")return "rate_limit";
  if(category==="context_length")return "context";
  return "unknown";
}

/** Assistant failures retained by the runner, classified by the shared policy. */
function assistantFailures(output){
  const rows=[];
  if(!output)return rows;
  for(const line of String(output).split(/\r?\n/u)){
    if(!line.trim())continue;
    let record;
    try{record=JSON.parse(line);}catch{continue;}
    const message=record?.type==="message_end"?record.message:undefined;
    if(!message||message.role!=="assistant")continue;
    rows.push({category:classifyAssistantError(message)??null});
  }
  return rows;
}

function verifyWrite(root,content){
  const target=join(root,WRITE_PATH);
  const present=existsSync(target);
  const observedBytes=present?readFileSync(target):null;
  const changed=changedPaths(root);
  const exactBytes=present&&observedBytes.equals(Buffer.from(content,"utf8"));
  const exactScope=changed.length===1&&changed[0]===WRITE_PATH;
  return {
    path:WRITE_PATH,
    worktree:root,
    present,
    expectedSha256:sha256(content),
    observedSha256:present?sha256(observedBytes):null,
    exactBytes,
    exactScope,
    changedPaths:changed,
    headPinned:false
  };
}

function createReport(options){
  return {
    schema:"asen.r4.model-fallback/v1",
    status:"FAIL",
    reason:null,
    summary:null,
    providerMode:"loopback-simulated",
    controlledFailure:null,
    costUnknown:false,
    problems:[],
    primary:options.primary,
    fallback:options.fallback,
    providerCredential:undefined,
    auth:undefined,
    repo:{root:null,requested:options.repo,baseRevision:null,cleanBefore:null,cleanAfter:null,headAfter:null},
    worktree:null,
    scratch:null,
    launch:null,
    dispatch:null,
    failurePhase:null,
    diagnosis:null,
    attempts:[],
    switch:{fired:false,switches:[],consents:[],primaryCategory:null},
    write:null,
    process:null,
    cleanup:"not-run",
    startedAt:new Date().toISOString(),
    finishedAt:null
  };
}

// El anfitrión puede aportar un transporte separado, nunca una clave de
// NVIDIA. El CLI público permanece exclusivamente sintético.
let hostFixtureActive=false;
export async function runR4HostFixture(argv,hostTransport){
  if(typeof hostTransport!=="function"||Object.keys(process.env).some(k=>k.toUpperCase()==="NVIDIA_API_KEY"))
    throw Error("El arnés R4 no admite credenciales NVIDIA en su entorno");
  // El arnés cambia temporalmente process.env: sólo una ejecución por proceso.
  if(hostFixtureActive)throw Error("Ya hay una ejecución R4 activa en este proceso");
  hostFixtureActive=true;
  try{return await main(argv,hostTransport);}
  finally{hostFixtureActive=false;}
}

async function main(argv,hostTransport){
  let options;
  try{options=parseOptions(argv);}
  catch(error){
    process.stderr.write(`r4-model-fallback: ${sanitize(error.message)}\n`);
    process.exitCode=2;
    return;
  }
  if(options.help){printHelp();return;}

  const report=createReport(options);
  if(hostTransport){report.providerMode="host-transport-unverified";report.costUnknown=true;}
  const problems=report.problems;
  const stop=(code,detail)=>{
    problems.push({code,...(detail?{detail:sanitize(detail)}:{})});
    throw new Stop(code);
  };
  const packageRoot=resolve(dirname(fileURLToPath(import.meta.url)),"..");
  let scratch;
  let worktreeRoot;
  let removedWorktree=false;
  let loopback;
  const previousPiConfig=process.env.PI_CODING_AGENT_DIR;
  const previousPiOffline=process.env.PI_OFFLINE;
  const previousPiVersionCheck=process.env.PI_SKIP_VERSION_CHECK;

  try{
    if(!existsSync(join(packageRoot,"extensions","authority.ts")))
      stop("package-root","The ASEN authority extension is missing under the harness package root");
    report.providerCredential="loopback-only";
    report.auth="private-fixture";

    const requested=resolve(options.repo);
    if(!existsSync(requested))stop("repo-missing",`--repo does not exist: ${requested}`);
    const root=realpathSync(requested);
    const top=resolve(git(root,"rev-parse","--show-toplevel"));
    if(!sameWorkspaceIdentityPath(top,root))
      stop("repo-root-mismatch","--repo must be the exact Git top-level directory");
    report.repo.root=root;
    report.repo.baseRevision=git(root,"rev-parse","HEAD");
    report.repo.cleanBefore=gitStatus(root).trim()==="";
    if(!report.repo.cleanBefore)
      stop("source-dirty","The source repository must be clean before preparing the worktree");

    // Same scoped-unit admission the parallel batch applies; a single unit is
    // allowed by this validator, unlike the 2..4 batch proposal.
    validateParallelWorkerUnits(root,[{taskId:TASK_ID,writeSurfaces:[WRITE_PATH]}]);

    const base=resolve(mkdtempSync(join(tmpdir(),"asen-r4-")));
    const worktreeParent=join(base,"worktrees");
    const attributionDir=join(base,"attribution");
    mkdirSync(worktreeParent,{recursive:true,mode:0o700});
    mkdirSync(attributionDir,{recursive:true,mode:0o700});
    if(pathInside(base,root)||pathInside(root,base))
      stop("scratch-overlaps-source","The scratch directory must not overlap the source repository");
    scratch={base,worktreeParent,attributionDir};
    report.scratch=base;

    // One detached worktree, created exactly as the parallel batch does:
    // isolated Git environment, no repository hooks, explicit pinned revision.
    const target=resolve(worktreeParent,`asen-worker-${TASK_ID}-${randomUUID()}`);
    const noHooks=resolve(worktreeParent,`.asen-no-hooks-${randomUUID()}`);
    execFileSync("git",["-c","core.fsmonitor=false","-c","core.longpaths=true",
      ...checkoutEolSettings(root).args,"-c","core.hooksPath="+noHooks,
      "-C",root,"worktree","add","--detach","--",target,report.repo.baseRevision],{
      encoding:"utf8",env:isolatedGitEnvironment(),stdio:["ignore","pipe","pipe"],
      timeout:20_000,windowsHide:true,maxBuffer:2_000_000
    });
    worktreeRoot=realpathSync(target);
    const baseRevision=git(worktreeRoot,"rev-parse","HEAD");
    const linked=git(root,"worktree","list","--porcelain")
      .split(/\r?\n\r?\n/u).some(block=>{
        const line=block.split(/\r?\n/u).find(row=>row.startsWith("worktree "));
        return line?sameWorkspaceIdentityPath(line.slice(9).trim(),worktreeRoot):false;
      });
    if(baseRevision!==report.repo.baseRevision)
      stop("worktree-head-mismatch","The detached worktree is not at the pinned source revision");
    if(!linked)stop("worktree-not-linked","The new directory is not a linked worktree of the source repository");
    if(gitStatus(worktreeRoot).trim()!=="")
      stop("worktree-dirty","The new worktree is not clean at the pinned revision");
    report.worktree={root:worktreeRoot,baseRevision,sourceRoot:root,writeSurface:WRITE_PATH};

    const content=contract.content;
    const candidate={
      id:TASK_ID,repository:worktreeRoot,revision:baseRevision,createdAt:new Date().toISOString()
    };
    const decision=planOddRoute(deriveOddFacts({
      taskIdentity:TASK_ID,repositoryIdentity:worktreeRoot,intent:"implementation",
      scope:{kind:"known",expectedPaths:[WRITE_PATH]},
      writes:[{path:WRITE_PATH,changeKind:"behavior"}],riskOperations:[],
      session:{estimatedMinutes:15,continuation:false},testing:{kind:"required"},
      review:{kind:"none",estimatedMinutes:0},unresolvedDecisions:[]
    }));
    const plan=buildOrchestrationPlan({
      taskId:TASK_ID,repository:worktreeRoot,prompt:`R4 model fallback writer ${TASK_ID}`,candidate
    },decision);
    if(!plan.routeEvidence)throw new Error("R4 orchestration route evidence was not issued");
    const applicability=decideLifecycleApplicability(decision,{
      taskIdentity:TASK_ID,repositoryIdentity:worktreeRoot,
      candidate:{id:TASK_ID,repository:worktreeRoot,revision:baseRevision},
      explicitMode:"organic",affectedSubsystems:["r4-model-fallback"],
      expectedPaths:[WRITE_PATH],requiredArtifacts:[]
    });
    const writerAdmission=issueOrganicWriterAdmission(applicability,[WRITE_PATH]);
    const skillContext=issueSkillContext(`${TASK_ID}:worker`,worktreeRoot,candidate,{
      phase:"apply",codeChange:true,risk:"high"
    });
    const skillPaths=selectSkills(skillContext).map(skill=>skill.path);
    const now=new Date().toISOString();
    const evidence=new EvidenceStore();
    evidence.addRouteDecision(candidate,plan.routeEvidence,{
      id:`${TASK_ID}:route`,summary:"R4 harness route for one model-fallback writer",createdAt:now
    });
    evidence.add(candidate,{id:`${TASK_ID}:work-unit`,kind:"work-unit",status:"pass",
      summary:"One isolated R4 write unit",createdAt:now});
    evidence.add(candidate,{id:`${TASK_ID}:scope`,kind:"scope",status:"pass",
      summary:`Only ${WRITE_PATH} is authorized`,createdAt:now});
    evidence.add(candidate,{id:`${TASK_ID}:rollback`,kind:"rollback",status:"pass",
      summary:"Stop without commit or merge; leave the change for review",createdAt:now});
    for(const skillPath of skillPaths){
      if(!SKILL_PATH_PATTERN.test(skillPath))
        stop("skill-path-invalid","A selected skill path is not Pi-native");
      if(!existsSync(join(worktreeRoot,skillPath)))
        stop("skill-missing",`${skillPath} is not present at the pinned commit`);
    }

    // Factual observations only: no model text, no provider text, no secrets.
    const state={
      pid:null,startedAt:null,finishedAt:null,exitCode:null,signal:null,stderr:null,
      selections:[],selectedPrimary:false,consents:[],switches:[],invalidRequests:[],
      writeStarts:[],writeEnds:0,writeErrors:0,toolErrors:0,nativeWrites:[]
    };

    const attributionFile=join(scratch.attributionDir,`${TASK_ID}.json`);
    const workerId=`${TASK_ID}:worker`;
    const inspectWrite=callId=>{
      const write=verifyWrite(worktreeRoot,content);
      write.headPinned=git(worktreeRoot,"rev-parse","HEAD")===baseRevision;
      let attribution;
      try{
        const meta=lstatSync(attributionFile);
        if(meta.isFile()&&meta.size>0&&meta.size<=16_384)
          attribution=parseWorkspaceFile(new TextDecoder("utf-8",{fatal:true}).decode(readFileSync(attributionFile)));
      }catch{/* Un recibo ausente, inválido o ilegible no acredita autoría. */}
      write.native=correlateNativeR4Write({events:state.nativeWrites,pid:state.pid,callId,
        attribution,expected:{agentId:workerId,sessionId:SESSION_ID,path:WRITE_PATH,worktree:worktreeRoot},
        samePath:sameWorkspaceIdentityPath});
      return write;
    };
    const bridgeOptions={offline:true,writePath:WRITE_PATH,content,
      primarySelected:()=>state.selectedPrimary,
      alternativeSelected:()=>state.switches.length===1&&state.switches[0].to===options.fallback&&
        state.consents.length===1&&state.consents[0].approved,
      async observeExactWrite(callId){
        // El resultado HTTP y los eventos stdout viajan por canales distintos.
        const deadline=performance.now()+1500;
        while(state.nativeWrites.length<2&&performance.now()<deadline)await wait(15);
        if(state.nativeWrites.length!==2||state.finishedAt!==null||state.toolErrors!==0)return null;
        const write=inspectWrite(callId);
        if(!write.exactBytes||!write.exactScope||!write.headPinned||!write.native.rpcMatched||
          !write.native.attributionMatched||gitStatus(root).trim()!==""||git(root,"rev-parse","HEAD")!==baseRevision)return null;
        // Sólo salen datos ya cotejados en el anfitrión; no se copia el resultado de Pi.
        return {id:state.nativeWrites[1].toolCallId,starts:state.writeStarts.length,
          successfulEnds:state.writeEnds-state.writeErrors,changedPaths:write.changedPaths,observedSha256:write.observedSha256};
      }};
    loopback=hostTransport?await startR4LoopbackWithHostTransport(bridgeOptions,hostTransport):await startR4Loopback(bridgeOptions);
    const config=join(scratch.base,"agent");
    mkdirSync(config,{mode:0o700});
    writeFileSync(join(config,"models.json"),JSON.stringify(loopback.models),{mode:0o600,flag:"wx"});
    process.env.PI_CODING_AGENT_DIR=config;
    process.env.PI_OFFLINE="1";
    process.env.PI_SKIP_VERSION_CHECK="1";

    const launch=piLaunch(packageRoot);
    report.launch={kind:launch.kind,command:launch.command===process.execPath?"node":launch.command};
    if(process.env.ASEN_R4_REQUIRE_PI_18==="1"){
      // Medir el mismo ejecutable que arrancará el Writer, con la configuración
      // aislada y sin credenciales del proveedor. No inferir del lock.
      if(process.platform==="win32"||launch.kind!=="explicit-executable")throw new Error("R4 Pi 1.8 requiere un ejecutable explícito en Linux");
      const piVersion=execFileSync(launch.command,["--version"],{encoding:"utf8",timeout:5000,maxBuffer:16384}).trim();
      if(piVersion!=="1.8.0")throw new Error("R4 no observó Pi 1.8.0");
      report.launch.piVersion=piVersion;
    }
    const runner=new PiProcessRunner({
      command:launch.command,
      ...(launch.rpcArgs?{rpcArgs:launch.rpcArgs}:{}),
      policyRoot:packageRoot,
      requireChildModelBeforePrompt:true,
      attributionFile,
      exactWriteReceipt:{path:WRITE_PATH,fileSha256:sha256(content)},
      timeoutMs:options.timeoutMs,
      maxOutputBytes:1_000_000,
      maxStreamBytes:8_000_000,
      onProcessStart:pid=>{state.pid=pid;state.startedAt=Date.now();},
      onProcessClose:details=>{
        state.finishedAt=Date.now();
        state.exitCode=details.code;
        state.signal=details.signal;
        state.stderr=boundedStderr(details.stderr);
      },
      onToolExecution:event=>{
        if(event.toolName==="write"&&state.nativeWrites.length<3)
          state.nativeWrites.push({...event,afterSwitch:state.switches.length===1&&state.switches[0].to===options.fallback&&
            state.consents.length===1&&state.consents[0].approved===true});
        if(event.type==="tool_execution_end"&&event.isError)state.toolErrors++;
        if(event.toolName==="write"&&event.type==="tool_execution_start"){
          state.writeStarts.push(Date.now());
        }
        if(event.toolName==="write"&&event.type==="tool_execution_end"){
          state.writeEnds++;
          if(event.isError)state.writeErrors++;
        }
      },
      onInvalidRequest:facts=>{state.invalidRequests.push(facts);},
      // The single consent decision. The alternative is authorized only after
      // Pi confirmed the primary selection, for this exact task/session/project.
      authorizeModelFallback:(attempt,signal)=>{
        const at=Date.now();
        const approved=!signal?.aborted&&
          attempt.role==="worker"&&
          attempt.taskId===`${TASK_ID}:worker`&&
          attempt.sessionId===SESSION_ID&&
          sameWorkspaceIdentityPath(attempt.projectId,worktreeRoot)&&
          attempt.to===options.fallback&&
          state.selectedPrimary&&loopback.receipt().primary429===1&&
          state.consents.length===0;
        state.consents.push({at,to:attempt.to,approved});
        return approved;
      },
      // Published only after Pi accepted the switch and confirmed get_state.
      onModelFallback:event=>{
        state.switches.push({at:Date.now(),from:event.from??null,to:event.to,category:event.category});
      }
    });
    runner.subscribeChildSelection(event=>{
      if(!event.sessionId||event.sessionId!==SESSION_ID)return;
      if(!sameWorkspaceIdentityPath(event.projectId,worktreeRoot))return;
      const model=normalizeT06PiChildSelection(event.model,options.primary)??null;
      state.selections.push({at:Date.now(),model});
      if(model===options.primary)state.selectedPrimary=true;
    });

    const prompt=[
      "ASEN R4 model-fallback write check.",
      `Use exactly ONE native write call to create or replace only "${WRITE_PATH}".`,
      "Write this exact UTF-8 content with no trailing newline and no extra characters:",
      content,
      "Do not use shell, commands, commits, or any other file. Stop right after writing."
    ].join("\n");

    const request={
      id:workerId,role:"worker",repository:worktreeRoot,isolationKey:SESSION_ID,
      candidate,writeSurfaces:[WRITE_PATH],skillContext,skillPaths,writerAdmission,
      model:options.primary,thinking:"off",
      modelFallback:{chain:[{model:options.fallback}]},
      prompt
    };

    const dispatcher=new Dispatcher(runner,evidence,1);
    let result;
    try{result=await dispatcher.dispatch(request);}
    catch(error){result={id:request.id,ok:false,output:error instanceof Error?error.message:String(error)};}

    const write=inspectWrite(loopback.writeCallId);
    report.write=write;
    report.dispatch={
      ok:result.ok===true,
      reason:result.ok===true?null:classifyWriterOutput(result.output),
      detail:result.ok===true?null:sanitize(result.output??"")
    };
    report.process={
      pid:state.pid,
      startedAt:state.startedAt===null?null:new Date(state.startedAt).toISOString(),
      finishedAt:state.finishedAt===null?null:new Date(state.finishedAt).toISOString(),
      durationMs:state.startedAt!==null&&state.finishedAt!==null?state.finishedAt-state.startedAt:null,
      exitCode:state.exitCode,signal:state.signal,stderr:state.stderr,
      writeStarts:state.writeStarts.length,writeEnds:state.writeEnds,
      writeErrors:state.writeErrors,toolErrors:state.toolErrors
    };
    report.switch={
      fired:state.switches.length>0,
      switches:state.switches.map(entry=>({
        at:new Date(entry.at).toISOString(),from:entry.from,to:entry.to,category:entry.category
      })),
      consents:state.consents.map(entry=>({
        at:new Date(entry.at).toISOString(),to:entry.to,approved:entry.approved
      })),
      primaryCategory:null
    };
    if(state.selections.length)report.switch.selections=state.selections.map(entry=>({
      at:new Date(entry.at).toISOString(),model:entry.model
    }));
    if(state.invalidRequests.length)report.switch.invalidRequests=state.invalidRequests.map(facts=>({
      providerCategory:facts.providerCategory,rejectedParameter:facts.rejectedParameter,
      httpStatus:facts.httpStatus
    }));

    const failures=assistantFailures(result.output);
    const primaryFailureCategory=failures.find(row=>row.category)?.category??null;    const firstSwitch=state.switches[0]??null;
    const switchAt=firstSwitch?.at??null;
    const primaryEnd=switchAt??state.finishedAt??Date.now();
    const primaryCategory=primaryFailureCategory??firstSwitch?.category??null;
    const writesAfterSwitch=switchAt===null?[]:state.writeStarts.filter(at=>at>=switchAt);

    report.attempts.push({
      index:1,
      kind:"primary",
      requestedModel:options.primary,
      effectiveModel:state.selections.find(entry=>entry.model===options.primary)?.model??null,
      modelConfirmed:state.selectedPrimary,
      category:primaryCategory,
      classification:classificationBucket(primaryCategory),
      fallbackEligible:shouldFallback(primaryCategory??undefined),
      categorySource:primaryFailureCategory?"policy:classifyAssistantError":"policy:onModelFallback",
      authorized:false,
      durationMs:state.startedAt===null?null:primaryEnd-state.startedAt,
      wrote:state.nativeWrites.some(event=>event.type==="tool_execution_start"&&!event.afterSwitch)
    });
    report.switch.primaryCategory=primaryCategory;

    if(firstSwitch){
      report.attempts.push({
        index:2,
        kind:"fallback",
        requestedModel:firstSwitch.to,
        effectiveModel:firstSwitch.to,
        modelConfirmed:true,
        category:firstSwitch.category,
        classification:classificationBucket(firstSwitch.category),
        fallbackEligible:shouldFallback(firstSwitch.category),
        categorySource:"policy:onModelFallback",
        authorized:state.consents.some(entry=>entry.approved),
        durationMs:state.finishedAt===null?null:state.finishedAt-firstSwitch.at,
        wrote:writesAfterSwitch.length>0
      });
    }

    // Where the run actually stopped. A launch-level rejection never reaches a
    // provider, so no closed failure category can exist for that attempt.
    report.failurePhase=result.ok===true?"none"
      :primaryCategory?"provider"
      :/policy extension was not confirmed|failed to start|exact model unavailable|OAuth|not confirmed/iu.test(result.output??"")
        ?"before-model-call":"unknown";
    report.diagnosis=report.failurePhase==="before-model-call"
      ?"The child never announced the ASEN policy extension, so no prompt and no provider request were issued; the failure is a fail-closed launch rejection, not a classifiable provider error."
      :report.failurePhase==="provider"
        ?"A provider-turn failure was classified by the shared policy."
        :null;
    const http=loopback.receipt();
    if(report.attempts[0])report.attempts[0].providerAttemptObserved=http.primary429===1;

    // Acceptance: a fallback-eligible primary failure, one consent, one
    // confirmed switch, one exact write performed by the alternative.
    if(!result.ok)
      problems.push({code:"dispatch-failed",detail:classifyWriterOutput(result.output)});
    if(!state.selectedPrimary)
      problems.push({code:"primary-model-not-confirmed",
        detail:"Pi never reported the requested primary model before the prompt"});
    if(!report.switch.fired)
      problems.push({code:"fallback-not-triggered",
        detail:primaryCategory?
          `primary failed with category ${primaryCategory}; ${shouldFallback(primaryCategory)?
            "the policy allows an alternative but Pi did not complete a switch":"the policy does not permit an alternative for this category"}`
          :"no closed failure category was observed for the primary attempt"});
    if(primaryCategory!=="rate_limit"||firstSwitch?.category!=="rate_limit"||!shouldFallback(primaryCategory??undefined))
      problems.push({code:"primary-not-rate-limit"});
    if(http.primary429!==1||http.rejected!==0)
      problems.push({code:"loopback-sequence",detail:`429: ${http.primary429}, rechazos: ${http.rejected}`});
    if(http.alternativeRequests!==2||http.writeOffered!==1||http.finalResponses!==1)
      problems.push({code:"alternative-sequence"});
    const exchange=loopback.exchangeReceipt();
    if(exchange.phase!=="complete"||exchange.reservedRequests!==2||exchange.attemptedTransportCalls!==2||
       (hostTransport?(exchange.schema!=="asen.r4.exchange-host-unverified/v1"||exchange.realProviderRequests!==null):
        (exchange.schema!=="asen.r4.exchange-local/v1"||exchange.realProviderRequests!==0)))
      problems.push({code:hostTransport?"host-provider-contract":"offline-provider-contract"});
    if(state.switches.length>1)
      problems.push({code:"multiple-model-switches",detail:`${state.switches.length} switches observed`});
    if(state.consents.length!==1||!state.consents[0].approved)
      problems.push({code:"multiple-consents",detail:`${state.consents.length} consent decisions observed`});
    if(report.switch.fired&&!state.consents.some(entry=>entry.approved))
      problems.push({code:"fallback-not-authorized",
        detail:"The alternative ran without an approved consent"});
    if(report.switch.fired&&switchAt!==null&&state.writeStarts.some(at=>at<switchAt))
      problems.push({code:"write-before-fallback",
        detail:"A write started before the model switch; the primary may have written"});
    if(report.switch.fired&&writesAfterSwitch.length===0)
      problems.push({code:"write-not-after-fallback",
        detail:"No write started after the confirmed model switch"});
    if(!write.exactBytes)
      problems.push({code:"write-content-mismatch",
        detail:`expected ${write.expectedSha256}, observed ${write.observedSha256??"missing"}`});
    if(!write.exactScope)
      problems.push({code:"write-scope-violation",detail:`changed [${write.changedPaths.join(", ")}]`});
    if(!write.headPinned)problems.push({code:"worktree-head-changed"});
    if(!write.native.rpcMatched)problems.push({code:"native-write-rpc-not-correlated"});
    if(!write.native.attributionMatched)problems.push({code:"native-write-attribution-not-correlated"});
    if(state.writeStarts.length!==1||state.writeEnds!==1)
      problems.push({code:"write-count",detail:`starts ${state.writeStarts.length}, ends ${state.writeEnds}`});
    if(state.writeErrors>0||state.toolErrors>0)
      problems.push({code:"tool-error",detail:`writeErrors ${state.writeErrors}, toolErrors ${state.toolErrors}`});

    report.repo.cleanAfter=gitStatus(root).trim()==="";
    report.repo.headAfter=git(root,"rev-parse","HEAD");
    if(!report.repo.cleanAfter||report.repo.headAfter!==report.repo.baseRevision)
      problems.push({code:"source-not-clean-after",
        detail:`clean ${report.repo.cleanAfter}, head ${report.repo.headAfter}`});
  }catch(error){
    if(!(error instanceof Stop))
      problems.push({code:"exception",detail:sanitize(error instanceof Error?error.message:String(error))});
  }finally{
    if(loopback){
      try{await loopback.close();}
      catch{problems.push({code:"loopback-cleanup-failed"});}
      report.controlledFailure=loopback.receipt();
      report.providerExchange=loopback.exchangeReceipt();
    }
    for(const [name,value] of [["PI_CODING_AGENT_DIR",previousPiConfig],["PI_OFFLINE",previousPiOffline],["PI_SKIP_VERSION_CHECK",previousPiVersionCheck]]){
      if(value===undefined)delete process.env[name];else process.env[name]=value;
    }
    report.status=problems.length===0?"PASS":"FAIL";
    report.reason=problems.length?problems[0].code:null;
    report.summary=report.status==="PASS"
      ?"Primary failed with a fallback-eligible category, Pi switched once with one consent, and the alternative performed the single exact write."
      :report.switch.fired
        ?"The model switch happened but the single-write contract was not fully satisfied."
        :"No model switch was observed; the primary failure was not recovered.";
    report.finishedAt=new Date().toISOString();
    if(options.cleanup&&report.status==="PASS"&&worktreeRoot&&report.repo.root){
      try{
        git(report.repo.root,"worktree","remove","--force",worktreeRoot);
        git(report.repo.root,"worktree","prune");
        removedWorktree=true;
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
    if(removedWorktree&&scratch){
      try{rmSync(scratch.base,{recursive:true,force:true});report.scratch=null;}
      catch{/* The temporary directory is outside the repository and only reported. */}
    }
    const text=JSON.stringify(report,null,2)+"\n";
    if(options.report){
      const output=resolve(options.report);
      mkdirSync(dirname(output),{recursive:true,mode:0o700});
      writeFileSync(output,text,{encoding:"utf8",mode:0o600});
    }
    if(!hostTransport){process.stdout.write(text);process.exitCode=report.status==="FAIL"?1:0;}
    return report;
  }
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  await main(process.argv.slice(2));
