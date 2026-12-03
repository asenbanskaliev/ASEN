import assert from "node:assert/strict";
// Offline acceptance of one frozen SSE dialect. No transport, model lookup, or custody.
export function makeSyntheticSseVerifier({model, expectedPaths, expectedAnswer}){
 assert.ok(typeof model==="string"&&Array.isArray(expectedPaths)&&[0,2].includes(expectedPaths.length));
 assert.equal(new Set(expectedPaths).size,expectedPaths.length);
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
     assert.ok(/^call_[0-9a-f]{24}$/.test(c.id)&&c.type==="function"&&c.function.name==="read"&&!calls.some(t=>t.id===c.id),"T16_SSE_TOOL_FIRST");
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

export function syntheticSse({model,id,paths,answer,ids}){
 const frames=[],head={id,object:"chat.completion.chunk",created:1,model};
 function chunk(delta,finish_reason=null){frames.push({...head,choices:[{index:0,delta,finish_reason}],usage:null});}
 chunk({role:"assistant"});
 if(paths.length){
  paths.forEach((path,index)=>{const a=JSON.stringify({path});chunk({tool_calls:[{index,id:ids[index],type:"function",function:{name:"read",arguments:a.slice(0,8)}}]});chunk({tool_calls:[{index,function:{arguments:a.slice(8)}}]});});
 }else{const chars=[...answer];chunk({content:chars.slice(0,4).join("")});chunk({content:chars.slice(4).join("")});}
 chunk({},paths.length?"tool_calls":"stop");
 frames.push({...head,choices:[],usage:{prompt_tokens:128,completion_tokens:2,total_tokens:130}});
 return frames;
}
export function encodeFixture(frames){return frames.map(x=>"data: "+JSON.stringify(x)+"\n\n").join("")+"data: [DONE]\n\n";}
export function* fixtureFragments(bytes){for(let i=0;i<bytes.length;){const n=i<512?3:17;yield bytes.subarray(i,i+n);i+=n;}}
export function verifyFixture(fragments,spec){const v=makeSyntheticSseVerifier(spec);for(const data of fragments)v.push(data);return v.finish();}
export function testSyntheticSse(){
 const paths=["data/reglas.txt","data/solicitud.txt"],ids=["call_"+"a".repeat(24),"call_"+"b".repeat(24)],model="mock",id="t16-local-1",answer="áé sí, respuesta ✅";
 const invoke=(p,mutate=(f)=>f,mutateWire=(s)=>s,expected=answer)=>{
  const frames=syntheticSse({model,id,paths:p,answer,ids});
  const wire=Buffer.from(mutateWire(encodeFixture(mutate(frames))));
  return verifyFixture(fixtureFragments(wire),{model,expectedPaths:p,expectedAnswer:expected});
 };
 assert.deepEqual(invoke(paths).calls,paths.map((path,i)=>({id:ids[i],path})));
 assert.equal(invoke([]).syntheticUsage.total_tokens,130);
 const cases=[
 f=>{f[2].model="other";return f},f=>{f[2].id="t16-local-2";return f},
 f=>{f[3].choices[0].delta.tool_calls[0].id=ids[0];return f},
 f=>{f[2].choices[0].delta.tool_calls[0].id=ids[1];return f},
 f=>{f[1].choices[0].delta.tool_calls[0].index=1;return f},
 f=>{f[3].choices[0].delta.tool_calls[0].index=2;return f},
 f=>{f[2].choices[0].delta.tool_calls[0].function.arguments="forbidden";return f},
 f=>{f[1].choices[0].delta.tool_calls[0].function.name="write";return f},
 f=>f.slice(0,-1),f=>[...f,f.at(-1)],f=>f.filter((_,i)=>i!==5),
 f=>[...f.slice(0,6),f[5],...f.slice(6)],
 f=>{f[6].usage.total_tokens=131;return f}
 ];
 for(const mutate of cases)assert.throws(()=>invoke(paths,mutate));
 assert.throws(()=>invoke(paths,undefined,s=>s.slice(0,-1)));
 assert.throws(()=>invoke([],undefined,undefined,"other answer"));
 return 17;
}
