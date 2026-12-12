---
name: asen-doc-design
description: "Trigger: technical guide, onboarding, review guide, guía técnica. Write human-facing docs with a quick path to action and verification."
license: Apache-2.0
metadata:
  author: ASEN
  version: "1.0.0"
---
## Activation Contract
Activate for human-facing technical, architecture, review, onboarding, and contributor documentation. Identify the audience and reader task before drafting. This Skill must not activate for private scratch notes, source comments, or ordinary code changes.

## Hard Rules
- Put the answer, decision, or outcome first; provide a quick path before detail.
- Apply progressive disclosure, chunking, and signposting so readers recognize where to act instead of reconstructing context.
- State the explicit review order and out-of-scope boundary.
- Provide an actionable checklist or reusable template when readers must perform or verify steps.
- Use tables only when they reduce comparison effort or ambiguity.
- Do not bury decisions in background, force recall, invent claims, or leave scope and verification implicit.
- Use the repository template if one applies. When it does not, prefer a title that states the reader outcome rather than the topic.

## Decision Gates
| Situation | Action |
| --- | --- |
| Reader must act now | Lead with outcome, quick path, and next action |
| Steps require execution or verification | Add an actionable checklist or reusable template |
| Review has several surfaces | State review order and out-of-scope boundary |
| Items need comparison | Use a table only when it reduces comparison or ambiguity |

## Execution Steps
1. Name the audience, reader task, desired outcome, and scope boundary.
2. Draft the title and outcome first, then the quick path with an observable result; move ordered detail and exceptions below it.
3. Chunk related information and signpost each section by reader need.
4. Add the review path and any checklist or template required for action. If work is already chained, link the adjoining reviews; do not create new PRs merely to fill the guide.
5. Validate commands, claims, links, and reader-task usability against repository evidence.

## Output Contract
Return the document plus its audience, outcome/action, review path, scope boundary, validation, and unresolved risks.

## References
None.
