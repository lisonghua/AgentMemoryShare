import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

/**
 * Home directory for codex's config. Respects the HOME env override so tests
 * (and callers) can redirect codex config resolution — on Windows, Node's
 * homedir() ignores $HOME, so we prefer it explicitly.
 */
export function codexHome(): string {
  return process.env.HOME || homedir();
}
import { pkgInfo } from './pkg.js';
import { resolveAgentmemoryPaths } from './agentmemory/paths.js';
import { hookScripts } from './hooks/scripts.js';
import { atomicWriteFile } from './file-utils.js';

export type ClientId = 'claude' | 'cursor' | 'copilot' | 'codex';

export const ALL_CLIENTS: ClientId[] = ['claude', 'cursor', 'copilot', 'codex'];

export interface InstallOptions {
  /** Project directory whose config files we write (defaults to cwd). */
  projectDir: string;
  /** Logical server name/key used in each client config. */
  serverName: string;
  /** The command to launch the server. */
  command: string;
  /** Arguments passed to the command. */
  args: string[];
  /** Optional env vars for the server process (e.g. MEMORY_MCP_ROOT). */
  env?: Record<string, string>;
}

export interface InstallResult {
  client: ClientId;
  file: string;
  action: 'created' | 'updated' | 'unchanged';
  backupFile?: string;
}

export const CLIENT_LABELS: Record<ClientId, string> = {
  claude: 'Claude Code',
  cursor: 'Cursor',
  copilot: 'GitHub Copilot (VS Code)',
  codex: 'Codex CLI',
};

/** Default invocation that works once the package is published. */
export function defaultInvocation(storeRoot?: string): Pick<InstallOptions, 'command' | 'args' | 'env'> {
  return {
    command: 'npx',
    args: ['-y', pkgInfo().name, 'serve'],
    env: storeRoot ? { MEMORY_MCP_ROOT: storeRoot } : undefined,
  };
}

/**
 * Install the MCP server into a single client's config.
 *
 * Safety guarantees:
 *  - The existing config is backed up to `<file>.bak` before it is touched.
 *  - Writes are atomic and the result is read back to verify it parses.
 *  - On failure the original config is restored.
 */

function writeJsonAtomic(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  atomicWriteFile(file, `${JSON.stringify(data, null, 2)}\n`);
}

function backupFile(file: string): string | undefined {
  if (!existsSync(file)) return undefined;
  const bak = `${file}.bak`;
  copyFileSync(file, bak);
  return bak;
}

function jsonClientEntry(opts: InstallOptions, withType: boolean): Record<string, unknown> {
  const entry: Record<string, unknown> = {};
  if (withType) entry.type = 'stdio';
  entry.command = opts.command;
  entry.args = opts.args;
  if (opts.env && Object.keys(opts.env).length) entry.env = opts.env;
  return entry;
}

function installJsonClient(
  client: ClientId,
  file: string,
  rootKey: 'mcpServers' | 'servers',
  withType: boolean,
  opts: InstallOptions,
): InstallResult {
  const original = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  const existed = original !== undefined;
  const backupFilePath = backupFile(file);

  try {
    const config = original !== undefined ? (JSON.parse(original) as Record<string, any>) : {};
    if (config === null || typeof config !== 'object' || Array.isArray(config)) {
      throw new Error(`Existing ${file} is not a JSON object`);
    }
    const before = JSON.stringify((config[rootKey] as any)?.[opts.serverName] ?? null);
    config[rootKey] = config[rootKey] ?? {};
    if (config[rootKey] === null || typeof config[rootKey] !== 'object' || Array.isArray(config[rootKey])) {
      throw new Error(`Existing ${file} has a non-object "${rootKey}" section`);
    }
    (config[rootKey] as Record<string, unknown>)[opts.serverName] = jsonClientEntry(opts, withType);
    writeJsonAtomic(file, config);

    // Verify: the file must parse and contain the server entry.
    const verify = JSON.parse(readFileSync(file, 'utf8')) as Record<string, any>;
    if (!verify?.[rootKey]?.[opts.serverName]) {
      throw new Error(`Failed to verify the written ${file}`);
    }
    const after = JSON.stringify(verify?.[rootKey]?.[opts.serverName] ?? null);
    return {
      client,
      file,
      action: !existed ? 'created' : before === after ? 'unchanged' : 'updated',
      backupFile: backupFilePath,
    };
  } catch (err) {
    // Roll back to the original file (or remove the one we just wrote).
    try {
      if (original !== undefined) atomicWriteFile(file, original);
      else rmSync(file, { force: true });
    } catch { /* ignore */ }
    throw err;
  }
}

function normalizeNewlines(s: string): string {
  return s.replace(/\r\n/g, '\n');
}

/** Render the codex TOML block for our server. */
function codexBlock(opts: InstallOptions): string {
  const lines = [`[mcp_servers.${opts.serverName}]`];
  lines.push(`command = ${JSON.stringify(opts.command)}`);
  lines.push(`args = [${opts.args.map((a) => JSON.stringify(a)).join(', ')}]`);
  if (opts.env && Object.keys(opts.env).length) {
    const envInline = Object.entries(opts.env)
      .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
      .join(', ');
    lines.push(`env = { ${envInline} }`);
  }
  return lines.join('\n');
}

/**
 * Inject/replace our server block in codex's TOML config without a full TOML
 * parser. Line-based: the header must be an exact `[mcp_servers.<name>]` line
 * (not text inside a string or comment), and the block runs to the next line
 * starting with '[' (or EOF).
 */
function installCodex(file: string, opts: InstallOptions): InstallResult {
  const original = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  const existed = original !== undefined;
  let backupFilePath: string | undefined;

  try {
    const block = codexBlock(opts);
    const lines = (original ?? '').split('\n');
    const header = `[mcp_servers.${opts.serverName}]`;

    let start = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() === header) { start = i; break; }
    }

    let action: InstallResult['action'];
    let next: string;

    const joinParts = (before: string, blockText: string, after: string): string => {
      const b = before.trimEnd();
      const a = after.trimStart();
      return `${b ? b + '\n\n' : ''}${blockText}${a ? '\n\n' + a : ''}`;
    };

    if (start === -1) {
      next = joinParts(original ?? '', block, '');
      action = existed ? 'updated' : 'created';
    } else {
      let end = lines.length;
      for (let i = start + 1; i < lines.length; i++) {
        const t = lines[i].trim();
        if (t.startsWith('[')) { end = i; break; }
      }
      const before = lines.slice(0, start).join('\n');
      // Trim the leading blank lines of the following block; those blank
      // lines were between our block and the next section, not part of ours.
      const after = lines.slice(end).join('\n').trimStart();
      next = joinParts(before, block, after);
    }

    const finalContent = next.endsWith('\n') ? next : next + '\n';
    if (start !== -1 && normalizeNewlines(finalContent) === normalizeNewlines(original ?? '')) {
      return { client: 'codex', file, action: 'unchanged' };
    }
    action = start === -1 ? (existed ? 'updated' : 'created') : 'updated';

    backupFilePath = backupFile(file);
    mkdirSync(dirname(file), { recursive: true });
    atomicWriteFile(file, finalContent);

    // Verify: must still contain the server block.
    const verify = readFileSync(file, 'utf8');
    if (!verify.includes(header)) throw new Error(`Failed to verify the written ${file}`);

    return { client: 'codex', file, action, backupFile: backupFilePath };
  } catch (err) {
    try {
      if (original !== undefined) atomicWriteFile(file, original);
      else rmSync(file, { force: true });
      if (backupFilePath) rmSync(backupFilePath, { force: true });
    } catch { /* ignore */ }
    throw err;
  }
}

/** Compute the config file path for a client. */
export function configPathFor(client: ClientId, projectDir: string): string {
  switch (client) {
    case 'claude':
      return join(projectDir, '.mcp.json');
    case 'cursor':
      return join(projectDir, '.cursor', 'mcp.json');
    case 'copilot':
      return join(projectDir, '.vscode', 'mcp.json');
    case 'codex':
      return join(codexHome(), '.codex', 'config.toml');
  }
}

/** Install the MCP server into a single client's config. */
export function installClient(client: ClientId, opts: InstallOptions): InstallResult {
  const file = configPathFor(client, opts.projectDir);
  switch (client) {
    case 'claude':
      return installJsonClient('claude', file, 'mcpServers', false, opts);
    case 'cursor':
      return installJsonClient('cursor', file, 'mcpServers', false, opts);
    case 'copilot':
      return installJsonClient('copilot', file, 'servers', true, opts);
    case 'codex':
      return installCodex(file, opts);
  }
}

export function installClients(clients: ClientId[], opts: InstallOptions): InstallResult[] {
  return clients.map((c) => installClient(c, opts));
}

// --- lifecycle hooks -----------------------------------------------------------

export type HookPlatform = 'sh' | 'ps1';

export interface HookScriptResult {
  file: string;
  path: string;
  platform: HookPlatform;
}

export interface HookInstallResult {
  client: ClientId;
  action: 'created' | 'updated' | 'unchanged';
  file: string;
  backupFile?: string;
}

export interface HookInstallOptions {
  /** Project directory whose client config files we write. */
  projectDir: string;
  /** Absolute path to the .memory store directory (hooks bind to it). */
  storeRoot: string;
  /** Full CLI invocation used by hook scripts, e.g. ['npx', '-y', 'agentmemory-share']. */
  command: string[];
  /** Which clients to wire. Default: claude + codex. */
  clients?: ClientId[];
}

/** Platform-appropriate script extension for the current OS. */
export function hookPlatform(): HookPlatform {
  return process.platform === 'win32' ? 'ps1' : 'sh';
}

/**
 * Wrap a script path in the command claude/codex should run. Only used for
 * the generated scripts — the command references the absolute script path.
 */
export function claudeHookCommand(scriptPath: string): string {
  if (process.platform === 'win32') {
    return `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${scriptPath}"`;
  }
  return `sh "${scriptPath}"`;
}

export const HOOK_EVENT_TO_CONFIG: Record<string, { claude: string; codex: string }> = {
  'session-start': { claude: 'SessionStart', codex: 'session-start' },
  'pre-compact': { claude: 'PreCompact', codex: 'pre-compact' },
  'session-end': { claude: 'Stop', codex: 'session-end' },
};

export const HOOK_EVENTS = Object.keys(HOOK_EVENT_TO_CONFIG) as Array<keyof typeof HOOK_EVENT_TO_CONFIG>;

function configureScriptPath(scriptDir: string, event: string, platform: HookPlatform): string {
  const ext = platform === 'sh' ? '.sh' : '.ps1';
  return join(scriptDir, `${event}${ext}`);
}

/** Render the scripts directory layout + script contents. */
export function buildHooksScripts(options: {
  hooksDir: string;
  storeRoot: string;
  command: string[];
}): Array<{ file: string; path: string; content: string; platform: HookPlatform }> {
  return hookScripts({ ...options, platform: hookPlatform() }).map((s) => ({
    file: s.file,
    path: s.path,
    content: s.content,
    platform: s.platform,
  }));
}


/** Write the hook scripts. Returns the list of written script paths. */
export function writeHookScripts(options: {
  hooksDir: string;
  storeRoot: string;
  command: string[];
}): HookScriptResult[] {
  const { hooksDir } = options;
  mkdirSync(hooksDir, { recursive: true });
  const scripts = buildHooksScripts(options);
  for (const s of scripts) {
    atomicWriteFile(s.path, s.content);
    if (process.platform !== 'win32') {
      try {
        chmodSync(s.path, 0o755);
      } catch { /* best-effort */ }
    }
  }
  return scripts.map((s) => ({ file: s.file, path: s.path, platform: s.platform }));
}

/** Marker identifying entries we wrote in a client config. */
function isOurs(command: unknown, hooksDir: string): boolean {
  if (typeof command !== 'string') return false;
  return command.includes(hooksDir) || command.includes('agentmemory-share');
}

const SETTINGS_FILE = '.claude/settings.json';

/** Wire lifecycle hooks into Claude Code's .claude/settings.json. */
export function installClaudeHooks(projectDir: string, options: {
  storeRoot: string;
  hooksDir: string;
  command: string[];
}): HookInstallResult {
  const file = join(projectDir, SETTINGS_FILE);
  const original = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  const existed = original !== undefined;

  try {
    const config = original !== undefined ? (JSON.parse(original) as Record<string, any>) : {};
    if (config === null || typeof config !== 'object' || Array.isArray(config)) {
      throw new Error(`Existing ${file} is not a JSON object`);
    }
    const hooks = (config.hooks as Record<string, unknown>) ?? {};
    if (hooks === null || typeof hooks !== 'object' || Array.isArray(hooks)) {
      throw new Error(`Existing ${file} has a non-object "hooks" section`);
    }

    const platform = hookPlatform();
    for (const [event, cfg] of Object.entries(HOOK_EVENT_TO_CONFIG)) {
      const scriptPath = configureScriptPath(options.hooksDir, event, platform);
      const command = claudeHookCommand(scriptPath);
      const existing = (hooks[cfg.claude] as unknown[]) ?? [];
      const entries = Array.isArray(existing) ? existing.filter((e) => !isOurs((e as any)?.command, options.hooksDir)) : [];
      entries.push({ type: 'command', command });
      hooks[cfg.claude] = entries;
    }
    config.hooks = hooks;

    // Idempotent: identical content → no write, no backup, action 'unchanged'.
    const next = `${JSON.stringify(config, null, 2)}\n`;
    if (existed && normalizeNewlines(next) === normalizeNewlines(original ?? '')) {
      return { client: 'claude', file, action: 'unchanged' };
    }

    const backupFilePath = backupFile(file);
    mkdirSync(dirname(file), { recursive: true });
    writeJsonAtomic(file, config);

    // Verify
    const verify = JSON.parse(readFileSync(file, 'utf8')) as Record<string, any>;
    if (!verify?.hooks) throw new Error(`Failed to verify the written ${file}`);

    return { client: 'claude', file, action: !existed ? 'created' : 'updated', backupFile: backupFilePath };
  } catch (err) {
    try {
      if (original !== undefined) atomicWriteFile(file, original);
      else rmSync(file, { force: true });
    } catch { /* ignore */ }
    throw err;
  }
}

/** Wire lifecycle hooks into Codex's ~/.codex/config.toml. */
export function installCodexHooks(_projectDir: string, options: {
  storeRoot: string;
  hooksDir: string;
  command: string[];
}): HookInstallResult {
  const file = join(codexHome(), '.codex', 'config.toml');
  const original = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  const existed = original !== undefined;

  try {
    const platform = hookPlatform();
    const lines: string[] = [];
    for (const [event, cfg] of Object.entries(HOOK_EVENT_TO_CONFIG)) {
      const scriptPath = configureScriptPath(options.hooksDir, event, platform);
      const command = claudeHookCommand(scriptPath);
      // Remove any existing [hooks.<name>] blocks we wrote.
      lines.push(`[hooks.${cfg.codex}]`);
      lines.push(`command = ${JSON.stringify(command)}`);
      lines.push('');
    }
    const block = lines.join('\n').trimEnd() + '\n';

    const originalLines = (original ?? '').split('\n');
    const out: string[] = [];

    // Strip stale hook blocks (ours and their sub-tables) from the original.
    let i = 0;
    const hookHeaders = new Set(Object.values(HOOK_EVENT_TO_CONFIG).map((c) => `[hooks.${c.codex}]`));
    while (i < originalLines.length) {
      const t = originalLines[i].trim();
      if (hookHeaders.has(t)) {
        // Skip until the next line starting with '[' or EOF.
        i++;
        while (i < originalLines.length && !originalLines[i].trim().startsWith('[')) i++;
        continue;
      }
      out.push(originalLines[i]);
      i++;
    }
    // Trim trailing blank lines, then append our blocks.
    while (out.length && !out[out.length - 1].trim()) out.pop();
    const before = out.join('\n');
    const next = `${before ? before + '\n\n' : ''}${block.trimEnd()}`;
    const finalContent = next.endsWith('\n') ? next : next + '\n';
    if (normalizeNewlines(finalContent) === normalizeNewlines(original ?? '')) {
      return { client: 'codex', file, action: 'unchanged' };
    }

    const backupFilePath = backupFile(file);
    mkdirSync(dirname(file), { recursive: true });

    atomicWriteFile(file, finalContent);

    const verify = readFileSync(file, 'utf8');
    for (const [, cfg] of Object.entries(HOOK_EVENT_TO_CONFIG)) {
      if (!verify.includes(`[hooks.${cfg.codex}]`)) throw new Error(`Failed to verify the written ${file}`);
    }

    const action = !existed ? 'created' : 'updated';
    return { client: 'codex', file, action, backupFile: backupFilePath };
  } catch (err) {
    try {
      if (original !== undefined) atomicWriteFile(file, original);
      else rmSync(file, { force: true });
    } catch { /* ignore */ }
    throw err;
  }
}

/** Atomically install the hook scripts + wire client configs. */
export function installHooks(options: HookInstallOptions): HookInstallResult[] {
  const { projectDir, storeRoot, command, clients } = options;
  const hooksDir = resolveAgentmemoryPaths(storeRoot).hooksDir;

  // 1) Write the hook scripts (idempotent overwrite).
  writeHookScripts({ hooksDir, storeRoot, command });

  // 2) Wire client configs.
  const results: HookInstallResult[] = [];
  const clientsToInstall = clients ?? (['claude', 'codex'] as ClientId[]);
  const installOpts = { storeRoot, hooksDir, command };
  if (clientsToInstall.includes('claude')) {
    results.push(installClaudeHooks(projectDir, installOpts));
  }
  if (clientsToInstall.includes('codex')) {
    results.push(installCodexHooks(projectDir, installOpts));
  }
  return results;
}
