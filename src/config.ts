import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { pkgInfo } from './pkg.js';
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
      return join(homedir(), '.codex', 'config.toml');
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
