import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";

const readSkill=(name:string)=>readFile(new URL(`../skills/asen-${name}/SKILL.md`,import.meta.url),"utf8");

test("ODD conditions task-document mirroring on authorized substantial work",async()=>{
 const odd=await readSkill("odd");
 assert.match(odd,/^5\. For authorized substantial work with configured MemoryContext, mirror full task-document bytes/m);
 assert.match(odd,/Read-only routes invoke no tracking persistence/);
});

test("context discovery requests JSON without letting its content establish provenance",async()=>{
 const context=await readSkill("context-init");
 assert.match(context,/Return exactly one machine-readable JSON object/);
 assert.match(context,/host-owned artifact envelope, which establishes no capability evidence on its own/);
});

test("Explorer uses the same strict budget boundaries in gates and execution",async()=>{
 const explore=await readSkill("explore");
 assert.equal(explore.match(/a fourth focused read query or more than 40 KiB of observed UTF-8 output/g)?.length,2);
 assert.match(explore,/never relaunch equivalent queued\/running work/);
});

test("status recommends the next phase without issuing dispatch authority",async()=>{
 const status=await readSkill("status");
 assert.match(status,/Return one next-phase recommendation to the coordinator; do not dispatch/);
 assert.doesNotMatch(status,/next-phase token/);
});

test("phase handoff blocks on live identity drift and cannot promote ambient notes",async()=>{
 const phase=await readSkill("phase-protocol");
 assert.match(phase,/Live task, repository, candidate, or artifact disagrees with issued handoff \| Return blocked/);
 assert.match(phase,/Only ambient notes conflict \| Keep issued expectations and report the discrepancy/);
});

test("Apply stops before expanding scope and requires a newly authorized unit",async()=>{
 const apply=await readSkill("apply");
 assert.match(apply,/New independent behavior appears \| Stop the unit; propose a separate unit for planning and fresh authorization/);
});
