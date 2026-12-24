import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  existsSync,
  statSync,
  realpathSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { MEMORIES_SUBDIR, MAX_CONTENT_BYTES, MAX_TITLE_CHARS, type CreateMemoryInput, type IndexEntry, type Memory, type MemoryReadError, type SearchResult, type UpdateMemoryInput } from './types.js';
import { fileToId, normalizeTags, slugify } from './util.js';
import { parseMemory, parseMemoryWithMeta, serializeMemory, type DerivedFields } from './markdown.js';
import { searchMemories, toEntry, type SearchOptions } from './search.js';
import { atomicWriteFile, acquireStoreLock } from './file-utils.js';

/** Summary of one side-effect-only operation for display/debugging. */
export interface NormalizeReport {
  file: string;
  id: string;
  title: string;
  filledFields: string[];
}

const MAX_DEPTH = 32;

/**
 * File-backed memory store. Markdown files under `.memory/memories/` are the
 * source of truth — there is no index.json; searches always read the files.
 *
 * Cross-process mutation is guarded by a store-level lock file (`.memory/.store.lock`);
 * writes are atomic (temp file + fsync + rename), so a crash cannot leave a
 * half-written memory or a corrupt store.
 */
export class MemoryStore {
  readonly root: string;
  readonly memoriesDir: string;
  readonly lockPath: string;
  /** Errors found during the latest readAll(); empty after a clean read. */
  lastErrors: MemoryReadError[] = [];
  /** Parsed memories keyed by absolute path; invalidated on mtime/size change. */
  private readonly parsed = new Map<string, { mtimeMs: number; size: number; memory: Memory }>();

  constructor(root: string) {
    this.root = resolve(root);
    this.memoriesDir = join(this.root, MEMORIES_SUBDIR);
    this.lockPath = join(this.root, '.store.lock');
  }

  /** Create the store directories. Idempotent. */
  init(): { created: boolean } {
    const created = !existsSync(this.memoriesDir);
    mkdirSync(this.memoriesDir, { recursive: true });
    return { created };
  }

  private ensureDirs(): void {
    mkdirSync(this.memoriesDir, { recursive: true });
  }

  /**
   * Recursively collect every `.md` file under the memories directory.
   * Dotfiles are skipped; symlinks are skipped entirely; directory cycles
   * are detected via realpath and short-circuited; depth is capped.
   */
  private collectMarkdown(dir: string): string[] {
    const out: string[] = [];
    const seenDirs = new Set<string>();
    const visit = (d: string, depth: number): void => {
      if (depth > MAX_DEPTH) return;
      let real: string;
      try { real = realpathSync(d); } catch { return; }
      if (seenDirs.has(real)) return;
      seenDirs.add(real);
      let entries;
      try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const abs = join(d, entry.name);
        if (entry.isSymbolicLink()) continue;
        try {
          if (entry.isDirectory()) {
            visit(abs, depth + 1);
          } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
            out.push(abs);
          }
        } catch { /* ignore broken entries */ }
      }
    };
    try { visit(dir, 0); } catch { /* ignore */ }
    return out;
  }

  /** Read every memory from disk (source of truth), recursing into subfolders. */
  readAll(): Memory[] {
    this.lastErrors = [];
    if (!existsSync(this.memoriesDir)) return [];
    const out: Memory[] = [];
    const seen = new Set<string>();

    for (const abs of this.collectMarkdown(this.memoriesDir)) {
      seen.add(abs);
      try {
        const st = statSync(abs);
        const hit = this.parsed.get(abs);
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
          out.push(hit.memory);
          continue;
        }
        const raw = readFileSync(abs, 'utf8');
        const memory = parseMemory(raw, relative(this.root, abs));
        this.parsed.set(abs, { mtimeMs: st.mtimeMs, size: st.size, memory });
        out.push(memory);
      } catch (err) {
        this.parsed.delete(abs);
        this.lastErrors.push({ file: relative(this.root, abs), error: (err as Error).message });
      }
    }
    // Prune cache entries whose files disappeared, unconditionally.
    for (const abs of [...this.parsed.keys()]) {
      if (!seen.has(abs)) this.parsed.delete(abs);
    }
    return out;
  }

  get(id: string): Memory | undefined {
    return this.readAll().find((m) => m.id === id);
  }

  /** Sanitize a user-supplied subfolder so it stays inside the memories dir. */
  private safeFolder(folder?: string): string {
    if (!folder) return this.memoriesDir;
    const parts = folder
      .split(/[\\/]+/)
      .map((p) => slugify(p))
      .filter((p) => p && p !== '-' && p !== 'untitled');
    return parts.length ? join(this.memoriesDir, ...parts) : this.memoriesDir;
  }

  /**
   * Pick an available path for a new memory: `<baseDir>/<slug>.md`,
   * appending `-2`, `-3`, … only if needed to avoid overwriting an existing
   * file. The resulting path defines the id, so this is where uniqueness lives.
   */
  private allocatePath(title: string, baseDir: string): string {
    const slug = slugify(title);
    let abs = join(baseDir, `${slug}.md`);
    let n = 2;
    while (existsSync(abs)) {
      abs = join(baseDir, `${slug}-${n}.md`);
      n++;
    }
    return abs;
  }

  private assertTitle(title: unknown): asserts title is string {
    if (typeof title !== 'string' || !title.trim()) throw new Error('Title is required and must not be empty');
    if (title.trim().length > MAX_TITLE_CHARS) throw new Error(`Title exceeds ${MAX_TITLE_CHARS} characters`);
  }

  private assertContent(content: unknown): asserts content is string {
    if (typeof content !== 'string') throw new Error('Content is required');
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > MAX_CONTENT_BYTES) throw new Error(`Content exceeds ${MAX_CONTENT_BYTES} bytes`);
  }

  private withLock<T>(fn: () => T): T {
    const lock = acquireStoreLock(this.lockPath);
    try {
      return fn();
    } finally {
      lock.release();
    }
  }

  create(input: CreateMemoryInput): Memory {
    this.assertTitle(input.title);
    this.assertContent(input.content);
    return this.withLock(() => {
      this.ensureDirs();
      const now = new Date().toISOString();
      const baseDir = this.safeFolder(input.folder);
      mkdirSync(baseDir, { recursive: true });
      const abs = this.allocatePath(input.title.trim(), baseDir);
      const file = relative(this.root, abs);

      const mem: Memory = {
        id: fileToId(file),
        title: input.title.trim(),
        tags: normalizeTags(input.tags),
        created: now,
        updated: now,
        links: input.links && input.links.length ? input.links : undefined,
        source: input.source,
        content: input.content,
        file,
      };
      atomicWriteFile(abs, serializeMemory(mem));
      this.parsed.delete(abs);
      return mem;
    });
  }

  update(id: string, patch: UpdateMemoryInput): Memory {
    // Validate before acquiring the lock so we fail fast.
    if (patch.title !== undefined && (typeof patch.title !== 'string' || !patch.title.trim())) {
      throw new Error('Title must not be empty when provided');
    }
    if (patch.title !== undefined && patch.title.trim().length > MAX_TITLE_CHARS) {
      throw new Error(`Title exceeds ${MAX_TITLE_CHARS} characters`);
    }
    if (patch.content !== undefined) this.assertContent(patch.content);
    return this.withLock(() => {
      const existing = this.get(id);
      if (!existing) throw new Error(`No memory found with id "${id}"`);

      const updated: Memory = {
        ...existing,
        title: patch.title !== undefined ? patch.title.trim() : existing.title,
        content: patch.content !== undefined ? patch.content : existing.content,
        tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
        links: patch.links !== undefined ? patch.links : existing.links,
        source: patch.source !== undefined ? patch.source : existing.source,
        updated: new Date().toISOString(),
      };

      const abs = join(this.root, existing.file);
      atomicWriteFile(abs, serializeMemory(updated));
      this.parsed.delete(abs);
      return updated;
    });
  }

  delete(id: string): boolean {
    return this.withLock(() => {
      const existing = this.get(id);
      if (!existing) return false;
      const abs = join(this.root, existing.file);
      if (existsSync(abs)) {
        rmSync(abs);
        this.parsed.delete(abs);
      }
      return true;
    });
  }

  list(opts: { tag?: string; limit?: number } = {}): IndexEntry[] {
    let mems = this.readAll();
    if (opts.tag) {
      const t = opts.tag.toLowerCase();
      mems = mems.filter((m) => m.tags.includes(t));
    }
    mems.sort((a, b) => b.updated.localeCompare(a.updated));
    const limited = opts.limit ? mems.slice(0, opts.limit) : mems;
    return limited.map(toEntry);
  }

  search(query: string, opts: SearchOptions = {}): SearchResult[] {
    return searchMemories(this.readAll(), query, opts);
  }

  /** All tags across the store with their usage counts, most-used first. */
  tags(): { tag: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const m of this.readAll()) {
      for (const t of m.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  /**
   * Adopt ad-hoc / hand-dropped markdown files into the canonical format by
   * backfilling any missing frontmatter (title, created, updated) in place,
   * WITHOUT renaming the files (the path — and thus the id — is preserved).
   * Extra (non-canonical) frontmatter keys are preserved.
   * With `write: false` this is a dry run that just reports what would change.
   */
  normalize(opts: { write?: boolean } = {}): NormalizeReport[] {
    const report: NormalizeReport[] = [];
    this.withLock(() => {
      for (const abs of this.collectMarkdown(this.memoriesDir)) {
        let raw: string;
        try { raw = readFileSync(abs, 'utf8'); } catch { continue; }
        const rel = relative(this.root, abs);
        let parsed;
        try { parsed = parseMemoryWithMeta(raw, rel); } catch { continue; }
        const { memory, derived } = parsed;
        const filledFields = (Object.keys(derived) as (keyof DerivedFields)[]).filter(
          (k) => derived[k],
        );
        if (filledFields.length === 0) continue;

        if (derived.created || derived.updated) {
          try {
            const st = statSync(abs);
            const birth = st.birthtimeMs > 0 ? st.birthtime : st.mtime;
            if (derived.created) memory.created = birth.toISOString();
            if (derived.updated) memory.updated = st.mtime.toISOString();
          } catch {
            // Keep the parsed fallback timestamps.
          }
        }

        if (opts.write) {
          atomicWriteFile(abs, serializeMemory(memory));
          this.parsed.delete(abs);
        }
        report.push({ file: rel, id: memory.id, title: memory.title, filledFields });
      }
    });
    return report;
  }
}
