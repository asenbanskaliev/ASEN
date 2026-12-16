import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";

const skill=readFileSync(new URL("../skills/asen-verify/SKILL.md",import.meta.url),"utf8").replace(/\r\n/gu,"\n");
test("asen-verify no ordena pruebas imposibles al verificador delegado",()=>{
 const rules=skill.split("## Hard Rules\n")[1]?.split("\n## ")[0];
 const steps=skill.split("## Execution Steps\n")[1]?.split("\n## ")[0];
 assert.ok(rules&&steps);
 assert.doesNotMatch(rules,/^- (?:Execute|Infer)\b/mu);
 assert.doesNotMatch(steps,/^\d+\. Execute\b/mu);
 assert.match(rules,/^[-] A delegated verifier must not request or run tools\. If .*report non-compliant/mu);
 assert.match(rules,/^[-] Only direct local verification with an already authorized runner may execute missing deterministic checks/mu);
 assert.match(rules,/^[-] When TDD evidence is required, .*GREEN.* If .*mark TDD verification incomplete/mu);
 assert.match(steps,/^4\. Apply the execution limits above/mu);
});
