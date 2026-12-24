import yaml from 'js-yaml';
import type { Memory } from './types.js';
import { deriveTitle, fileToId, normalizeTags } from './util.js';

/** Which canonical frontmatter fields were absent and had to be derived. */
export interface DerivedFields {
  title: boolean;
  created: boolean;
  updated: boolean;
}

const KNOWN_KEYS = ['title', 'tags', 'created', 'updated', 'links', 'source'] as const;

/** Serialize a memory to a markdown document with YAML frontmatter. */
export function serializeMemory(mem: Memory): string {
  const lines = ['---'];
  lines.push(`title: ${yamlString(mem.title)}`);
  lines.push(`tags: ${yamlFlow(mem.tags ?? [])}`);
  lines.push(`created: ${yamlString(mem.created)}`);
  lines.push(`updated: ${yamlString(mem.updated)}`);
  if (mem.links && mem.links.length) lines.push(`links: ${yamlFlow(mem.links)}`);
  if (mem.source) lines.push(`source: ${yamlString(mem.source)}`);
  if (mem.extra) {
    for (const [key, value] of Object.entries(mem.extra)) {
      if ((KNOWN_KEYS as readonly string[]).includes(key)) continue; // safety
      lines.push(yamlKeyValue(key, value));
    }
  }
  lines.push('---');
  const body = (mem.content ?? '').trimEnd();
  return `${lines.join('\n')}\n\n${body}\n`;
}

/** Emit a YAML scalar that is always read back as a string. */
function yamlString(s: unknown): string {
  return JSON.stringify(String(s ?? ''));
}

/** Emit a YAML flow sequence; JSON flow sequences are valid YAML. */
function yamlFlow(items: string[]): string {
  if (!items.length) return '[]';
  return JSON.stringify(items.map((i) => String(i)));
}

/** Emit an arbitrary frontmatter key/value pair safely. */
function yamlKeyValue(key: string, value: unknown): string {
  const safeKey = /^[A-Za-z_][A-Za-z0-9_-]*$/.test(key) ? key : JSON.stringify(key);
  if (value === null || value === undefined) return `${safeKey}: null`;
  if (typeof value === 'string') return `${safeKey}: ${JSON.stringify(value)}`;
  return `${safeKey}: ${JSON.stringify(value)}`;
}

/** Split a raw file into frontmatter text and body (no gray-matter). */
function splitFrontmatter(raw: string): { frontmatter: string | null; content: string } {
  // Strip any UTF-8 BOM.
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  const open = raw.match(/^---[ \t]*\r?\n/);
  if (!open) return { frontmatter: null, content: raw };
  const rest = raw.slice(open[0].length);
  const close = rest.match(/\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!close || close.index === undefined) return { frontmatter: null, content: raw };
  const frontmatter = rest.slice(0, close.index);
  const content = rest.slice(close.index + close[0].length);
  return { frontmatter, content };
}

/** Parse frontmatter text into a plain object. Throws on invalid YAML. */
function parseFrontmatterYaml(text: string): Record<string, unknown> {
  if (!text.trim()) return {};
  let data: unknown;
  try {
    data = yaml.load(text);
  } catch (err) {
    throw new Error(`invalid YAML in frontmatter: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (data === null || data === undefined) return {};
  if (typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('frontmatter must be a YAML mapping');
  }
  return data as Record<string, unknown>;
}

/** Coerce a parsed frontmatter scalar to an ISO-8601 string. */
function toIso(value: unknown, fallback: string): string {
  if (value instanceof Date && !isNaN(value.getTime())) return value.toISOString();
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === 'string' && value.trim()) return value;
  return fallback;
}

/** Coerce any YAML scalar to a display string. */
function toText(value: unknown, fallback: string): string {
  if (value === null || value === undefined) return fallback;
  if (value instanceof Date && !isNaN(value.getTime())) return value.toISOString();
  if (typeof value === 'string') return value;
  return String(value);
}

/**
 * Parse a markdown document into a memory. `file` is the store-relative path,
 * recorded on the returned object for round-tripping. Never silently drops
 * extra frontmatter keys — they are kept on `memory.extra`.
 *
 * @throws Error when the frontmatter is present but invalid YAML or not a mapping.
 */
export function parseMemoryWithMeta(
  raw: string,
  file: string,
): { memory: Memory; extra: Record<string, unknown>; derived: DerivedFields } {
  const { frontmatter, content } = splitFrontmatter(raw);
  const fm = frontmatter === null ? {} : parseFrontmatterYaml(frontmatter);

  const now = new Date().toISOString();
  const body = content.trim();

  const titleRaw = fm.title;
  const hasTitle = titleRaw !== undefined && toText(titleRaw, '').trim() !== '';
  const hasCreated = fm.created !== undefined && toText(fm.created, '').trim() !== '';
  const hasUpdated = fm.updated !== undefined && toText(fm.updated, '').trim() !== '';

  // Unknown frontmatter keys are preserved verbatim so a round-trip keeps them.
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fm)) {
    if (!(KNOWN_KEYS as readonly string[]).includes(key)) extra[key] = value;
  }

  const memory: Memory = {
    // Identity comes from the path, not the frontmatter.
    id: fileToId(file),
    title: hasTitle ? toText(titleRaw, '').trim() : deriveTitle(body, file),
    tags: Array.isArray(fm.tags)
      ? normalizeTags((fm.tags as unknown[]).map(String))
      : typeof fm.tags === 'string'
        ? normalizeTags([fm.tags as string])
        : [],
    created: hasCreated ? toIso(fm.created, now) : now,
    updated: hasUpdated ? toIso(fm.updated, now) : hasCreated ? toIso(fm.created, now) : now,
    links: Array.isArray(fm.links)
      ? (fm.links as unknown[]).map(String)
      : typeof fm.links === 'string'
        ? [fm.links as string]
        : undefined,
    source: fm.source !== undefined ? toText(fm.source, '').trim() || undefined : undefined,
    extra: Object.keys(extra).length ? extra : undefined,
    content: body,
    file,
  };

  return {
    memory,
    extra,
    derived: {
      title: !hasTitle,
      created: !hasCreated,
      updated: !hasUpdated,
    },
  };
}

/** Parse a markdown document into a memory (throws on invalid frontmatter). */
export function parseMemory(raw: string, file: string): Memory {
  return parseMemoryWithMeta(raw, file).memory;
}
