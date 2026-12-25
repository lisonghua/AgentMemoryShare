#!/usr/bin/env node
// Cross-platform test runner: pass the compiled test files explicitly so the
// shell's glob expansion is never needed (Windows cmd does not expand `*`).
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const testDir = fileURLToPath(new URL('../dist-test/test/', import.meta.url));
let files;
try {
  files = readdirSync(testDir).filter((f) => f.endsWith('.test.js')).sort();
} catch (err) {
  console.error(`run-tests: cannot read test dir ${testDir}: ${err.message}`);
  process.exit(1);
}
if (files.length === 0) {
  console.error(`run-tests: no .test.js files found in ${testDir}`);
  process.exit(1);
}
const args = ['--test', ...files.map((f) => join(testDir, f))];
const child = spawnSync(process.execPath, args, { stdio: 'inherit' });
process.exit(child.status ?? 1);
