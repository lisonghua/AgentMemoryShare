import type { Memory, SearchResult, IndexEntry } from './types.js';
import { tokenize, countWholeToken } from './util.js';

export interface SearchOptions {
  /** Only include memories that carry every one of these tags. */
  tags?: string[];
  /** Max results to return. */
  limit?: number;
}

/**
 * Score and rank memories against a free-text query.
 *
 * Scoring is deliberately simple and explainable (no external search engine):
 *  - whole-token title match ....... 6
 *  - title substring ............... 3
 *  - exact tag match ............... 5
 *  - whole-token body match ........ 1 per hit (capped per token, max 3)
 *  - body substring (CJK fallback) . 1 per token
 *
 * An empty query with a tag filter returns all matching memories ranked by
 * recency, which makes `search(tags=[...])` a useful "browse by tag" call.
 */
export function searchMemories(
  memories: Memory[],
  query: string,
  opts: SearchOptions = {},
): SearchResult[] {
  const filterTags = (opts.tags ?? []).map((t) => t.toLowerCase());
  const limit = opts.limit ?? 20;
  const qTokens = tokenize(query);
  const qSet = new Set(qTokens);

  const candidates = memories.filter((m) =>
    filterTags.every((t) => m.tags.includes(t)),
  );

  if (qTokens.length === 0) {
    // No text query: browse mode, newest first.
    return candidates
      .sort((a, b) => b.updated.localeCompare(a.updated))
      .slice(0, limit)
      .map((m) => ({ entry: toEntry(m), score: 1, matchedOn: filterTags.length ? ['tag'] : ['all'] }));
  }

  const hits: { m: Memory; score: number; matchedOn: Set<string> }[] = [];
  for (const m of candidates) {
    let matchedOn: Set<string> | undefined;
    let score = 0;

    for (const qt of qSet) {
      const whole = countWholeToken(m.title, qt, 1);
      if (whole) {
        score += 6;
        (matchedOn ??= new Set()).add('title');
      } else if (m.title.toLowerCase().includes(qt)) {
        score += 3;
        (matchedOn ??= new Set()).add('title');
      }
      if (m.tags.includes(qt)) {
        score += 5;
        (matchedOn ??= new Set()).add('tag');
      }
      const bodyHits = countWholeToken(m.content, qt, 3);
      if (bodyHits) {
        score += bodyHits;
        (matchedOn ??= new Set()).add('body');
      } else if (m.content.toLowerCase().includes(qt)) {
        score += 1;
        (matchedOn ??= new Set()).add('body');
      }
    }

    if (score > 0 && matchedOn) hits.push({ m, score, matchedOn });
  }

  return hits
    .sort((a, b) => b.score - a.score || b.m.updated.localeCompare(a.m.updated))
    .slice(0, limit)
    .map((h) => ({ entry: toEntry(h.m), score: h.score, matchedOn: [...h.matchedOn] }));
}

export function toEntry(m: Memory): IndexEntry {
  return {
    id: m.id,
    title: m.title,
    tags: m.tags,
    created: m.created,
    updated: m.updated,
    file: m.file,
    excerpt: makeExcerpt(m.content),
  };
}

export function makeExcerpt(content: string, max = 200): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
