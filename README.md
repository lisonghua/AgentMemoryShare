# AgentMemoryShare

Portable, local-first, markdown-based project memory — a Model Context Protocol (MCP) server plus a
CLI for Codex, Claude Code, Cursor and GitHub Copilot (VS Code). Memories are plain Markdown files
committed in your repo under `.memory/`; the agents share one readable, diffable knowledge base —
no cloud services, no external database, no web backend.

- **Windows-first**, local-only. Point it at any project.
- **Markdown as the source of truth** — every memory is a `.md` file with YAML frontmatter.
- **Concurrent-safe** — same-title writes get distinct IDs; writes are atomic (temp + fsync + rename);
  a cross-process lock prevents lost updates; a stale lock is stolen after its process dies.
- **CJK-aware** — titles, search and slugs work with Chinese, Japanese, Korean and other non-Latin text.
- **Agent-friendly** — one `install` command wires your AI tools to the server; one `serve` command
  exposes it over MCP stdio.

## Install

```bash
npm install -g agentmemory-share
```

Or run it once without installing:

```bash
npx -y agentmemory-share <command>
```

Requires Node.js >= 18.

## Setup

From inside the project you want to share memory for:

```bash
agentmemory install
```

This configures every supported client (Claude Code, Cursor, Copilot, Codex) to launch the server,
backs up each config to `<file>.bak` first, and prints what it did. Use `--print` to preview the
changes without writing anything. See `agentmemory install --help`.

A memory lives at `<project>/.memory/` (override with `--root <dir>` or `MEMORY_MCP_ROOT`).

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

MIT. © chrisleebizz (original work); © lisonghua (P1 refactor). See `LICENSE`.
