import {linkSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {dirname,join} from "node:path";

/** Publica el JSON completo sin sustituir un recibo previo.
 * El enlace duro es atómico y falla si el destino existe; el temporal
 * pertenece exclusivamente a esta llamada y está en el mismo volumen.
 * @param {string} destination
 * @param {unknown} data
 */
export function publishReceipt(destination,data){
 const serialized=JSON.stringify(data);
 if(serialized===undefined)throw new Error("Recibo P04 no serializable");
 const temporary=mkdtempSync(join(dirname(destination),".p04-receipt-"));
 try{
  const file=join(temporary,"receipt.json");
  writeFileSync(file,serialized+"\n",{flag:"wx",mode:0o600});
  linkSync(file,destination);
 }finally{
  // No eliminar el destino ni ocultar un posible error de publicación.
  try{rmSync(temporary,{recursive:true,force:true});}catch{}
 }
}
