---
name: asen-verify
description: "Trigger: verify candidate, compliance check, quality gate. Prove candidate behavior against requirements with real execution evidence."
license: MIT
metadata:
  author: ASEN
  version: "1.0.0"
---
## Activation Contract
Use as the candidate-bound quality gate after implementation or on an explicit verification request.
## Hard Rules
- Verification is read-only.
- Static inspection alone does not prove behavior.
- Only direct local verification with an already authorized runner may execute missing deterministic checks. Choose the smallest relevant deterministic checks from repository scripts, tests, and project instructions without asking the user to choose commands.
- Keep local verification separate from hosted CI and provider-backed tests. Do not start CI, consume external model/provider quota, publish, deploy, or cause external writes as part of verification. If a needed check has external cost or side effects, report it as pending instead of silently running it.
- Every required scenario maps to real passing evidence or remains non-compliant.
- Outside the required TDD GREEN replay, evaluate fresh, exact-candidate test output supplied by the caller without rerunning tests or requesting tools.
- A delegated verifier must not request or run tools. If required execution evidence is absent or stale, report non-compliant and identify what the coordinator must supply.
- Evidence must match exact repository, candidate and revision.
- Do not fix findings or accept the candidate during verification; return candidate-bound evidence for the separate decision.
- When TDD evidence is required, validate the claimed test files and cases against the exact candidate. In direct local verification, rerun the claimed GREEN tests with the already authorized runner. In delegated verification, require evidence of that distinct GREEN replay from the coordinator. If the replay cannot be verified, mark TDD verification incomplete.
- Classify relevant tests by layer when that distinction affects confidence; unavailable higher layers are reported, not fabricated.
## Decision Gates
| Situation | Action |
| --- | --- |
| Required scenario has no executing proof | Block verification |
| Relevant test is skipped | Report unresolved coverage |
| Candidate changes | Invalidate affected verification |
| Any required evidence fails | Fail closed |
## Execution Steps
1. Check task/spec completeness.
2. Inspect structural compliance.
3. If TDD applies, audit safety-net/RED/GREEN/triangulation evidence against real test files and current execution.
4. Apply the execution limits above; record exact-candidate evidence, locally observed checks where allowed, or what is missing.
5. Build scenario-to-evidence compliance matrix and note test layer/coverage where available.
6. Record findings and verdict without mutation.
## Output Contract
Return completeness, commands/results, TDD compliance when applicable, scenario compliance, test-layer/coverage evidence when available, structural findings, unresolved risks and candidate-bound verdict.
## References
None.
