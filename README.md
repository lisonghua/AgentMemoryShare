# AgentMemoryShare

[![English](https://img.shields.io/badge/language-english-blue)](README.zh.md)

Portable, local-first, markdown-based project memory — a Model Context Protocol (MCP) server plus a
CLI for Codex, Claude Code, Cursor and GitHub Copilot (VS Code). Memories are plain Markdown files
committed in your repo under `.memory/`; the agents share one readable, diffable knowledge base —
no cloud services, no external database, no web backend.

Beyond memories, the same store carries a **task** layer (`.agentmemory/tasks/`), a **handoff**
layer (`.agentmemory/handoffs/` — human-readable Markdown contract), a **lock** layer
(`.agentmemory/locks/` — file/directory/memory exclusive scopes) and a **hook** layer
(`.agentmemory/hooks/` — lifecycle scripts) plus the **shared skill spec**
(`.agentmemory/skills/memory-skill.md`).

- **Windows-first**, local-only. Point it at any project.
- **Markdown as the source of truth** — every memory is a `.md` file with YAML frontmatter.
- **Concurrent-safe** — same-title writes get distinct IDs; writes are atomic (temp + fsync + rename);
  a cross-process lock prevents lost updates; a stale lock is stolen after its process dies.
- **CJK-aware** — titles, search and slugs work with Chinese, Japanese, Korean and other non-Latin text.
- **Agent-friendly** — one `install` command wires your AI tools to the server; one `serve` command
  exposes it over MCP stdio.

> **Both languages are kept in sync.** [中文版 →](README.zh.md) · Every structural change to one
> language's README must be mirrored in the other; the test suite fails if they drift.

## Install

### From the npm registry

```bash
npm install -g agentmemory-share
```

Or run it once without installing:

```bash
npx -y agentmemory-share <command>
```

### From source (for Agent tools)

```bash
git clone https://github.com/lisonghua/AgentMemoryShare.git
cd AgentMemoryShare
npm install
npm run build
```

Run it with the local build directly:

```bash
node dist/index.js <command>     # e.g. node dist/index.js skills show
```

or expose it as a global command:

```bash
npm link                          # exposes `agentmemory` on PATH
```

To have an Agent tool (Codex, Claude Code, Cursor or Copilot) run the install,
ask it the following instruction:

> Clone https://github.com/lisonghua/AgentMemoryShare.git, cd AgentMemoryShare,
> run `npm install` and `npm run build`, then verify with
> `node dist/index.js skills show`.

Requires Node.js >= 18 and git.

## Setup

From inside the project you want to share memory for:

```bash
agentmemory install
```

This configures every supported client (Claude Code, Cursor, Copilot, Codex) to launch the server,
backs up each config to `<file>.bak` first, and prints what it did. Use `--print` to preview the
changes without writing anything. See `agentmemory install --help`.

A memory lives at `<project>/.memory/` (override with `--root <dir>` or `MEMORY_MCP_ROOT`).

### Lifecycle hooks (optional)

```bash
agentmemory install-hooks        # writes .agentmemory/hooks/* + wires Codex/Claude Code
```

This creates sh/ps1 scripts for `session-start` / `pre-compact` / `session-end` and wires them into
`.claude/settings.json` (Claude Code) and `~/.codex/hooks.json` (Codex, honouring `CODEX_HOME` when
set). The scripts are
best-effort: they log to `.agentmemory/hooks/state-log.jsonl` and save a handoff snapshot before
the session ends or the context compacts. Existing client hooks and config are preserved; only the
hooks we install are replaced. Idempotent re-runs leave files untouched.

## Task / Handoff / Lock

```bash
agentmemory task create "Title" [-d desc] [-f a.ts,b.py]   # -f is a comma-separated file list
agentmemory task claim <id> -a codex        # claim (stale >5min reclaimed)
agentmemory task update <id> --status in-progress --progress 0.5
agentmemory task complete <id> --summary "done"
agentmemory task list [--status in-progress] [--owner codex] [--json]
agentmemory task next                      # oldest actionable task

agentmemory handoff create --agent codex --state "working on X"
agentmemory handoff read                   # human-readable markdown contract
agentmemory handoff update --status paused
agentmemory handoff history -n 10

agentmemory lock acquire <target> -s file -a codex --reason "editing"
agentmemory lock heartbeat <id> -a codex
agentmemory lock check <target> -s file
agentmemory lock release <id> -a codex
agentmemory lock sweep                     # delete stale locks (ttl-expired)
```

Locks expire after their TTL (default 300000ms); `lock release` and `lock heartbeat` verify the
owner, so one agent can never delete another agent's lock. Locks are exclusive: acquiring a target
that already has an active lock fails with a conflict error (an expired lock no longer blocks).

## Skills

The shared skill spec (`.agentmemory/skills/memory-skill.md`) documents how the system works for any
agent reading the file cold. Use it to onboard an agent cold or review system behavior.

```bash
agentmemory skills show                          # print the spec
agentmemory skills spec [--force]                # write/overwrite it
agentmemory skills check --title "T" --content "..." --tags a,b   # quality gate
```

The quality gate is also available as the `skill_check` MCP tool (empty title/content rejected;
thin content and missing tags are warnings only).

## CLI

```bash
agentmemory init                     # create .memory/ in the current project
agentmemory add "<title>" --content "..." [--tags a,b] [--links id1,id2] [--dir subfolder]
agentmemory add "<title>" -f body.md   # body from a file
cat body.md | agentmemory add "<title>"   # body from stdin
agentmemory list [--tag t] [-n 20] [--json]
agentmemory search <query...> [--tag a,b] [-n 10] [--json]
agentmemory get <id> [--json]
agentmemory update <id> [--title t] [--content ...] [--tags a,b] [--links id1,id2]
agentmemory delete <id>
agentmemory tags [--json]
agentmemory normalize [--write]      # backfill frontmatter (dry-run by default)
agentmemory path                     # print the resolved store directory
agentmemory reindex                  # deprecated no-op (index removed in P1)
agentmemory hook <event>             # run a lifecycle hook (used by hook scripts)
agentmemory install-hooks            # install lifecycle hook scripts + wire client configs
agentmemory skills <show|check|spec> # Shared Memory Skill spec + quality gate
```

Global flag: `--root <dir>` points the store at a specific project or `.memory` directory.

## MCP tool set

| Tool | Purpose |
| --- | --- |
| `memory_create` | Create a memory (title is required, content is required). |
| `memory_search` | Full-text search with CJK 2-gram support and tag filters. Empty query = browse by tag, newest first. |
| `memory_get` | Full read of one memory (**not-found → error result**). |
| `memory_update` | Edit fields; preserves path and ID; refuses blank titles. |
| `memory_delete` | Delete by ID (**not-found → error result**). |
| `memory_list` | Browsing list, newest first. |
| `memory_tags` | Tag usage counts. |
| `memory_normalize` | Backfills canonical frontmatter; **dry-run by default**. |
| `memory_reindex` | Deprecated no-op, kept for compatibility. |
| `task_create` / `task_claim` / `task_update` / `task_complete` / `task_fail` / `task_cancel` / `task_list` / `task_next` | Task lifecycle (status machine, claim ownership, progress, history). |
| `handoff_create` / `handoff_read` / `handoff_update` / `handoff_history` | Human-readable Markdown handoff contract. |
| `lock_acquire` / `lock_heartbeat` / `lock_release` / `lock_conflict_check` / `lock_sweep` | file/directory/memory exclusive locks (owner-verified, TTL-based). |
| `skill_check` | Quality gate for drafts (title/content/tags). |
| `skill_spec` | Returns the shared skill spec (idempotent create via `init: true`). |

Standard JSON-RPC 2.0 over stdio. Args not present in the schema are rejected (`additionalProperties: false`),
and unknown IDs return `isError` results instead of crashing.

## Safety model

- **Atomic writes** — temp file + fsync + atomically renamed. A simulated crash cannot leave a
  half-written memory; the original file is always preserved.
- **Cross-process lock** — `.memory/.store.lock` with pid-liveness based stale-stealing and a
  bounded busy-wait; two agents creating the same title concurrently never lose either file.
- **No silent data loss** — frontmatter parse errors are reported in `lastErrors` and surfaced by the CLI,
  not swallowed; hand-authored extra frontmatter fields are preserved on update and re-serialization.
- **Config backups** — `install` backs up each client config to `<file>.bak` before writing.

## Reliability notes

- No web admin backend (intentionally out of scope).
- No JSON index — every read scans `.md` files directly.
- Not a cloud service — everything stays on your machine.

## License

MIT. © lisonghua. See `LICENSE`.
