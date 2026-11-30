/** Solo para el banco de pruebas P04: conservar propiedad de limpieza aunque falle el acuse. */
export function registerP04Child(verified,acknowledged,path,receipt,publish){
 if(verified.has(path)||acknowledged.has(path))throw Error("P04 registro duplicado");
 verified.set(path,receipt);
 publish(receipt);
 acknowledged.add(path);
}
/** Una consulta fallida nunca acredita que el grupo desapareció. */
export function possiblyLiveGroup(pid,probe){
 try{return probe(pid)!==false;}catch{return true;}
}
