import test from "node:test";
import assert from "node:assert/strict";
import {matchesP04Admission} from "../scripts/p04-dual-admission.mjs";
const input=()=>({path:"a.txt",receipt:{owner:100,pid:101,agentId:"a",sessionId:"s"},ownerPid:100,fixtureHead:"head",parent:{sessionId:"parent",projectId:"/source"},
 batch:{id:"batch",state:"prepared",sourceHead:"head",tasks:[{taskId:"source-a",writeSurfaces:["a.txt"],worktreeRoot:"/a"},{taskId:"source-b",writeSurfaces:["b.txt"],worktreeRoot:"/b"}]},
 owners:[{batchId:"batch",sourceHead:"head",sourceSessionId:"parent",sourceProjectId:"/source",sourceTodoId:"source-a",childSessionId:"s",childProjectId:"/a",nativeSessionFile:"/s"},{sourceTodoId:"source-b"}],
 entries:[{record:{id:"a",state:"running",role:"worker",sessionId:"s",projectId:"/a"},request:{ownerProcessId:100}},{record:{id:"b"}}],
 links:[{agentId:"a",taskId:"todo-a",sessionId:"s",projectId:"/a"},{agentId:"b"}],
 admission:{real:false,dialogs:3,admitted:[{agentId:"a",childTodoId:"todo-a",sourceTodoId:"source-a"},{agentId:"b"}]},
 childTodo:{taskId:"todo-a",events:[{state:"running"}],plan:{writeSurfaces:["a.txt"]}},real:false});
test("P04 reconoce exclusivamente la identidad del lote persistido",()=>{
 assert.equal(matchesP04Admission(input()),true);
 for(const mutate of [
  x=>{x.receipt.agentId="ajeno";x.receipt.sessionId="ajena";},
  x=>{x.receipt.sessionId="ajena";},
  x=>{x.entries[0].request.ownerProcessId=999;},
  x=>{x.owners[0].childProjectId="/ajeno";},
  x=>{x.links[0].taskId="ajeno";},
  x=>{x.childTodo.events[0].state="planned";},
  x=>{x.admission.admitted.pop();},
  x=>{x.admission.real=true;}
 ]){const x=input();mutate(x);assert.equal(matchesP04Admission(x),false);}
});
