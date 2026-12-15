import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {inspectR4ReservationProtection} from "./r4-github-web-authorization.mjs";

const name="asen-r4-reserva-inmutable";
const base={schema:"asen.r4.protection-preflight/v1",canSend:false,realProviderRequests:0,globalFull:false};
const blocked=reason=>Object.freeze({...base,status:"blocked",reason});

// Sólo diagnóstico: no concede autorización, no reserva y no abre secretos.
export function selectR4ProtectionRule(pages){
 if(!Array.isArray(pages)||pages.length===0||pages.length>10||
    pages.some(p=>!Array.isArray(p)||p.length>100))return blocked("rules-list-invalid");
 const matching=pages.flat().filter(r=>r?.name===name);
 if(matching.length===0)return blocked("ruleset-missing");
 if(matching.length!==1)return blocked("ruleset-ambiguous");
 const rule=matching[0];
 if(!Number.isSafeInteger(rule.id)||rule.id<=0||rule.target!=="tag"||
    rule.enforcement!=="active"||rule.source_type!=="Repository"||rule.source!=="asenbanskaliev/ASEN")
   return blocked("ruleset-list-mismatch");
 return Object.freeze({...base,status:"rule-selected",ruleId:rule.id});
}

export function inspectR4ProtectionPreflight(pages,detail){
 const selected=selectR4ProtectionRule(pages);
 if(selected.status!=="rule-selected")return selected;
 const observed=inspectR4ReservationProtection(detail);
 if(!observed||observed.id!==selected.ruleId)return blocked("ruleset-detail-invalid");
 return Object.freeze({...base,status:"protection-observed",ruleId:observed.id});
}

function readBounded(path){
 const bytes=readFileSync(path);
 if(bytes.length>1_048_576)throw Error("bounded-read");
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 let report=blocked("github-evidence-unavailable");
 try{
  const [mode,list,detail,...extra]=process.argv.slice(2);
  if(extra.length===0&&mode==="select"&&list&&!detail)report=selectR4ProtectionRule(readBounded(list));
  else if(extra.length===0&&mode==="inspect"&&list&&detail)report=inspectR4ProtectionPreflight(readBounded(list),readBounded(detail));
 }catch{/* No incluir rutas, credenciales ni cuerpos de respuesta. */}
 console.log(JSON.stringify(report));
}
