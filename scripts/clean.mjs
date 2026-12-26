#!/usr/bin/env node
// Cross-platform clean: `rm -rf` does not exist in the default Windows cmd
// shell that npm uses for scripts, so remove the generated directories with
// Node itself. Idempotent — missing directories are fine.
// With arguments, removes those paths (relative to cwd) instead of the
// defaults; used by the test suite to exercise this script on a temp dir.
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const targets = args.length
  ? args.map((a) => resolve(a))
  : [join(root, 'dist'), join(root, 'dist-test')];

for (const target of targets) {
  rmSync(target, { recursive: true, force: true });
}
console.log(`clean: removed ${targets.join(', ')}`);
