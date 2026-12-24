/**
 * Core domain types for the AgentMemoryShare project memory store.
 *
 * Every memory is a single markdown file with YAML frontmatter. The markdown
 * file is the source of truth; there is no index or cache — reads scan the
 * files. (The JSON index used by the upstream project was removed in the P1
 * redesign: no read path ever consumed it.)
 */

export interface MemoryFrontmatter {
  /** Human-readable title. */
  title: string;
  /** Lower-cased, de-duplicated tags. */
  tags: string[];
  /** ISO-8601 creation timestamp. */
  created: string;
  /** ISO-8601 last-updated timestamp. */
  updated: string;
  /** IDs of related memories (free-form cross-links). */
  links?: string[];
  /** Optional provenance, e.g. "codex", "claude-code", a URL, or a file path. */
  source?: string;
  /**
   * Frontmatter keys that do not belong to the core schema. These are kept on
   * the memory so a round-trip never silently discards hand-written fields.
   */
  extra?: Record<string, unknown>;
}

export interface Memory extends MemoryFrontmatter {
  /** Stable id: the file path under .memory/memories/, sans extension, '/'-separated. */
  id: string;
  /** The markdown body (everything after the frontmatter). */
  content: string;
  /** Path to the backing file, relative to the store root (e.g. "memories/foo.md"). */
  file: string;
}

/** A lightweight record used for listing / search results. */
export interface IndexEntry {
  id: string;
  title: string;
  tags: string[];
  created: string;
  updated: string;
  file: string;
  /** First ~200 chars of the body, used for previews. */
  excerpt: string;
}

export interface SearchResult {
  entry: IndexEntry;
  score: number;
  /** Why this matched (title/tag/body), useful for debugging and previews. */
  matchedOn: string[];
}

export interface CreateMemoryInput {
  title: string;
  content: string;
  tags?: string[];
  links?: string[];
  source?: string;
  /** Optional subfolder under .memory/memories/ to organize the file into. */
  folder?: string;
}

export interface UpdateMemoryInput {
  title?: string;
  content?: string;
  tags?: string[];
  links?: string[];
  source?: string;
}

/** A parse/IO failure recorded by MemoryStore.readAll(). */
export interface MemoryReadError {
  file: string;
  error: string;
}

export const STORE_DIR_NAME = '.memory';
export const MEMORIES_SUBDIR = 'memories';

/** Intake limits enforced by the CLI, MCP tools and the store. */
export const MAX_TITLE_CHARS = 200;
export const MAX_CONTENT_BYTES = 256 * 1024;
