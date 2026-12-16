---
name: asen-skill-improver
description: "Trigger: apply skill edits, aplica las mejoras a la skill, rewrite existing skill. Make bounded editorial changes."
license: Apache-2.0
metadata:
  author: ASEN
  version: "1.0"
---

## Activation Contract

Use to edit an existing `SKILL.md` on explicit request. Without an edit request, report findings only. Use `asen-skill-authoring` for new reusable behavior. Do not activate for one-off prose or unrelated code edits.

## Hard Rules

- Read `docs/skill-style-guide.md` first and treat it as the normative style contract.
- Treat `SKILL.md` as the source of truth; preserve author intent, critical rules, activation semantics, and output requirements.
- Use Pi’s observed session inventory for paths; use the disk catalog only for discovery. A disk row is not activation or permission and omits runtime-only skills.
- Default to audit-only. Modify files only when the user explicitly asks to apply improvements.
- Never delete meaningful content silently; move long explanation, examples, templates, or schemas into local `references/` or `assets/`.
- Do not invent triggers, policies, or domain rules. Mark ambiguous cases for human review.
- Verify support paths inside this repository; never use old upstream paths or external references.
- Do not claim behavioral parity from format alone; require positive and negative tests.

## Decision Gates

| Situation | Action |
| --- | --- |
| User did not explicitly request edits | Report findings and stop before writing |
| Missing or invalid frontmatter | With edit approval, fix `name`, quoted one-line `description`, `license`, and `metadata` |
| Skill reads like tutorial docs | Convert to runtime instructions and move background to `references/` |
| Body exceeds budget | Preserve rules, move examples/background to supporting files |
| Branching logic hidden in prose | Convert to a compact decision table |
| Rules conflict or intent is unclear | Report the issue; do not rewrite that rule automatically |
| Support path is absent or inherited from upstream | Verify the local target; report ambiguity instead of guessing |

## Execution Steps

1. Read `docs/skill-style-guide.md`.
2. Use Pi’s observed `<available_skills>` when present. For interactive inspection, `/asen-skill-registry browse` reports Pi and disk separately. If session evidence is missing, report that limitation; treat `.asen/skill-registry.md` only as a disk index.
3. Audit metadata, triggers, six sections, gates, outputs, and local paths. Body words: 180–450 target, 700 advisory, 1000 maximum.
4. Record each finding, consequence, and proposed change.
5. In apply mode, edit only safe issues, preserve content, create supporting files when needed, then test changes and refresh or request `/asen-skill-registry refresh`.

## Output Contract

Return:
- Skills audited and paths used.
- Issues found, grouped by severity.
- Files changed, if apply mode was requested.
- Registry refresh recommendation when skill metadata or paths changed.
- Ambiguities that need human review.

## References

- `docs/skill-style-guide.md` — normative LLM-first skill style guide.
- `skills/asen-skill-registry/SKILL.md` — registry refresh and indexing contract.

