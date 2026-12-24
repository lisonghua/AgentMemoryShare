/**
 * Handoff record: a Markdown "contract" between two agents (or a session and
 * the next one). Stored at `.agentmemory/handoffs/current.md` + a timestamped
 * snapshot in `history/`.
 *
 * Markdown, not JSON, because a handoff is read by humans and pasted into
 * agent messages: it must be scannable, diffable, and injectable into a chat.
 */
import type { AgentId } from '../tasks/types.js';

export interface HandoffFrontmatter {
  /** Who produced this handoff. */
  agent: AgentId | string;
  /** The agent this handoff replaces (optional). */
  createdFrom?: string;
  /** ISO timestamp of creation. */
  timestamp: string;
  /** Related task ids (optional). */
  tasks?: string[];
  /** Free-form status note (e.g. "in-progress"). */
  status: string;
}

export interface HandoffSections {
  /** Current state narrative. */
  currentState: string;
  completed: string[];
  open: string[];
  files: string[];
  next: string[];
}

export interface HandoffRecord extends HandoffFrontmatter {
  sections: HandoffSections;
  /** Store-relative path of the backing file. */
  file: string;
}

export interface CreateHandoffInput {
  agent: string;
  createdFrom?: string;
  tasks?: string[];
  status?: string;
  currentState?: string;
  completed?: string[];
  open?: string[];
  files?: string[];
  next?: string[];
}

export interface UpdateHandoffInput extends Partial<Omit<CreateHandoffInput, 'createdFrom'>> {}

export const HANDOFF_SECTION_TITLES = ['当前状态', '已完成', '未完成', '修改文件', '下一步'] as const;
export const HANDOFF_SECTION_ALIASES: Record<string, keyof HandoffSections> = {
  '当前状态': 'currentState',
  '已完成': 'completed',
  '未完成': 'open',
  '修改文件': 'files',
  '下一步': 'next',
};

/** Maximum section sizes to keep the file bounded. */
export const HANDOFF_MAX_SECTION_ITEMS = 50;
export const HANDOFF_MAX_SECTION_CHARS = 2_000;
