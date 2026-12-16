/** Composición del verificador del anfitrión, sin despacho ni autoridad. */
import type {KeyObject} from "node:crypto";
import {realpath} from "node:fs/promises";
import {isAbsolute,relative,sep} from "node:path";
import {createLiveFixConsentVerifier,type LiveFixConsentSnapshot} from "./fix-run-consent.js";
import {openFixConsentJournal} from "./fix-run-consent-journal.js";

type HostPolicy=Readonly<{repository:string;storageDir:string;publicKey:KeyObject;clock?:()=>number}>;
function contains(root:string,path:string):boolean{
 const rel=relative(root,path);
 return rel===""||(!isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+sep));
}

/** La política y el lector pertenecen al anfitrión. No leerlos de Git, del
 * documento firmado ni del agente. Esto no sustituye aislamiento de procesos
 * o custodia del directorio y sus antecesores. No conectar a herramientas. */
export async function openFixWriterConsentEvidenceHost(policy:HostPolicy,readLive:()=>Promise<LiveFixConsentSnapshot>){
 const {repository,storageDir,publicKey,clock}=policy;
 if(!isAbsolute(repository)||!isAbsolute(storageDir)||
    await realpath(repository)!==repository||await realpath(storageDir)!==storageDir)
  throw new Error("El anfitrión Fix requiere rutas absolutas canónicas");
 if(contains(repository,storageDir)||contains(storageDir,repository))
  throw new Error("El diario Fix y el repositorio deben estar en árboles disjuntos");
 const journal=await openFixConsentJournal({storageDir,...(clock?{clock}:{})});
 const verify=createLiveFixConsentVerifier({publicKey,journal,...(clock?{clock}:{})},async()=>{
  const snapshot=await readLive();
  if(snapshot.scope.repository!==repository)
   throw new Error("El Todo Fix pertenece a otro repositorio");
  return snapshot;
 });
 return Object.freeze({verifyWriterEvidence:(raw:string)=>verify(raw,"authorize-fix-writer")});
}
