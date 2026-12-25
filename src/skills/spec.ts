/**
 * The Shared Memory Skill — the spec that documents how AgentMemoryShare
 * works for any agent reading the file cold (Codex, Claude Code, Cursor,
 * Copilot). Generated deterministically so it can be re-written safely at
 * install time without a diff sprawl.
 */
import type { AgentmemoryPaths } from '../agentmemory/paths.js';
import { pkgInfo } from '../pkg.js';

export const SKILL_NAME = 'memory-shared-skill';
export const SKILL_VERSION = '1.0.0';

/** Render the default skill spec markdown. */
export function renderSkillSpec(paths: AgentmemoryPaths, opts: { version?: string } = {}): string {
  const version = opts.version ?? pkgInfo().version;
  const hooksDir = paths.hooksDir;
  return `---
name: ${SKILL_NAME}
version: ${version}
skillVersion: ${SKILL_VERSION}
status: active
appliesTo: [codex, claude-code, cursor, copilot]
store: ${paths.root}
---

# Shared Memory — Skill Spec

You are working in a project governed by **AgentMemoryShare** ("ams").
This file is the canonical spec for how to use it. Read it once; after that,
use the MCP tools.

## Where things live

| Path | What |
|---|---|
| \`.memory/memories/**/*.md\` | Durable memories (markdown, frontmatter) — **the fact source** |
| \`.agentmemory/tasks/\` | Task records (JSON) — machine-managed state |
| \`.agentmemory/handoffs/current.md\` | The latest handoff snapshot (人读契约) |
| \`.agentmemory/handoffs/history/\` | Timestamped handoff history snapshots |
| \`.agentmemory/locks/\` | Active locks (JSON) — file/directory/memory scopes |
| \`.agentmemory/hooks/state-log.jsonl\` | Append-only lifecycle event log |
| \`.agentmemory/skills/memory-skill.md\` | This spec |

## Roles

- **Memories** are facts humans and agents share. Write them with \`memory_create\`
  or \`ams add\`. Search before creating (\`memory_search\`).
- **Tasks** are work items: \`task_create → task_claim → task_update → task_complete\`.
  Terminal states: completed / failed / cancelled.
- **Handoffs** are human-readable contracts between agents: \`handoff_create\`
  on session start/end. The file is markdown, not JSON — do not rewrite it ad hoc.
- **Locks** are exclusive scopes at a moment in time: \`lock_acquire →
  lock_heartbeat → lock_release\`. Never delete another agent's lock; heartbeat or
  release must verify the owner.

## Rules

1. **Never** hold a lock you do not own.
2. **Never** write directly to \`.agentmemory/**\` files.
3. **Always** search memories before creating (\`memory_search\`).
4. **Always** record your handoff before stopping, compacting, or switching agents
   (\`handoff_create\` or the pre-compact hook).
5. Keep memories concise and dated; tag everything.

## Hook events (installed by \`install-hooks\`)

| Client | Event | Script |
|---|---|---|
| Claude Code | SessionStart | \`${hooksDir}/session-start.sh\` |
| Claude Code | PreCompact | \`${hooksDir}/pre-compact.sh\` |
| Claude Code | Stop | \`${hooksDir}/session-end.sh\` |
| Codex | SessionStart / PreCompact / SessionEnd | same scripts (via \`hooks.json\` in the Codex home directory) |

Hooks are best-effort: they write \`state-log.jsonl\` and the handoff
snapshot, then print a short confirmation. Failures are logged to stderr,
never fatal to the session.

## Commands

\`\`\`bash
agentmemory hook session-start [--root <dir>]   # print context block
agentmemory hook pre-compact     [--root <dir>]   # save handoff
agentmemory hook session-end     [--root <dir>]   # save handoff
agentmemory install-hooks        # install scripts + wire client configs
agentmemory skills show           # print this spec
agentmemory skills check --title ... --content ... --tags a,b   # quality gate
\`\`\`

## Quality gate

Drafts are checked by \`skill_check\` (MCP) or \`ams skills check\` (CLI):
title (required, 3–200 chars) · content (required, ≥200 chars recommended,
≤10,000) · tags (≤20, each valid slug-ish). Empty title/content is rejected;
thin content and missing tags are warnings only.
`;
}
