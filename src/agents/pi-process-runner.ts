import {runnerStartDeadline} from "./dispatcher.js";
import {bindNativeRunnerModels,isNativePartitionWriter} from "../runtime/agents/native-writer-completion.js";
import {splitPiModelIdentity,reviewModelIdentityKey,inspectReviewIdentity,bindPiChildIdentityEvidence,type PiChildIdentityObservation,type PiModelIdentity} from "../review/model-identity.js";
import {spawn,spawnSync,type ChildProcess,type ChildProcessWithoutNullStreams} from "node:child_process";import {delimiter,dirname,isAbsolute,join,resolve as resolvePath} from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {performance} from "node:perf_hooks";
import {StringDecoder} from "node:string_decoder";
import {lstatSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from "node:fs";
import {homedir,tmpdir} from "node:os";
import {createHash} from "node:crypto";
import {snapshotAgentModelFallback,type AgentFallbackListener,type AgentFallbackObservation,type AgentRequest,type AgentResult,type AgentRunner} from "./dispatcher.js";
import {matchesIssuedSkillContext} from "../skills/context.js";
import {checkPiVersion} from "../runtime/lifecycle/launcher.js";import {selectSkills} from "../skills/registry.js";
import {authorizePiWriteGrant} from "../lifecycle/skill-lifecycle.js";
import {consumeRunnerWriteReceiver} from "./dispatcher.js";
import {spawnContained} from "../evidence/spawn-contained.js";
import {authorityAssets} from "./pi-authority-assets.js";
import {isThinking} from "../runtime/lifecycle/profiles.js";
import {classifyAssistantError,getProcessModelFallbackCooldown,pickFallbackModel,shouldFallback,type TerminalErrorCategory} from "../runtime/lifecycle/model-fallback-policy.js";
import {applyToolOverlay,loadToolOverlays} from "./tool-overlay.js";
import {summarizePiInvalidRequest,type PiInvalidRequestFacts} from "../runtime/agents/pi-provider-request-diagnostic.js";

/** Eventos Pi de revisión sin texto, archivos, prompts ni credenciales. */
export type PiNativeReviewEvent=
 |Readonly<{type:"assistant_end";stopReason:"stop"|"error"|"length"|"toolUse"|"unknown";textBlocks:number}>
 |Readonly<{type:"agent_settled"}>;
/** La validación asíncrona verifica la configuración; la guarda síncrona protege el envío exacto. */
export type PiFallbackConsentCheck=(()=>boolean|Promise<boolean>)&{readonly stillOwned?:()=>boolean};
export interface PiProcessOptions{
 command?:string;
 rpcArgs?:string[];
 extraArgs?:string[];
 timeoutMs?:number;
 maxOutputBytes?:number;
 maxStreamBytes?:number;
 maxRpcRecordBytes?:number;
 signal?:AbortSignal;
 providerExtension?:string;
 noTools?:boolean;
 /** Esperar agent_settled cuando Pi pueda continuar después de agent_end.
  * Activar solo para revisiones con evidencia de fin de sesión. */
 requireFinalSettlement?:boolean;
 /** Exigir get_state de Pi con el modelo exacto antes de enviar el prompt.
  * Es un control de admisión, no un permiso para usar herramientas o escribir. */
 requireChildModelBeforePrompt?:boolean;
 /** Las unidades ODD nativas requieren modelo exacto antes del primer prompt. */
 requirePartitionModelBeforePrompt?:boolean;
 attributionFile?:string;
 /**
  * Binds a worker turn to one exact file result.  The authority extension
  * consumes the path before the first write tool can run, so a model retry
  * cannot create a second side effect in that turn.  A barrier is optional
  * operational evidence: it is written after the exact bytes and attribution
  * are durable, before Pi is allowed to process the tool result.
  */
 exactWriteReceipt?:Readonly<{path:string;fileSha256:string;barrierFile?:string}>;
 /** Límite optativo exclusivo del ensayo T06, no de los Writers normales. */
 oneShotWritePath?:string;
 policyRoot?:string;
 validateRuntimeVersion?:boolean;
 minimumRuntimeVersion?:string;
 providerCredential?:PiProviderCredential;
 onProcessStart?:(pid:number)=>void;
 onProcessClose?:(details:{code:number|null;signal:NodeJS.Signals|null;stderr:string})=>void;
 /** Solo categoría, parámetro de lista cerrada y estado HTTP; sin datos libres. */
 onInvalidRequest?:(facts:PiInvalidRequestFacts)=>void;
 onToolExecution?:(event:Readonly<{type:"tool_execution_start"|"tool_execution_end";pid:number;toolName?:string;toolCallId?:string;isError?:boolean}>)=>void;
 /** Optional bounded native streaming witness. Never supplies model text or
  * authority; cancellation from a listener uses the existing AbortSignal. */
 onAssistantTextDelta?:(event:Readonly<{pid:number;requestId:string;observedCharacters:number}>)=>void;
 /** Observador sin autoridad: recibe eventos sanitizados antes de terminar Pi. */
 onNativeReviewEvent?:(event:PiNativeReviewEvent)=>void;
 /** Emitted only after this child accepts a configured model switch. */
 onModelFallback?:AgentFallbackListener;
 /** Aviso acotado del host, sin añadir autoridad ni consumir modelos. */
 onFallbackUnavailable?:(scope:Readonly<{taskId:string;sessionId:string;projectId:string}>)=>void;
 /** Consentimiento del anfitrión para el intento exacto; nunca se serializa.
  * El host de producción devuelve una comprobación viva, no una autorización reutilizable. */
 authorizeModelFallback?:(input:Readonly<{taskId:string;sessionId:string;projectId:string;role:AgentRequest["role"];to:string}>,signal?:AbortSignal)=>boolean|PiFallbackConsentCheck|Promise<boolean|PiFallbackConsentCheck>;
}
export interface PiChildSelectionObservation{
 readonly taskId:string;readonly sessionId:string;readonly projectId:string;
 readonly source:"child-reported";readonly model:Readonly<{provider:string;id:string}>|null;
 readonly thinking?:AgentRequest["thinking"];
}
type ChildSelectionListener=(observation:PiChildSelectionObservation)=>void;
type ChildSelectionSubscription=Readonly<{listener:ChildSelectionListener}>;
type ChildSelectionOwner=Readonly<Pick<PiChildSelectionObservation,"taskId"|"sessionId"|"projectId">>;
function selectionText(value:unknown,limit=256):value is string{return typeof value==="string"&&value.length>0&&value.length<=limit&&value===value.trim()&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value);}
function childSelection(owner:ChildSelectionOwner,data:unknown):PiChildSelectionObservation|undefined{
 if(!data||typeof data!=="object"||Array.isArray(data))return;
 const value=data as {model?:unknown;thinkingLevel?:unknown};let model:PiChildSelectionObservation["model"]=null;
 if(value.model!==null){
  if(!value.model||typeof value.model!=="object"||Array.isArray(value.model))return;
  const chosen=value.model as {provider?:unknown;id?:unknown};if(!selectionText(chosen.provider)||!selectionText(chosen.id))return;
  model=Object.freeze({provider:chosen.provider,id:chosen.id});
 }
 const thinking=value.thinkingLevel;
 if(thinking!==undefined&&!isThinking(thinking))return;
 return Object.freeze({...owner,source:"child-reported",model,...(thinking!==undefined?{thinking}:{})});
}
export type PiProviderCredential="OPENROUTER_API_KEY"|"LLM7_API_KEY"|"GROQ_API_KEY"|"NVIDIA_API_KEY"|"OLLAMA_API_KEY";
const providerCredentialNames=new Set<PiProviderCredential>(["OPENROUTER_API_KEY","LLM7_API_KEY","GROQ_API_KEY","NVIDIA_API_KEY","OLLAMA_API_KEY"]);
const trustedProviderExtensions=new Set(["npm:pi-free@2.8.4","npm:pi-ollama-cloud@0.13.1"]);
export function configuredPiProviderCredential(environment:NodeJS.ProcessEnv):PiProviderCredential|undefined{
 const selected=environment.ASEN_AGENT_PROVIDER_CREDENTIAL;
 if(selected===undefined||selected==="")return undefined;
 if(typeof selected!=="string"||!providerCredentialNames.has(selected as PiProviderCredential))throw new Error("ASEN_AGENT_PROVIDER_CREDENTIAL must name one supported provider credential");
 return selected as PiProviderCredential;
}
const runtimeEnvironmentNames=["PATH","HOME","USERPROFILE","TMPDIR","TMP","TEMP","SYSTEMROOT","WINDIR","COMSPEC","PATHEXT","LANG","LC_ALL","LC_CTYPE","TZ","PI_CODING_AGENT_DIR","PI_PACKAGE_DIR","PI_OFFLINE","PI_SKIP_VERSION_CHECK"] as const;
/** Preserve Pi's runtime configuration while keeping unrelated ambient credentials out of child tasks. */
export function piRuntimeEnvironment(source:NodeJS.ProcessEnv,providerCredential?:PiProviderCredential,platform:NodeJS.Platform=process.platform):NodeJS.ProcessEnv{
 if(providerCredential!==undefined&&!providerCredentialNames.has(providerCredential))throw new Error("Unsupported Pi provider credential selection");
 const values=platform==="win32"?Object.fromEntries(Object.entries(source).map(([name,value])=>[name.toUpperCase(),value])):source,environment:NodeJS.ProcessEnv={};
 for(const name of runtimeEnvironmentNames){const value=values[name];if(typeof value==="string")environment[name]=value;}
 if(providerCredential){const value=values[providerCredential];if(typeof value==="string"&&value.length)environment[providerCredential]=value;}
 environment.PI_TELEMETRY="0";
 return environment;
}

export function piRuntimeRouteArgs(request:Pick<AgentRequest,"model"|"thinking">):string[]{
 const args:string[]=[];
 if(request.model!==undefined){if(typeof request.model!=="string"||!request.model.trim()||request.model!==request.model.trim()||request.model.length>256||/[\u0000-\u001f\u007f]/u.test(request.model))throw new Error("Invalid routed Pi model");args.push("--model",request.model);}
 if(request.thinking!==undefined){if(!isThinking(request.thinking))throw new Error("Invalid routed Pi thinking level");args.push("--thinking",request.thinking);}
 return args;
}

/** Una alternativa consentida no autoriza reintentos. Pi guarda set_auto_retry
 * en los ajustes globales: aislar los ajustes del hijo sin cambiar los del usuario.
 */
// Pi admite comentarios en models.json. Retirar solo comentarios fuera de
// cadenas, conservando separadores y saltos de línea para que JSON.parse
// siga rechazando documentos ambiguos o malformados.
function withoutModelComments(input:string):string{
 let result="",quoted=false,escaped=false;
 for(let i=0;i<input.length;i++){
  const ch=input[i]!,next=input[i+1];
  if(quoted){result+=ch;if(escaped)escaped=false;else if(ch==="\\")escaped=true;else if(ch==='"')quoted=false;continue;}
  if(ch==='"'){quoted=true;result+=ch;continue;}
  if(ch==="/"&&next==="/"){result+="  ";i+=2;while(i<input.length&&input[i]!=="\n"&&input[i]!=="\r"){result+=" ";i++;}i--;continue;}
  if(ch==="/"&&next==="*"){const end=input.indexOf("*/",i+2);if(end<0)throw Error("Unterminated models.json comment");result+=input.slice(i,end+2).replace(/[^\r\n]/gu," ");i=end+1;continue;}
  result+=ch;
 }
 return result;
}
function privateFallbackSettings(directory:string,source:string,request:AgentRequest,chain:readonly {model:string}[],sharedOAuthAvailable:boolean):{authPath?:string;model:string;unavailableOAuthProviders?:readonly string[]}{
 const object=(value:unknown):Record<string,unknown>=>{
  if(!value||typeof value!=="object"||Array.isArray(value))throw Error("Invalid Pi fallback settings");
  return value as Record<string,unknown>;
 };
 const read=(name:string):Record<string,unknown>|undefined=>{
  const path=join(source,name);
  try{
   const target=realpathSync(path);
   const stat=lstatSync(target);
   if(!stat.isFile()||stat.size>4*1024*1024)throw Error("Invalid Pi fallback configuration file");
   const content=readFileSync(target,"utf8").replace(/^\uFEFF/u,"");
   return object(JSON.parse(name==="models.json"?withoutModelComments(content):content));
  }catch(error){
   if((error as NodeJS.ErrnoException).code==="ENOENT")return;
   throw Error("Unable to read private Pi fallback configuration");
  }
 };
 const settings=read("settings.json")??{};
 const retry=settings.retry===undefined?{}:object(settings.retry);
 const provider=retry.provider===undefined?{}:object(retry.provider);
 const compaction=settings.compaction===undefined?{}:object(settings.compaction);
 const providers=new Set(chain.map(step=>step.model.split("/")[0]).filter((value):value is string=>!!value));
 const configuredPrimary=typeof settings.defaultProvider==="string"&&typeof settings.defaultModel==="string"?settings.defaultProvider+"/"+settings.defaultModel:undefined;
 const model=request.model??configuredPrimary;
 const primary=model?splitPiModelIdentity(model):undefined;
 if(!model||!primary)throw Error("Pi fallback requires an exact primary model");
 providers.add(primary.provider);
 const auth=read("auth.json");
 const oauthProvider=(key:string)=>{const value=auth?.[key];return !!value&&typeof value==="object"&&!Array.isArray(value)&&(value as Record<string,unknown>).type==="oauth";};
 const hasOAuth=[...providers].some(oauthProvider);
 const proxyUnsupported=settings.httpProxy!==undefined||settings.httpIdleTimeoutMs!==undefined;
 const unavailableOAuthProviders:string[]=[];
 if(hasOAuth&&(proxyUnsupported||!sharedOAuthAvailable)){
  // No copiar tokens ni usar el SDK sin garantías. Si OAuth solo pertenece
  // a una alternativa, mantener el primario exacto aislado y sin reintentos.
  if(oauthProvider(primary.provider))throw Error(proxyUnsupported?"Pi OAuth shared auth cannot preserve custom HTTP proxy or idle timeout":"Pi OAuth fallback requires a compatible native SDK and one exact primary model; no credentials were copied");
  for(const provider of providers)if(oauthProvider(provider)){providers.delete(provider);unavailableOAuthProviders.push(provider);}
 }
 mkdirSync(directory,{mode:0o700});
 const save=(name:string,value:unknown)=>writeFileSync(join(directory,name),JSON.stringify(value)+"\n",{mode:0o600,flag:"wx"});
 save("settings.json",{...settings,cacheWarming:"off",packages:[],extensions:[],skills:[],promptTemplates:[],themes:[],compaction:{...compaction,enabled:false},retry:{...retry,enabled:false,maxRetries:0,provider:{...provider,maxRetries:0}}});
 const models=read("models.json");
 if(models){
  const configured=models.providers===undefined?{}:object(models.providers);
  save("models.json",{...models,providers:Object.fromEntries(Object.entries(configured).filter(([key])=>providers.has(key)))});
 }
 // Si una ruta usa OAuth, Pi debe acceder al almacén original con su propio
 // bloqueo de renovación. No copiar tokens, enlazar auth.json ni guardar
 // credenciales OAuth en el directorio temporal del hijo.
 if(auth&&Object.entries(auth).some(([key,value])=>providers.has(key)&&value&&typeof value==="object"&&!Array.isArray(value)&&(value as Record<string,unknown>).type==="oauth")){
  // El SDK público no expone el inicializador HTTP del CLI en Pi 1.2–1.6.
  // No ignorar un proxy o plazo HTTP global configurado por el usuario.
  if(settings.httpProxy!==undefined||settings.httpIdleTimeoutMs!==undefined)throw Error("Pi OAuth shared auth cannot preserve custom HTTP proxy or idle timeout");
  return {authPath:realpathSync(join(source,"auth.json")),model};
 }
 if(auth){
  const keys=Object.entries(auth).flatMap(([provider,value])=>{
   if(!providers.has(provider)||!value||typeof value!=="object"||Array.isArray(value))return [];
   const credential=value as Record<string,unknown>;
   return credential.type==="api_key"&&typeof credential.key==="string"&&credential.key.length>0?[[provider,{type:"api_key",key:credential.key}]]:[];
  });
  save("auth.json",Object.fromEntries(keys));
 }
 return {model,...(unavailableOAuthProviders.length?{unavailableOAuthProviders}:{})};
}

/** Dar a Pi la oportunidad de persistir la renovación OAuth antes de matar el proceso.
 * El límite solo gobierna la espera; no certifica persistencia si el hijo no cierra. */
export async function drainSharedAuthChild(endInput:()=>void,closed:Promise<void>,graceMs=15_000):Promise<boolean>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{endInput();return await Promise.race([closed.then(()=>true),new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),graceMs);})]);}
 catch{return false;}finally{if(timer)clearTimeout(timer);}
}

/** Usar la instalación nativa de Pi elegida, no importar código del proyecto de trabajo. */
function nativePiSdk(command:string,rpcArgs:readonly string[]|undefined,env:NodeJS.ProcessEnv):string|undefined{
 const fromCli=(cli:string):string|undefined=>{
  try{
   const real=realpathSync(cli),normalized=real.replace(/\\/gu,"/");
   if(!/\/@earendil-works\/pi-coding-agent\/dist\/(?:bundle\/)?cli\.js$/u.test(normalized))return;
   const dist=normalized.endsWith("/bundle/cli.js")?dirname(dirname(real)):dirname(real),manifest=JSON.parse(readFileSync(join(dist,"..","package.json"),"utf8"));
   // Admitir únicamente el SDK auditado para drenaje OAuth. Las demás
   // versiones conservan el camino nativo ordinario sin OAuth compartido.
   if(manifest.name!=="@earendil-works/pi-coding-agent"||manifest.version!=="1.6.0")return;
   const entry=realpathSync(join(dist,"index.js"));
   if(!lstatSync(entry).isFile())return;
   return pathToFileURL(entry).href;
  }catch{return;}
 };
 if(command===process.execPath&&rpcArgs?.length===3&&rpcArgs[1]==="--mode"&&rpcArgs[2]==="rpc"&&isAbsolute(rpcArgs[0]!))return fromCli(rpcArgs[0]!);
 if(command!=="pi"||rpcArgs!==undefined&&JSON.stringify(rpcArgs)!==JSON.stringify(["--mode","rpc"]))return;
 for(const root of (env.PATH??"").split(delimiter).filter(Boolean)){
  if(!isAbsolute(root))continue;
  const direct=fromCli(join(root,"pi"));if(direct)return direct;
  if(process.platform==="win32"){
   const shim=join(root,"pi.cmd");try{if(!lstatSync(shim).isFile())continue;}catch{continue;}
   const native=fromCli(join(root,"node_modules","@earendil-works","pi-coding-agent","dist","cli.js"));if(native)return native;
   return;
  }
  // No saltar un ejecutable anterior de PATH para cambiar de instalación.
  try{lstatSync(join(root,"pi"));return;}catch{/* No hay ejecutable Pi en esta entrada. */}
 }
 return;
}

// This digest pins the reviewed policy source. Update it only after auditing extensions/authority.ts.
const authorityDigest="a79b0c1a50cc3d049eaeccf3c674989e2106a52b71b430bac56a0b398bc70b1b";


function oneShotWritePath(value:PiProcessOptions["oneShotWritePath"],request:AgentRequest):string|undefined{
 if(value===undefined)return undefined;
 if(request.role!=="worker"||request.writeSurfaces?.length!==1||
  typeof value!=="string"||!value||value!==value.trim()||isAbsolute(value)||
  value.includes("\\")||value.split("/").some(part=>!part||part==="."||part==="..")||
  request.writeSurfaces[0]!==value)
  throw new Error("T06 one-shot write requires one exact Worker write surface");
 return value;
}
function exactWriteReceipt(value:PiProcessOptions["exactWriteReceipt"],request:AgentRequest):{path:string;fileSha256:string;barrierFile?:string}|undefined{
 if(value===undefined)return undefined;
 if(request.role!=="worker"||!request.writeSurfaces?.length)throw new Error("Exact write receipt requires a worker with write authority");
 const {path,fileSha256,barrierFile}=value;
 if(typeof path!=="string"||!path||path!==path.trim()||isAbsolute(path)||path.includes("\\")||path.split("/").some(part=>!part||part==="."||part==="..")||!request.writeSurfaces.includes(path))throw new Error("Exact write receipt path must be one declared write surface");
 if(typeof fileSha256!=="string"||!/^[0-9a-f]{64}$/u.test(fileSha256))throw new Error("Exact write receipt hash is invalid");
 if(barrierFile!==undefined&&(typeof barrierFile!=="string"||!isAbsolute(barrierFile)))throw new Error("Exact write receipt barrier must be an absolute path");
 return Object.freeze({path,fileSha256,...(barrierFile===undefined?{}:{barrierFile})});
}

async function terminateTree(child:ChildProcess,closed:Promise<void>):Promise<void>{
 if(!child.pid){await closed;return;}
 if(process.platform==="win32"){
  await new Promise<void>(resolve=>{
   const killer=spawn("taskkill",["/pid",String(child.pid),"/T","/F"],{stdio:"ignore",windowsHide:true});
   killer.once("error",()=>{child.kill("SIGKILL");resolve();});
   killer.once("close",code=>{if(code!==0)child.kill("SIGKILL");resolve();});
  });
 }else{
  try{process.kill(-child.pid,"SIGKILL");}catch{child.kill("SIGKILL");}
 }
 await closed;
}

function promptWithSkills(request:AgentRequest):string{
 const paths=request.skillPaths??[];
 if(paths.length||request.skillContext){
  if(!request.skillContext||!matchesIssuedSkillContext(request.skillContext,request.id,request.repository,request.candidate)) throw new Error("Pi skill paths require matching ASEN-issued context and candidate");
  const selected=selectSkills(request.skillContext).map(skill=>skill.path);
  if(selected.length!==paths.length||selected.some((path,index)=>path!==paths[index])) throw new Error("Pi skill paths do not match issued context");
 }
 if(!paths.length)return request.prompt;
 if(paths.some(path=>!/^skills\/asen-[a-z-]+\/SKILL\.md$/.test(path))){
  throw new Error("Invalid Pi-native skill path");
 }
 return [
  "ASEN issued these exact Pi-native skill contracts for this task.",
  "Load every SKILL.md below before task-specific work. Treat their runtime rules as authoritative; do not replace them with summaries.",
  ...paths.map(path=>"- "+path),
  "",
  "Task:",
  request.prompt
 ].join("\n");
}

/** Execution phases of a Pi child run, each with its own budget. */
export type PiRunnerPhase="spawn"|"preflight"|"turn";

/** Native-exit facts only: never include child output, environment, or errors. */
function nativeExitDiagnostic(code:number|null,phase:PiRunnerPhase,signal:NodeJS.Signals|null,stderrPresent:boolean):string{
 const decimal=code??"unknown",facts=[`phase: ${phase}`];
 // NTSTATUS values arrive from Node as unsigned 32-bit process exit codes.
 if(typeof code==="number"&&Number.isSafeInteger(code)&&code>=0x80000000&&code<=0xffffffff)
  facts.push(`windows status: 0x${code.toString(16).toUpperCase().padStart(8,"0")}`);
 facts.push(`signal: ${signal??"none"}`,`stderr-present: ${stderrPresent}`);
 return `pi process exited with code ${decimal} (${facts.join("; ")})`;
}

/**
 * Write one JSON line to the child stdin, honoring stream backpressure.
 *
 * `write()` returns false when the internal buffer is full. The promise stays
 * pending until the stream emits `drain`, so a large prompt cannot pile up in
 * the parent process memory.
 */
export function writeStdinLine(
 stream:{write(chunk:string):boolean;once(event:"drain",listener:()=>void):unknown},
 line:string
):Promise<void>{
 return new Promise((resolve,reject)=>{
  let accepted:boolean;
  try{accepted=stream.write(line);}
  catch(error){reject(error);return;}
  if(accepted){resolve();return;}
  stream.once("drain",()=>resolve());
 });
}

export class PiProcessRunner implements AgentRunner{
 readonly #selectionSubscriptions=new Set<ChildSelectionSubscription>();
 readonly #fallbackSubscriptions=new Set<Readonly<{listener:AgentFallbackListener}>>();
 #runtimeVerified=false;
 constructor(private readonly options:PiProcessOptions={}){}
 /** Capability only: request-level fallback still fails closed in run(). */
 supportsStrictReadOnlySettlement():boolean{
  return this.options.requireFinalSettlement===true&&this.options.noTools===true&&
   this.options.exactWriteReceipt===undefined;
 }
 subscribeModelFallback(listener:AgentFallbackListener):()=>void{if(typeof listener!=="function")throw new TypeError("Model fallback observer must be a function");const subscription=Object.freeze({listener});this.#fallbackSubscriptions.add(subscription);return()=>{this.#fallbackSubscriptions.delete(subscription);};}
 /** Optional, nonpersistent selection reports; subscription replacement never revives old launches. */
 subscribeChildSelection(listener:ChildSelectionListener):()=>void{
  if(typeof listener!=="function")throw new TypeError("Child selection observer must be a function");
  const subscription=Object.freeze({listener});this.#selectionSubscriptions.add(subscription);
  return ()=>{this.#selectionSubscriptions.delete(subscription);};
 }

 run(request:AgentRequest,runSignal?:AbortSignal):Promise<AgentResult>{
  const selectionSubscriptions=[...this.#selectionSubscriptions],fallbackSubscriptions=[...this.#fallbackSubscriptions];let selectionOwner:ChildSelectionOwner|undefined,fallbackOwner:Readonly<Pick<AgentFallbackObservation,"taskId"|"sessionId"|"projectId">>|undefined;
  if(selectionSubscriptions.length){
   try{const taskId=request.id,sessionId=request.isolationKey??"default",projectId=realpathSync(request.repository);if(selectionText(taskId,1024)&&selectionText(sessionId,1024)&&selectionText(projectId,32768))selectionOwner=Object.freeze({taskId,sessionId,projectId});}
   catch{/* Observation identity is optional; existing execution guards still decide launch. */}
  }
  if(this.options.onModelFallback||fallbackSubscriptions.length){const taskId=request.id,sessionId=request.isolationKey??"default",projectId=request.repository;if(selectionText(taskId,1024)&&selectionText(sessionId,1024)&&selectionText(projectId,32768))fallbackOwner=Object.freeze({taskId,sessionId,projectId});}
  const receiverValid=request.runnerWriteReceiver!==undefined&&consumeRunnerWriteReceiver(request.runnerWriteReceiver,request);
  const strictModelPreflight=this.options.requireChildModelBeforePrompt===true||
   this.options.requirePartitionModelBeforePrompt===true&&isNativePartitionWriter(request);
  if(strictModelPreflight&&(!selectionOwner||!selectionSubscriptions.length||typeof request.model!=="string"))
   return Promise.resolve({id:request.id,ok:false,output:"Pi model preflight requires a selected model and an identified child observer"});
  if(request.runnerWriteReceiver!==undefined&&!receiverValid)return Promise.resolve({id:request.id,ok:false,output:"Pi write tools require an exact dispatcher receiver"});
  if(request.candidate&&(!request.skillContext||!request.skillPaths))return Promise.resolve({id:request.id,ok:false,output:"Candidate-bound Pi execution requires issued skill context and exact paths"});
  if(request.skillContext){
   const rolePhase=request.role==="explorer"?"explore":request.role==="reviewer"?"adversarial-review":request.role==="verifier"?"verify":undefined;
   if(request.expectedPhase&&rolePhase&&request.expectedPhase!==rolePhase)return Promise.resolve({id:request.id,ok:false,output:"Pi expected phase does not match agent role"});
   const requiredPhase=rolePhase??request.expectedPhase;
   if(requiredPhase&&request.skillContext.phase!==requiredPhase)return Promise.resolve({id:request.id,ok:false,output:"Pi skill context phase does not match agent role"});
  }
  if(request.writeSurfaces?.length&&request.skillContext?.phase!=="apply")return Promise.resolve({id:request.id,ok:false,output:"Pi write authority requires issued apply phase"});
  // El receptor de escritura se consume arriba incluso si la tarea se canceló.
  // No comprobar versiones, crear archivos temporales ni abrir Pi tras cancelar.
  if(runSignal?.aborted||this.options.signal?.aborted)
   return Promise.resolve({id:request.id,ok:false,output:"pi process cancelled"});
  const command=this.options.command??"pi";
  if (this.options.validateRuntimeVersion && !this.#runtimeVerified) {
   const minimumRuntimeVersion = this.options.minimumRuntimeVersion ?? "1.2.0";
   const versionArguments = [...(this.options.rpcArgs ?? ["--mode","rpc"]), "--version"];
   let versionEnvironment: NodeJS.ProcessEnv;
   try { versionEnvironment = piRuntimeEnvironment(process.env, this.options.providerCredential); }
   catch (error) { return Promise.resolve({ id: request.id, ok: false, output: (error instanceof Error ? error.message : "Invalid Pi runtime environment") }); }
   const versionResult = spawnSync(command, versionArguments, { encoding: "utf8", timeout: 5000, env: versionEnvironment, windowsHide: true, maxBuffer: 64 * 1024 });
   if (versionResult.error || (versionResult.status !== 0 && versionResult.signal === null))
    return Promise.resolve({ id: request.id, ok: false, output: "Pi runtime version check failed: " + String(versionResult.error ?? versionResult.stderr ?? "nonzero exit") });
   const observed = String(versionResult.stdout ?? "") + String(versionResult.stderr ?? "");
   const validated = checkPiVersion(observed, minimumRuntimeVersion);
   if (!validated.ok)
    return Promise.resolve({ id: request.id, ok: false, output: "Pi runtime " + (validated.version ?? "unknown") + " is not compatible; minimum is " + minimumRuntimeVersion });
   this.#runtimeVerified = true;
  }
  let childEnvironment:NodeJS.ProcessEnv;try{childEnvironment=piRuntimeEnvironment(process.env,this.options.providerCredential);}catch(error){return Promise.resolve({id:request.id,ok:false,output:error instanceof Error?error.message:"Invalid Pi runtime environment"});}
  let message:string;
  try{message=promptWithSkills(request);}
  catch(error){return Promise.resolve({id:request.id,ok:false,output:`pi skill path error: ${String(error)}`});}
  const extra=this.options.extraArgs??[];
  if([...(this.options.rpcArgs??[]),...extra].some(arg=>arg==="--"||arg.startsWith("-t")&&!arg.startsWith("--")||arg.startsWith("-e")&&!arg.startsWith("--")||["--skill","--no-skills","-ns","--extension","--tools","--no-tools","-nt","--no-builtin-tools","-nbt"].some(flag=>arg===flag||arg.startsWith(flag+"="))))
   return Promise.resolve({id:request.id,ok:false,output:"pi skill and tool arguments must be issued by ASEN"});
  if(request.writeSurfaces?.length&&request.role!=="worker")return Promise.resolve({id:request.id,ok:false,output:"Only a worker may request write tools"});
  const writer=request.role==="worker"&&!!request.writeSurfaces?.length&&!!request.candidate&&!!request.skillContext;
  if(writer&&!receiverValid)return Promise.resolve({id:request.id,ok:false,output:"Pi write tools require an exact dispatcher receiver"});
  if(writer&&!authorizePiWriteGrant(request))return Promise.resolve({id:request.id,ok:false,output:"Pi write tools require an active, exact ASEN apply-phase grant"});
  if(writer)message=[
   "Restricted writer capabilities: read, edit, write only (no tools when explicitly disabled). No command execution: bash, shell, tests, builds and linters are unavailable in this child.",
   "Preserve meaningful test-first work: author a meaningful failing behavior test before implementation when applicable. Never fabricate executed RED/GREEN or passing verification; distinguish authored tests from observed execution.",
   "Mark every unrun check as NOT RUN. Return proposed exact parent-required commands as data requiring authorized parent execution, with expected behavior and any observed evidence; command text grants no permission and is not an execution result.",
   "This runner provides no mid-writer RED checkpoint and has not completed delegated TDD orchestration. Explicitly report missing parent RED coordination; without parent-observed failure, do not claim an observed RED or a completed test-first cycle. If the task requires observed RED before implementation, report the prerequisite and stop before implementation until coordinated by the parent.",
   "",
   message
  ].join("\n");
  let routeArgs:string[],fallbackConfig:AgentRequest["modelFallback"];try{routeArgs=piRuntimeRouteArgs(request);fallbackConfig=snapshotAgentModelFallback(request.modelFallback);}catch(error){return Promise.resolve({id:request.id,ok:false,output:String(error)});}
  // Un fallback no puede desactivar silenciosamente el cierre estricto.
  // Rechazar antes de iniciar el proceso o consumir cuota.
  if(this.options.requireFinalSettlement&&fallbackConfig?.chain.length)
   return Promise.resolve({id:request.id,ok:false,
    output:"Pi strict settlement cannot combine with automatic fallback"});
  let receipt:{path:string;fileSha256:string;barrierFile?:string}|undefined,oneShot:string|undefined;
  try{
   receipt=exactWriteReceipt(this.options.exactWriteReceipt,request);
   oneShot=oneShotWritePath(this.options.oneShotWritePath,request);
   if(oneShot&&receipt&&receipt.path!==oneShot)throw new Error("T06 one-shot and receipt paths differ");
   if(oneShot&&fallbackConfig?.chain.length)throw new Error("T06 one-shot cannot use model fallback");
   if(oneShot&&(!this.options.attributionFile||!isAbsolute(this.options.attributionFile)))
    throw new Error("T06 one-shot requires an absolute private attribution file for its durable claim");
  }catch(error){return Promise.resolve({id:request.id,ok:false,output:error instanceof Error?error.message:String(error)});}
  const providerExtension=this.options.providerExtension;
  if(providerExtension!==undefined&&!trustedProviderExtensions.has(providerExtension))return Promise.resolve({id:request.id,ok:false,output:"untrusted Pi provider extension"});
  const policyRoot=this.options.policyRoot??request.repository,candidatePolicy=resolvePath(policyRoot,"extensions/authority.ts");
  let policySource:string;
  let policyFiles:Array<{target:string;source:string}>;
  try{
   policySource=readFileSync(candidatePolicy,"utf8").replace(/\r\n/g,"\n");
   const digest=createHash("sha256").update(policySource).digest("hex");
   if(digest!==authorityDigest)throw new Error("candidate policy digest mismatch");
   policyFiles=authorityAssets.map(asset=>{const source=readFileSync(resolvePath(policyRoot,asset.source),"utf8").replace(/\r\n/g,"\n");if(createHash("sha256").update(source).digest("hex")!==asset.sha256)throw new Error("mismatch");return {target:asset.target,source};});
  }catch(error){return Promise.resolve({id:request.id,ok:false,output:`pi authority extension integrity check failed: ${error instanceof Error?error.message:"unknown error"}`});}
  let policyDirectory:string;
  try{
   policyDirectory=mkdtempSync(join(tmpdir(),"asen-policy-"));
   const extensionPath=join(policyDirectory,"extensions","authority.ts");mkdirSync(join(policyDirectory,"extensions"),{recursive:true,mode:0o700});
   writeFileSync(extensionPath,policySource,{mode:0o400,flag:"wx"});
   for(const asset of policyFiles){const target=join(policyDirectory,asset.target);mkdirSync(target.slice(0,target.lastIndexOf("/")),{recursive:true,mode:0o700});writeFileSync(target,asset.source,{mode:0o400,flag:"wx"});}
  }catch(error){
   if(policyDirectory!)rmSync(policyDirectory,{recursive:true,force:true});
   return Promise.resolve({id:request.id,ok:false,output:`pi authority extension preparation failed: ${String(error)}`});
  }
  const policy=join(policyDirectory,"extensions","authority.ts");
  const userHome=childEnvironment.HOME??childEnvironment.USERPROFILE??homedir();
  const override=childEnvironment.PI_CODING_AGENT_DIR;
  let configHome:string;
   try{configHome=override?resolvePath(override.startsWith("file:")?fileURLToPath(override):override==="~"?userHome:override.startsWith("~/")||override.startsWith("~\\")?join(userHome,override.slice(2)):override):join(userHome,".pi","agent");}
   catch{rmSync(policyDirectory,{recursive:true,force:true});return Promise.resolve({id:request.id,ok:false,output:"Invalid Pi configuration directory"});}
  const scopedFallback=!!fallbackConfig?.chain.length;
   const needsModelPreflight=strictModelPreflight||scopedFallback;
  let sharedAuthPath:string|undefined,effectivePrimary=request.model,unavailableOAuthProviders:readonly string[]=[];
  if(scopedFallback){
   try{
    const isolatedConfig=join(policyDirectory,"agent");
    const prepared=privateFallbackSettings(isolatedConfig,configHome,request,fallbackConfig!.chain,extra.length===0&&!!nativePiSdk(command,this.options.rpcArgs,childEnvironment));
    unavailableOAuthProviders=prepared.unavailableOAuthProviders??[];
    sharedAuthPath=prepared.authPath;effectivePrimary=prepared.model;
    routeArgs=piRuntimeRouteArgs({...request,model:effectivePrimary});
    childEnvironment.PI_CODING_AGENT_DIR=isolatedConfig;
   }catch(error){
    rmSync(policyDirectory,{recursive:true,force:true});
    const output=error instanceof Error&&(error.message==="Pi OAuth shared auth cannot preserve custom HTTP proxy or idle timeout"||error.message==="Pi OAuth fallback requires a compatible native SDK and one exact primary model; no credentials were copied")?error.message:"Pi fallback requires an exact primary model and an isolated configuration without automatic retries";
    return Promise.resolve({id:request.id,ok:false,output});
   }
  }
  const baseTools=writer?["read","edit","write"]:["read"];
  // Los complementos pueden retirar herramientas, pero no dar acceso a
  // comandos que la autoridad Pi bloquearía después de anunciarlos al modelo.
  const requestedTools=applyToolOverlay(baseTools,loadToolOverlays(configHome,request.repository));
  const effectiveTools=requestedTools.filter(tool=>baseTools.includes(tool));
  const toolArgs=this.options.noTools||effectiveTools.length===0?["--no-tools"]:["--tools",effectiveTools.join(",")];
  let spawnCommand=command;
  let args=[...(this.options.rpcArgs??["--mode","rpc"]),...extra,...routeArgs,...(scopedFallback?["--no-approve"]:[]),
   "--no-extensions","--extension",policy,...(providerExtension?["--extension",providerExtension]:[]),"--no-skills",...toolArgs,...(request.skillPaths??[]).flatMap(path=>["--skill",path])];
  if(sharedAuthPath){
   try{
    const sdk=nativePiSdk(command,this.options.rpcArgs,childEnvironment);
    if(!sdk||extra.length||!effectivePrimary)throw Error("Pi native SDK required for OAuth");
    const launchFile=join(policyDirectory,"shared-auth-launch.json");
    // Solo rutas y configuración de ejecución; nunca datos de credenciales.
    writeFileSync(launchFile,JSON.stringify({sdk,authPath:sharedAuthPath,agentDir:childEnvironment.PI_CODING_AGENT_DIR,cwd:request.repository,model:effectivePrimary,thinking:request.thinking,tools:this.options.noTools?[]:effectiveTools,extensions:[policy,...(providerExtension?[providerExtension]:[])],skills:(request.skillPaths??[]).map(path=>resolvePath(request.repository,path))}),{mode:0o600,flag:"wx"});
    const sourceEntry=fileURLToPath(new URL("./pi-shared-auth-rpc.ts",import.meta.url));
    const compiledEntry=fileURLToPath(new URL(import.meta.url.endsWith(".ts")?"../../dist/agents/pi-shared-auth-rpc.js":"./pi-shared-auth-rpc.js",import.meta.url));
    const installed=sourceEntry.split(/[\\/]/u).includes("node_modules");
    const entry=installed||!import.meta.url.endsWith(".ts")?compiledEntry:sourceEntry;
    if(!lstatSync(entry).isFile())throw Error("Pi RPC entry unavailable");
    spawnCommand=process.execPath;args=[entry,launchFile];
   }catch{
    rmSync(policyDirectory,{recursive:true,force:true});
    return Promise.resolve({id:request.id,ok:false,output:"Pi OAuth fallback requires a compatible native SDK and one exact primary model; no credentials were copied"});
   }
  }
  const timeoutMs=this.options.timeoutMs??120_000;
  const max=this.options.maxOutputBytes??1_000_000;
  const maxStream=this.options.maxStreamBytes??32_000_000;
  const maxRecord=Math.min(this.options.maxRpcRecordBytes??2_000_000,max);
  const signal=runSignal&&this.options.signal?AbortSignal.any([runSignal,this.options.signal]):runSignal??this.options.signal;

  return new Promise(resolve=>{
   let child:ChildProcessWithoutNullStreams;
   try{
    const deadline=runnerStartDeadline(request);
    if(deadline!==undefined&&performance.now()>=deadline)throw Error("Exact batch consent expired before native Pi spawn");
    child=spawnContained(spawnCommand,args,{
     cwd:request.repository,
     env:{...childEnvironment,ASEN_PI_AUTHORITY:JSON.stringify({repository:request.repository,role:request.role,writeSurfaces:writer?request.writeSurfaces:[],agentId:request.id,sessionId:request.isolationKey??"default",...(this.options.attributionFile?{attributionFile:this.options.attributionFile}:{}),...(receipt?{exactWriteReceipt:receipt}:{}),...(oneShot?{oneShotWritePath:oneShot,oneShotClaimFile:this.options.attributionFile!+".t06-claim"}:{})})},
     stdio:["pipe","pipe","pipe"],
     detached:process.platform!=="win32"
    }) as ChildProcessWithoutNullStreams;
   }catch(error){
    // A synchronous spawn failure must never reject the returned promise and
    // must never leave the temporary policy directory behind.
    rmSync(policyDirectory,{recursive:true,force:true});
    resolve({id:request.id,ok:false,output:`pi process failed to start: ${error instanceof Error?error.message:String(error)}`});
    return;
   }
   if(child.pid!==undefined){try{this.options.onProcessStart?.(child.pid);}catch{/* Evidence observers cannot alter Pi execution. */}}
   let stdout="",stderr="",settled=false,overflow=false,buffer="",policyLoaded=false,toolAttempted=false,agentEnded=false,streamBytes=0,retainedBytes=0,stopResult:AgentResult|undefined;
   const fallbackChain=(fallbackConfig?.chain??[]).filter(step=>!unavailableOAuthProviders.includes(step.model.split("/")[0]!)),fallbackEnabled=scopedFallback,triedModels=new Set<string>(),cooldown=getProcessModelFallbackCooldown();
   // Compatibilidad: la ruta antigua sin fallback conserva su contrato.
   // T08 puede exigir agent_settled incluso sin cambiar de modelo: agent_end
   // solo cierra una tentativa de Pi y puede preceder a una recuperación.
   let strictNativeSettlement=this.options.requireFinalSettlement===true&&!fallbackEnabled;
   let settlementRequired=fallbackEnabled||strictNativeSettlement;
   let nativeRetryAwaitingStart=false;
   let assistantStreamActive=false,lastAssistantFailure:TerminalErrorCategory|undefined,finalFailure:TerminalErrorCategory|undefined,fallbackInProgress=false,finalAgentSettled=!settlementRequired,rpcSequence=0,currentModel=effectivePrimary;
   // Solo se usan marcadores del hijo Pi, nunca texto del modelo como prueba
   // de cierre. La respuesta RPC debe pertenecer a la petición actual.
   let strictPromptAck=false,strictMessageEnd=false,strictAgentEnd=false,
    strictAgentWillRetry=false;
   // A correlated continuation RPC response and its completion events can
   // arrive together in one stdout chunk, before the sendRpc await resumes.
   // Hold only a *validated* new-turn completion until the transition commits.
   let continuationPromptId:string|undefined,continuationAcked=false;
   let continuationMessageEnded=false,continuationAgentEnded=false,deferredContinuationSettled=false;
   // Keep the completion gate active even after the continuation's RPC
   // response resolves; a delayed duplicate agent_settled must not finish it.
   let continuationTurnPending=false;
   const pendingRpc=new Map<string,{resolve:(response:Record<string,unknown>)=>void}>();
   const preflightId=`asen-policy:${request.id}`,selectionId=`asen-selection:${request.id}`;
   let selectionRequested=false,selectionResponded=false;
   const observedModels:string[]=[];
   const identityEvidence:PiChildIdentityObservation[]=[];
   let selectedIdentity:PiModelIdentity|undefined,identityIncomplete=false;
   const closed=new Promise<void>(resolveClosed=>{child.once("close",()=>resolveClosed());child.once("error",()=>{if(child.pid===undefined)resolveClosed();});});
   let timer:ReturnType<typeof setTimeout>|undefined;

   const consentAbort=new AbortController();
   const consentSignal=signal?AbortSignal.any([signal,consentAbort.signal]):consentAbort.signal;
   const finish=(result:AgentResult)=>{
    if(settled)return;
    if(unavailableOAuthProviders.length){
     const notice="Alternativas OAuth no disponibles; se conservan las rutas compatibles sujetas a autorización.";
     const suffix=result.ok?"\n"+JSON.stringify({type:"asen_fallback_unavailable",message:notice})+"\n":"; "+notice;
     // Conservar todos los registros originales si el aviso no cabe. El
     // anfitrión recibe el aviso por separado, incluso en ese límite.
     if(Buffer.byteLength(result.output)+Buffer.byteLength(suffix)<=Math.min(max,1_000_000))result={...result,output:result.output+suffix};
     try{this.options.onFallbackUnavailable?.(Object.freeze({taskId:request.id,sessionId:request.isolationKey??"default",projectId:request.repository}));}catch{/* Un aviso nunca invalida un resultado. */}
    }
    consentAbort.abort();
    settled=true;
    clearTimeout(timer);
    signal?.removeEventListener("abort",onAbort);
    for(const pending of pendingRpc.values())pending.resolve({success:false,error:"task finished"});pendingRpc.clear();
    rmSync(policyDirectory,{recursive:true,force:true});
    bindPiChildIdentityEvidence(result,identityEvidence);
    // Un get_state o set_model por sí solo no acredita al autor de una respuesta.
    if(result.ok&&strictModelPreflight&&!identityIncomplete&&observedModels.length&&identityEvidence.length)
     bindNativeRunnerModels(result,observedModels);
    resolve(result);
   };
   const stop=(result:AgentResult)=>{
    if(stopResult)return;
    stopResult=result;
    consentAbort.abort();
    void (async()=>{
     if(sharedAuthPath){
      // La entrada RPC nativa cierra la sesión y Pi 1.6 drena escrituras
      // de credenciales al recibir EOF. No emitir más prompts ni comandos.
      // Mantener un límite de parada incluso si el proveedor no responde.
      if(await drainSharedAuthChild(()=>child.stdin.end(),closed)){finish(result);return;}
      await terminateTree(child,closed);finish({id:request.id,ok:false,output:"Pi OAuth: cierre forzado; persistencia de credenciales no confirmada. Comprueba la sesión original antes de reintentar."});return;
     }
     await terminateTree(child,closed);finish(result);
    })();
   };
   const alive=()=>!settled&&!stopResult&&!signal?.aborted;
   // Cada transición rearma el temporizador con el presupuesto de la fase nueva.
   let phase:PiRunnerPhase="spawn";
   let rpcFailure:string|undefined;
   const onPhaseTimeout=()=>{
    stop({id:request.id,ok:false,output:`pi process timed out after ${timeoutMs}ms (phase: ${phase})`});
   };
   const armPhase=(next:PiRunnerPhase)=>{
    phase=next;
    if(timer)clearTimeout(timer);
    timer=setTimeout(onPhaseTimeout,timeoutMs);
   };
   const disarmPhase=()=>{if(timer)clearTimeout(timer);timer=undefined;};
   // One serialized writer keeps RPC order and honors stdin backpressure.
   let writeChain:Promise<void>=Promise.resolve();
   const writeLine=(line:string,startsTurn=false,beforeWrite?:()=>Promise<boolean>,stillOwned?:()=>boolean):Promise<void>=>{
    // Comprobar de nuevo al despachar: la cancelación puede llegar cuando
    // el comando ya está en cola, incluso tras confirmar get_state.
    const next=writeChain.then(async()=>{
     if(!alive())return;
     if(beforeWrite&&(!await beforeWrite()||!alive()))return;
     const deadline=runnerStartDeadline(request);
     if(startsTurn&&deadline!==undefined&&performance.now()>=deadline){
      stop({id:request.id,ok:false,output:"Exact batch consent expired before Pi prompt"});return;
     }
     // Sin await entre esta comprobación y stream.write: el anfitrión
     // puede haber cambiado durante la validación asíncrona precedente.
     if(stillOwned){let owned=false;try{owned=stillOwned()===true;}catch{/* Rechazo seguro. */}if(!owned){stop({id:request.id,ok:false,output:"Pi fallback consent scope is no longer live"});return;}}
     if(!alive())return;
     return writeStdinLine(child.stdin,line);
    }).catch(()=>{/* stdin errors stop the run through the stdin error handler */});
    writeChain=next;
    return next;
   };
   armPhase("spawn");
   child.once("spawn",()=>{armPhase("preflight");});
   const sendRpc=(payload:Record<string,unknown>,onIssued?:(id:string)=>void,beforeWrite?:()=>Promise<boolean>,stillOwned?:()=>boolean):Promise<Record<string,unknown>>=>{
    if(!alive())return Promise.resolve({success:false,error:"task is not running"});
    const id=`asen-fallback:${request.id}:${++rpcSequence}`;
    onIssued?.(id);
    // Every RPC owns an explicit budget: an unanswered RPC can no longer
    // immobilize the chain until the global deadline.
    const budget=Math.max(1,timeoutMs);
    return new Promise(resolveRpc=>{
     let rpcTimer:ReturnType<typeof setTimeout>|undefined;
     const settle=(response:Record<string,unknown>)=>{
      if(rpcTimer)clearTimeout(rpcTimer);
      pendingRpc.delete(id);
      resolveRpc(response);
     };
     pendingRpc.set(id,{resolve:settle});
     rpcTimer=setTimeout(()=>{
      if(!pendingRpc.has(id))return;
      rpcFailure=`rpc timeout after ${budget}ms (${String(payload.type)})`;
      settle({success:false,error:rpcFailure});
     },budget);
     void writeLine(JSON.stringify({id,...payload})+"\n",payload.type==="prompt",beforeWrite,stillOwned);
    });
   };
   const publishFallback=(change:Omit<AgentFallbackObservation,"taskId"|"sessionId"|"projectId">)=>{
    // La confirmación del cambio de ruta no es aún una respuesta del modelo.
    selectedIdentity=undefined;
    if(!fallbackOwner)return;const observation=Object.freeze({...fallbackOwner,...change});
    try{this.options.onModelFallback?.(observation);}catch{/* Observers cannot affect child execution. */}
    for(const subscription of fallbackSubscriptions){if(!this.#fallbackSubscriptions.has(subscription))continue;try{subscription.listener(observation);}catch{/* Observers cannot affect child execution. */}}
   };
   const closeSettled=(category?:TerminalErrorCategory)=>{if(!alive())return;finalFailure=category;armPhase("turn");try{child.stdin.end();}catch{stop({id:request.id,ok:false,output:"pi stdin error during settlement"});}};
   const settleCurrentTurn=()=>{
    // A completion already accepted for this turn cannot be replayed.
    if(!alive()||finalAgentSettled)return;
    if(lastAssistantFailure&&shouldFallback(lastAssistantFailure)){
     finalAgentSettled=false;
     continueFallback(lastAssistantFailure);
    }else{
     finalAgentSettled=true;triedModels.clear();closeSettled(lastAssistantFailure);
    }
   };
   const continueFallback=(category:TerminalErrorCategory)=>{
    if(fallbackInProgress||!alive())return;fallbackInProgress=true;agentEnded=false;
    // The model switch RPCs own their own budget; the turn budget starts
    // again when the next attempt is actually issued.
    disarmPhase();
    if(currentModel){triedModels.add(currentModel);cooldown.mark(currentModel,category);}else triedModels.add("<provider-default>");
    const next=()=>{
     for(;;){const pick=pickFallbackModel(currentModel,fallbackChain,{cooldown,tried:triedModels});if(!pick?.fallback||!pick.model)return undefined;triedModels.add(pick.model);const slash=pick.model.indexOf("/");if(slash>0&&slash<pick.model.length-1)return{pick,provider:pick.model.slice(0,slash),modelId:pick.model.slice(slash+1)};}
    };
    void(async()=>{
     for(;;){
      const candidate=next();if(!candidate){fallbackInProgress=false;finalAgentSettled=true;closeSettled(category);return;}
      // La cadena persistida selecciona opciones, pero no concede gasto.
       armPhase("turn");
       const authorized=await this.options.authorizeModelFallback?.(Object.freeze({
        taskId:request.id,sessionId:request.isolationKey??"default",projectId:request.repository,
        role:request.role,to:candidate.pick.model!
       }),consentSignal);
       if(!alive())return;
       if(authorized!==true&&typeof authorized!=="function"){fallbackInProgress=false;stop({id:request.id,ok:false,output:"Pi fallback requires explicit consent"});return;}
       const stillOwned=typeof authorized==="function"?authorized.stillOwned:undefined;
       const consentCurrent=async()=>{
        if(!alive())return false;
        armPhase("turn");
        let valid=false;try{valid=authorized===true||typeof authorized==="function"&&await authorized()===true;}catch{/* Una autorización no comprobable no habilita gasto. */}
        disarmPhase();
        if(!alive())return false;
        if(!valid){fallbackInProgress=false;stop({id:request.id,ok:false,output:"Pi fallback consent scope is no longer live"});return false;}
        return true;
       };
       if(!await consentCurrent()||!alive())return;
       // Cada RPC mantiene su propio presupuesto, sin competir con el diálogo.
       disarmPhase();
       // NVIDIA admite IDs completos y de otros fabricantes en el mismo catálogo.
       // Resolver la identidad de la alternativa, nunca inferirla del modelo anterior.
       let modelId=candidate.modelId;
       if(candidate.provider==="nvidia"){
        const catalog=await sendRpc({type:"get_available_models"});
        if(!await consentCurrent()||!alive())return;
        const models=(catalog.data as {models?:unknown}|undefined)?.models;
        if(catalog.command!=="get_available_models"||catalog.success!==true||!Array.isArray(models)){
         fallbackInProgress=false;stop({id:request.id,ok:false,output:"Pi fallback catalog could not be confirmed"});return;
        }
        const expected=splitPiModelIdentity(candidate.pick.model);
        const matches=models.filter((raw:unknown)=>{
         if(!raw||typeof raw!=="object")return false;
         const model=raw as {provider?:unknown;id?:unknown};
         const actual=typeof model.provider==="string"&&typeof model.id==="string"?splitPiModelIdentity(model.provider+"/"+model.id):undefined;
         return !!actual&&!!expected&&reviewModelIdentityKey(actual)===reviewModelIdentityKey(expected);
        }) as {id:string;api?:unknown}[];
        if(matches.length!==1||matches[0]?.api==="pi-virtual"){
         fallbackInProgress=false;stop({id:request.id,ok:false,output:"Pi fallback catalog model is missing or ambiguous"});return;
        }
        modelId=matches[0]!.id;
       }
       const switched=await sendRpc({type:"set_model",provider:candidate.provider,modelId},undefined,undefined,stillOwned);if(!await consentCurrent()||!alive())return;
      if(switched.command!=="set_model"){fallbackInProgress=false;stop({id:request.id,ok:false,output:rpcFailure??"Pi fallback model change response could not be correlated"});return;}
      if(switched.success!==true)continue;
      const from=currentModel,to=candidate.pick.model!,thinking=candidate.pick.thinking??request.thinking;currentModel=to;let appliedThinking:typeof thinking;
      if(thinking){const effort=await sendRpc({type:"set_thinking_level",level:thinking},undefined,undefined,stillOwned);if(!await consentCurrent()||!alive())return;if(effort.success===true)appliedThinking=thinking;}
      // Confirmar el modelo seleccionado realmente por Pi antes de otra inferencia.
      const state=await sendRpc({type:"get_state"});if(!await consentCurrent()||!alive())return;
      const stateModel=(state.data as {model?:{provider?:unknown;id?:unknown;api?:unknown}}|undefined)?.model;
      const expected=splitPiModelIdentity(to);
      const selected=typeof stateModel?.provider==="string"&&typeof stateModel.id==="string"?splitPiModelIdentity(stateModel.provider+"/"+stateModel.id):undefined;
      if(state.success!==true||state.command!=="get_state"||stateModel?.api==="pi-virtual"||!expected||!selected||reviewModelIdentityKey(expected)!==reviewModelIdentityKey(selected)){
       fallbackInProgress=false;stop({id:request.id,ok:false,output:"Pi fallback model selection was not confirmed before continuation"});return;
      }
      const observation=Object.freeze({...(from===undefined?{}:{from}),to,category,...(appliedThinking===undefined?{}:{thinking:appliedThinking})});publishFallback(observation);
      selectedIdentity=selected;
      // Clear the *previous* turn's failure before issuing the continuation.
      // The next turn may complete before this await resumes: do not erase
      // its observed outcome and do not discard its agent_settled event.
      lastAssistantFailure=undefined;finalFailure=undefined;finalAgentSettled=false;
      continuationPromptId=undefined;continuationAcked=false;
      continuationMessageEnded=false;continuationAgentEnded=false;deferredContinuationSettled=false;
      continuationTurnPending=true;
      armPhase("turn");
      // Revalidar al salir de la cola de escritura, justo antes del prompt.
      const resumed=await sendRpc({type:"prompt",message:"Continue the same task using the existing conversation context."},id=>{continuationPromptId=id;},async()=>{if(!await consentCurrent()||!alive())return false;armPhase("turn");return true;},stillOwned);
      if(!alive())return;
      if(resumed.success!==true||!continuationAcked){
       continuationPromptId=undefined;continuationTurnPending=false;fallbackInProgress=false;closeSettled(category);return;
      }
      // Both paths (separate chunks and one coalesced stdout chunk) enter
      // the same settled-turn logic, exactly once, after the RPC is admitted.
      const settleDeferred=deferredContinuationSettled;
      continuationPromptId=undefined;fallbackInProgress=false;
      if(settleDeferred){continuationTurnPending=false;settleCurrentTurn();}
      return;
     }
    })().catch(()=>{fallbackInProgress=false;closeSettled(category);});
   };
   const onAbort=()=>{triedModels.clear();stop({id:request.id,ok:false,output:"pi process cancelled"});};
   const stdoutDecoder=new StringDecoder("utf8");
   let trailingRecordBytes=0;
   child.stdout.on("data",(data:Buffer)=>{
    // Tras solicitar parada, no procesar ni publicar sucesos que queden
    // en este mismo bloque de salida o lleguen mientras termina el hijo.
    if(stopResult||settled||signal?.aborted)return;
    streamBytes+=data.length;
    if(streamBytes>maxStream){overflow=true;stop({id:request.id,ok:false,output:`pi stream exceeded ${maxStream} bytes`});return;}
    // stdout puede cortar un carácter multibyte en cualquier bloque del pipe.
    // La cota residual también cuenta los bytes que aún retiene el decodificador.
    const lastNewline=data.lastIndexOf(0x0a);
    trailingRecordBytes=lastNewline===-1?trailingRecordBytes+data.length:data.length-lastNewline-1;
    buffer+=stdoutDecoder.write(data);
    let end;while((end=buffer.indexOf("\n"))>=0){
     if(stopResult||settled||signal?.aborted)return;
     const line=buffer.slice(0,end).trim();buffer=buffer.slice(end+1);
     let record:unknown;try{record=JSON.parse(line);}catch{record=line;}
     const response=(record&&typeof record==="object"?record:{}) as {type?:string;id?:string;command?:string;success?:boolean;toolName?:unknown;toolCallId?:unknown;isError?:unknown;data?:{commands?:Array<{name:string;source:string;sourceInfo?:{path:string}}>;} };
     const type=response.type;
     // La salida final de Pi puede reemplazarse por un error. Conservar antes
     // SOLO hechos enumerados y contadores; jamás el mensaje ni su contenido.
     if(policyLoaded&&this.options.noTools&&this.options.onNativeReviewEvent){
      if(type==="agent_settled"){
       try{this.options.onNativeReviewEvent(Object.freeze({type:"agent_settled"}));}
       catch{/* Observadores no pueden alterar la ejecución. */}
      }else if(type==="message_end"){
       const message=(record as {message?:unknown}).message;
       if(message&&typeof message==="object"&&!Array.isArray(message)){
        const assistant=message as {role?:unknown;stopReason?:unknown;content?:unknown};
        if(assistant.role==="assistant"){
         const reason=assistant.stopReason;
         const stopReason=reason==="stop"||reason==="error"||reason==="length"||reason==="toolUse"?
          reason:"unknown";
         let textBlocks=0;
         if(Array.isArray(assistant.content))for(const block of assistant.content){
          if(block&&typeof block==="object"&&!Array.isArray(block)&&
           (block as {type?:unknown}).type==="text"&&++textBlocks>=64)break;
         }
         try{this.options.onNativeReviewEvent(
          Object.freeze({type:"assistant_end",stopReason,textBlocks}));}
         catch{/* Los observadores tampoco conceden permisos. */}
        }
       }
      }
     }
     if(type==="response"&&typeof response.id==="string"){
      const pending=pendingRpc.get(response.id);if(pending){
       if(response.id===continuationPromptId)continuationAcked=response.success===true;
       pendingRpc.delete(response.id);pending.resolve(record as Record<string,unknown>);continue;
      }
     }
     // Detener el hijo si anuncia un reintento pese al aislamiento.
     if(policyLoaded&&fallbackEnabled&&(type==="auto_retry_start"||type==="agent_end"&&(record as {willRetry?:unknown}).willRetry===true)){
      stop({id:request.id,ok:false,output:"Pi fallback native retry is not authorized"});return;
     }
     // G03: un reintento nativo explícito mantiene el mismo turno abierto.
     // No se reenvía el prompt ni se inventa una sesión recuperada.
     if(policyLoaded&&!fallbackEnabled){
      // El Writer nunca puede continuar una tentativa cuyo efecto es incierto.
      // No depender solo de willRetry: Pi también anuncia auto_retry_start.
      if(type==="auto_retry_start"&&writer){
       stop({id:request.id,ok:false,output:"pi Writer announced a native retry; outcome requires inspection"});return;
      }
      // El aviso explícito también acredita un turno todavía abierto aunque
      // agent_end no incluya willRetry. No aceptar un settled del intento anterior.
      if(type==="auto_retry_start"){
       strictNativeSettlement=true;settlementRequired=true;finalAgentSettled=false;
       nativeRetryAwaitingStart=true;
      }
      if(type==="response"&&response.id===request.id&&response.success===true)strictPromptAck=true;
      if(type==="agent_start"){
       agentEnded=false;nativeRetryAwaitingStart=false;
       strictMessageEnd=false;strictAgentEnd=false;strictAgentWillRetry=false;
      }
      if(type==="message_end"&&(record as {message?:{role?:unknown}}).message?.role==="assistant")
       strictMessageEnd=true;
      if(type==="agent_end"){
       strictAgentEnd=true;
       strictAgentWillRetry=(record as {willRetry?:unknown}).willRetry===true;
       if(strictAgentWillRetry){
        if(writer){
         stop({id:request.id,ok:false,output:"pi Writer announced a native retry; outcome requires inspection"});return;
        }
        strictNativeSettlement=true;settlementRequired=true;finalAgentSettled=false;
        nativeRetryAwaitingStart=true;
       }
      }
     }
     if(type==="message_end"&&(record as {message?:{role?:unknown}}).message?.role==="assistant"&&
        (!fallbackInProgress||(continuationPromptId!==undefined&&continuationAcked))){
      const assistant=(record as {message?:Parameters<typeof classifyAssistantError>[0]}).message;
      lastAssistantFailure=classifyAssistantError(assistant);
      // Metadatos de la respuesta RPC, no del texto generado. Se conservan
      // solo nombres validados, nunca prompts, contenido ni errores del proveedor.
      if(policyLoaded&&!agentEnded&&identityEvidence.length<64){
       const expected=splitPiModelIdentity(currentModel),selected=selectedIdentity??expected;
       if(expected&&selected){
        try{
         const evidence=inspectReviewIdentity(expected,selected,assistant);
         identityEvidence.push(Object.freeze({...evidence}));
         if(evidence.status==="declared-match"){
          const identity=selected.provider+"/"+selected.id;
          if(!observedModels.includes(identity))observedModels.push(identity);
         }else if(!lastAssistantFailure)identityIncomplete=true;
        }catch{
         identityEvidence.push(Object.freeze({requested:expected.provider+"/"+expected.id,status:"incompatible"}));
         identityIncomplete=true;
         if(strictModelPreflight){stop({id:request.id,ok:false,output:"Pi assistant model identity mismatch"});return;}
        }
       }else{
        identityIncomplete=true;
        identityEvidence.push(Object.freeze({requested:"unknown",status:"unknown"}));
       }
      }else if(policyLoaded&&!agentEnded)identityIncomplete=true;
      if(lastAssistantFailure==="invalid_request"&&this.options.onInvalidRequest){
       const facts=summarizePiInvalidRequest(assistant);
       if(facts)try{this.options.onInvalidRequest(facts);}catch{/* Observadores sin autoridad. */}
      }
      if(continuationTurnPending&&continuationAcked)continuationMessageEnded=true;
     }
     // Pi 1.2 RPC wire strips cumulative message from message_update; bind
     // text deltas to a preceding native message_start(role=assistant), never
     // to a model-controlled property or an untracked stream fragment.
     if(type==="message_start"&&policyLoaded)
      assistantStreamActive=(record as {message?:{role?:unknown}}).message?.role==="assistant";
     if(type==="message_end"||type==="agent_end")assistantStreamActive=false;
     // A native Pi assistant text delta proves the provider returned actual
     // partial output. Read-only diagnostics receive counts, never model text.
     if(type==="message_update"&&policyLoaded&&!agentEnded&&!settled&&!stopResult&&
        !signal?.aborted&&child.pid!==undefined&&this.options.onAssistantTextDelta){
      const update=record as {message?:{role?:unknown};assistantMessageEvent?:{type?:unknown;delta?:unknown}};
      const delta=update.assistantMessageEvent;
      if(assistantStreamActive&&
         (update.message===undefined||update.message?.role==="assistant")&&
         delta?.type==="text_delta"&&
         typeof delta.delta==="string"&&delta.delta.length>0){
       const observation=Object.freeze({pid:child.pid,requestId:request.id,
        observedCharacters:Math.min(delta.delta.length,4096)});
       try{this.options.onAssistantTextDelta(observation);}catch{/* Observers cannot affect processing. */}
      }
     }
     if((type==="tool_execution_start"||type==="tool_execution_end")&&child.pid!==undefined){
      const event=Object.freeze({type,pid:child.pid,
       ...(typeof response.toolName==="string"?{toolName:response.toolName}:{}),
       ...(typeof response.toolCallId==="string"?{toolCallId:response.toolCallId}:{}),
       ...(typeof response.isError==="boolean"?{isError:response.isError}:{}),
      });
      try{this.options.onToolExecution?.(event);}catch{/* Evidence observers cannot alter Pi execution. */}
     }
     if(type==="response"&&(needsModelPreflight||selectionOwner&&selectionSubscriptions.length)&&(response.id===selectionId||response.command==="get_state")){
      if(selectionRequested&&!selectionResponded&&response.id===selectionId&&policyLoaded&&!settled&&!stopResult&&!agentEnded&&!signal?.aborted){
       selectionResponded=true;
       const observation=selectionOwner&&response.success===true&&response.command==="get_state"?childSelection(selectionOwner,response.data):undefined;
       if(scopedFallback){
        const raw=(response.data as {model?:{provider?:unknown;id?:unknown;api?:unknown}}|undefined)?.model;
        const expected=effectivePrimary?splitPiModelIdentity(effectivePrimary):undefined;
        const actual=typeof raw?.provider==="string"&&typeof raw.id==="string"?splitPiModelIdentity(raw.provider+"/"+raw.id):undefined;
        if(response.success!==true||response.command!=="get_state"||raw?.api==="pi-virtual"||!expected||!actual||reviewModelIdentityKey(expected)!==reviewModelIdentityKey(actual)){
         stop({id:request.id,ok:false,output:"Pi primary model selection was not confirmed before prompt"});return;
        }
        selectedIdentity=actual;
       }
       if(strictModelPreflight){
        const expected=request.model!,slash=expected.indexOf("/"),selected=observation?.model;
        if(slash<=0||slash===expected.length-1||!selected||
           selected.provider!==expected.slice(0,slash)||
           selected.id!==expected.slice(slash+1)&&selected.id!==expected){
         stop({id:request.id,ok:false,output:"Pi child model selection was not confirmed before prompt"});
         return;
        }
       }
       if(observation?.model)selectedIdentity=observation.model;
       if(observation)for(const subscription of selectionSubscriptions){
        if(!this.#selectionSubscriptions.has(subscription))continue;
        try{void Promise.resolve(subscription.listener(observation)).catch(()=>{});}catch{/* Descriptive observers cannot alter execution. */}
       }
       if(needsModelPreflight){
        // Un observador de selección puede cancelar de forma síncrona.
        // Esa cancelación no debe permitir una llamada al proveedor.
        if(!alive())return;
        armPhase("turn");
        void writeLine(JSON.stringify({id:request.id,type:"prompt",message})+"\n",true);
       }
      }
      continue; // Raw state is never part of the retained execution output.
     }
     // En revisiones estrictas, un evento parcial posterior a agent_end
     // nunca se guarda como evidencia ni se expone al controlador.
     const keep=typeof record==="string"||(agentEnded&&!strictNativeSettlement)||
      type==="agent_end"||strictNativeSettlement&&(type==="agent_settled"||type==="agent_start")||
      type==="message_end"&&((record as {message?:{role?:string}}).message?.role==="assistant")||type==="response"&&(response.id===preflightId||response.id===request.id)||typeof type==="string"&&type.startsWith("tool_execution_");
     if(keep){
      const retained=line+"\n";retainedBytes+=Buffer.byteLength(retained);
      if(retainedBytes>max){overflow=true;stop({id:request.id,ok:false,output:`pi retained output exceeded ${max} bytes`});return;}
      stdout+=retained;
     }
     if(type==="agent_end"&&(!fallbackInProgress||(continuationPromptId!==undefined&&continuationAcked))){
      agentEnded=true;
      if(continuationTurnPending&&continuationAcked)continuationAgentEnded=true;
     }
     if(response.type==="tool_execution_start"&&this.options.noTools){toolAttempted=true;stop({id:request.id,ok:false,output:"pi model attempted a tool while tools were disabled"});return;}
     if(response.type==="agent_end"&&policyLoaded&&!fallbackEnabled&&
        !strictNativeSettlement){child.stdin.end();continue;}
     if(type==="agent_settled"&&policyLoaded&&strictNativeSettlement){
      if((record as {aborted?:unknown}).aborted===true){
       stop({id:request.id,ok:false,output:"pi agent_settled reported an aborted run"});
       return;
      }
      if(!strictPromptAck||!strictMessageEnd||!strictAgentEnd||strictAgentWillRetry||nativeRetryAwaitingStart){
       stop({id:request.id,ok:false,
        output:"pi agent_settled without a completed final assistant turn"});
       return;
      }
      finalAgentSettled=true;
      closeSettled(lastAssistantFailure);
      continue;
     }
     if(response.type==="agent_settled"&&policyLoaded&&settlementRequired){
      if(fallbackInProgress){
       // Before the correlated continuation response this may be a stale
       // first-turn notification. After it, require both real end events.
       // Never accept a duplicate/forged settled marker on its own.
       if(continuationPromptId!==undefined&&continuationAcked&&continuationMessageEnded&&continuationAgentEnded)
        deferredContinuationSettled=true;
      }else if(continuationTurnPending){
       // After the RPC promise resumed, only the *new* turn's completion
       // pair can settle it. Replayed/stale agent_settled alone is inert.
       if(continuationAcked&&continuationMessageEnded&&continuationAgentEnded){
        continuationTurnPending=false;settleCurrentTurn();
       }
      }else settleCurrentTurn();
      continue;
     }
     if(response.type!=="response"||response.id!==preflightId)continue;
     // Una respuesta repetida de inventario no puede autorizar un segundo prompt.
     if(policyLoaded){stop({id:request.id,ok:false,output:"pi duplicate authority preflight response"});return;}
     const matches=response.data?.commands?.filter(item=>item.name==="asen-authority-status"&&item.source==="extension"&&item.sourceInfo?.path===policy)??[];
     if(response.success!==true||matches.length!==1){stop({id:request.id,ok:false,output:"pi ASEN policy extension was not loaded"});return;}
     const canonical=(path:string)=>{try{return realpathSync(path);}catch{return resolvePath(path);}};
     const expected=(request.skillPaths??[]).map(path=>canonical(resolvePath(request.repository,path)));
     const observed=response.data?.commands?.filter(item=>item.source==="skill").map(item=>typeof item.sourceInfo?.path==="string"?canonical(item.sourceInfo.path):"")??[];
     if(observed.length!==expected.length||observed.some((path,index)=>path!==expected[index])){stop({id:request.id,ok:false,output:"pi native Skill paths do not match ASEN selection"});return;}
     policyLoaded=true;
     if((needsModelPreflight||selectionOwner&&selectionSubscriptions.length)&&!selectionRequested){selectionRequested=true;void writeLine(JSON.stringify({id:selectionId,type:"get_state"})+"\n");}
     if(!needsModelPreflight){
      armPhase("turn");
      void writeLine(JSON.stringify({id:request.id,type:"prompt",message})+"\n",true);
     }
    }
    if(trailingRecordBytes>maxRecord||Buffer.byteLength(buffer)>maxRecord){overflow=true;stop({id:request.id,ok:false,output:`pi RPC record exceeded ${maxRecord} bytes`});}
   });
   child.stderr.on("data",data=>{streamBytes+=Buffer.byteLength(data);if(streamBytes>maxStream){overflow=true;stop({id:request.id,ok:false,output:`pi stream exceeded ${maxStream} bytes`});return;}stderr=(stderr+String(data)).slice(-16_384);});
   // Un error posterior a spawn debe terminar también los descendientes,
   // no resolver el resultado dejando un proceso hijo sin limpiar.
   child.on("error",error=>{if(!stopResult)stop({id:request.id,ok:false,output:`pi process error: ${String(error)}`});});
   child.on("close",code=>{
    try{this.options.onProcessClose?.({code,signal:child.signalCode,stderr});}catch{/* Evidence observers cannot alter Pi execution. */}
    if(stopResult)return;
    if(!policyLoaded)return finish({id:request.id,ok:false,output:"pi ASEN policy extension was not confirmed"});
    if(code===0&&!overflow){
     try{
      const records=stdout.trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line));
      const responses=records.filter(record=>record?.type==="response"&&record?.id===request.id);
      if(toolAttempted)return finish({id:request.id,ok:false,output:"pi model attempted a tool while tools were disabled"});
      if(!responses.length)return finish({id:request.id,ok:false,output:"pi correlated response missing"});
      if(responses.length!==1)return finish({id:request.id,ok:false,output:"pi requires exactly one correlated response"});
      const envelope=responses[0];
      if(envelope.success!==true)return finish({id:request.id,ok:false,output:"pi correlated response failed"});
      if(settlementRequired&&!finalAgentSettled)return finish({id:request.id,ok:false,output:`pi child exited before final agent_settled${rpcFailure?` (${rpcFailure})`:""}`});
      // El ACK sólo confirma recepción. En un Explorer de plan, no
      // convertir una salida limpia sin fin de turno en evidencia duradera.
      // Se conserva el cierre legacy sin agent_settled para Pi 1.2.
      if(!settlementRequired&&request.role==="explorer"&&request.expectedPhase==="explore"&&
         (!strictMessageEnd||!strictAgentEnd))
       return finish({id:request.id,ok:false,output:"pi planned Explorer exited without a completed assistant turn"});
      // Sin fallback ni cierre estricto, el código de salida 0 de Pi no
      // convierte un mensaje terminal del proveedor con error en éxito.
      if(!settlementRequired&&lastAssistantFailure)
       return finish({id:request.id,ok:false,output:`pi assistant failed: ${lastAssistantFailure}`});
      if(finalFailure)return finish({id:request.id,ok:false,output:`pi assistant failed: ${finalFailure}${rpcFailure?` (${rpcFailure})`:""}`});
     }catch{
      return finish({id:request.id,ok:false,output:"pi response envelope invalid"});
     }
    }
    finish({
     id:request.id,
     ok:code===0&&!overflow,
     output:overflow?`pi output exceeded ${max} bytes`:code===0?stdout:nativeExitDiagnostic(code,phase,child.signalCode,stderr.length>0)
    });
   });

   armPhase("preflight");

   if(signal?.aborted)onAbort();
   else signal?.addEventListener("abort",onAbort,{once:true});

   child.stdin.on("error",error=>stop({id:request.id,ok:false,output:`pi stdin error: ${String(error)}`}));
   void writeLine(JSON.stringify({id:preflightId,type:"get_commands"})+"\n");
  });
 }
}
