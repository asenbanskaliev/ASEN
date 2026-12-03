/** Contrasta una propuesta de arranque con el lote y los diarios ya persistidos.
 * El banco y su host son código de confianza del mismo UID; no es una ACL. */
export function matchesP04Admission({path,receipt,ownerPid,fixtureHead,parent,batch,owners,entries,links,admission,childTodo,real}){
 if(!["a.txt","b.txt"].includes(path)||!receipt||receipt.owner!==ownerPid||
    !Number.isSafeInteger(receipt.pid)||receipt.pid<=1||!parent?.sessionId||!parent.projectId||
    batch?.state!=="prepared"||batch.sourceHead!==fixtureHead||batch.tasks?.length!==2||
    owners?.length!==2||entries?.length!==2||links?.length!==2||
    admission?.real!==real||admission.dialogs!==3||admission.admitted?.length!==2)return false;
 const units=batch.tasks.filter(t=>t.writeSurfaces?.length===1&&t.writeSurfaces[0]===path);
 if(units.length!==1)return false;
 const unit=units[0],children=owners.filter(t=>t.sourceTodoId===unit.taskId);
 if(children.length!==1)return false;
 const child=children[0];
 if(child.batchId!==batch.id||child.sourceHead!==fixtureHead||child.sourceSessionId!==parent.sessionId||
    child.sourceProjectId!==parent.projectId||child.childSessionId!==receipt.sessionId||
    child.childProjectId!==unit.worktreeRoot||!child.nativeSessionFile)return false;
 const agents=entries.filter(e=>e.record.id===receipt.agentId);
 if(agents.length!==1)return false;
 const agent=agents[0];
 return agent.record.state==="running"&&agent.record.role==="worker"&&agent.record.sessionId===child.childSessionId&&
  agent.record.projectId===child.childProjectId&&agent.request.ownerProcessId===ownerPid&&agent.result===undefined&&
  childTodo?.events?.at(-1)?.state==="running"&&childTodo.plan?.writeSurfaces?.length===1&&childTodo.plan.writeSurfaces[0]===path&&
  admission.admitted.filter(a=>a.agentId===receipt.agentId&&a.childTodoId===childTodo.taskId&&a.sourceTodoId===unit.taskId).length===1&&
  links.filter(l=>l.agentId===receipt.agentId&&l.taskId===childTodo.taskId&&l.sessionId===child.childSessionId&&l.projectId===child.childProjectId).length===1;
}
