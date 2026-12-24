import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serializeMemory, parseMemory, parseMemoryWithMeta } from '../markdown.js';
import type { Memory } from '../types.js';

const base: Memory = {
  id: 'test-file',
  title: 'Test title',
  tags: ['a', 'b'],
  created: '2026-01-01T00:00:00.000Z',
  updated: '2026-01-01T00:00:00.000Z',
  links: ['other-id'],
  source: 'test',
  content: 'Body line.\n\nSecond paragraph.',
  file: 'memories/test-file.md',
};

test('serialize → parse round-trips all fields', () => {
  const text = serializeMemory(base);
  const parsed = parseMemory(text, 'memories/test-file.md');
  assert.equal(parsed.title, 'Test title');
  assert.deepEqual(parsed.tags, ['a', 'b']);
  assert.equal(parsed.created, '2026-01-01T00:00:00.000Z');
  assert.equal(parsed.updated, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(parsed.links, ['other-id']);
  assert.equal(parsed.source, 'test');
  assert.equal(parsed.content, 'Body line.\n\nSecond paragraph.');
  assert.equal(parsed.id, 'test-file');
});

test('ISO timestamps in the title survive the round-trip as a string', () => {
  const mem: Memory = { ...base, title: '2024-11-05T00:00:00.000Z' };
  const parsed = parseMemory(serializeMemory(mem), 'memories/test-file.md');
  assert.equal(parsed.title, '2024-11-05T00:00:00.000Z');
});

test('legacy unquoted-timestamp titles are coerced to ISO strings', () => {
  const raw = '---\ntitle: 2024-11-05T00:00:00.000Z\ntags: []\n---\nbody\n';
  const parsed = parseMemory(raw, 'memories/legacy.md');
  assert.equal(parsed.title, '2024-11-05T00:00:00.000Z');
});

test('extra frontmatter keys are preserved across a round-trip', () => {
  const raw = '---\ntitle: Custom\ntags: [x]\ncreated: "2026-01-01T00:00:00.000Z"\nupdated: "2026-01-01T00:00:00.000Z"\nowner: bob\ncustom-field: keepme\n---\n\nbody\n';
  const { memory, extra } = parseMemoryWithMeta(raw, 'memories/custom.md');
  assert.equal(memory.title, 'Custom');
  assert.equal(extra.owner, 'bob');
  assert.equal(extra['custom-field'], 'keepme');
  const serialized = serializeMemory(memory);
  const { memory: reparsed, extra: reextra } = parseMemoryWithMeta(serialized, 'memories/custom.md');
  assert.equal(reparsed.title, 'Custom');
  assert.equal(reextra.owner, 'bob');
  assert.equal(reextra['custom-field'], 'keepme');
});

test('missing frontmatter: date/title derive from filename or content', () => {
  const { memory, derived } = parseMemoryWithMeta('# My H1\n\nsome body\n', 'memories/my-h1.md');
  assert.equal(derived.title, true);
  assert.equal(memory.title, 'My H1');
});

test('no-frontmatter content parses as plain content', () => {
  const { memory } = parseMemoryWithMeta('just some body text\nno frontmatter\n', 'memories/notes.md');
  assert.equal(memory.content, 'just some body text\nno frontmatter');
  assert.equal(memory.id, 'notes');
});

test('invalid frontmatter YAML throws a readable error', () => {
  assert.throws(
    () => parseMemory('---\ntitle: [unclosed\n---\nbody\n', 'memories/broken.md'),
    /frontmatter/i,
  );
});

test('unclosed opening fence is treated as content, not data loss', () => {
  const { memory } = parseMemoryWithMeta('---\ntitle: not closed\ncontent\n', 'memories/loose.md');
  assert.equal(memory.content.trim(), '---\ntitle: not closed\ncontent');
});
