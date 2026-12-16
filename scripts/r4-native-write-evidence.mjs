/** Atribución de una única escritura de este ensayo. El diario no guarda toolCallId. */
export function correlateNativeR4Write({events,pid,callId,attribution,expected,samePath}){
  const [start,end]=events;
  const rpcMatched=events.length===2&&Number.isSafeInteger(pid)&&pid>0&&typeof callId==="string"&&callId.length>0&&
    start.type==="tool_execution_start"&&end.type==="tool_execution_end"&&end.isError===false&&
    [start,end].every(event=>event.pid===pid&&event.toolName==="write"&&event.toolCallId===callId&&event.afterSwitch===true);
  const change=attribution?.changes?.[0]?.change;
  const attributionMatched=attribution?.revision===1&&attribution.changes.length===1&&
    change?.actor?.kind==="agent"&&change.actor.id===expected.agentId&&change.sessionId===expected.sessionId&&
    change.path===expected.path&&change.operation==="create"&&
    typeof change.projectId==="string"&&samePath(change.projectId,expected.worktree)&&
    typeof change.worktree==="string"&&samePath(change.worktree,expected.worktree);
  return {rpcMatched,attributionMatched};
}
