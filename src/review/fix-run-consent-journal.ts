import {lstat,open,realpath} from "node:fs/promises";
import {isAbsolute,join,normalize} from "node:path";
import type {FixConsentClaim,FixConsentJournal} from "./fix-run-consent.js";

const NONCE=/^[a-f0-9]{64}$/u;
const PURPOSES=new Set(["save-odd-fix-plan","authorize-fix-writer"]);
const cod=(e:unknown)=>typeof e==="object"&&e!==null&&"code" in e?e.code:undefined;
const millis=(n:number)=>Number.isSafeInteger(n)&&n>=0;

/**
 * Diario del host, no del agente. Exige un directorio canónico exclusivo del
 * servicio, ya creado, fuera de las superficies Writer y de sus ascendientes
 * editables. No obtiene rutas de archivos firmados ni del entorno del agente.
 * Linux/macOS, almacenamiento local que garantice creación exclusiva y fsync.
 * Un marcador, incluso incompleto, consume el nonce. No se elimina ni se
 * reutiliza automáticamente; disco lleno/error de E/S bloquean nuevos usos.
 * El diario no emite consentimiento y no debe exponerse como herramienta.
 */
export async function openFixConsentJournal(options:Readonly<{storageDir:string;clock?:()=>number}>):Promise<FixConsentJournal>{
 const uid=process.getuid?.();
 if((process.platform!=="linux"&&process.platform!=="darwin")||uid===undefined)
  throw new Error("Diario Fix no admitido en este sistema");
 const path=options.storageDir,clock=options.clock??Date.now;
 if(!isAbsolute(path)||normalize(path)!==path||await realpath(path)!==path)
  throw new Error("El directorio Fix debe ser una ruta absoluta canónica");
 const initial=await lstat(path,{bigint:true});
 const privateDir=(meta:typeof initial)=>meta.isDirectory()&&!meta.isSymbolicLink()&&
  meta.uid===BigInt(uid)&&(meta.mode&0o077n)===0n;
 if(!privateDir(initial))throw new Error("El directorio Fix debe ser privado y pertenecer al host");
 const pinned=(meta:typeof initial)=>privateDir(meta)&&meta.dev===initial.dev&&meta.ino===initial.ino;
 const assertDirectory=async()=>{
  if(await realpath(path)!==path||!pinned(await lstat(path,{bigint:true})))
   throw new Error("Cambió la identidad del directorio Fix");
 };
 const current=(claim:FixConsentClaim)=>{
  const now=clock();
  return millis(now)&&now>=claim.notBefore&&now<claim.expiresAt;
 };
 return Object.freeze({async claimFreshNonce(claim:FixConsentClaim){
  const record=Object.freeze({nonce:claim.nonce,purpose:claim.purpose,notBefore:claim.notBefore,expiresAt:claim.expiresAt});
  if(typeof record.nonce!=="string"||record.nonce.length!==64||!NONCE.test(record.nonce)||!PURPOSES.has(record.purpose)||
    !millis(record.notBefore)||!millis(record.expiresAt)||record.expiresAt<=record.notBefore||record.expiresAt-record.notBefore>600_000)
   throw new Error("Solicitud de diario Fix inválida");
  if(!current(record))return false;
  await assertDirectory();
  const directory=await open(path,"r");
  try{
   if(!pinned(await directory.stat({bigint:true})))throw new Error("Cambió la identidad del directorio Fix");
   if(!current(record))return false;
   let marker;
   try{marker=await open(join(path,record.nonce+".claimed"),"wx",0o600);}
   catch(error){if(cod(error)==="EEXIST")return false;throw error;}
   // Reservar primero. No deshacer esta creación, aunque falle el fsync o expire.
   try{await marker.sync();}finally{await marker.close();}
   await directory.sync();
   await assertDirectory();
   return current(record);
  }finally{await directory.close();}
 }});
}
