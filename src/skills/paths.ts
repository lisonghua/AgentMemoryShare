/**
 * Paths + IO for the Shared Memory Skill spec file.
 *
 * The skill spec lives at `<agentmemory>/skills/memory-skill.md` — a plain
 * markdown file agents read to learn how the system works.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import type { AgentmemoryPaths } from '../agentmemory/paths.js';
import { atomicWriteFile } from '../file-utils.js';

/** Absolute path of the skill spec file (may not exist yet). */
export function skillSpecFile(paths: AgentmemoryPaths): string {
  return paths.skillSpecFile;
}

/** Read the spec. Returns undefined if missing. */
export function loadSkillSpec(paths: AgentmemoryPaths): string | undefined {
  const file = skillSpecFile(paths);
  if (!existsSync(file)) return undefined;
  return readFileSync(file, 'utf8');
}

/** Create the skills directory and (optionally) overwrite the spec. */
export function writeSkillSpec(paths: AgentmemoryPaths, content: string): string {
  mkdirSync(paths.skillsDir, { recursive: true });
  const file = skillSpecFile(paths);
  atomicWriteFile(file, content);
  return file;
}

/**
 * Ensure the skill spec exists — write the default if missing, keep
 * existing content otherwise. Returns the file path.
 *
 * @param force  When true, overwrite existing content too.
 */
export function ensureSkillSpec(paths: AgentmemoryPaths, defaultContent: string, force = false): string {
  const file = skillSpecFile(paths);
  if (!force && existsSync(file)) return file;
  return writeSkillSpec(paths, defaultContent);
}
