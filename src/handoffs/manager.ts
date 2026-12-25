/**
 * Handoff Manager: record and hand over session state between agents.
 *
 * The latest snapshot lives at `.agentmemory/handoffs/current.md`; every new
 * handoff (or `acquire`) also drops a timestamped copy in `history/`.
 * Storage is Markdown (frontmatter + sections) written atomically.
 */
import { mkdirSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWriteFile, acquireStoreLock } from '../file-utils.js';
import {
  HANDOFF_SECTION_ALIASES,
  HANDOFF_MAX_SECTION_ITEMS,
  HANDOFF_MAX_SECTION_CHARS,
  type CreateHandoffInput,
  type HandoffRecord,
  type HandoffSections,
  type UpdateHandoffInput,
} from './types.js';
import type { AgentmemoryPaths } from '../agentmemory/paths.js';

const FRONTMATTER_BLOCK = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/;
const FRONTMATTER_OPEN = /^---[ \t]*(?:\r?\n|$)/;

/**
 * Snapshot format versions. Version 1 (unmarked) serializers encoded an
 * empty list as a lone `- （暂无）` item and an empty state as `（未填写）`.
 * Version 2 serializers write empty sections blank and record
 * `formatVersion: 2` in the frontmatter, so a real item or narrative that
 * happens to equal the old placeholder text round-trips literally
 * (BUG-019) while pre-versioning snapshots keep reading as empty
 * (BUG-007, reopened by REG-002). Without the marker the two encodings are
 * byte-identical within a single section, hence the version field — plus,
 * for unmarked snapshots written by the intermediate blank-section
 * serializer (which also lacked the marker), a whole-file provenance
 * inference in parseSections (BUG-019, reopened by REG-003).
 */
const HANDOFF_FORMAT_VERSION = 2;
const LEGACY_EMPTY_STATE = '（未填写）';
const LEGACY_EMPTY_ITEMS = new Set(['（暂无）', '(暂无)']);

function splitFrontmatter(markdown: string): { frontmatter: string | null; body: string } {
  const text = markdown.startsWith('\uFEFF') ? markdown.slice(1) : markdown;
  const m = text.match(FRONTMATTER_BLOCK);
  if (!m) {
    // A document that opens a frontmatter fence but never closes it is
    // corrupt, not plain markdown: callers must not silently downgrade it
    // to defaults and then overwrite the original on update.
    if (FRONTMATTER_OPEN.test(text)) {
      throw new Error('malformed frontmatter: opening "---" has no closing fence');
    }
    return { frontmatter: null, body: text };
  }
  return { frontmatter: m[1], body: m[2] };
}

function parseFrontmatterFields(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (!m) throw new Error(`malformed frontmatter line: ${line}`);
    const key = m[1];
    let value: unknown = m[2].trim();
    // Inline arrays like [a, b]
    const inline = (value as string).match(/^\[(.*)\]$/);
    if (inline) {
      const items = inline[1]
        .split(',')
        .map((v: string) => stripInlineQuotes(v.trim()))
        .filter(Boolean);
      value = items;
    } else {
      value = stripInlineQuotes(value as string);
    }
    out[key] = value;
  }
  return out;
}

function stripInlineQuotes(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function parseSections(body: string, unmarked: boolean): HandoffSections {
  const sections: HandoffSections = { currentState: '', completed: [], open: [], files: [], next: [] };
  if (!body.trim()) return sections;
  const lines = body.split(/\r?\n/);
  let currentKey: keyof HandoffSections | null = null;
  let currentBuffer: string[] = [];

  const flush = () => {
    if (!currentKey) return;
    const joined = currentBuffer.join('\n').trim();
    if (currentKey === 'currentState') {
      sections.currentState = joined;
    } else {
      sections[currentKey] = parseListItems(joined);
    }
    currentBuffer = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const heading = line.match(/^##\s+(.+)$/);
    if (heading) {
      const title = heading[1].trim();
      const key = HANDOFF_SECTION_ALIASES[title];
      if (key) {
        flush();
        currentKey = key;
        currentBuffer = [];
      } else if (currentKey) {
        // Only the five known contract headings start a new section. Any
        // other `##` heading is part of the current section's narrative
        // (e.g. a "## 风险记录" block inside currentState) and must be
        // preserved verbatim instead of silently truncating the section.
        currentBuffer.push(line);
      }
      continue;
    }
    if (currentKey) currentBuffer.push(line);
  }
  flush();

  // Legacy placeholder remapping, gated on whole-file provenance. The
  // placeholder-era serializers render every empty list as a lone
  // `- （暂无）` item, so their snapshots never contain a blank list
  // section. The intermediate blank-section serializer (unmarked, like
  // the placeholder era) renders empties blank and writes placeholder
  // text only for explicit items. Therefore, in an unmarked snapshot:
  //   - any blank list section proves blank-format provenance → parse
  //     everything literally (explicit `（未填写）` state and sole
  //     `（暂无）` items survive the upgrade, BUG-019/REG-003);
  //   - no blank section matches the placeholder-era signature → apply
  //     the old semantics to lone-placeholder shapes only (a placeholder
  //     among real items is kept), BUG-007/REG-002.
  // Version-marked snapshots never reach this branch (literal parse).
  // Residual boundary: an unmarked blank-format file with all four lists
  // explicitly filled has no blank section and is indistinguishable from
  // a placeholder-era file; lone placeholders there read as empty.
  if (unmarked) {
    const listKeys = ['completed', 'open', 'files', 'next'] as const;
    const hasBlankListSection = listKeys.some((k) => sections[k].length === 0);
    if (!hasBlankListSection) {
      if (sections.currentState === LEGACY_EMPTY_STATE) sections.currentState = '';
      for (const k of listKeys) {
        const items = sections[k];
        if (items.length === 1 && LEGACY_EMPTY_ITEMS.has(items[0])) sections[k] = [];
      }
    }
  }
  return sections;
}

function parseListItems(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .flatMap((l) => {
      const bullet = l.match(/^(?:[-*]|\d+\.)\s*(.+)$/);
      return bullet ? [bullet[1].trim()] : [l];
    })
    .filter(Boolean)
    .slice(0, HANDOFF_MAX_SECTION_ITEMS);
}

function fmtList(items: string[] | undefined): string {
  // Empty lists are rendered as a blank section, NOT as a '- （暂无）'
  // placeholder item: any placeholder text written into the file would be
  // indistinguishable from a real item with that name when read back
  // (BUG-019). Human-facing placeholders belong to the CLI/MCP text
  // renderers, which already substitute them for empty arrays. Snapshots
  // written here carry `formatVersion: 2` (see fmtFrontmatter) so the
  // parser can safely treat placeholder-identical items literally, while
  // unmarked placeholder-era snapshots (no blank sections) still read
  // lone placeholders as [] — see parseSections for the provenance gate.
  if (!items || items.length === 0) return '';
  return items.slice(0, HANDOFF_MAX_SECTION_ITEMS).map((it) => `- ${it}`).join('\n');
}

function fmtFrontmatter(fm: {
  agent: string;
  createdFrom?: string;
  timestamp: string;
  tasks?: string[];
  status: string;
}): string {
  const lines = [
    '---',
    `agent: ${fm.agent}`,
    `formatVersion: ${HANDOFF_FORMAT_VERSION}`,
    ...(fm.createdFrom ? [`createdFrom: ${fm.createdFrom}`] : []),
    `timestamp: "${fm.timestamp}"`,
    ...(fm.tasks && fm.tasks.length ? [`tasks: [${fm.tasks.join(', ')}]`] : []),
    `status: "${fm.status}"`,
    '---',
  ];
  return lines.join('\n');
}

function serializeHandoff(record: HandoffRecord): string {
  const sections = record.sections;
  const body = [
    '',
    '## 当前状态',
    // An empty state renders blank for the same reason as fmtList (BUG-019):
    // a real narrative of exactly '（未填写）' must round-trip verbatim.
    // The formatVersion marker (fmtFrontmatter) is what lets the parser
    // tell that apart from a legacy snapshot's empty-state placeholder.
    sections.currentState.slice(0, HANDOFF_MAX_SECTION_CHARS),
    '',
    '## 已完成',
    fmtList(sections.completed),
    '',
    '## 未完成',
    fmtList(sections.open),
    '',
    '## 修改文件',
    fmtList(sections.files),
    '',
    '## 下一步',
    fmtList(sections.next),
  ].join('\n');
  return `${fmtFrontmatter(record)}\n${body}\n`;
}

function parseHandoffMarkdown(markdown: string, file: string): HandoffRecord {
  let frontmatter: string | null;
  let body: string;
  let fm: Record<string, unknown>;
  try {
    ({ frontmatter, body } = splitFrontmatter(markdown));
    fm = frontmatter ? parseFrontmatterFields(frontmatter) : {};
  } catch (err) {
    throw new Error(`Malformed handoff snapshot in ${file}: ${(err as Error).message}`);
  }
  const versionRaw = typeof fm.formatVersion === 'string' ? Number(fm.formatVersion) : NaN;
  const unmarked = !(Number.isFinite(versionRaw) && versionRaw >= HANDOFF_FORMAT_VERSION);
  const sections = parseSections(body, unmarked);
  const tasksRaw = fm.tasks;
  return {
    agent: typeof fm.agent === 'string' ? fm.agent : 'unknown',
    createdFrom: typeof fm.createdFrom === 'string' ? fm.createdFrom : undefined,
    timestamp: typeof fm.timestamp === 'string' ? fm.timestamp : new Date().toISOString(),
    tasks: Array.isArray(tasksRaw) ? (tasksRaw as string[]) : undefined,
    status: typeof fm.status === 'string' ? fm.status : 'unknown',
    sections,
    file,
  };
}

export class HandoffManager {
  constructor(readonly paths: AgentmemoryPaths) {}

  private ensureDirs(): void {
    for (const d of [this.paths.tasksDir, this.paths.handoffsDir, this.paths.historyDir, this.paths.locksDir]) {
      mkdirSync(d, { recursive: true });
    }
  }

  private withLock<T>(fn: () => T): T {
    this.ensureDirs();
    const lock = acquireStoreLock(this.paths.lockPath);
    try {
      return fn();
    } finally {
      lock.release();
    }
  }

  private assertAgent(agent: unknown): asserts agent is string {
    if (typeof agent !== 'string' || !agent.trim()) throw new Error('agent is required (codex | claude-code | unknown)');
  }

  /** Create a new handoff snapshot (also writes history/<timestamp>.md). */
  create(input: CreateHandoffInput): HandoffRecord {
    this.assertAgent(input.agent);
    if (input.status !== undefined && typeof input.status !== 'string') throw new Error('status must be a string');
    if (input.tasks !== undefined && (!Array.isArray(input.tasks) || input.tasks.length > 50)) {
      throw new Error('tasks must be an array of strings (max 50)');
    }
    return this.withLock(() => {
      const now = new Date().toISOString();
      const record: HandoffRecord = {
        agent: input.agent.trim(),
        createdFrom: input.createdFrom?.trim() || undefined,
        timestamp: now,
        tasks: input.tasks && input.tasks.length ? [...input.tasks] : undefined,
        status: input.status?.trim() || 'in-progress',
        sections: {
          currentState: input.currentState?.trim() ?? '',
          completed: (input.completed ?? []).map((s) => s.trim()).filter(Boolean).slice(0, HANDOFF_MAX_SECTION_ITEMS),
          open: (input.open ?? []).map((s) => s.trim()).filter(Boolean).slice(0, HANDOFF_MAX_SECTION_ITEMS),
          files: (input.files ?? []).map((s) => s.trim()).filter(Boolean).slice(0, HANDOFF_MAX_SECTION_ITEMS),
          next: (input.next ?? []).map((s) => s.trim()).filter(Boolean).slice(0, HANDOFF_MAX_SECTION_ITEMS),
        },
        file: 'handoffs/current.md',
      };
      this.writeLocked(record);
      this.writeHistoryLocked(record);
      return record;
    });
  }

  /** Update the existing current.md (read-modify-write). */
  update(patch: UpdateHandoffInput): HandoffRecord {
    if (patch.agent !== undefined) this.assertAgent(patch.agent);
    if (patch.tasks !== undefined && (!Array.isArray(patch.tasks) || patch.tasks.length > 50)) {
      throw new Error('tasks must be an array of strings (max 50)');
    }
    return this.withLock(() => {
      const existing = this.readLocked();
      if (!existing) throw new Error('No handoff found — use create() or handoff_create first');
      const next: HandoffRecord = {
        ...existing,
        agent: patch.agent?.trim() ?? existing.agent,
        status: patch.status?.trim() ?? existing.status,
        tasks: patch.tasks !== undefined ? (patch.tasks.length ? [...patch.tasks] : undefined) : existing.tasks,
        timestamp: new Date().toISOString(),
        sections: {
          currentState: patch.currentState !== undefined ? patch.currentState.trim() : existing.sections.currentState,
          completed: patch.completed !== undefined ? patch.completed.map((s) => s.trim()).filter(Boolean) : existing.sections.completed,
          open: patch.open !== undefined ? patch.open.map((s) => s.trim()).filter(Boolean) : existing.sections.open,
          files: patch.files !== undefined ? patch.files.map((s) => s.trim()).filter(Boolean) : existing.sections.files,
          next: patch.next !== undefined ? patch.next.map((s) => s.trim()).filter(Boolean) : existing.sections.next,
        },
      };
      this.writeLocked(next);
      return next;
    });
  }

  /** Acquire a handoff: from one agent to another. */
  acquire(agent: string, reason?: string, extra: Partial<CreateHandoffInput> = {}): HandoffRecord {
    this.assertAgent(agent);
    return this.withLock(() => {
      const existing = this.readLocked();
      const now = new Date().toISOString();
      const record: HandoffRecord = {
        agent,
        createdFrom: existing ? existing.agent : undefined,
        timestamp: now,
        tasks: extra.tasks ?? existing?.tasks,
        status: extra.status ?? existing?.status ?? 'in-progress',
        sections: {
          currentState: extra.currentState?.trim() ?? existing?.sections.currentState ?? '',
          completed: extra.completed?.map((s) => s.trim()).filter(Boolean) ?? existing?.sections.completed ?? [],
          open: extra.open?.map((s) => s.trim()).filter(Boolean) ?? existing?.sections.open ?? [],
          files: extra.files?.map((s) => s.trim()).filter(Boolean) ?? existing?.sections.files ?? [],
          next: extra.next?.map((s) => s.trim()).filter(Boolean) ?? existing?.sections.next ?? [],
        },
        file: 'handoffs/current.md',
      };
      if (reason) {
        record.sections.currentState = reason + (record.sections.currentState ? `\n\n${record.sections.currentState}` : '');
      }
      this.writeLocked(record);
      this.writeHistoryLocked(record);
      return record;
    });
  }

  /** Read the current handoff (or undefined if none exists). */
  read(): HandoffRecord | undefined {
    return this.withLock(() => this.readLocked());
  }

  /** History of handoff snapshots, newest first. */
  history(limit = 10): HandoffRecord[] {
    return this.withLock(() => {
      if (limit <= 0) return [];
      let entries: string[];
      try {
        entries = readdirSync(this.paths.historyDir).filter((f) => f.endsWith('.md'));
      } catch {
        return [];
      }
      entries.sort().reverse();
      const out: HandoffRecord[] = [];
      for (const f of entries.slice(0, limit)) {
        try {
          const raw = readFileSync(join(this.paths.historyDir, f), 'utf8');
          out.push(parseHandoffMarkdown(raw, `handoffs/history/${f}`));
        } catch { /* skip unreadable */ }
      }
      return out;
    });
  }

  /** Clear the current handoff (and keep history). */
  clear(): boolean {
    return this.withLock(() => {
      if (!existsSync(this.paths.currentHandoffFile)) return false;
      rmSync(this.paths.currentHandoffFile);
      return true;
    });
  }

  private readLocked(): HandoffRecord | undefined {
    if (!existsSync(this.paths.currentHandoffFile)) return undefined;
    // Deliberately no catch-all: a malformed snapshot must surface as an
    // error instead of "no handoff", so read() diagnoses it and update() /
    // acquire() refuse to overwrite (and silently discard) the original.
    const raw = readFileSync(this.paths.currentHandoffFile, 'utf8');
    return parseHandoffMarkdown(raw, 'handoffs/current.md');
  }

  private writeLocked(record: HandoffRecord): void {
    atomicWriteFile(this.paths.currentHandoffFile, serializeHandoff(record));
  }

  private writeHistoryLocked(record: HandoffRecord): void {
    const safeTs = record.timestamp.replace(/[:.]/g, '-');
    const file = join(this.paths.historyDir, `${safeTs}.md`);
    atomicWriteFile(file, serializeHandoff(record));
  }
}
