---
name: asen-design
description: "Trigger: technical design, architecture decision, implementation approach, Pi terminal design, diseño de pantalla en Pi. Define a design and its evidence."
license: MIT
metadata:
  author: ASEN
  version: "1.0.0"
---
## Activation Contract
Use after scope/specification when implementation structure requires architectural decisions. Use the terminal design route for Pi screens, chat, input, sidebar, status bar, or layout refinement. For mixed work, separate the visual and architectural decisions. Do not activate terminal checks for architecture-only work, web mockups, unrelated prose, or ordinary code changes without a design question.
## Hard Rules
- Read affected code before designing.
- Every non-obvious decision records alternatives and rationale.
- Use existing project patterns unless the change intentionally replaces them.
- Include security/recovery threats when applicable.
- For routing, shell/process, VCS or remote-automation changes, classify applicable adversarial boundaries explicitly; mark non-applicable boundaries with reasons rather than inventing tests.
- Open blocking questions stop design completion. A design or visual critique grants no implementation permission.
- In Pi, preserve native input and established visual language. Show a fact once per screen; keep the primary task visible before adding chrome. Never report a mockup or unavailable capture as real terminal evidence.
## Decision Gates
| Situation | Action |
| --- | --- |
| Architecture-only | Read code and define contracts; skip terminal captures |
| New or redesigned Pi surface | Use the terminal reference; compare alternatives before choosing |
| Existing Pi surface needs refinement | Capture the issue first, change only the named surface if authorized, and verify in the same state |
| Requested critique only, or real capture unavailable | Keep critique read-only; label the evidence limitation, never claim a visual pass |
| Existing pattern satisfies contract | Reuse it |
| Design changes a public contract | Make migration/rollout explicit |
| Security, authority or persistence boundary changes | Add threat analysis and fail-closed tests |
| Shell/process/VCS/remote automation changes | Map cwd/path, argument composition, repository/ref and state boundaries to adversarial tests |
## Execution Steps
1. Choose the route and map the relevant code and interfaces.
2. Choose architecture and document tradeoffs.
3. Define data/control flow and concrete file changes.
4. Define testing, migration, rollback and threat strategy for architecture. For Pi, use the reference to compare and verify at 160, 105, 58 and 42 columns; check keyboard, mouse where supported, focus and draft preservation. Record which checks actually ran.
## Output Contract
For architecture, return approach, decisions, flows, file changes, interfaces, tests, threats, rollout and open questions. For Pi, add the named surface, chosen variant and reason, before/after evidence, exact sizes, interactions, and unverified cases.
## References
- [Terminal Pi](references/terminal-pi.md): comprobaciones visuales, interacción y evidencia.
