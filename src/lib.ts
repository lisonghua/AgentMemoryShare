/** Public programmatic API for embedding the memory store in other tools. */
export { MemoryStore } from './store.js';
export { createServer, serveStdio } from './server.js';
export { searchMemories, makeExcerpt, toEntry } from './search.js';
export { parseMemory, parseMemoryWithMeta, serializeMemory } from './markdown.js';
export type { DerivedFields } from './markdown.js';
export {
  resolveStoreDir,
  fileToId,
  deriveTitle,
  slugify,
  normalizeTags,
  tokenize,
  containsWholeToken,
  countWholeToken,
  escapeRegExp,
} from './util.js';
export { atomicWriteFile, acquireStoreLock } from './file-utils.js';
export {
  installClient,
  installClients,
  configPathFor,
  defaultInvocation,
  ALL_CLIENTS,
  CLIENT_LABELS,
} from './config.js';
export type { ClientId, InstallOptions, InstallResult } from './config.js';
export type * from './types.js';
