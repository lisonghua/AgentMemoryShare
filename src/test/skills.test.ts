import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SkillQualityChecker, SKILL_LIMITS } from '../skills/checker.js';
import { loadSkillSpec, ensureSkillSpec, writeSkillSpec, skillSpecFile } from '../skills/paths.js';
import { renderSkillSpec } from '../skills/spec.js';
import { resolveAgentmemoryPaths } from '../agentmemory/paths.js';

test('checker rejects empty title and content', () => {
  const c = new SkillQualityChecker();
  const r1 = c.check({ title: '', content: 'some long content that is definitely long enough here' });
  assert.equal(r1.ok, false);
  assert.ok(r1.errors.some((e) => e.includes('title')));

  const r2 = c.check({ title: 'Good title', content: '' });
  assert.equal(r2.ok, false);
  assert.ok(r2.errors.some((e) => e.includes('content')));

  const r3 = c.check({ title: '   ', content: '   ' });
  assert.equal(r3.ok, false);
  assert.ok(r3.errors.some((e) => e.includes('title')));
  assert.ok(r3.errors.some((e) => e.includes('content')));
});

test('checker rejects too-short title and too-long content', () => {
  const c = new SkillQualityChecker();
  const short = c.check({ title: 'ab', content: 'enough content here' });
  assert.equal(short.ok, false);
  assert.ok(short.errors.some((e) => e.includes('too short')));

  const long = c.check({ title: 'A good title', content: 'x'.repeat(SKILL_LIMITS.MAX_CONTENT_CHARS + 1) });
  assert.equal(long.ok, false);
  assert.ok(long.errors.some((e) => e.includes('too long')));
});

test('checker accepts a valid draft and warns on thin content / missing tags', () => {
  const c = new SkillQualityChecker();
  const r = c.check({ title: 'Reasonable draft', content: 'short', tags: [] });
  assert.equal(r.ok, true);
  assert.ok(r.warnings.some((w) => w.includes('thin')));
  assert.ok(r.warnings.some((w) => w.includes('no tags')));
});

test('checker rejects invalid tags and excess tags', () => {
  const c = new SkillQualityChecker();
  const invalid = c.check({ title: 'T'.repeat(10), content: 'c', tags: ['bad tag!', 'also spaces'] });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.some((e) => e.includes('invalid tag')));

  const tooMany = c.check({ title: 'T'.repeat(10), content: 'c', tags: Array.from({ length: SKILL_LIMITS.MAX_TAGS + 1 }, (_, i) => `tag${i}`) });
  assert.equal(tooMany.ok, false);
  assert.ok(tooMany.errors.some((e) => e.includes('too many tags')));
});

test('checker accepts Chinese tags and slash-style tags', () => {
  const c = new SkillQualityChecker();
  const r = c.check({ title: '架构决策', content: 'c', tags: ['架构', 'a/b', 'v1.2', 'snake_case'] });
  assert.equal(r.ok, true);
});

test('assert throws on failure', () => {
  const c = new SkillQualityChecker();
  assert.throws(() => c.assert({ title: '', content: '' }), /Quality check failed/);
  assert.doesNotThrow(() => c.assert({ title: 'Valid title', content: 'done', tags: ['ok'] }));
});

test('skill spec file lifecycle', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ams-spec-'));
  try {
    const root = join(dir, '.memory');
    const paths = resolveAgentmemoryPaths(root);
    // ensure → file exists
    const file = ensureSkillSpec(paths, renderSkillSpec(paths), false);
    assert.equal(file, skillSpecFile(paths));
    assert.ok(existsSync(file));
    const content = loadSkillSpec(paths);
    assert.ok(content);
    assert.match(content!, /name: memory-shared-skill/);
    assert.match(content!, /Shared Memory — Skill Spec/);

    // ensure is idempotent (does not overwrite)
    writeSkillSpec(paths, 'custom spec');
    const again = ensureSkillSpec(paths, renderSkillSpec(paths), false);
    assert.ok(again);
    assert.equal(loadSkillSpec(paths), 'custom spec');

    // force overwrites
    ensureSkillSpec(paths, 'fresh spec', true);
    assert.equal(loadSkillSpec(paths), 'fresh spec');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('renderSkillSpec embeds store root and sections', () => {
  const paths = resolveAgentmemoryPaths(join(tmpdir(), '.memory'));
  const spec = renderSkillSpec(paths);
  assert.match(spec, /store: /);
  assert.match(spec, /## Where things live/);
  assert.match(spec, /## Roles/);
  assert.match(spec, /## Quality gate/);
  assert.match(spec, /## Hook events/);
});
