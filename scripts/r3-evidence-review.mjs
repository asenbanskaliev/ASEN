#!/usr/bin/env node
/**
 * R3 evidence-review harness.
 *
 * Signs an owner-declared evidence authorization for one workspace candidate
 * and runs `/asen-review workspace judgment-day` through Pi's JSON mode with no
 * interactive UI. The command writes the final report next to the signed
 * document as `<authorization>.report.json`; this harness prints only a
 * bounded summary and the Pi exit code, and fails unless the report declares
 * `authorization.mode === "evidence-declared"`.
 *
 * Usage (the loader re-executes itself under tsx for the repository TS modules):
 *   node scripts/r3-evidence-review.mjs \
 *     --repo <absolute repository root> \
 *     --paths target.txt,docs/guide.md \
 *     [--untracked new.txt] \
 *     [--requirements "Review the exact signed scope"] \
 *     [--judges openai/gpt-6.1-sol,openai/gpt-6.1-terra] \
 *     [--pi pi]
 *
 * The signed key is never printed or copied; it stays in ASEN_STORAGE_DIR (or
 * `<home>/.asen/receipts`), the same location the runtime already uses.
 */
import {spawnSync} from "node:child_process";
import {createHmac,randomUUID} from "node:crypto";
import {existsSync,mkdtempSync,readFileSync,realpathSync,statSync,writeFileSync} from "node:fs";
import {homedir,tmpdir} from "node:os";
import {dirname,isAbsolute,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const here=dirname(fileURLToPath(import.meta.url)),packageRoot=resolve(here,".."),extensionPath=join(packageRoot,"extensions","asen.ts");
const reexecUnderTsx=()=>{
 const already=process.execArgv.some(argument=>argument==="tsx"||argument.includes("tsx"));
 if(already)return false;
 const child=spawnSync(process.execPath,["--import","tsx",...process.argv.slice(1)],{stdio:"inherit",env:process.env});
 process.exit(child.status??1);
};
if(reexecUnderTsx())process.exit(0);

function fail(message){console.error(message);process.exit(1);}
function parseArguments(argv){
 const values=new Map();
 for(let index=0;index<argv.length;index+=1){
  const argument=argv[index];
  if(!argument?.startsWith("--"))fail(`Unexpected argument: ${argument??""}`);
  const [flag,...rest]=argument.slice(2).split("=");
  const key=flag,name=rest.length?rest.join("="):argv[index+1];
  if(!["repo","paths","untracked","requirements","judges","pi"].includes(key))fail(`Unknown flag --${key}`);
  if(name===undefined||name.startsWith("--"))fail(`Missing value for --${key}`);
  if(!rest.length)index+=1;
  values.set(key,name);
 }
 const list=value=>value===undefined?[]:value.split(",").map(item=>item.trim()).filter(Boolean);
 const repo=values.get("repo");
 if(!repo)return fail("Usage: node scripts/r3-evidence-review.mjs --repo <dir> --paths <a,b> [--untracked c] [--requirements text]");
 const reviewPaths=list(values.get("paths"));
 if(reviewPaths.length===0)return fail("At least one --paths entry is required");
 const untrackedPaths=list(values.get("untracked"));
 const judges=list(values.get("judges")??"openai/gpt-6.1-sol,openai/gpt-6.1-terra");
 if(judges.length!==2||judges[0]===judges[1])return fail("Exactly two different --judges labels are required");
 return Object.freeze({repo,reviewPaths,untrackedPaths,judges,requirements:values.get("requirements")??"Revisar el cambio completo, alcance autorizado, errores funcionales, riesgos de seguridad, regresiones y pruebas ausentes.",pi:values.get("pi")??"pi"});
}

function resolveExecutable(binary){
 if(process.platform!=="win32")return binary;
 if(/[\\/]/u.test(binary)&&existsSync(binary))return binary;
 const extensions=(process.env.PATHEXT??".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean);
 for(const directory of (process.env.PATH??"").split(";")){
  if(!directory)continue;
  for(const extension of ["",...extensions]){
   const candidate=join(directory,binary+extension);
   if(existsSync(candidate))return candidate;
  }
 }
 return binary;
}

const options=parseArguments(process.argv.slice(2));
const repositoryRoot=realpathSync(options.repo);
if(!statSync(repositoryRoot).isDirectory())fail(`Not a directory: ${repositoryRoot}`);
const {loadReceiptSigningKey}=await import("../src/evidence/review-receipt.ts");
const {captureWorkspaceReviewProjection}=await import("../src/review/workspace-review-projection.ts");
const {validatePortableReviewPaths}=await import("../src/review/review-tree-paths.ts");

let reviewPaths,untrackedPaths,projection;
try{
 reviewPaths=validatePortableReviewPaths(options.reviewPaths);
 untrackedPaths=validatePortableReviewPaths(options.untrackedPaths);
 // The same projection the command recomputes; it also refuses a signed scope
 // that leaves changed paths out.
 projection=captureWorkspaceReviewProjection({repositoryRoot,intendedUntracked:[...untrackedPaths]},[...reviewPaths],undefined,true);
}catch(error){fail(`Cannot sign this scope: ${error instanceof Error?error.message:String(error)}`);}
const candidateRevision=projection.candidateTree;
const storageDir=process.env.ASEN_STORAGE_DIR||join(homedir(),".asen","receipts");
const key=await loadReceiptSigningKey(storageDir);
const fields={
 schema:"asen.evidence-authorization/v1",authorizationId:"r3-"+randomUUID(),
 createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+15*60*1000).toISOString(),
 purpose:"dual-review",repositoryRoot,candidateRevision,judges:[...options.judges],
 nonce:randomUUID().replaceAll("-",""),reviewPaths:[...reviewPaths],untrackedPaths:[...untrackedPaths],
 requirements:options.requirements
};
const body=JSON.stringify({schema:fields.schema,authorizationId:fields.authorizationId,createdAt:fields.createdAt,
 expiresAt:fields.expiresAt,purpose:fields.purpose,repositoryRoot:fields.repositoryRoot,
 candidateRevision:fields.candidateRevision,judges:fields.judges,nonce:fields.nonce,
 reviewPaths:fields.reviewPaths,untrackedPaths:fields.untrackedPaths,requirements:fields.requirements});
const signature="hmac-sha256:"+createHmac("sha256",key).update("asen.evidence-authorization/v1\0"+body).digest("hex");
const directory=mkdtempSync(join(tmpdir(),"asen-r3-evidence-"));
const authorizationFile=join(directory,"evidence-authorization.json"),reportFile=authorizationFile+".report.json";
writeFileSync(authorizationFile,`${JSON.stringify({...fields,signature})}\n`,{mode:0o600});
if(!isAbsolute(extensionPath))fail(`Extension path must be absolute: ${extensionPath}`);

const run=(()=>{
 const piArgs=["-ne","-e",extensionPath,"--mode","json","-p","/asen-review workspace judgment-day"];
 const spawnOptions={cwd:repositoryRoot,env:{...process.env,ASEN_EVIDENCE_AUTHORIZATION:authorizationFile,ASEN_STORAGE_DIR:storageDir},encoding:"utf8",maxBuffer:64*1024*1024};
 if(process.platform!=="win32")return spawnSync(resolveExecutable(options.pi),piArgs,spawnOptions);
 // Windows PATH entries are usually .cmd shims; cmd.exe resolves them, so the
 // argument vector is quoted as one command line.
 const quote=value=>`"${String(value).replaceAll('"','\\"')}"`,executable=resolveExecutable(options.pi);
 const npmDir=executable.replace(/[\\\\/][^\\\\/]+$/u,"");
 const cli=join(npmDir,"node_modules","@earendil-works","pi-coding-agent","dist","bundle","cli.js");
 return spawnSync(process.execPath,[cli,...piArgs],spawnOptions);
})();
const exitCode=run.status??1;
// Pi and JSON parser errors can quote report fields or raw provider output.
// Keep the signed report in its sidecar; print only fixed diagnostics here.
if(run.error)console.error("Pi launch failed.");
if(!existsSync(reportFile)){
 console.error(`No evidence report was produced (Pi exit ${exitCode}).`);
 process.exit(exitCode||1);
}
console.error(`authorizationFile: ${authorizationFile}`);
if(exitCode!==0)fail(`Pi exited ${exitCode}`);
let report;
try{report=JSON.parse(readFileSync(reportFile,"utf8"));}
catch{fail("Evidence report is not valid JSON.");}
if(report?.authorization?.mode!=="evidence-declared")fail('Report does not declare authorization.mode === "evidence-declared"');

// Never spread the sidecar (including nested fields) into console output.
const knownStatuses=new Set(["analysis-complete","findings-require-review","disagreement-requires-review"]);
const summary={
 status:knownStatuses.has(report.status)?report.status:"unknown",
 candidate:{revision:candidateRevision},
 judges:["jd-judge-a","jd-judge-b"].map(judge=>{
  const rows=Array.isArray(report.judges)?report.judges.filter(row=>row?.judge===judge):[];
  const verdict=rows.length===1?rows[0].verdict:undefined;
  return {judge,verdict:verdict==="pass"||verdict==="fail"?verdict:"unknown"};
 }),
 authorization:{mode:"evidence-declared"},
 acceptance:"not-accepted",
};
console.log(JSON.stringify(summary,null,2));
console.log(`exitCode: ${exitCode}`);
