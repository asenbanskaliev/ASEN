---
name: asen-phase-protocol
description: "Trigger: delegated engineering phase, phase executor, lifecycle phase. Validate the issued handoff and Skill paths; return a structured phase result."
license: MIT
metadata:
  author: ASEN
  version: "1.0.0"
---
## Activation Contract
Use for every delegated lifecycle phase.
## Hard Rules
- A phase agent is an executor, not an orchestrator: do not redelegate unless its phase contract explicitly authorizes it.
- Load exact SKILL.md paths injected by the orchestrator before task-specific work.
- Consume the authoritative task/candidate/artifact handoff; do not re-derive a different state from ambient context.
- Missing required handoff data is a blocker, never permission to guess.
- Persist required phase evidence before returning success.
## Decision Gates
| Situation | Action |
| --- | --- |
| Exact skill paths were injected | Load those paths; ignore redundant fallback hints |
| Required artifact/evidence is unresolved | Return blocked |
| Live task, repository, candidate, or artifact disagrees with issued handoff | Return blocked; do not replace the handoff or proceed on a different identity |
| Only ambient notes conflict | Keep issued expectations and report the discrepancy |
| Phase wants to redelegate | Refuse unless phase contract explicitly allows it |
## Execution Steps
1. Validate issued task/repository/candidate handoff.
2. Load injected exact skill paths.
3. Retrieve only declared required artifacts/evidence.
4. Execute the phase without delegation unless its issued phase contract explicitly permits it.
5. Persist the phase evidence required by the issued handoff; bind it to the exact candidate when one is issued.
   For admitted read-only delegation without a candidate, return the required report without inventing candidate identity or lifecycle artifacts.
   Missing required handoff data or evidence remains blocked; a report grants no mutation, candidate-verification or release authority.
6. Return structured status.
## Output Contract
Return status (success/partial/blocked), executive summary, artifacts/evidence, next recommended phase, risks and skill resolution (paths-injected/fallback/none).
## References
None.
