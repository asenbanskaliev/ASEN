import assert from "node:assert/strict";
import test from "node:test";
import {PiProcessRunner} from "../src/agents/pi-process-runner.js";
import {createPiRpcFixture} from "./helpers/pi-rpc-fixture.js";

test("Pi conserva texto UTF-8 dividido entre escrituras del proceso hijo",{timeout:20_000},async t=>{
 const expected="Información: € y 🧪";
 const fixture=await createPiRpcFixture(t,`
import {setTimeout as wait} from "node:timers/promises";
import {createInterface} from "node:readline";
const emit=value=>process.stdout.write(JSON.stringify(value)+"\\n");
for await(const line of createInterface({input:process.stdin})){
 const record=JSON.parse(line);
 if(record.type!=="prompt")continue;
 emit({type:"response",id:record.id,success:true,command:"prompt"});
 const lineBytes=Buffer.from(JSON.stringify({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:${JSON.stringify(expected)}}]}})+"\\r\\n");
 const offsets=["ó","€","🧪"].flatMap(char=>{
  const bytes=Buffer.from(char),start=lineBytes.indexOf(bytes);
  return Array.from({length:bytes.length-1},(_,i)=>start+i+1);
 });
 let start=0;
 for(const end of [...offsets,lineBytes.length]){
  await new Promise(resolve=>process.stdout.write(lineBytes.subarray(start,end),resolve));
  start=end;
  if(end<lineBytes.length)await wait(100);
 }
 emit({type:"agent_end"});
}
`);
 const runner=new PiProcessRunner({command:process.execPath,rpcArgs:[fixture.pi],timeoutMs:8_000});
 const result=await runner.run({id:"utf8-valido",role:"explorer",prompt:"prueba local",repository:fixture.repository});
 assert.equal(result.ok,true,result.output);
 const records=result.output.trim().split("\n").map(line=>JSON.parse(line));
 assert.equal(records.find(record=>record.type==="message_end")?.message.content[0]?.text,expected);
});

test("una última fila Pi sin salto no genera un evento de revisión o un resultado válido",{timeout:20_000},async t=>{
 const fixture=await createPiRpcFixture(t,`
import {createInterface} from "node:readline";
for await(const line of createInterface({input:process.stdin})){
 const record=JSON.parse(line);
 if(record.type!=="prompt")continue;
 const ack=JSON.stringify({type:"response",id:record.id,success:true,command:"prompt"});
 const incomplete=JSON.stringify({type:"message_end",message:{role:"assistant",stopReason:"stop",content:[{type:"text",text:"información sin salto"}]}});
 process.stdout.write(ack+"\\n"+incomplete,()=>process.exit(0));
 break;
}
`);
 const seen:string[]=[];
 const runner=new PiProcessRunner({command:process.execPath,rpcArgs:[fixture.pi],timeoutMs:8_000,
  noTools:true,requireFinalSettlement:true,onNativeReviewEvent:event=>seen.push(event.type)});
 const result=await runner.run({id:"utf8-no-lf",role:"reviewer",prompt:"prueba local",repository:fixture.repository});
 assert.equal(result.ok,false,result.output);
 assert.deepEqual(seen,[]);
 assert.doesNotMatch(result.output,/información sin salto/u);
});
