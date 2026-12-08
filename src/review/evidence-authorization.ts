/**
 * Owner-declared evidence authorization for independent reviews.
 *
 * A signed authorization file lets `/asen-review workspace judgment-day` run
 * without any interactive dialog: it names the exact candidate, the exact two
 * judges, the exact review scope (tracked paths and explicit untracked
 * additions) and the review requirements. It is a declaration of evidence
 * ownership, never a permission: it grants no write authority, no acceptance,
 * no merge and no delivery authority, and it cannot be reused.
 *
 * Signed form
 * - The canonical body is the JSON serialization of exactly these fields, in
 *   this order, without `signature`: schema, authorizationId, createdAt,
 *   expiresAt, purpose, repositoryRoot, candidateRevision, judges, nonce,
 *   reviewPaths, untrackedPaths, requirements. Any extra, missing or renamed
 *   field is rejected, so the signed bytes cannot be reinterpreted.
 * - Signature: `hmac-sha256:<hex64>` over `asen.evidence-authorization/v1\0` +
 *   canonical body with the local review-receipt signing key
 *   (`loadReceiptSigningKey`), the same domain-separated pattern the review
 *   receipts already use.
 *
 * Storage
 * - `ASEN_STORAGE_DIR` selects the private storage directory. When absent the
 *   module uses `<home>/.asen/receipts`, where the runtime keeps review receipt
 *   signing keys.
 * - Accepted authorizations are appended to
 *   `<storageDir>/evidence-authorizations.json` under `withExclusiveFileLock`.
 *   Consumption is durable before the review runs: a second use of the same
 *   authorizationId or nonce, a corrupt journal, or a failed journal write
 *   blocks execution (fail closed).
 * - In evidence mode the command writes the final report next to the signed
 *   document as `<ASEN_EVIDENCE_AUTHORIZATION>.report.json`, which is the only
 *   observable channel available to a non-interactive host (Pi discards command
 *   return values and print/JSON `ui.notify` is a no-op). It is evidence only.
 *   The write is required: a failure surfaces instead of a silent review.
 *
 * Restrictive choices for ambiguous parts of the contract (deliberate):
 * - validity requires `createdAt <= now < expiresAt`, evaluated again at
 *   consumption;
 * - judges are order-sensitive: the declared A/B order must match the resolved
 *   A/B order exactly;
 * - `repositoryRoot`, `candidateRevision` and both path lists are compared as
 *   exact strings; path lists must already be sorted as
 *   `validatePortableReviewPaths` returns them;
 * - `reviewPaths` are the tracked/deleted paths of the workspace change and
 *   must cover every changed path; `untrackedPaths` are explicit additions.
 *   Together they must equal the reviewed change scope exactly;
 * - a present `ASEN_EVIDENCE_AUTHORIZATION` is always treated as a declared
 *   evidence attempt: any failure blocks with a concrete error and never falls
 *   back to the interactive dialog. Only an absent variable keeps the previous
 *   TUI behavior. Evidence mode is scoped to Judgment Day (`purpose:
 *   "dual-review"`) and is ignored by every other review mode.
 */
import {createHmac,timingSafeEqual} from "node:crypto";
import {readFile} from "node:fs/promises";
import {homedir} from "node:os";
import {isAbsolute,join} from "node:path";
import {atomicWriteText} from "../io/atomic-write.js";
import {withExclusiveFileLock} from "../io/exclusive-file-lock.js";
import {preparePrivateFile} from "../io/private-file.js";
import {loadReceiptSigningKey} from "../evidence/review-receipt.js";
import {hasSensitiveName} from "../security/primary-tool-policy.js";
import {validatePortableReviewPaths} from "./review-tree-paths.js";

export const EVIDENCE_AUTHORIZATION_SCHEMA="asen.evidence-authorization/v1";
const SIGNATURE_PREFIX="hmac-sha256:",DOMAIN="asen.evidence-authorization/v1\0";
const MAX_DOCUMENT_BYTES=16*1024,MAX_JOURNAL_BYTES=1024*1024,JOURNAL_LIMIT=1024,MAX_PATHS=512,MAX_REQUIREMENTS=8192;
export const EVIDENCE_AUTHORIZATION_JOURNAL="evidence-authorizations.json";
const JOURNAL_SCHEMA="asen.evidence-authorization-consumptions/v1";
const AUTHORIZATION_KEYS=["schema","authorizationId","createdAt","expiresAt","purpose","repositoryRoot","candidateRevision","judges","nonce","reviewPaths","untrackedPaths","requirements","signature"] as const;
const JOURNAL_KEYS=["schema","revision","records"] as const;
const JOURNAL_RECORD_KEYS=["authorizationId","nonce","candidateRevision","judges","consumedAt"] as const;
const control=/[\p{Cc}\p{Cf}\u2028\u2029]/u;
const forbiddenText=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const sha40=/^[a-f0-9]{40}$/u,hex64=/^[a-f0-9]{64}$/u;

export type EvidenceAuthorizationEnvironment=Readonly<Record<string,string|undefined>>;

export interface EvidenceAuthorization{
 readonly schema:typeof EVIDENCE_AUTHORIZATION_SCHEMA;
 readonly authorizationId:string;
 readonly createdAt:string;
 readonly expiresAt:string;
 readonly purpose:"dual-review";
 readonly repositoryRoot:string;
 readonly candidateRevision:string;
 readonly judges:readonly [string,string];
 readonly nonce:string;
 readonly reviewPaths:readonly string[];
 readonly untrackedPaths:readonly string[];
 readonly requirements:string;
 readonly signature:string;
}
export interface EvidenceAuthorizationExpectation{
 readonly repositoryRoot:string;
 readonly candidateRevision:string;
 readonly judges:readonly string[];
 readonly reviewPaths?:readonly string[];
 readonly untrackedPaths?:readonly string[];
}
export interface EvidenceAuthorizationConsumption{
 readonly authorizationId:string;
 readonly nonce:string;
 readonly candidateRevision:string;
 readonly judges:readonly [string,string];
 readonly consumedAt:string;
}
interface EvidenceAuthorizationJournal{
 readonly schema:typeof JOURNAL_SCHEMA;
 readonly revision:number;
 readonly records:readonly EvidenceAuthorizationConsumption[];
}

/** Loaded authorizations are unforgeable in-process: only `loadEvidenceAuthorization` issues them. */
const issued=new WeakSet<object>();

function text(value:unknown,max:number):value is string{
 return typeof value==="string"&&value.length>0&&value.length<=max&&
  value.trim()===value&&value===value.normalize("NFC")&&!control.test(value);
}
function exact(value:unknown,keys:readonly string[]):value is Record<string,unknown>{
 return typeof value==="object"&&value!==null&&!Array.isArray(value)&&
  Object.getPrototypeOf(value)===Object.prototype&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
}
function iso(value:unknown,label:string):string{
 if(!text(value,64)||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)||
  !Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)
  throw new Error(`Evidence authorization ${label} must be an ISO-8601 UTC timestamp`);
 return value;
}
function judge(value:unknown):value is string{
 if(!text(value,256)||/\s/u.test(value))return false;
 const parts=value.split("/");
 return parts.length===2&&parts[0]!.length>0&&parts[1]!.length>0;
}
function judges(value:unknown):value is readonly [string,string]{
 return Array.isArray(value)&&value.length===2&&value.every(judge)&&new Set(value).size===2;
}
function pathList(value:unknown,label:string,min:number):readonly string[]{
 if(!Array.isArray(value)||value.length<min||value.length>MAX_PATHS)
  throw new Error(`Invalid evidence authorization ${label}`);
 let validated:readonly string[];
 try{validated=validatePortableReviewPaths(value);}
 catch{throw new Error(`Invalid evidence authorization ${label}`);}
 if(validated.length!==value.length||validated.some((path,index)=>path!==value[index]))
  throw new Error(`Evidence authorization ${label} must be sorted canonical portable paths`);
 if(validated.some(hasSensitiveName))
  throw new Error(`Evidence authorization ${label} include a sensitive path`);
 return validated;
}
function requirementsText(value:unknown):string{
 if(typeof value!=="string"||!value||value.length>MAX_REQUIREMENTS||value!==value.trim()||
  value!==value.normalize("NFC")||forbiddenText.test(value))
  throw new Error("Invalid evidence authorization requirements");
 return value;
}
function canonical(authorization:EvidenceAuthorization):string{
 // Field order is fixed and is part of the signed canonical form.
 return JSON.stringify({
  schema:authorization.schema,authorizationId:authorization.authorizationId,
  createdAt:authorization.createdAt,expiresAt:authorization.expiresAt,
  purpose:authorization.purpose,repositoryRoot:authorization.repositoryRoot,
  candidateRevision:authorization.candidateRevision,judges:[...authorization.judges],
  nonce:authorization.nonce,reviewPaths:[...authorization.reviewPaths],
  untrackedPaths:[...authorization.untrackedPaths],requirements:authorization.requirements
 });
}
function expectedSignature(key:Buffer,authorization:EvidenceAuthorization):string{
 return SIGNATURE_PREFIX+createHmac("sha256",key).update(DOMAIN+canonical(authorization)).digest("hex");
}
function sameSignature(declared:string,expected:string):boolean{
 const left=declared.slice(SIGNATURE_PREFIX.length),right=expected.slice(SIGNATURE_PREFIX.length);
 if(!declared.startsWith(SIGNATURE_PREFIX)||!expected.startsWith(SIGNATURE_PREFIX)||
  !hex64.test(left)||!hex64.test(right))return false;
 return timingSafeEqual(Buffer.from(left,"hex"),Buffer.from(right,"hex"));
}
function assertCurrent(authorization:EvidenceAuthorization,now=Date.now()):void{
 if(Date.parse(authorization.createdAt)>now)
  throw new Error("Evidence authorization is not yet valid");
 if(Date.parse(authorization.expiresAt)<=now)
  throw new Error("Evidence authorization has expired");
}

/** The private directory that holds the receipt signing key and the consumption journal. */
export function evidenceAuthorizationStorageDir(env:EvidenceAuthorizationEnvironment):string{
 const configured=env.ASEN_STORAGE_DIR;
 if(configured===undefined||configured==="")return join(homedir(),".asen","receipts");
 if(!isAbsolute(configured)||control.test(configured))
  throw new Error("Invalid ASEN_STORAGE_DIR for evidence authorization storage");
 return configured;
}

/** Sidecar report path for a declared authorization; `undefined` without one. */
export function evidenceReportPath(env:EvidenceAuthorizationEnvironment):string|undefined{
 const configured=env.ASEN_EVIDENCE_AUTHORIZATION;
 if(configured===undefined||configured==="")return undefined;
 if(!isAbsolute(configured)||control.test(configured))
  throw new Error("Invalid ASEN_EVIDENCE_AUTHORIZATION path");
 return configured+".report.json";
}

/** Publish the final review report where a non-interactive caller can read it. */
export async function writeEvidenceReport(env:EvidenceAuthorizationEnvironment,report:unknown):Promise<string>{
 const path=evidenceReportPath(env);
 if(path===undefined)throw new Error("No declared evidence authorization to attach the review report to");
 await atomicWriteText(path,JSON.stringify(report,null,2)+"\n");
 return path;
}

function readAuthorization(value:unknown):EvidenceAuthorization{
 if(!exact(value,AUTHORIZATION_KEYS))throw new Error("Invalid evidence authorization shape");
 if(value.schema!==EVIDENCE_AUTHORIZATION_SCHEMA)throw new Error("Unsupported evidence authorization schema");
 if(!text(value.authorizationId,128))throw new Error("Invalid evidence authorization id");
 const createdAt=iso(value.createdAt,"createdAt"),expiresAt=iso(value.expiresAt,"expiresAt");
 if(value.purpose!=="dual-review")throw new Error("Unsupported evidence authorization purpose");
 if(!text(value.repositoryRoot,32768)||!isAbsolute(value.repositoryRoot))
  throw new Error("Evidence authorization repository root must be an absolute canonical path");
 if(typeof value.candidateRevision!=="string"||!sha40.test(value.candidateRevision))
  throw new Error("Invalid evidence authorization candidate revision");
 if(!judges(value.judges))throw new Error("Invalid evidence authorization judges");
 if(!text(value.nonce,128)||value.nonce.length<16)throw new Error("Invalid evidence authorization nonce");
 const reviewPaths=pathList(value.reviewPaths,"review paths",1);
 const untrackedPaths=pathList(value.untrackedPaths,"untracked paths",0);
 const requirements=requirementsText(value.requirements);
 if(typeof value.signature!=="string"||
  !/^hmac-sha256:[a-f0-9]{64}$/u.test(value.signature))
  throw new Error("Invalid evidence authorization signature");
 return Object.freeze({
  schema:EVIDENCE_AUTHORIZATION_SCHEMA,authorizationId:value.authorizationId,
  createdAt,expiresAt,purpose:"dual-review" as const,repositoryRoot:value.repositoryRoot,
  candidateRevision:value.candidateRevision,judges:Object.freeze([...value.judges]) as readonly [string,string],
  nonce:value.nonce,reviewPaths,untrackedPaths,requirements,signature:value.signature
 });
}

/**
 * Read and verify a declared authorization. Returns `undefined` when the
 * variable is absent, so the caller keeps the interactive behavior. Any
 * present-but-invalid declaration throws and therefore blocks execution.
 */
export async function loadEvidenceAuthorization(
 env:EvidenceAuthorizationEnvironment=process.env
):Promise<EvidenceAuthorization|undefined>{
 const configured=env.ASEN_EVIDENCE_AUTHORIZATION;
 if(configured===undefined||configured==="")return undefined;
 if(!isAbsolute(configured)||control.test(configured))
  throw new Error("Invalid ASEN_EVIDENCE_AUTHORIZATION path");
 let bytes:Buffer;
 try{bytes=await readFile(configured);}
 catch(error){throw new Error("Evidence authorization document could not be read",{cause:error});}
 if(bytes.length>MAX_DOCUMENT_BYTES)throw new Error("Evidence authorization document is too large");
 let parsed:unknown;
 try{parsed=JSON.parse(bytes.toString("utf8"));}catch{throw new Error("Evidence authorization document is not valid JSON");}
 const authorization=readAuthorization(parsed);
 const key=await loadReceiptSigningKey(evidenceAuthorizationStorageDir(env));
 if(!sameSignature(authorization.signature,expectedSignature(key,authorization)))
  throw new Error("Evidence authorization signature does not verify");
 assertCurrent(authorization);
 issued.add(authorization);
 return authorization;
}

function requireIssued(authorization:EvidenceAuthorization|undefined):EvidenceAuthorization{
 if(!authorization||!issued.has(authorization))
  throw new Error("Evidence authorization is required to run this review without interactive consent");
 return authorization;
}

function sameStringList(actual:readonly string[],expected:readonly string[]):boolean{
 return actual.length===expected.length&&actual.every((value,index)=>value===expected[index]);
}

/** Throw a concrete error unless the declaration matches the review exactly. */
export function assertEvidenceAuthorization(
 authorization:EvidenceAuthorization|undefined,
 expectation:EvidenceAuthorizationExpectation
):void{
 const declared=requireIssued(authorization);
 if(declared.repositoryRoot!==expectation.repositoryRoot)
  throw new Error("Evidence authorization repository root does not match the reviewed repository");
 if(declared.candidateRevision!==expectation.candidateRevision)
  throw new Error("Evidence authorization candidate revision does not match the reviewed candidate");
 const expectedJudges=[...expectation.judges];
 if(expectedJudges.length!==2||declared.judges.length!==expectedJudges.length||
  declared.judges.some((model,index)=>model!==expectedJudges[index]))
  throw new Error("Evidence authorization judges do not match the resolved review judges");
 if(expectation.reviewPaths!==undefined&&
  !sameStringList(declared.reviewPaths,[...expectation.reviewPaths].sort()))
  throw new Error("Evidence authorization review paths do not match the reviewed change scope");
 if(expectation.untrackedPaths!==undefined&&
  !sameStringList(declared.untrackedPaths,[...expectation.untrackedPaths].sort()))
  throw new Error("Evidence authorization untracked paths do not match the reviewed additions");
}

function parseJournal(raw:string):EvidenceAuthorizationJournal{
 let data:unknown;
 try{data=JSON.parse(raw);}
 catch{throw new Error("Evidence authorization journal is corrupt");}
 if(!exact(data,JOURNAL_KEYS)||data.schema!==JOURNAL_SCHEMA||
  !Number.isSafeInteger(data.revision)||(data.revision as number)<0||
  !Array.isArray(data.records)||data.records.length>JOURNAL_LIMIT||
  data.revision!==data.records.length)
  throw new Error("Evidence authorization journal is corrupt");
 const seenIds=new Set<string>(),seenNonces=new Set<string>(),records:EvidenceAuthorizationConsumption[]=[];
 for(const row of data.records){
  if(!exact(row,JOURNAL_RECORD_KEYS)||!text(row.authorizationId,128)||
   !text(row.nonce,128)||row.nonce.length<16||
   typeof row.candidateRevision!=="string"||!sha40.test(row.candidateRevision)||
   !judges(row.judges)||
   typeof row.consumedAt!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(row.consumedAt)||
   !Number.isFinite(Date.parse(row.consumedAt))||new Date(row.consumedAt).toISOString()!==row.consumedAt||
   seenIds.has(row.authorizationId)||seenNonces.has(row.nonce))
   throw new Error("Evidence authorization journal is corrupt");
  seenIds.add(row.authorizationId);seenNonces.add(row.nonce);
  records.push(Object.freeze({
   authorizationId:row.authorizationId,nonce:row.nonce,candidateRevision:row.candidateRevision,
   judges:Object.freeze([...row.judges]) as readonly [string,string],consumedAt:row.consumedAt
  }));
 }
 return Object.freeze({schema:JOURNAL_SCHEMA,revision:records.length,records:Object.freeze(records)});
}
async function loadJournal(file:string):Promise<EvidenceAuthorizationJournal>{
 if(!await preparePrivateFile(file))return Object.freeze({schema:JOURNAL_SCHEMA,revision:0,records:Object.freeze([] as EvidenceAuthorizationConsumption[])});
 const raw=await readFile(file,"utf8");
 if(Buffer.byteLength(raw)>MAX_JOURNAL_BYTES)throw new Error("Evidence authorization journal is too large");
 return parseJournal(raw);
}

/**
 * Durably consume an authorization before the review runs. The append happens
 * under a cross-process exclusive lock, so concurrent attempts with the same
 * authorizationId or nonce produce exactly one winner and the rest throw.
 */
export async function consumeEvidenceAuthorization(
 authorization:EvidenceAuthorization|undefined,
 env:EvidenceAuthorizationEnvironment=process.env,
 signal?:AbortSignal
):Promise<EvidenceAuthorizationConsumption>{
 const declared=requireIssued(authorization);
 assertCurrent(declared);
 const file=join(evidenceAuthorizationStorageDir(env),EVIDENCE_AUTHORIZATION_JOURNAL);
 await preparePrivateFile(file,true);
 const record:EvidenceAuthorizationConsumption=Object.freeze({
  authorizationId:declared.authorizationId,nonce:declared.nonce,
  candidateRevision:declared.candidateRevision,
  judges:Object.freeze([...declared.judges]) as readonly [string,string],
  consumedAt:new Date().toISOString()
 });
 return withExclusiveFileLock(file,async()=>{
  const current=await loadJournal(file);
  if(current.records.some(row=>row.authorizationId===record.authorizationId||row.nonce===record.nonce))
   throw new Error("Evidence authorization already consumed");
  if(current.records.length>=JOURNAL_LIMIT)
   throw new Error("Evidence authorization journal limit reached");
  const next={schema:JOURNAL_SCHEMA,revision:current.revision+1,records:[...current.records,record]};
  await atomicWriteText(file,JSON.stringify(parseJournal(JSON.stringify(next)))+"\n");
  return record;
 },30000,signal);
}
