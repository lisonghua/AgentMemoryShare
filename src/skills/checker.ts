/**
 * Skill Quality Checker — the gate for the Shared Memory Skill spec
 * (`.agentmemory/skills/memory-skill.md`) and for any durable memory draft.
 *
 * The checker never mutates anything; it only reports. A draft is "ok" when
 * it has a non-empty, bounded title and a non-empty, bounded content and a
 * bounded, valid tag list. Short content / missing tags / very long content
 * produce warnings (never hard errors) so that P1 memories written before
 * this gate existed keep working.
 */
export const SKILL_LIMITS = {
  MIN_TITLE_CHARS: 3,
  MAX_TITLE_CHARS: 200,
  /** Content shorter than this produces a warning (not an error). */
  THIN_CONTENT_CHARS: 200,
  MAX_CONTENT_CHARS: 10_000,
  MAX_TAGS: 20,
  MAX_TAG_CHARS: 50,
} as const;

export const TAG_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}._/-]*$/u;

export interface SkillCheckInput {
  title?: string;
  content?: string;
  tags?: string[];
}

export interface SkillCheckResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export class SkillQualityChecker {
  check(input: SkillCheckInput): SkillCheckResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    const title = typeof input.title === 'string' ? input.title.trim() : '';
    const content = typeof input.content === 'string' ? input.content.trim() : '';
    const tags = Array.isArray(input.tags) ? input.tags.map((t) => (typeof t === 'string' ? t.trim() : '')).filter(Boolean) : [];

    // Title
    if (!title) {
      errors.push('title is required and must not be blank');
    } else {
      if (title.length < SKILL_LIMITS.MIN_TITLE_CHARS) {
        errors.push(`title too short (${title.length} chars, min ${SKILL_LIMITS.MIN_TITLE_CHARS})`);
      }
      if (title.length > SKILL_LIMITS.MAX_TITLE_CHARS) {
        errors.push(`title too long (${title.length} chars, max ${SKILL_LIMITS.MAX_TITLE_CHARS})`);
      }
    }

    // Content
    if (!content) {
      errors.push('content is required and must not be blank');
    } else {
      if (content.length < SKILL_LIMITS.THIN_CONTENT_CHARS) {
        warnings.push(`content is thin (${content.length} chars; consider ≥ ${SKILL_LIMITS.THIN_CONTENT_CHARS})`);
      }
      if (content.length > SKILL_LIMITS.MAX_CONTENT_CHARS) {
        errors.push(`content too long (${content.length} chars, max ${SKILL_LIMITS.MAX_CONTENT_CHARS})`);
      }
    }

    // Tags
    if (tags.length > SKILL_LIMITS.MAX_TAGS) {
      errors.push(`too many tags (${tags.length}, max ${SKILL_LIMITS.MAX_TAGS})`);
    }
    if (tags.length === 0) {
      warnings.push('no tags — consider tagging this for recall');
    }
    for (const tag of tags) {
      if (tag.length > SKILL_LIMITS.MAX_TAG_CHARS) {
        errors.push(`tag too long (${tag.length} chars, max ${SKILL_LIMITS.MAX_TAG_CHARS}): "${tag.slice(0, 40)}…"`);
        continue;
      }
      if (!TAG_PATTERN.test(tag)) {
        errors.push(`invalid tag "${tag}" — must start with a letter/digit and contain only letters, digits, . _ / -`);
      }
    }

    return { ok: errors.length === 0, errors, warnings };
  }

  /** Throw on failure — same as check() but as a guard for CLI/server paths. */
  assert(input: SkillCheckInput): SkillCheckResult {
    const result = this.check(input);
    if (!result.ok) {
      throw new Error(`Quality check failed: ${result.errors.join('; ')}`);
    }
    return result;
  }
}

export const skillQualityChecker = new SkillQualityChecker();
