import {checkoutEolSettings} from "../runtime/agents/git-isolated-environment.js";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readSync, readlinkSync, readdirSync, realpathSync, rmdirSync,
} from "node:fs";
import {isAbsolute, join, relative, resolve, sep} from "node:path";
import {tmpdir} from "node:os";
import {isProxy} from "node:util/types";
import {captureReviewRepositoryBinding,assertReviewRepositoryBinding} from "./review-tree-inspection.js";
import {hasSensitiveName} from "../security/path-safety.js";

export type WorkspaceReviewEntryMode = "100644" | "100755" | "120000" | "160000";
export type WorkspaceReviewEntryChange = "added" | "modified" | "deleted" | "gitlink";
export interface WorkspaceReviewEntry {
  readonly path: string;
  readonly mode: WorkspaceReviewEntryMode;
  readonly objectId: string | null;
  readonly contentSha256: string | null;
  readonly change: WorkspaceReviewEntryChange;
}
export interface WorkspaceReviewProjectionRequest {
  readonly repositoryRoot: string;
  /** Exact untracked paths to include. Unlisted untracked files are excluded. */
  readonly intendedUntracked: readonly string[];
}
export interface WorkspaceReviewProjection {
  readonly schemaVersion: 1;
  readonly repositoryRoot: string;
  readonly baseCommit: string | null;
  readonly baseTree: string;
  readonly candidateTree: string;
  readonly intendedUntracked: readonly string[];
  readonly unexpectedUntracked: readonly string[];
  readonly indexIdentity: string;
  readonly sourceIdentity: string;
  readonly entries: readonly WorkspaceReviewEntry[];
}

/** A review selection restricts evidence collection; it grants no write authority. */
export class WorkspaceReviewScopeError extends Error {
  readonly paths: readonly string[];
  readonly changedPaths: readonly string[];
  constructor(readonly kind: "unexpected-untracked" | "outside-review" | "outside-correction" | "correction-base" | "unchanged-correction", paths: readonly string[], changedPaths: readonly string[] = []) {
    super(kind === "unexpected-untracked" ? "Unexpected untracked paths" : kind === "correction-base" ? "Correction base changed" : kind === "unchanged-correction" ? "Correction did not change the candidate" : kind === "outside-correction" ? "Changed paths outside correction findings" : "Changed paths outside selected review scope");
    this.paths = Object.freeze([...paths]);
    this.changedPaths = Object.freeze([...changedPaths]);
  }
}

/** Comparison policy only; no permission or review authority is issued. */
export interface WorkspaceCorrectionConstraint {
  readonly previousProjection: WorkspaceReviewProjection;
  readonly allowedPaths: readonly string[];
}

type TreeEntry = {path: string; mode: WorkspaceReviewEntryMode; objectId: string};
type SourceEntry = TreeEntry & {bytes?: Buffer; contentSha256: string | null};
const outputLimit = 16 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", {fatal: true});
const issuedProjections = new WeakSet<object>();
const projectionRepositories = new WeakMap<object,Readonly<Record<string,never>>>();
const projectionSelections = new WeakMap<object,readonly string[]>();
const nativeGitTextProjections=new WeakSet<object>();
const projectionCatalogs = new WeakMap<object,ReadonlyMap<string,Readonly<{mode:string;objectId:string;contentSha256:string|null}>>>();
const projectionCorrections = new WeakMap<object,WorkspaceCorrectionConstraint>();
interface WorktreeStampEntry{readonly path:string;readonly isSymlink:boolean;readonly contentSha256:string|null;}
interface WorktreeStamp{
  readonly entries:readonly WorktreeStampEntry[];
  readonly indexIdentity:string;
  readonly untracked:readonly string[];
  readonly baseCommit:string|null;
  readonly baseTree:string;
}
const projectionWorktreeStamps = new WeakMap<object,WorktreeStamp>();

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function safePath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value !== value.normalize("NFC") || isAbsolute(value)
    || value.includes("\\") || value.includes(":") || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) return false;
  const parts = value.split("/");
  return parts.every(part => part.length > 0 && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}

function plainData(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || isProxy(value) || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error(`${label} must be exact plain data`);
  }
  const own = Reflect.ownKeys(value);
  if (own.length !== keys.length || own.some(key => typeof key !== "string" || !keys.includes(key)) || keys.some(key => !Object.hasOwn(value, key))) {
    throw new Error(`${label} shape is invalid`);
  }
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !("value" in descriptor)) throw new Error(`${label} shape is invalid`);
    result[key] = descriptor.value;
  }
  return result;
}

function normalizeRequest(value: WorkspaceReviewProjectionRequest): {repositoryRoot: string; intendedUntracked: string[]} {
  const data = plainData(value, ["repositoryRoot", "intendedUntracked"], "workspace projection request");
  if (typeof data.repositoryRoot !== "string" || !data.repositoryRoot || !Array.isArray(data.intendedUntracked)) {
    throw new Error("workspace projection request is invalid");
  }
  const input=data.intendedUntracked;
  if(isProxy(input)||Object.getPrototypeOf(input)!==Array.prototype)throw new Error("workspace projection scope must be plain data");
  const descriptors=Object.getOwnPropertyDescriptors(input),own=Reflect.ownKeys(descriptors);
  if(own.length!==input.length+1||own.some(key=>key!=="length"&&!(typeof key==="string"&&/^(?:0|[1-9][0-9]*)$/u.test(key)&&Number(key)<input.length)))throw new Error("workspace projection scope must be a dense plain array");
  const intended:string[]=[];
  for(let index=0;index<input.length;index++){const descriptor=descriptors[String(index)];if(!descriptor?.enumerable||!("value" in descriptor)||typeof descriptor.value!=="string")throw new Error("workspace projection scope must be a dense plain array");intended.push(descriptor.value);}
  if (intended.some(path => !safePath(path)) || new Set(intended).size !== intended.length) {
    throw new Error("workspace projection scope contains an unsafe path");
  }
  return {repositoryRoot: data.repositoryRoot, intendedUntracked: intended.sort()};
}

function gitEnvironment(): NodeJS.ProcessEnv {
  const keep = ["PATH", "Path", "PATHEXT", "SystemRoot", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR"];
  const environment: NodeJS.ProcessEnv = {};
  for (const key of keep) if (process.env[key] !== undefined) environment[key] = process.env[key];
  environment.GIT_CONFIG_NOSYSTEM = "1";
  environment.GIT_CONFIG_GLOBAL = process.platform === "win32" ? "NUL" : "/dev/null";
  environment.GIT_TERMINAL_PROMPT = "0";
  environment.GIT_OPTIONAL_LOCKS = "0";
  environment.GIT_NO_REPLACE_OBJECTS = "1";
  environment.GIT_NO_LAZY_FETCH = "1";
  environment.GIT_ALLOW_PROTOCOL = "";
  environment.GIT_PROTOCOL_FROM_USER = "0";
  environment.NO_COLOR = "1";
  return environment;
}

function ownedScratch(prefix:string):{path:string;dev:number;ino:number;birthtimeMs:number;realPath:string}{
  const path=mkdtempSync(join(tmpdir(),prefix)),info=lstatSync(path);
  return {path,dev:info.dev,ino:info.ino,birthtimeMs:info.birthtimeMs,realPath:realpathSync(path)};
}
function assertOwnedScratch(scratch:ReturnType<typeof ownedScratch>):void{
  const info=lstatSync(scratch.path,{throwIfNoEntry:false});
  if(!info||!info.isDirectory()||info.isSymbolicLink()||info.dev!==scratch.dev||info.ino!==scratch.ino||info.birthtimeMs!==scratch.birthtimeMs||realpathSync(scratch.path)!==scratch.realPath)throw new Error(`Review scratch ownership is uncertain; retained at ${scratch.path}`);
}
function disposeScratch(scratch:ReturnType<typeof ownedScratch>):void{
  assertOwnedScratch(scratch);
  if(readdirSync(scratch.path).length)throw new Error(`Review scratch contains unowned data; retained at ${scratch.path}`);
  assertOwnedScratch(scratch);rmdirSync(scratch.path);
}

function runGit(root: string, args: readonly string[], input?: Buffer, extraEnvironment: NodeJS.ProcessEnv = {}): Buffer {
  // A shared conventional path can already contain executable hooks.
  // mkdtemp creates an owned empty directory before any repository Git command.
  const hooksDirectory = ownedScratch("asen-review-hooks-");
  try {
    return execFileSync("git", [
      "--no-replace-objects", "--no-pager", "-c", "protocol.allow=never", "-c", "protocol.file.allow=never", "-c", "protocol.ext.allow=never", "-c", "core.fsmonitor=false", "-c", `core.hooksPath=${hooksDirectory.path}`,
      "-c", "diff.external=", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-C", root, ...args,
    ], {
      env: {...gitEnvironment(), ...extraEnvironment}, input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      timeout: 10_000, maxBuffer: outputLimit,
    });
  } finally {
    disposeScratch(hooksDirectory);
  }
}

function gitText(root: string, args: readonly string[], input?: Buffer, extraEnvironment?: NodeJS.ProcessEnv): string {
  return decoder.decode(runGit(root, args, input, extraEnvironment)).trim();
}

interface TreeBuildNode {readonly depth:number;readonly children:Map<string,TreeBuildNode>;readonly files:Map<string,SourceEntry>;objectId?:string;}
/** Build each directory level in one Git batch, with no temporary index file. */
function writeCandidateTree(root:string,candidate:Map<string,SourceEntry>):string{
  const top:TreeBuildNode={depth:0,children:new Map(),files:new Map()},levels=new Map<number,TreeBuildNode[]>([[0,[top]]]);
  for(const entry of candidate.values()){
    const parts=entry.path.split("/");let node=top;
    for(const part of parts.slice(0,-1)){
      if(node.files.has(part))throw new Error("workspace tree has overlapping paths");
      let child=node.children.get(part);
      if(!child){child={depth:node.depth+1,children:new Map(),files:new Map()};node.children.set(part,child);const level=levels.get(child.depth)??[];level.push(child);levels.set(child.depth,level);}
      node=child;
    }
    const name=parts[parts.length-1]!;
    if(node.files.has(name)||node.children.has(name))throw new Error("workspace tree has overlapping paths");
    node.files.set(name,entry);
  }
  for(const depth of [...levels.keys()].sort((a,b)=>b-a)){
    const nodes=levels.get(depth)!,chunks:Buffer[]=[];
    for(const node of nodes){
      for(const [name,entry] of node.files){
        const type=entry.mode==="160000"?"commit":"blob";
        chunks.push(Buffer.from(`${entry.mode} ${type} ${entry.objectId}\t${name}\0`));
      }
      for(const [name,child] of node.children){
        if(!child.objectId)throw new Error("workspace subtree identity is unavailable");
        chunks.push(Buffer.from(`040000 tree ${child.objectId}\t${name}\0`));
      }
      chunks.push(Buffer.from("\0"));
    }
    const output=gitText(root,["mktree","--batch","-z"],Buffer.concat(chunks)).split("\n");
    if(output.length!==nodes.length||output.some(value=>!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(value)))throw new Error("Git returned invalid workspace tree identities");
    nodes.forEach((node,index)=>{node.objectId=output[index]!;});
  }
  return top.objectId!;
}

function canonicalRepository(requested: string): string {
  const requestedPath = resolve(requested);
  const metadata = lstatSync(requestedPath);
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) throw new Error("repository root is unsafe");
  const canonical = realpathSync(requestedPath);
  const top = realpathSync(gitText(canonical, ["rev-parse", "--show-toplevel"]));
  if (process.platform === "win32" ? top.toLowerCase() !== canonical.toLowerCase() : top !== canonical) {
    throw new Error("repository root must be the canonical Git toplevel");
  }
  return canonical;
}


function records(buffer: Buffer): Buffer[] {
  const result: Buffer[] = [];
  let start = 0;
  for (let index = 0; index < buffer.length; index += 1) if (buffer[index] === 0) {
    if (index > start) result.push(buffer.subarray(start, index));
    start = index + 1;
  }
  if (start !== buffer.length) throw new Error("Git returned an unterminated record");
  return result;
}

function parseEntry(record: Buffer, indexEntry: boolean): TreeEntry & {stage?: number} {
  const tab = record.indexOf(0x09);
  if (tab < 0) throw new Error("Git returned malformed entry metadata");
  const metadata = decoder.decode(record.subarray(0, tab));
  const path = decoder.decode(record.subarray(tab + 1));
  if (!safePath(path)) throw new Error("Git returned an unsafe path");
  const match = indexEntry
    ? /^(100644|100755|120000|160000) ([0-9a-f]{40,64}) ([0-3])$/u.exec(metadata)
    : /^(100644|100755|120000|160000) (?:blob|commit) ([0-9a-f]{40,64})$/u.exec(metadata);
  if (!match) throw new Error("Git returned unsupported entry metadata");
  return {path, mode: match[1] as WorkspaceReviewEntryMode, objectId: match[2]!, ...(indexEntry ? {stage: Number(match[3])} : {})};
}

function baseIdentity(root: string): {baseCommit: string | null; baseTree: string} {
  try {
    const baseCommit = gitText(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
    return {baseCommit, baseTree: gitText(root, ["rev-parse", "--verify", "HEAD^{tree}"])};
  } catch {
    let ref:string;
    try { ref=gitText(root, ["symbolic-ref", "-q", "HEAD"]); } catch { throw new Error("repository HEAD cannot be resolved"); }
    try { runGit(root,["show-ref","--verify","--quiet",ref]); }
    catch(error){
      if((error as NodeJS.ErrnoException&{status?:number}).status===1)return {baseCommit:null,baseTree:gitText(root,["hash-object","-t","tree","--stdin"],Buffer.alloc(0))};
      throw new Error("repository HEAD cannot be resolved");
    }
    throw new Error("repository HEAD cannot be resolved");
  }
}

interface SafeDirectoryCache {
  readonly rootReal: string;
  readonly directories: Map<string, {dev: number; ino: number; birthtimeMs: number}>;
}
function createSafeDirectoryCache(root: string): SafeDirectoryCache {
  return {rootReal: realpathSync(root), directories: new Map()};
}
function sameCanonicalPath(left: string, right: string): boolean {
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}
/** Verifies every ancestor directory of `path` is a real, non-redirected
 * directory. The verification is cached only for this capture; a reused entry
 * is re-lstat'ed and rejected if its device/inode/birthtime identity changed,
 * so a swapped directory or a Windows junction cannot be reused unsafely. */
function assertSafeAncestors(root: string, path: string, cache: SafeDirectoryCache): void {
  let current = root, canonical = cache.rootReal;
  for (const part of path.split("/").slice(0, -1)) {
    current = join(current, part);
    canonical = join(canonical, part);
    const metadata = lstatSync(current, {throwIfNoEntry: false});
    if (!metadata || !metadata.isDirectory() || metadata.isSymbolicLink()) throw new Error(`workspace path has an unsafe ancestor: ${path}`);
    const cached = cache.directories.get(current);
    if (cached) {
      if (metadata.dev !== cached.dev || metadata.ino !== cached.ino || metadata.birthtimeMs !== cached.birthtimeMs) throw new Error(`workspace path has an unsafe ancestor: ${path}`);
      continue;
    }
    // A junction/reparse point can pass `isDirectory()` while redirecting to a
    // path outside the repository; require the canonical target to match.
    if (!sameCanonicalPath(realpathSync(current), canonical)) throw new Error(`workspace path has an unsafe ancestor: ${path}`);
    cache.directories.set(current, {dev: metadata.dev, ino: metadata.ino, birthtimeMs: metadata.birthtimeMs});
  }
}
function readExact(descriptor: number, size: number): Buffer {
  const buffer = Buffer.allocUnsafe(size);
  let offset = 0;
  while (offset < size) {
    const read = readSync(descriptor, buffer, offset, size - offset, offset);
    if (read <= 0) throw new Error("workspace file ended while reading");
    offset += read;
  }
  return buffer;
}
function sourceEntry(root: string, entry: TreeEntry, cache: SafeDirectoryCache): SourceEntry | null {
  assertSafeAncestors(root, entry.path, cache);
  const absolute = join(root, ...entry.path.split("/"));
  const metadata = lstatSync(absolute, {throwIfNoEntry: false});
  if (!metadata) return null;
  if (entry.mode === "160000") throw new Error("gitlinks are metadata-only and must not be traversed");
  let mode = entry.mode;
  let bytes: Buffer;
  if (metadata.isSymbolicLink()) {
    if (entry.mode !== "120000") throw new Error(`workspace symlink mode is unsafe: ${entry.path}`);
    const target = readlinkSync(absolute);
    if (isAbsolute(target) || relative(root, resolve(absolute, "..", target)).split(sep).includes("..")) {
      throw new Error(`workspace symlink escapes the repository: ${entry.path}`);
    }
    bytes = Buffer.from(target);
  } else {
    if (!metadata.isFile() || entry.mode === "120000") throw new Error(`workspace entry type is unsafe: ${entry.path}`);
    const descriptor=openSync(absolute,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
    try{
      const opened=fstatSync(descriptor);
      if(!opened.isFile()||opened.dev!==metadata.dev||opened.ino!==metadata.ino||opened.birthtimeMs!==metadata.birthtimeMs)throw new Error(`workspace file identity changed: ${entry.path}`);
      bytes=readExact(descriptor,opened.size);
      const after=fstatSync(descriptor);
      if(after.dev!==opened.dev||after.ino!==opened.ino||after.size!==opened.size||after.mtimeMs!==opened.mtimeMs||after.ctimeMs!==opened.ctimeMs||bytes.length!==opened.size)throw new Error(`workspace file changed while reading: ${entry.path}`);
    }finally{closeSync(descriptor);}
    if (process.platform !== "win32") mode = (metadata.mode & 0o111) === 0 ? "100644" : "100755";
  }
  return {...entry, mode, bytes, contentSha256: sha256(bytes)};
}

function freezeProjection(value: WorkspaceReviewProjection): WorkspaceReviewProjection {
  for (const entry of value.entries) Object.freeze(entry);
  Object.freeze(value.entries);
  Object.freeze(value.intendedUntracked);
  Object.freeze(value.unexpectedUntracked);
  const projection=Object.freeze(value);
  issuedProjections.add(projection);
  return projection;
}

/** Returns true only for the exact immutable projection emitted by this module. */
export function isWorkspaceReviewProjectionGenuine(value:unknown):value is WorkspaceReviewProjection {
  return typeof value==="object"&&value!==null&&issuedProjections.has(value);
}

/** Revalidates physical ownership while allowing the candidate bytes to be corrected. */
export function assertWorkspaceProjectionRepository(value:unknown):void{
  if(!isWorkspaceReviewProjectionGenuine(value))throw new Error("workspace projection was not captured here");
  const identity=projectionRepositories.get(value);
  if(!identity)throw new Error("workspace repository identity is unavailable");
  assertReviewRepositoryBinding(identity);
}

/**
 * Freezes workspace bytes into an immutable Git tree without changing the index.
 * The returned data is identity metadata only; it grants no review, write, or delivery authority.
 */
/** Solo normaliza texto Git inequívoco. No ejecuta filtros, ni altera los
 * bytes de la revisión ordinaria. Los archivos binarios y atributos especiales
 * se mantienen crudos; las discrepancias quedan bloqueadas por el ámbito. */
function normalizeNativeGitText(root:string,candidate:Map<string,SourceEntry>,untracked:readonly string[]):void{
  checkoutEolSettings(root); // Validar la configuración antes de usar la clasificación de Git.
  const eol=records(runGit(root,["ls-files","--eol","-z"]));
  // Las altas explícitas pueden no figurar en el índice, incluso si Git las ignora.
  // Consultar solo las rutas ya admitidas, nunca recorrer dependencias ajenas.
  for(const path of untracked){
    const source=candidate.get(path);
    if(!source?.bytes)continue;
    {
      const rows=records(runGit(root,["ls-files","--others","--eol","-z","--",":(literal)"+path]));
      if(rows.length!==1||decoder.decode(rows[0]!).split("\t").slice(1).join("\t")!==path)
       throw Error("No se pudo comprobar la clasificación Git de una adición explícita");
      eol.push(rows[0]!);
    }
  }
  // A single `--stdin` query replaces one Git process per 200 paths; the
  // repository can hold thousands of files and each spawn costs startup time.
  const eolPaths=[...new Set(eol.map(record=>{const line=decoder.decode(record),tab=line.indexOf("\t");return tab<0?"":line.slice(tab+1);}).filter(Boolean))];
  const attributeIssues=new Set<string>();
  if(eolPaths.length){
    const rows=records(runGit(root,["check-attr","-z","--stdin","filter","working-tree-encoding","ident"],Buffer.from(eolPaths.join("\0")+"\0"))).map(row=>decoder.decode(row));
    if(rows.length!==eolPaths.length*9)throw Error("Invalid check-attr response");
    for(let index=0;index<rows.length;index+=3)if(rows[index+2]!=="unspecified"&&rows[index+2]!=="unset")attributeIssues.add(rows[index]!);
  }
  for(const record of eol){
    const line=decoder.decode(record),tab=line.indexOf("\t");
    if(tab<0)throw Error("Invalid Git EOL record");
    const path=line.slice(tab+1),metadata=line.slice(0,tab);
    const match=/^i\/(lf|none|)\s+w\/(crlf|mixed)\s+attr\/(.*?)\s*$/u.exec(metadata);
    if(!match)continue;
    const source=candidate.get(path);
    if(!source?.bytes||!["100644","100755"].includes(source.mode))continue;
    const attrs=match[3]!.trim();
    // Finales mixtos: normalizables salvo que los atributos declaren binario.
    // Git con autocrlf convierte CRLF→LF en el blob, así que el worktree mixto
    // sigue siendo el mismo contenido para el índice.
    if(attrs.includes("-text"))continue;
    if(attributeIssues.has(path))continue;
    const bytes=source.bytes;
    if(bytes.includes(0))continue;
    // No interpretar binarios ni codificaciones: conversión exacta byte a byte.
    const output=Buffer.allocUnsafe(bytes.length);let offset=0;
    for(let i=0;i<bytes.length;i++){
      if(bytes[i]===13&&bytes[i+1]===10)continue;
      output[offset++]=bytes[i]!;
    }
    source.bytes=output.subarray(0,offset);
    source.contentSha256=sha256(source.bytes);
  }
}
/** Certificados de prueba versionados: son material público del repositorio, no
 * credenciales. Se admiten solo bajo `tests/fixtures/` y con extension de
 * certificado; cualquier `.pem`, `.key` o `.env` fuera de ahi sigue bloqueado. */
function isPublicTestFixture(path:string):boolean{
 const normalized=path.replace(/\\/gu,"/").toLowerCase();
 return /^tests\/fixtures\/[^/]+\.(?:pem|crt|cer)$/u.test(normalized);
}
export function captureWorkspaceReviewProjection(input: WorkspaceReviewProjectionRequest, selectedReviewPaths?: readonly string[], correction?: WorkspaceCorrectionConstraint, nativeGitText=false): WorkspaceReviewProjection {
  const request = normalizeRequest(input);
  const selection = selectedReviewPaths === undefined ? undefined : Object.freeze(normalizeRequest({repositoryRoot:request.repositoryRoot,intendedUntracked:selectedReviewPaths}).intendedUntracked);
  const selected = selection === undefined ? undefined : new Set(selection);
  let correctionPolicy: WorkspaceCorrectionConstraint | undefined;
  if(correction!==undefined){
    const data=plainData(correction,["previousProjection","allowedPaths"],"workspace correction constraint");
    if(!isWorkspaceReviewProjectionGenuine(data.previousProjection))throw new Error("workspace correction baseline was not captured here");
    const previousProjection=data.previousProjection;
    const allowedPaths=Object.freeze(normalizeRequest({repositoryRoot:request.repositoryRoot,intendedUntracked:data.allowedPaths as readonly string[]}).intendedUntracked);
    if(!projectionCatalogs.has(previousProjection))throw new Error("workspace correction baseline catalog is unavailable");
    assertWorkspaceProjectionRepository(previousProjection);
    correctionPolicy=Object.freeze({previousProjection,allowedPaths});
  }
  const root = canonicalRepository(request.repositoryRoot);
  const identity=captureReviewRepositoryBinding(root);
  const base = baseIdentity(root);
  if(correctionPolicy){
    const previous=correctionPolicy.previousProjection;
    if(previous.repositoryRoot!==root||previous.baseCommit!==base.baseCommit||previous.baseTree!==base.baseTree||JSON.stringify(previous.intendedUntracked)!==JSON.stringify(request.intendedUntracked))throw new WorkspaceReviewScopeError("correction-base",[]);
  }
  const baseEntries = new Map(records(runGit(root, ["ls-tree", "-r", "-z", base.baseTree])).map(record => {
    const parsed = parseEntry(record, false); return [parsed.path, parsed] as const;
  }));
  const rawIndex = runGit(root, ["ls-files", "--stage", "-z"]);
  const indexFlags = runGit(root, ["ls-files", "-v", "-z"]);
  const fsmonitorFlags = runGit(root, ["ls-files", "-f", "-z"]);
  const observedUntracked=records(runGit(root,["ls-files","--others","--exclude-standard","-z"])).map(record=>decoder.decode(record));
  if(observedUntracked.some(path=>!safePath(path))||new Set(observedUntracked).size!==observedUntracked.length)throw new Error("repository contains an unsafe untracked path");
  // No introducir credenciales explícitas en objetos Git de revisión.
  const sensitiveUntracked=request.intendedUntracked.find(path=>hasSensitiveName(path.toLowerCase()));
   if(sensitiveUntracked!==undefined&&!isPublicTestFixture(sensitiveUntracked))throw new Error("Sensitive path cannot enter review staging: "+sensitiveUntracked);
  const intendedSet=new Set(request.intendedUntracked),unexpectedUntracked=observedUntracked.filter(path=>!intendedSet.has(path)).sort();
  if(selected&&unexpectedUntracked.length)throw new WorkspaceReviewScopeError("unexpected-untracked",unexpectedUntracked);
  const indexEntries = new Map<string, TreeEntry>();
  for (const record of records(rawIndex)) {
    const parsed = parseEntry(record, true);
    if (parsed.stage !== 0 || indexEntries.has(parsed.path)) throw new Error("workspace index contains unresolved entries");
    indexEntries.set(parsed.path, parsed);
  }
  for (const [path, baseEntry] of baseEntries) if (baseEntry.mode === "160000") {
    const indexed = indexEntries.get(path);
    if (!indexed || indexed.mode !== "160000" || indexed.objectId !== baseEntry.objectId) throw new Error("changed gitlinks cannot be projected");
  }
  for (const indexed of indexEntries.values()) if (indexed.mode === "160000" && baseEntries.get(indexed.path)?.objectId !== indexed.objectId) {
    throw new Error("new or changed gitlinks cannot be projected");
  }
  for (const path of request.intendedUntracked) {
    if (indexEntries.has(path)) throw new Error(`intended untracked path is already tracked: ${path}`);
    if ([...indexEntries.values()].some(entry => entry.mode === "160000" && path.startsWith(`${entry.path}/`))) {
      throw new Error("intended untracked scope enters a gitlink");
    }
  }

  const candidate = new Map<string, SourceEntry>();
  const safeDirectories = createSafeDirectoryCache(root);
  for (const indexed of indexEntries.values()) {
    if (indexed.mode === "160000") {
      candidate.set(indexed.path, {...indexed, contentSha256: null});
      continue;
    }
    const source = sourceEntry(root, indexed, safeDirectories);
    if (source) candidate.set(indexed.path, source);
  }
  for (const path of request.intendedUntracked) {
    const source = sourceEntry(root, {path, mode: "100644", objectId: ""}, safeDirectories);
    if (!source) throw new Error(`intended untracked path is missing: ${path}`);
    candidate.set(path, source);
  }
  // Capture the raw worktree content identity of every tracked path plus the
  // explicit additions before any EOL normalization. A tracked path missing at
  // capture is recorded as expected-missing so a later reappearance is caught.
  // Later validations re-verify every path byte-for-byte, regardless of mtime,
  // size, or index state, without rebuilding the Git tree.
  const worktreeEntries: WorktreeStampEntry[] = [];
  for (const indexed of indexEntries.values()) {
    if (indexed.mode === "160000") continue;
    const source = candidate.get(indexed.path);
    worktreeEntries.push({path: indexed.path, isSymlink: indexed.mode === "120000",
      contentSha256: source?.bytes && source.contentSha256 !== null ? source.contentSha256 : null});
  }
  for (const path of request.intendedUntracked) {
    const source = candidate.get(path)!;
    worktreeEntries.push({path, isSymlink: false, contentSha256: source.contentSha256!});
  }

  if(nativeGitText)normalizeNativeGitText(root,candidate,request.intendedUntracked);
  // Git calcula el ID de un blob sin filtros sobre su cabecera y bytes.
  // Evita crear un proceso Git por archivo; las escrituras de blobs
  // modificados siguen comprobándose contra Git más abajo.
  const objectFormat=gitText(root,["rev-parse","--show-object-format"]);
  if(objectFormat!=="sha1"&&objectFormat!=="sha256")throw Error("Unsupported Git object format");
  for (const source of candidate.values()) if (source.bytes) {
    source.objectId = createHash(objectFormat).update("blob "+source.bytes.length+"\0").update(source.bytes).digest("hex");
  }
  const scope = [...new Set([...baseEntries.keys(), ...candidate.keys()])].sort();
  const entries: WorkspaceReviewEntry[] = [];
  for (const path of scope) {
    const before = baseEntries.get(path);
    const after = candidate.get(path);
    if (before?.mode === "160000" && after?.mode === "160000") {
      entries.push({path, mode: "160000", objectId: after.objectId, contentSha256: null, change: "gitlink"});
    } else if (!after) {
      entries.push({path, mode: before!.mode, objectId: null, contentSha256: null, change: "deleted"});
    } else if (!before || before.mode !== after.mode || before.objectId !== after.objectId) {
      entries.push({path, mode: after.mode, objectId: after.objectId, contentSha256: after.contentSha256, change: before ? "modified" : "added"});
    }
  }

  // Rechazar modificaciones y eliminaciones de rutas sensibles rastreadas
  // antes de persistir blobs o generar un diff para un revisor.
  const sensitiveEntry=entries.find(entry=>entry.change!=="gitlink"&&hasSensitiveName(entry.path.toLowerCase())&&!isPublicTestFixture(entry.path));
   if(sensitiveEntry!==undefined)throw new Error("Sensitive path cannot enter review staging: "+sensitiveEntry.path);

  // Compare the bytes captured for this projection before adding any changed
  // blobs or trees to Git. This does not make the workspace read atomic.
  if(selected){
    const outside=entries.filter(entry=>entry.change!=="gitlink"&&!selected.has(entry.path)).map(entry=>entry.path);
    if(outside.length)throw new WorkspaceReviewScopeError("outside-review",outside);
  }
  if(correctionPolicy){
    const previous=projectionCatalogs.get(correctionPolicy.previousProjection)!;
    const paths=[...new Set([...previous.keys(),...candidate.keys()])].sort();
    const changed=paths.filter(path=>{
      const before=previous.get(path),after=candidate.get(path);
      return !before||!after||before.mode!==after.mode||before.objectId!==after.objectId||before.contentSha256!==after.contentSha256;
    });
    const allowed=new Set(correctionPolicy.allowedPaths),outside=changed.filter(path=>!allowed.has(path));
    if(outside.length)throw new WorkspaceReviewScopeError("outside-correction",outside,changed);
    if(!changed.length)throw new WorkspaceReviewScopeError("unchanged-correction",[]);
    assertWorkspaceProjectionRepository(correctionPolicy.previousProjection);
  }

  for (const item of entries) {
    if (item.change === "gitlink" || item.change === "deleted") continue;
    const source = candidate.get(item.path)!;
    const objectId = gitText(root, ["hash-object", "-w", "--no-filters", "--stdin"], source.bytes);
    if (objectId !== item.objectId) throw new Error("workspace blob identity changed during projection");
  }
  const candidateTree = writeCandidateTree(root,candidate);

  const indexIdentity = createHash("sha256").update("asen.workspace-index.v2\0")
    .update(String(rawIndex.length)).update("\0").update(rawIndex)
    .update(String(indexFlags.length)).update("\0").update(indexFlags)
    .update(String(fsmonitorFlags.length)).update("\0").update(fsmonitorFlags).digest("hex");
  const sourceIdentity = sha256(JSON.stringify([...candidate.values()].map(item => [item.path, item.mode, item.objectId, item.contentSha256])));
  assertReviewRepositoryBinding(identity);
  const projection=freezeProjection({
    schemaVersion: 1, repositoryRoot: root, ...base, candidateTree,
    intendedUntracked: request.intendedUntracked,unexpectedUntracked,indexIdentity, sourceIdentity, entries,
  });
  projectionRepositories.set(projection,identity);
  projectionWorktreeStamps.set(projection,{entries:worktreeEntries,indexIdentity,untracked:[...observedUntracked].sort(),baseCommit:base.baseCommit,baseTree:base.baseTree});
  projectionCatalogs.set(projection,new Map([...candidate].map(([path,entry])=>[path,Object.freeze({mode:entry.mode,objectId:entry.objectId,contentSha256:entry.contentSha256})])));
  if(nativeGitText)nativeGitTextProjections.add(projection);
  if(selection)projectionSelections.set(projection,selection);
  if(correctionPolicy)projectionCorrections.set(projection,correctionPolicy);
  return projection;
}

/** Re-captures live source/index/scope and rejects any drift; it does not restore authority from metadata. */
export function revalidateWorkspaceReviewProjection(
  saved: WorkspaceReviewProjection,
  input: WorkspaceReviewProjectionRequest,
): WorkspaceReviewProjection {
  if(!isWorkspaceReviewProjectionGenuine(saved))throw new Error("workspace projection was not captured here");
  const identity=projectionRepositories.get(saved);
  if(!identity)throw new Error("workspace repository identity is unavailable");
  const request = normalizeRequest(input);
  assertReviewRepositoryBinding(identity);
  const data = plainData(saved, [
    "schemaVersion", "repositoryRoot", "baseCommit", "baseTree", "candidateTree", "intendedUntracked","unexpectedUntracked",
    "indexIdentity", "sourceIdentity", "entries",
  ], "saved workspace projection");
  if (!Array.isArray(data.intendedUntracked) || JSON.stringify([...data.intendedUntracked].sort()) !== JSON.stringify(request.intendedUntracked)) {
    throw new Error("workspace projection scope drifted");
  }
  const current = captureWorkspaceReviewProjection({repositoryRoot: request.repositoryRoot, intendedUntracked: request.intendedUntracked},projectionSelections.get(saved),projectionCorrections.get(saved),nativeGitTextProjections.has(saved));
  const comparable = ["schemaVersion", "repositoryRoot", "baseCommit", "baseTree", "candidateTree", "intendedUntracked","unexpectedUntracked","indexIdentity", "sourceIdentity", "entries"] as const;
  for (const key of comparable) if (JSON.stringify(data[key]) !== JSON.stringify(current[key])) {
    throw new Error(`workspace projection drifted: ${key}`);
  }
  assertReviewRepositoryBinding(identity);
  return current;
}

/** Verifies the full worktree content (every candidate path, byte-for-byte)
 * plus the index, base revision, untracked set, and physical repository
 * identity. This is a complete content re-verification, not a metadata or
 * stat shortcut: it re-reads and re-hashes every path so changes that preserve
 * mtime and size are still detected. It does not rebuild the Git tree. */
export function revalidateWorkspaceReviewProjectionWorktree(
  saved: WorkspaceReviewProjection,
  input: WorkspaceReviewProjectionRequest,
): WorkspaceReviewProjection {
  if(!isWorkspaceReviewProjectionGenuine(saved))throw new Error("workspace projection was not captured here");
  const identity=projectionRepositories.get(saved);
  if(!identity)throw new Error("workspace repository identity is unavailable");
  const stamp=projectionWorktreeStamps.get(saved);
  if(!stamp)throw new Error("workspace projection freshness stamp is unavailable");
  const request=normalizeRequest(input);
  if(JSON.stringify([...saved.intendedUntracked].sort())!==JSON.stringify(request.intendedUntracked))throw new Error("workspace projection scope drifted");
  const root=saved.repositoryRoot;
  assertReviewRepositoryBinding(identity);
  const base=baseIdentity(root);
  if(base.baseCommit!==stamp.baseCommit||base.baseTree!==stamp.baseTree)throw new Error("workspace projection drifted: base");
  const rawIndex=runGit(root,["ls-files","--stage","-z"]);
  const indexFlags=runGit(root,["ls-files","-v","-z"]);
  const fsmonitorFlags=runGit(root,["ls-files","-f","-z"]);
  const indexIdentity=createHash("sha256").update("asen.workspace-index.v2\0")
    .update(String(rawIndex.length)).update("\0").update(rawIndex)
    .update(String(indexFlags.length)).update("\0").update(indexFlags)
    .update(String(fsmonitorFlags.length)).update("\0").update(fsmonitorFlags).digest("hex");
  if(indexIdentity!==stamp.indexIdentity)throw new Error("workspace projection drifted: index");
  const untracked=records(runGit(root,["ls-files","--others","--exclude-standard","-z"])).map(record=>decoder.decode(record)).sort();
  if(JSON.stringify(untracked)!==JSON.stringify(stamp.untracked))throw new Error("workspace projection drifted: untracked");
  const cache=createSafeDirectoryCache(root);
  for(const entry of stamp.entries){
    assertSafeAncestors(root,entry.path,cache);
    const absolute=join(root,...entry.path.split("/"));
    const metadata=lstatSync(absolute,{throwIfNoEntry:false});
    if(entry.contentSha256===null){
      if(metadata)throw new Error(`workspace projection drifted: ${entry.path}`);
      continue;
    }
    if(!metadata)throw new Error(`workspace projection drifted: ${entry.path}`);
    let digest:string;
    if(entry.isSymlink){
      if(!metadata.isSymbolicLink())throw new Error(`workspace projection drifted: ${entry.path}`);
      digest=sha256(Buffer.from(readlinkSync(absolute)));
    }else{
      if(!metadata.isFile()||metadata.isSymbolicLink())throw new Error(`workspace projection drifted: ${entry.path}`);
      const descriptor=openSync(absolute,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
      try{
        const opened=fstatSync(descriptor);
        if(!opened.isFile()||opened.dev!==metadata.dev||opened.ino!==metadata.ino||opened.birthtimeMs!==metadata.birthtimeMs)throw new Error(`workspace projection drifted: ${entry.path}`);
        const bytes=readExact(descriptor,opened.size);
        const after=fstatSync(descriptor);
        if(after.size!==opened.size||after.mtimeMs!==opened.mtimeMs||after.ctimeMs!==opened.ctimeMs||bytes.length!==opened.size)throw new Error(`workspace projection drifted: ${entry.path}`);
        digest=sha256(bytes);
      }finally{closeSync(descriptor);}
    }
    if(digest!==entry.contentSha256)throw new Error(`workspace projection drifted: ${entry.path}`);
  }
  assertReviewRepositoryBinding(identity);
  return saved;
}

/** Builds the complete binary-safe diff between the captured base and candidate Git trees. */
export function diffWorkspaceReviewProjection(saved:WorkspaceReviewProjection,input:WorkspaceReviewProjectionRequest):string{
  const current=revalidateWorkspaceReviewProjection(saved,input);
  const base=current.baseTree;
  const diff=decoder.decode(runGit(current.repositoryRoot,[
    "diff","--no-ext-diff","--no-textconv","--no-color","--no-renames","--binary","--full-index",
    "--src-prefix=a/","--dst-prefix=b/",base,current.candidateTree,"--",
  ]));
  revalidateWorkspaceReviewProjection(current,input);
  return diff;
}



