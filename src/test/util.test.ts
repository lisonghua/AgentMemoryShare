import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify, tokenize, fileToId, normalizeTags, containsWholeToken, deriveTitle, escapeRegExp } from '../util.js';

test('slugify keeps ASCII slugs', () => {
  assert.equal(slugify('Hello, World! 123'), 'hello-world-123');
  assert.equal(slugify('a/b\\c:d*e?f'), 'a-b-c-d-e-f');
});

test('slugify keeps CJK characters (no more untitled collapse)', () => {
  assert.equal(slugify('决策一'), '决策一');
  assert.equal(slugify('架构决策记录'), '架构决策记录');
  assert.equal(slugify('使用 Postgres 做持久化'), '使用-postgres-做持久化');
});

test('slugify reserves Windows reserved names and strips unsafe chars', () => {
  assert.equal(slugify('con'), 'memory-con');
  assert.equal(slugify('PRN'), 'memory-prn');
  assert.equal(slugify('a<b>c:d"e/f\\g|h?i*j'), 'a-b-c-d-e-f-g-h-i-j');
});

test('slugify falls back to untitled', () => {
  assert.equal(slugify('!!!'), 'untitled');
  assert.equal(slugify(''), 'untitled');
});

test('tokenize emits CJK 2-grams and ASCII words', () => {
  const tokens = tokenize('架构设计文档');
  assert.ok(tokens.includes('架构'));
  assert.ok(tokens.includes('构设'));
  assert.ok(tokens.includes('设计'));
  const mixed = tokenize('use Redis 缓存');
  assert.ok(mixed.includes('redis'));
  assert.ok(mixed.includes('缓存'));
});

test('tokenize drops single-char ASCII words', () => {
  const tokens = tokenize('i am a test');
  assert.ok(!tokens.includes('i'));
  assert.ok(!tokens.includes('a'));
  assert.ok(tokens.includes('test'));
});

test('fileToId strips the memories prefix and extension', () => {
  assert.equal(fileToId('memories/a/b.md'), 'a/b');
  assert.equal(fileToId('memories\\a\\b.md'), 'a/b'); // Windows separators normalized
  assert.equal(fileToId('memories/x.md'), 'x');
});

test('normalizeTags trims, lowercases, strips #, dedupes', () => {
  assert.deepEqual(normalizeTags([' Foo', 'foo', '#Bar', '']), ['foo', 'bar']);
  assert.deepEqual(normalizeTags(undefined), []);
});

test('containsWholeToken boundaries work for CJK and ASCII', () => {
  assert.equal(containsWholeToken('架构设计文档', '架构'), false); // embedded in a longer CJK run
  assert.equal(containsWholeToken('使用 架构 记忆', '架构'), true); // isolated token
  assert.equal(containsWholeToken('use postgres here', 'postgres'), true);
  assert.equal(containsWholeToken('postgres-db', 'postgres'), true); // '-' is not a word char
  assert.equal(containsWholeToken('postgres2 here', 'postgres'), false); // followed by alnum
});

test('deriveTitle prefers H1 heading', () => {
  assert.equal(deriveTitle('# My Title\n\nbody', 'x.md'), 'My Title');
  assert.equal(deriveTitle('no heading here', 'x.md'), 'X');
});

test('escapeRegExp escapes special characters', () => {
  assert.equal(escapeRegExp('a.b*c'), 'a\\.b\\*c');
});
