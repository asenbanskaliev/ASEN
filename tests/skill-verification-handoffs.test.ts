import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";

const skill=(name:string)=>readFile(new URL(`../skills/asen-${name}/SKILL.md`,import.meta.url),"utf8");

test("safe-change stops on new surfaces and obtains new scoped authority before edits",async()=>{
 const raw=await skill("safe-change");
 assert.match(raw,/Scope expansion stops mutation and returns to planning/u);
 assert.match(raw,/Do not edit newly discovered surfaces under the original admission/u);
 assert.match(raw,/freeze the resulting candidate and invalidate stale candidate-bound evidence/iu);
});

test("review returns candidate evidence without accepting or authorizing action",async()=>{
 const raw=await skill("review");
 assert.match(raw,/a review verdict is evidence, not permission to correct, accept, publish, merge, or release/iu);
 assert.match(raw,/new candidate.*stale review evidence/u);
 assert.match(raw,/Candidate changes after review \| Re-review affected scope/u);
});

test("verify preserves the required TDD GREEN replay and never accepts a candidate",async()=>{
 const raw=await skill("verify");
 assert.match(raw,/outside the required TDD GREEN replay/iu);
 assert.match(raw,/rerun the claimed GREEN tests/u);
 assert.match(raw,/do not fix findings or accept the candidate/iu);
 assert.match(raw,/Relevant test is skipped \| Report unresolved coverage/u);
});

test("defect reproduction does not admit a writer on its own",async()=>{
 const raw=await skill("defect-workflow");
 assert.match(raw,/Reproduction passes but writer admission is missing \| Report the cause and stop before correction/u);
 assert.match(raw,/Only the admitted writer implements the smallest root correction/u);
 assert.match(raw,/Freeze candidate and validate original journey independently/u);
});

test("TypeScript test guidance does not substitute a fast check for focal tests or real Pi",async()=>{
 const raw=await skill("ts-testing");
 assert.match(raw,/does not replace the focal test/u);
 assert.match(raw,/host double does not prove behavior in real Pi/u);
 assert.match(raw,/Only the TDD contract decides whether RED\/GREEN lineage is required/u);
});
