import {writeFile} from "node:fs/promises";
import path from "node:path";
import {fullyQualifiedLocalPath,parseAsenArgs,parseSelectorPrelude,readAsenLauncherConfig,resolveAsenHome,type AsenLauncherConfig} from "./launcher.js";
import {HomeBackupError,createHomeBackup,describeVerifiedBackup,restoreHomeBackup,verifyHomeBackup} from "./home-backup.js";
import {ManagedLifecycleError,installManaged,rollbackManaged,uninstallManaged,upgradeManaged,type ManagedAcquisitionSource} from "../managed/managed-lifecycle.js";
import {ManagedTrustError,buildManagedManifest,generateManagedSigningKeyPair,signManagedManifest} from "../managed/managed-trust.js";
import {openInBrowser,requestBrowserConsent} from "../ui/browser-assistant.js";
import {maintenancePathText} from "../managed/maintenance-plan.js";
import {readBoundedOrdinaryFile} from "../../io/bounded-file.js";

export interface LifecycleCliIo{
 readonly argv:readonly string[];
 readonly env:Record<string,string|undefined>;
 readonly homeDirectory:()=>string;
 readonly stdout:(text:string)=>void;
 readonly stderr:(text:string)=>void;
 readonly version:string;
 readonly openBrowser?:(url:string)=>void;
}

const VALUE_FLAGS=new Set(["--bundle","--manifest","--signature","--package-root","--trust-anchor","--source-url","--expected-current","--to","--destination","--file","--backup","--target-home","--target-config","--private-key","--public-key","--output","--timeout-ms"]);
const BOOLEAN_FLAGS=new Set(["--dry-run","--text","--yes","--browser","--no-open","--allow-downgrade","--stage-only","--skip-links","--replace"]);
const USAGE=`Lifecycle commands (explicit trust anchor required for acquisition):
  asen managed install   (--manifest F --signature F --package-root D | --bundle D | --source-url https://…) --trust-anchor F (--yes|--browser [--no-open])
  asen managed upgrade   <same source flags> [--allow-downgrade] [--stage-only] (--yes|--browser)
  asen managed rollback  --expected-current X.Y.Z [--to X.Y.Z] --yes
  asen managed uninstall --dry-run    (vista previa sin cambios)
  asen managed uninstall --yes [--text]  (conserva datos, sesiones y configuración)
  asen managed release keygen --private-key F --public-key F
  asen managed release manifest --package-root D --output F
  asen managed release sign --manifest F --private-key F --output F
  asen backup home --destination F [--skip-links]
  asen backup verify --file F
  asen restore home --backup F --target-home D [--target-config F] [--replace] --yes
`;

function parseFlags(args:readonly string[]):Map<string,string|true>|undefined{
 const flags=new Map<string,string|true>();
 for(let index=0;index<args.length;index++){
  const flag=args[index]!;
  if(BOOLEAN_FLAGS.has(flag)){if(flags.has(flag))return undefined;flags.set(flag,true);continue;}
  if(!VALUE_FLAGS.has(flag)||flags.has(flag))return undefined;
  const value=args[++index];
  if(value===undefined||value.startsWith("--"))return undefined;
  flags.set(flag,value);
 }
 return flags;
}
const abs=(value:string|true|undefined):string|undefined=>typeof value==="string"&&fullyQualifiedLocalPath(value)?path.resolve(value):undefined;
const scrub=(error:unknown)=>(error instanceof Error?error.message:String(error)).replace(/[\u0000-\u001f\u007f-\u009f]/gu," ").slice(0,512);
const exactVersion=(value:unknown):value is string=>typeof value==="string"&&/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u.test(value);

/** Returns undefined when argv is not a lifecycle command so the existing dispatcher keeps ownership. */
export async function runLifecycleCommand(io:LifecycleCliIo):Promise<number|undefined>{
 const prelude=parseSelectorPrelude(io.argv);
 if(prelude.kind!=="command")return undefined;
 const rest=io.argv.slice(prelude.index+1),verb=prelude.command,action=rest[0];
 const managedAction=verb==="managed"&&["install","upgrade","rollback","uninstall","release"].includes(action??"");
 const backupAction=verb==="backup"&&(action==="home"||action==="verify");
 const restoreAction=verb==="restore"&&action==="home";
 if(!managedAction&&!backupAction&&!restoreAction)return undefined;
 const out=(value:unknown)=>io.stdout(JSON.stringify(value,null,2)+"\n");
 const usage=()=>{io.stderr("Unsupported ASEN lifecycle command.\n"+USAGE);return 2;};
 const selector=parseAsenArgs(prelude.selectorArgs);
 if(selector.error){io.stderr(selector.error+"\n");return 2;}
 let release:string|undefined;let flagArgs=rest.slice(1);
 if(managedAction&&action==="release"){release=rest[1];flagArgs=rest.slice(2);if(!["keygen","manifest","sign"].includes(release??""))return usage();}
 const flags=parseFlags(flagArgs);
 if(!flags)return usage();
 if(action==="uninstall"&&managedAction){
  const preview=flags.get("--dry-run")===true&&flags.size===1;
  const execute=flags.get("--yes")===true&&[...flags.keys()].every(key=>key==="--yes"||key==="--text");
  if(!preview&&!execute)return usage();
  const prefix=path.join(path.resolve(io.homeDirectory()),".asen");
  try{
   if(preview){
    io.stdout([
     "Vista previa de desinstalación · sin cambios",
     "Retira sólo software de ASEN verificado en: "+maintenancePathText(path.join(prefix,"install")),
     "Conserva la configuración, los datos, las sesiones, Pi y los archivos ajenos.",
     "No ejecuta desinstalación ni comprueba en esta vista qué archivos coinciden.",
     "Cuando quieras continuar: asen managed uninstall --yes --text",
    ].join("\n")+"\n");return 0;
   }
   const result=await uninstallManaged({prefix,confirmed:true});
   const partial=result.status==="partial";
   if(flags.has("--text"))io.stdout([
    partial?"Desinstalación parcial":result.status==="absent"?"No hay instalación administrada que retirar":"Desinstalación completada",
    "Archivos administrados retirados: "+result.removedFiles,
    "Datos, sesiones y configuración sin cambios.",
    ...(partial?["Rutas conservadas observadas: "+result.retained.length,
     ...result.retained.slice(0,8).map(item=>"  "+maintenancePathText(item)),
     ...(result.retained.length>8?["El informe JSON conserva las rutas observadas; no es un inventario completo."]:[])]:[]),
   ].join("\n")+"\n");else out(result);
   if(partial)io.stderr("Desinstalación parcial: se conservaron elementos no verificables. Revisa el informe antes de continuar.\n");
   return partial?1:0;
  }catch(error){
   if(error instanceof ManagedLifecycleError&&error.report&&!flags.has("--text"))out(error.report);
   const kind=error instanceof ManagedLifecycleError?error.code:"ERROR";
   io.stderr("ASEN: no se pudo confirmar la desinstalación ["+kind+"]. Revisa el estado antes de repetir: "+scrub(error)+"\n");return 1;
  }
 }
 const home=path.resolve(io.homeDirectory()),prefix=path.join(home,".asen");
 try{
  if(release==="keygen"){
   const privateFile=abs(flags.get("--private-key")),publicFile=abs(flags.get("--public-key"));
   if(!privateFile||!publicFile||flags.size!==2)return usage();
   const pair=generateManagedSigningKeyPair();
   await writeFile(privateFile,pair.privateKeyPem,{flag:"wx",mode:0o600});
   await writeFile(publicFile,pair.publicKeyPem,{flag:"wx",mode:0o644});
   out({schema:"asen.managed-release-key/v1",keyId:pair.keyId,privateKey:privateFile,publicKey:publicFile});return 0;
  }
  if(release==="manifest"){
   const root=abs(flags.get("--package-root")),output=abs(flags.get("--output"));
   if(!root||!output||flags.size!==2)return usage();
   const built=await buildManagedManifest(root);
   await writeFile(output,built.manifestText,{flag:"wx",mode:0o644});
   out({schema:"asen.managed-release-manifest/v1",version:built.manifest.version,files:built.manifest.files.length,output});return 0;
  }
  if(release==="sign"){
   const manifest=abs(flags.get("--manifest")),key=abs(flags.get("--private-key")),output=abs(flags.get("--output"));
   if(!manifest||!key||!output||flags.size!==3)return usage();
   const signature=signManagedManifest(await readBoundedOrdinaryFile(manifest,1024*1024),(await readBoundedOrdinaryFile(key,16*1024)).toString("utf8"));
   await writeFile(output,signature,{flag:"wx",mode:0o644});
   out({schema:"asen.managed-release-signature/v1",output});return 0;
  }
  if(backupAction&&action==="verify"){
   const file=abs(flags.get("--file"));if(!file||flags.size!==1)return usage();
   out(describeVerifiedBackup(await verifyHomeBackup(file)));return 0;
  }
  const config=await readAsenLauncherConfig(home).catch(()=>undefined);
  const dataHome=resolveAsenHome({args:selector,env:io.env,homedir:home,...(config?{config}:{})});
  if(backupAction){
   const destination=abs(flags.get("--destination"));
   if(!destination||[...flags.keys()].some(key=>key!=="--destination"&&key!=="--skip-links"))return usage();
   out(await createHomeBackup({homeDir:path.resolve(dataHome.dir),configFile:path.join(prefix,"config.json"),destination,skipLinks:flags.has("--skip-links"),asenVersion:io.version}));return 0;
  }
  if(restoreAction){
   const backup=abs(flags.get("--backup")),targetHome=abs(flags.get("--target-home")),targetConfig=flags.has("--target-config")?abs(flags.get("--target-config")):undefined;
   if(!backup||!targetHome||(flags.has("--target-config")&&!targetConfig)||![...flags.keys()].every(key=>["--backup","--target-home","--target-config","--replace","--yes"].includes(key)))return usage();
   out(await restoreHomeBackup({backup,targetHome,...(targetConfig?{targetConfig}:{}),replace:flags.has("--replace"),confirmed:flags.get("--yes")===true}));return 0;
  }
  if(action==="rollback"){
   const current=flags.get("--expected-current"),to=flags.get("--to");
   if(!exactVersion(current)||(to!==undefined&&!exactVersion(to))||flags.get("--yes")!==true||[...flags.keys()].some(key=>!["--expected-current","--to","--yes"].includes(key)))return usage();
   const result=await rollbackManaged({prefix,expectedCurrentVersion:current,...(to?{toVersion:to as string}:{}),confirmed:true});
   out(result);return result.status==="rolled-back"?0:1;
  }
  // install | upgrade
  const allowed=new Set(["--bundle","--manifest","--signature","--package-root","--trust-anchor","--source-url","--yes","--browser","--no-open","--timeout-ms",...(action==="upgrade"?["--allow-downgrade","--stage-only"]:[])]);
  if([...flags.keys()].some(key=>!allowed.has(key)))return usage();
  const trustedKeyPath=abs(flags.get("--trust-anchor"));if(!trustedKeyPath)return usage();
  const url=flags.get("--source-url"),bundle=abs(flags.get("--bundle"));let source:ManagedAcquisitionSource;
  if(flags.has("--bundle")){
   if(!bundle||["--source-url","--manifest","--signature","--package-root"].some(flag=>flags.has(flag)))return usage();
   source={kind:"local",manifestPath:path.join(bundle,"asen-manifest.json"),
    signaturePath:path.join(bundle,"asen-manifest.sig.json"),packageRoot:path.join(bundle,"package")};
  }else if(typeof url==="string"){
   if(flags.has("--manifest")||flags.has("--signature")||flags.has("--package-root"))return usage();
   source={kind:"https",baseUrl:url};
  }else{
   const manifestPath=abs(flags.get("--manifest")),signaturePath=abs(flags.get("--signature")),packageRoot=abs(flags.get("--package-root"));
   if(!manifestPath||!signaturePath||!packageRoot)return usage();
   source={kind:"local",manifestPath,signaturePath,packageRoot};
  }
  const yes=flags.get("--yes")===true,browser=flags.get("--browser")===true;
  if(yes===browser)return usage();
  if(browser){
   const timeout=flags.get("--timeout-ms");
   const stageOnly=action==="upgrade"&&flags.has("--stage-only");
   const outcome=await requestBrowserConsent({
    title:action==="install"?"Instalar ASEN":stageOnly?"Preparar la actualización de ASEN":"Actualizar ASEN",
    confirmLabel:action==="install"?"Confirmar instalación":stageOnly?"Confirmar preparación":"Confirmar actualización",
    facts:[
     {label:"Programa (copia administrada)",value:path.join(prefix,"install")},
     {label:"Tus datos (se conservan)",value:dataHome.dir},
     {label:source.kind==="local"?"Carpeta de la entrega":"Origen de la entrega",value:source.kind==="local"?source.packageRoot:"Entrega HTTPS indicada en la terminal"},
     {label:"Clave pública para verificar la firma",value:trustedKeyPath},
    ],
    lines:[
     "La firma de la entrega se verifica después de confirmar. Usa una clave pública que hayas comprobado por separado.",
     stageOnly?"Se prepara la versión sin ejecutarla ni activarla.":"La terminal mostrará el resultado. Confirmar no significa que la operación haya terminado.",
     "Cancelar no instala ni modifica el programa o tus datos.",
    ],
    ...(typeof timeout==="string"&&/^\d{1,7}$/u.test(timeout)?{timeoutMs:Number(timeout)}:{}),
    onUrl:url2=>{io.stderr(`Abre ${url2} para revisar y decidir.\n`);if(flags.get("--no-open")!==true)(io.openBrowser??openInBrowser)(url2);}});
   if(outcome!=="confirmed"){io.stderr(outcome==="cancelled"?"Operación cancelada; no se aplicaron cambios.\n":"Se agotó el tiempo para decidir; no se aplicaron cambios.\n");return 1;}
  }
  const launcherConfig:AsenLauncherConfig=dataHome.mode==="path"?{mode:"path",dir:path.resolve(dataHome.dir)}:{mode:dataHome.mode};
  const protectedPaths=[path.resolve(dataHome.dir),path.join(prefix,"agent"),path.join(home,".pi","agent")];
  const result=action==="install"
   ?await installManaged({prefix,source,trustedKeyPath,protectedPaths,dataHome:path.resolve(dataHome.dir),launcherConfig,confirmed:true})
   :await upgradeManaged({prefix,source,trustedKeyPath,protectedPaths,allowDowngrade:flags.has("--allow-downgrade"),stageOnly:flags.has("--stage-only"),confirmed:true});
  const operationExit=result.status==="installed"||result.status==="unchanged"||result.status==="upgraded"||result.status==="staged"?0:1;
  try{out(result);}catch(error){
   // La operación ya terminó. Un fallo de salida no equivale a rechazo,
   // ni autoriza repetir, deshacer o compensar el cambio persistido.
   try{io.stderr(`ASEN managed ${action}: resultado ${result.status}; no se pudo emitir el informe [${scrub(error)}]. Inspeccionar antes de repetir.\n`);}catch{/* El canal de diagnóstico también puede estar cerrado. */}
   return 1;
  }
  return operationExit;
 }catch(error){
  if(error instanceof ManagedLifecycleError&&error.report)out(error.report);
  const kind=error instanceof ManagedLifecycleError||error instanceof ManagedTrustError||error instanceof HomeBackupError?(error as {code:string}).code:"ERROR";
  io.stderr(`ASEN ${verb} ${action??""} refused [${kind}]: ${scrub(error)}\n`);return 1;
 }
}
