import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * Guards that the two README files stay in sync:
 *   - identical heading-level structure
 *   - identical code-block count and table-row count
 *   - identical ordered set of MCP tool names
 *   - identical ordered set of CLI subcommands
 *   - both reference each other (so the pair can never silently drift)
 */
const en = readFileSync('README.md', 'utf8');
const zh = readFileSync('README.zh.md', 'utf8');

function headings(md: string): number[] {
  return [...md.matchAll(/^(#{1,6})\s/gm)].map((m) => m[1].length);
}

function fencedBlocks(md: string): number {
  return (md.match(/^```/gm) ?? []).length / 2;
}

function tableRows(md: string): number {
  return (md.match(/^\|/gm) ?? []).length;
}

function toolNames(md: string): string[] {
  const matches = [...md.matchAll(/`((?:memory|task|handoff|lock|skill)_[a-z_]+)`/g)].map((m) => m[1]);
  return [...new Set(matches)];
}

function cliSubcommands(md: string): string[] {
  const matches = [...md.matchAll(/agentmemory\s+([a-z][a-z0-9-]*)/g)].map((m) => m[1]);
  return [...new Set(matches)];
}

function hookEvents(md: string): string[] {
  const matches = [...md.matchAll(/session-start|pre-compact|session-end/g)].map((m) => m[0]);
  return [...new Set(matches)];
}

function hookConfigEvents(md: string): string[] {
  const matches = [...md.matchAll(/SessionStart|PreCompact|Stop/g)].map((m) => m[0]);
  return [...new Set(matches)];
}

test('README.md and README.zh.md have the same heading structure', () => {
  assert.deepEqual(headings(zh), headings(en), 'heading levels must match between README.md and README.zh.md');
});

test('both files have the same code block count and table row count', () => {
  assert.equal(fencedBlocks(zh), fencedBlocks(en), 'code block count differs');
  assert.equal(tableRows(zh), tableRows(en), 'table row count differs');
});

test('both files document the same MCP tools', () => {
  const enTools = toolNames(en);
  const zhTools = toolNames(zh);
  assert.deepEqual(zhTools, enTools, 'MCP tool names differ');
  assert.ok(enTools.length >= 24, `expected at least 24 tools, got ${enTools.length}`);
});

test('both files document the same CLI subcommands', () => {
  const enCmds = cliSubcommands(en);
  const zhCmds = cliSubcommands(zh);
  assert.deepEqual(zhCmds, enCmds, 'CLI subcommands differ');
  assert.ok(enCmds.includes('install-hooks'));
  assert.ok(enCmds.includes('hook'));
  assert.ok(enCmds.includes('skills'));
});

test('both files mention the same hook events and client config events', () => {
  assert.deepEqual(hookEvents(zh), hookEvents(en));
  assert.deepEqual(hookConfigEvents(zh), hookConfigEvents(en));
});

test('both READMEs link to each other', () => {
  assert.match(en, /README\.zh\.md/);
  assert.match(zh, /README\.md/);
});

test('both READMEs mention the storage paths', () => {
  for (const md of [en, zh]) {
    assert.match(md, /\.memory\//);
    assert.match(md, /\.agentmemory\//);
  }
});
