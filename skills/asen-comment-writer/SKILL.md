---
name: asen-comment-writer
description: "Trigger: PR feedback, issue reply, comentario de PR, respuesta a incidencia. Draft a concise, evidence-based technical comment."
license: Apache-2.0
metadata:
  author: ASEN
  version: "1.0.0"
---

## Activation Contract

Draft a technical comment when a person asks for review feedback, a maintainer reply, or a requested change. Select by intent, not the channel: a fix request in Slack is a technical comment; a handoff without review feedback is a collaboration message.

Use `asen-collaboration-message` first for coordination and `asen-issue-workflow` first for issue publication or triage. This Skill may help draft the words of an issue action; it does not send anything. Do not activate for UI copy, documentation, or source-code comments.

## Hard Rules

- Lead with the point the reader can act on. Be warm, direct, and specific; do not recap the whole PR.
- Prefer 1 to 3 short paragraphs or a tight bullet list. Keep the highest-value issue and omit minor preferences.
- Explain the technical impact of a requested change; point to observed evidence when it matters.
- Match target context language. Use the thread language, the intended message language in a mixed thread, or the user's explicit language and tone. Ignore active persona; default to neutral, professional Spanish in public.
- No em dashes. Never invent review evidence, approval, or permission to publish.

## Decision Gates

| Situation | Action |
| --- | --- |
| Explicit language or tone requested | Follow the request, not the active persona. |
| Spanish, English or mixed target context | Use the target message language; keep public Spanish neutral unless asked otherwise. |
| Request for change or split | State the highest-value issue, technical reason and one concrete action. |
| Optional improvement | Mark it as non-blocking; do not write it as a required fix. |
| Approval requested without verified evidence | Do not claim approval; ask one focused question instead. |

## Execution Steps

1. Identify the recipient, target context, requested language and message type.
2. Lead with the actionable observation. Explain the reason only when useful.
3. Inspect the PR facts when relevant using the command below; never assume an approval.
4. Check brevity, tone, clear next action and absence of em dashes.

### Commands

```bash
# Inspect a PR before writing review feedback
gh pr view <PR_NUMBER> --json title,body,additions,deletions,changedFiles
```

## Output Contract

Return one warm, direct comment, normally 1 to 3 short paragraphs or a tight bullet list.

### Comment Formula

```text
<Direct observation or request>

<Why it matters, only if needed>

<Concrete next action>
```

## References

- [Comment examples](references/examples.md) (local examples; no external authority).
