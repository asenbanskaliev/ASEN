import assert from "node:assert/strict";
export const LANE="asen-t17-delegated-pi-fixture/v1";
export const SH="30836b90f931c679b5c6fc22bc42efd2f2da8691";
export const TREE="4a8fb7f7175a12b46e9e0920f0f0b4839ac4d4ec";
export const CAP=6, PROMPT_CAP=512, COMPLETION_CAP=192;
export const MODELS=Object.freeze({
 writer:"nvidia/nemotron-3.5-lightning-30b-a3b",
 "judge-a":"nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
 "judge-b":"stepfun-ai/step-5-preview",
});
const ORDER=["worker-a","worker-a","worker-b","worker-b","judge-a","judge-b"];
const WORK=Object.freeze({"worker-a":{path:"a.txt",input:"AMBER",expected:"rebma"},"worker-b":{path:"b.txt",input:"BIRCH",expected:"hcrib"}});
const demand=(v,c)=>{if(!v)throw Error(c);};
const sameKeys=(o,keys)=>o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).sort().join(",")===[...keys].sort().join(",");
export function openT17PiBridge({binding,takeVerifiedTurn}={}){
 // This object is not proof of authorization. Only an independently reviewed
 // ledger/acquisition controller may inject takeVerifiedTurn into the live host.
 demand(typeof takeVerifiedTurn==="function"&&binding?.lane===LANE&&binding?.sha===SH&&binding?.tree===TREE&&
  binding?.attempt===1&&binding?.maxRequests===CAP&&typeof binding?.run==="string"&&/^[1-9][0-9]{0,20}$/u.test(binding.run)&&
  typeof binding?.lease==="string"&&/^[a-f0-9]{64}$/u.test(binding.lease),"T17_DEFAULT_DENY");
 const auth=Object.freeze({...binding});let turn=0, inflight=false, dead=false;
 const usedIds=new Set(), files=new Map(), receipt=[], calls=Array.from({length:6},()=>null);
 const accept=async ({role,request,witness}={})=>{
  if(dead||inflight||turn>=CAP){dead=true;throw Error("T17_DISABLED_OR_REPLAY");}
  inflight=true;
  try{
   demand(role===ORDER[turn],"T17_ROLE_ORDER");
   const writer=WORK[role],phase=writer?(turn%2?"settle":"write"):"judge", model=MODELS[writer?"writer":role];
   const localModel=writer?"writer":role;
   demand(request?.model===localModel&&Array.isArray(request.messages)&&request.messages.length<=12
    &&Buffer.byteLength(JSON.stringify(request))<=48_000,"T17_LOCAL_FRAME");
   const tools=request.tools??[];
   demand(Array.isArray(tools)&&tools.length===(writer?1:0)&&(!writer||tools[0]?.type==="function"&&tools[0]?.function?.name==="write"),
    "T17_LOCAL_TOOLS");
   const toolResults=request.messages.filter(x=>x?.role==="tool");
   const assistantCalls=request.messages.flatMap(x=>x?.role==="assistant"&&Array.isArray(x.tool_calls)?x.tool_calls:[]);
   demand(toolResults.length===(phase==="settle"?1:0)&&assistantCalls.length===(phase==="settle"?1:0),"T17_LOCAL_PHASE");
   let fixed;
   if(phase==="write"){
    fixed={prompt:"For the disposable test, write exactly the lowercase reversal of "+writer.input+" to the assigned file "+writer.path+" using one write tool call.",
     tool:{name:"write",path:writer.path,contentPattern:"^[a-z]{5}$"}};
   } else if(phase==="settle"){
    const observed=assistantCalls[0];
    const expectedCall=calls[turn-1];
    let args;try{args=JSON.parse(observed?.function?.arguments);}catch{throw Error("T17_HISTORY_JSON");}
    demand(witness?.path===writer.path&&witness?.exactBytes===writer.expected&&witness?.oneShotClaim===true&&
     observed?.id===expectedCall&&toolResults[0]?.tool_call_id===expectedCall&&observed?.function?.name==="write"&&
     sameKeys(args,["path","content"])&&args.path===writer.path&&args.content===writer.expected,"T17_NATIVE_WRITE_NOT_WITNESSED");
    files.set(writer.path,writer.expected);
    fixed={prompt:"The single disposable fixture write to "+writer.path+" has been verified. Respond only DONE.",tool:null};
   } else {
    demand(files.get("a.txt")==="rebma"&&files.get("b.txt")==="hcrib"&&witness?.fixedJointChecksPassed===true,"T17_FROZEN_JOINT_CHECK_REQUIRED");
    fixed={prompt:"Independently verify these fixture results: reverse AMBER lowercase = rebma; reverse BIRCH lowercase = hcrib. Respond only PASS or FAIL.",tool:null};
   }
   // Explicit allowlisted newly constructed input. Never transmit arbitrary
   // Pi messages, tool schema, path, transcript, stdout, auth or test evidence.
   const ticket=Object.freeze({lane:LANE,sha:SH,tree:TREE,run:auth.run,attempt:1,lease:auth.lease,ordinal:turn+1,role,phase,model,
    caps:Object.freeze({maxRequests:CAP,promptTokens:PROMPT_CAP,completionTokens:COMPLETION_CAP}),
    ...fixed,tool:fixed.tool===null?null:Object.freeze({...fixed.tool})});
   const r=await takeVerifiedTurn(ticket);
   demand(!dead&&r?.ordinal===ticket.ordinal&&r?.model===model&&r?.phase===phase&&
    typeof r.receiptIdHash==="string"&&/^[a-f0-9]{64}$/u.test(r.receiptIdHash)&&!usedIds.has(r.receiptIdHash)&&
    Number.isInteger(r?.promptTokens)&&r.promptTokens>0&&r.promptTokens<=PROMPT_CAP&&
    Number.isInteger(r?.completionTokens)&&r.completionTokens>0&&r.completionTokens<=COMPLETION_CAP,"T17_BROKER_RECEIPT");
   usedIds.add(r.receiptIdHash);
   let delta,finish;
   if(phase==="write"){
    demand(sameKeys(r.output,["tool","path","content"])&&r.output.tool==="write"&&r.output.path===writer.path&&
     r.output.content===writer.expected,"T17_WRITE_RESULT_DENIED");
    calls[turn]="fixture-call-"+(turn+1);
    delta={role:"assistant",tool_calls:[{index:0,id:calls[turn],type:"function",
     function:{name:"write",arguments:JSON.stringify({path:writer.path,content:writer.expected})}}]};finish="tool_calls";
   }else{
    demand(sameKeys(r.output,["text"])&&r.output.text===(phase==="settle"?"DONE":"PASS"),"T17_SETTLEMENT_OR_JUDGE_DENIED");
    delta={role:"assistant",content:r.output.text};finish="stop";
   }
   receipt.push({ordinal:ticket.ordinal,role,phase,model,receiptIdHash:r.receiptIdHash,promptTokens:r.promptTokens,completionTokens:r.completionTokens});
   turn++;
   return {localModel,delta,finish};
  }catch{dead=true;throw Error("T17_TURN_BLOCKED");}
  finally{inflight=false;}
 };
 return Object.freeze({accept,finalize:({nativeEvidence}={})=>{
  demand(!dead&&!inflight&&turn===CAP&&receipt.length===6&&
   Array.isArray(nativeEvidence)&&nativeEvidence.length===4,"T17_INCOMPLETE");
  const roles=["worker-a","worker-b","judge-a","judge-b"];
  const pids=new Set();
  for(const [i,e] of nativeEvidence.entries()){
   demand(e?.role===roles[i]&&Number.isSafeInteger(e.pid)&&e.pid>0&&!pids.has(e.pid)&&
    e.exactSession===true&&e.settled===true&&e.toolCycles===(i<2?1:0),"T17_NATIVE_TOPOLOGY_NOT_VERIFIED");
   pids.add(e.pid);
  }
  dead=true;
  return {schema:LANE,subject:{sha:SH,tree:TREE},run:auth.run,bridgeVerifiedTurns:receipt,
   actualNativeConsent:false,independentHumanAcceptance:false,originalT17Admitted:false,accepted:false};
 }});
}

