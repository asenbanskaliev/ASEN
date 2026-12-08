import test from "node:test";
import assert from "node:assert/strict";
import {PRIMARY,OFFLINE_ALTERNATIVE,PROVIDER,startR4Loopback} from "../scripts/r4-loopback-provider.mjs";

const writePath="r4-model-fallback.txt",content="ASEN-R4-FIXTURE";
async function request(server, model, {resultId, key, withTool=true}={}) {
  const local=server.models.providers[PROVIDER];
  return fetch(local.baseUrl+"/chat/completions",{method:"POST",
    headers:{"content-type":"application/json",authorization:"Bearer "+(key??local.apiKey)},
    body:JSON.stringify({model,stream:true,tools:withTool?[{function:{name:"write"}}]:[],
      messages:[{role:"user",content:"fixture"},...(resultId?[{role:"tool",tool_call_id:resultId}]:[])]})});
}
test("R4 loopback emite 429 y una sola escritura exacta tras la selección alternativa",async t=>{
  let switched=false;
  const server=await startR4Loopback({offline:true,writePath,content,primarySelected:()=>true,alternativeSelected:()=>switched});
  t.after(()=>server.close());
  assert.deepEqual(server.models.providers[PROVIDER].models.map(m=>PROVIDER+"/"+m.id),[PRIMARY,OFFLINE_ALTERNATIVE]);
  const failure=await request(server,"primary");
  assert.equal(failure.status,429);assert.match(await failure.text(),/429 rate limit/u);
  switched=true;
  const fallback=await request(server,"alternative");
  assert.equal(fallback.status,200);
  const event=(await fallback.text()).split("\n").find(line=>line.startsWith("data: {"));
  const [tool]=JSON.parse(event.slice(6)).choices[0].delta.tool_calls;
  assert.equal(tool.function.name,"write");
  assert.deepEqual(JSON.parse(tool.function.arguments),{path:writePath,content});
  const final=await request(server,"alternative",{resultId:tool.id});
  assert.equal(final.status,200);assert.match(await final.text(),/data: \[DONE\]/u);
  assert.deepEqual(server.receipt(),{primary429:1,alternativeRequests:2,writeOffered:1,finalResponses:1,rejected:0});
  assert.equal((await request(server,"alternative")).status,403);
  assert.equal(server.receipt().writeOffered,1);
});
test("R4 rechaza peticiones no autorizadas sin ofrecer una escritura",async t=>{
  for(const sample of [
    {model:"primary",before:true,open:false},
    {model:"primary",before:true,open:true,key:"incorrecta"},
    {model:"alternative",before:false,open:false},
    {model:"alternative",before:false,open:true,withTool:false},
    {model:"alternative",before:false,open:true,offline:false},
    {model:"primary",before:false,open:true}
  ]){
    const server=await startR4Loopback({offline:sample.offline??true,writePath,content,
      primarySelected:()=>!sample.before||sample.open,alternativeSelected:()=>sample.open});
    try{
      if(!sample.before)assert.equal((await request(server,"primary")).status,429);
      const rejected=await request(server,sample.model,{key:sample.key,withTool:sample.withTool});
      assert.equal(rejected.status,403);assert.equal(server.receipt().writeOffered,0);
    }finally{await server.close();}
  }
});
