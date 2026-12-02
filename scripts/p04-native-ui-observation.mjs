import {realpathSync,statSync} from "node:fs";

/** Comparar objetos físicos sin plegar mayúsculas de volúmenes sensibles. */
export function sameP04PhysicalPath(left,right){
 if(typeof left!=="string"||typeof right!=="string")return false;
 try{
  const a=realpathSync.native(left),b=realpathSync.native(right);
  if(a===b)return true;
  const x=statSync(a,{bigint:true}),y=statSync(b,{bigint:true});
  return x.ino!==0n&&x.dev===y.dev&&x.ino===y.ino;
 }catch{return false;}
}

const dispatchCodeFields=[["dispatchCode_candidate_identity","candidate-identity"],["dispatchCode_candidate_or_basis","candidate-or-basis"],["dispatchCode_candidate_revision","candidate-revision"],["dispatchCode_skill_selection","skill-selection"],["dispatchCode_delegation_route","delegation-route"],["dispatchCode_route_rebuild","route-rebuild"],["dispatchCode_scope_rebuild","scope-rebuild"],["dispatchCode_request_identity","request-identity"],["dispatchCode_scope_mismatch","scope-mismatch"],["dispatchCode_instruction_mismatch","instruction-mismatch"],["dispatchCode_worker_consent","worker-consent"],["dispatchCode_todo_not_ready","todo-not-ready"],["dispatchCode_todo_changed","todo-changed"],["dispatchCode_unexpected_dispatch_result","unexpected-dispatch-result"],["dispatchCode_unknown","unknown"]];
export const p04DispatchWitnessKeys=Object.freeze(dispatchCodeFields.map(([key])=>key));
// Observación exclusiva del banco P04. Nunca responde ni cambia una decisión de Pi.
const titles = new Map([
 ["Preparar dos carpetas Git aisladas?", "worktreeConfirmed"],
 ["Preparar sesiones hijas Pi sin iniciar modelos?", "childSessionsConfirmed"],
 ["Autorizar las dos escrituras ODD exactas de este lote?", "writerBatchConfirmed"]
]);
const causes = [
 ["Source or child ODD changed during batch confirmation", "changedDuringConsent"],
 ["Supervisor intent already claimed or journal unavailable; inspect child Todos and agents, no replay", "claimBlocked"],
 ["Supervisor batch already claimed: inspect durable child Todos and Agents; never retry", "claimBlocked"],
 ["Child Pi identity changed before consent; inspect durable child Todo/Agent records and do not retry", "childIdentityBlocked"],
 ["Child Pi dispatch or identity validation failed ambiguously; inspect its durable Todo/Agent records before any further action", "dispatchAmbiguous"],
 ["Worker dispatch blocked or ambiguous; inspect persisted Todo/Agent records", "dispatchBlocked"],
 ["Child identity, worker or Git candidate changed; inspect before any new launch", "candidateBlocked"],
 ["Child records or Git verification could not be read; inspect durable evidence, do not retry", "recordsBlocked"]
];
export function observePlanNotification(message) {
 if(typeof message!=="string" || message.length>128000)return {};
 let value;try{value=JSON.parse(message);}catch{return {};}
 const result=value?.supervisedLaunch??value;
 if(!Array.isArray(result?.started)||!Array.isArray(result?.blockers)||!["started","declined","blocked","partial-needs-review"].includes(result.status))return {};
 const report={supervisorReported:true,supervisorStarted:result.status==="started",supervisorDeclined:result.status==="declined",supervisorBlocked:result.status==="blocked",supervisorPartial:result.status==="partial-needs-review",twoAdmitted:result.started.length===2};
 for(const [suffix,key] of causes)report[key]=report[key]===true||result.blockers.some(b=>typeof b==="string"&&(b===suffix||b.endsWith(": "+suffix)));
 report.unclassifiedBlocker=result.blockers.some(b=>!causes.some(([suffix])=>typeof b==="string"&&(b===suffix||b.endsWith(": "+suffix))));
 for(const [key,code] of dispatchCodeFields)report[key]=result.dispatchBlockCode===code;
 return report;
}
export function observeP04Ui(ui, record) {
 let failed=false, calls=0, pending=0, affirmative=0, unexpected=false;
 const expected=[...titles.values()];
 const observe=fields=>{try{record(fields);}catch{failed=true;}};
 const confirmationState=()=>({firstConfirmationPending:!unexpected&&calls===1&&pending===1,writerConfirmationPending:!unexpected&&calls===3&&pending===1&&affirmative===2,unexpectedDialog:unexpected,confirmationsComplete:!unexpected&&calls===expected.length&&pending===0&&affirmative===expected.length});
 const originals={confirm:ui.confirm,notify:ui.notify};
 const descriptors=Object.fromEntries(Object.keys(originals).map(k=>[k,Object.getOwnPropertyDescriptor(ui,k)]));
 if(typeof originals.confirm!=="function"||typeof originals.notify!=="function")throw Error("P04 UI unavailable");
 const restore=()=>{for(const key of Object.keys(originals)){if(descriptors[key])Object.defineProperty(ui,key,descriptors[key]);else delete ui[key];}};
 try{
  ui.confirm=async function(...args){
   const key=titles.get(args[0]),index=calls++;
   const inOrder=key!==undefined&&key===expected[index]&&pending===0;
   if(!inOrder)unexpected=true;
   pending++;
   observe(confirmationState());
   let answer={};
   try{
    const result=await originals.confirm.apply(this,args);
    if(key)answer={[key]:result===true,[key+"Answered"]:typeof result==="boolean"};
    if(inOrder&&result===true)affirmative++;
    return result;
   }finally{
    pending--;
    observe({...answer,...confirmationState()});
   }
  };
  ui.notify=function(...args){
   const result=originals.notify.apply(this,args);
   const fields=observePlanNotification(args[0]);if(Object.keys(fields).length)observe(fields);
   return result;
  };
 }catch(error){restore();throw error;}
 return Object.assign(restore,{assertRecorded(){if(failed)throw Error("P04 UI observation failed");}});
}
