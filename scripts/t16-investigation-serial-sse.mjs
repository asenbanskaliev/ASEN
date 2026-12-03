import assert from "node:assert/strict";
// Scoped serial fixture derivative of t16-synthetic-sse.mjs; no transport/provider.
function makeSerialVerifier({model, expectedPaths, expectedAnswer, expectedToolIds=null}){
 assert.ok(typeof model==="string"&&Array.isArray(expectedPaths)&&[0,1].includes(expectedPaths.length));
 assert.equal(new Set(expectedPaths).size,expectedPaths.length);
 if(expectedToolIds!==null)assert.ok(Array.isArray(expectedToolIds)&&expectedToolIds.length===expectedPaths.length&&
   new Set(expectedToolIds).size===expectedToolIds.length&&expectedToolIds.every(id=>typeof id==="string"&&/^[A-Za-z0-9._:-]{1,160}$/u.test(id)));
 const decoder=new TextDecoder("utf-8",{fatal:true});let buffer="",size=0,id,finished=null,usage=null,done=false,answer="",roleSeen=false;
 const calls=[];
 function event(line){
  assert.ok(!done&&line.startsWith("data: "),"T16_SSE_BAD_EVENT");
  const payload=line.slice(6);
  if(payload==="[DONE]"){assert.ok(finished&&usage,"T16_SSE_EARLY_DONE");done=true;return;}
  assert.ok(!usage,"T16_SSE_POST_USAGE");
  const x=JSON.parse(payload);
  assert.ok(x.object==="chat.completion.chunk"&&x.model===model&&/^t16-local-[1-9][0-9]?$/.test(x.id),"T16_SSE_IDENTITY");
  id??=x.id;assert.equal(id,x.id,"T16_SSE_ID_DRIFT");assert.ok(Array.isArray(x.choices));
  if(!x.choices.length){
   assert.ok(finished&&x.usage&&Object.keys(x.usage).sort().join(",")==="completion_tokens,prompt_tokens,total_tokens","T16_SSE_USAGE_SHAPE");
   const u=x.usage;assert.ok([u.prompt_tokens,u.completion_tokens,u.total_tokens].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000));
   assert.equal(u.prompt_tokens+u.completion_tokens,u.total_tokens);usage={...u};return;
  }
  assert.ok(!finished&&x.choices.length===1&&x.choices[0].index===0&&x.usage==null,"T16_SSE_CHOICE_STATE");
  const {delta,finish_reason}=x.choices[0];
  assert.ok(delta&&Object.keys(delta).every(k=>["role","content","tool_calls"].includes(k)));
  if(delta.role!==undefined){assert.ok(!roleSeen&&delta.role==="assistant");roleSeen=true;}
  assert.ok(roleSeen);
  if(delta.content!=null){assert.ok(typeof delta.content==="string"&&!expectedPaths.length);answer+=delta.content;}
  if(delta.tool_calls!==undefined){
   assert.ok(expectedPaths.length&&Array.isArray(delta.tool_calls)&&delta.tool_calls.length);
   for(const c of delta.tool_calls){
    assert.ok(Object.keys(c).every(k=>["index","id","type","function"].includes(k)));
    const n=c.index;assert.ok(Number.isInteger(n)&&n>=0&&n<expectedPaths.length&&n<=calls.length,"T16_SSE_TOOL_INDEX");
    assert.ok(c.function&&Object.keys(c.function).every(k=>["name","arguments"].includes(k)));
    assert.ok(typeof c.function.arguments==="string");
    if(n===calls.length){
     assert.ok((expectedToolIds===null?/^call_[0-9a-f]{24}$/.test(c.id):c.id===expectedToolIds[n])&&c.type==="function"&&c.function.name==="read"&&!calls.some(t=>t.id===c.id),"T16_SSE_TOOL_FIRST");
     calls.push({id:c.id,path:expectedPaths[n],args:""});
    }else assert.ok(c.id===undefined&&c.type===undefined&&c.function.name===undefined,"T16_SSE_TOOL_SECOND_ID");
    calls[n].args+=c.function.arguments;assert.ok(calls[n].args.length<=512);
   }
  }
  if(finish_reason!==null){assert.ok(finish_reason===(expectedPaths.length?"tool_calls":"stop")&&Object.keys(delta).length===0,"T16_SSE_FINISH");finished=finish_reason;}
 }
 function accept(str){buffer+=str;let i;while((i=buffer.indexOf("\n\n"))>=0){event(buffer.slice(0,i));buffer=buffer.slice(i+2);}}
 return {
  push(bytes){size+=bytes.byteLength;assert.ok(size<=65536,"T16_SSE_CAP");accept(decoder.decode(bytes,{stream:true}));},
  finish(){accept(decoder.decode());
   assert.ok(done&&buffer===""&&usage&&finished,"T16_SSE_TRUNCATED");
   assert.equal(calls.length,expectedPaths.length);assert.equal(answer,expectedPaths.length?"":expectedAnswer);
   return Object.freeze({fixtureResponseId:id,finish:finished,syntheticUsage:Object.freeze(usage),calls:Object.freeze(calls.map(c=>{
    assert.equal(c.args,JSON.stringify({path:c.path}),"T16_SSE_TOOL_ARGS");
    return Object.freeze({id:c.id,path:c.path});
   }))});
  }
 };
}


import {syntheticSse,encodeFixture,fixtureFragments} from "./t16-synthetic-sse.mjs";
export function verifySerialFixture(fragments,spec){
 const guarded=makeSerialVerifier(spec);
 for(const data of fragments)guarded.push(data);
 return guarded.finish();
}
export function serialSseSelfCheck(){
 const model="t16-matched-rpc", id="t16-local-1",paths=["data/reglas.txt"], ids=["call_"+"a".repeat(24)];
 const sample=(p=paths,i=ids,answer="B 07:40")=>Buffer.from(encodeFixture(syntheticSse({model,id,paths:p,answer,ids:i})));
 const check=(bytes,p=paths,expectedAnswer="B 07:40")=>verifySerialFixture(fixtureFragments(bytes),{model,expectedPaths:p,expectedAnswer});
 assert.deepEqual(check(sample()).calls,[{id:ids[0],path:paths[0]}]);
 assert.equal(check(sample([],[]),[]).finish,"stop");
 assert.throws(()=>check(sample([...paths,"data/solicitud.txt"],[...ids,"call_"+"b".repeat(24)]),[...paths,"data/solicitud.txt"]));
 assert.throws(()=>check(sample([...paths,"data/solicitud.txt"],[...ids,"call_"+"b".repeat(24)])));
 assert.throws(()=>check(sample(["data/otro.txt"])));
 assert.throws(()=>check(sample().subarray(0,-1)));
 return 6;
}
