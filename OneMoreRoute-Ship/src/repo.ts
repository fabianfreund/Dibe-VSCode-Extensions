// What the checkout says about shipping: branch, version, clean, pushed, tagged, the release key.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_ENDPOINT = 'https://backend.gaming.dibe.agency';

/** The channel each branch ships to, as `CHANNELS` of scripts/ship.mjs has it. */
const CHANNELS = { development: 'development', staging: 'staging', master: 'latest' } as const;
export type Channel = (typeof CHANNELS)[keyof typeof CHANNELS];

export interface RepoState {
  root: string;
  branch: string;
  version: string;
  /** The version a ship of HEAD would publish on its channel (as scripts/version.mjs has it). */
  buildVersion: string;
  channel: Channel | null;
  release: boolean;
  dirty: string[];
  ahead: number;
  behind: number;
  /** No upstream branch, or it could not be read. */
  noUpstream: boolean;
  tagged: boolean;
  head: string;
  subject: string;
  hasKey: boolean;
  endpoint: string;
}

function git(root: string, ...args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile('git', args, { cwd: root, maxBuffer: 4 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out.toString().trim()))),
  );
}
const gitOr = (root: string, fallback: string, ...args: string[]) => git(root, ...args).catch(() => fallback);

export function isShipRepo(root: string): boolean {
  return existsSync(join(root, 'scripts', 'ship.mjs')) && existsSync(join(root, 'packages', 'client', 'src', 'versions.ts'));
}

export function readVersion(root: string): string {
  const text = readFileSync(join(root, 'packages', 'client', 'src', 'versions.ts'), 'utf8');
  return /version: '([^']+)'/.exec(text)?.[1] ?? '?';
}

/** The keys of `.env.release.local` (git ignores it), under what the environment already sets. */
export function releaseEnv(root: string): Record<string, string> {
  const env: Record<string, string> = {};
  const file = join(root, '.env.release.local');
  if (existsSync(file)) {
    for (const [, k, v] of readFileSync(file, 'utf8').matchAll(/^\s*([A-Z_][A-Z0-9_]*)=(.*)$/gm)) env[k] = v.trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  for (const k of ['DIBE_RELEASE_KEY', 'DIBE_ENDPOINT']) if (process.env[k]) env[k] = process.env[k]!;
  return env;
}

export function endpointOf(root: string, configured: string): string {
  return (configured || releaseEnv(root).DIBE_ENDPOINT || DEFAULT_ENDPOINT).replace(/\/+$/, '');
}

/** Reads the checkout; with `fetch`, asks GitHub first so that "pushed" is true of now. */
export async function readRepo(root: string, configuredEndpoint: string, fetch: boolean): Promise<RepoState> {
  const branch = await gitOr(root, '?', 'rev-parse', '--abbrev-ref', 'HEAD');
  if (fetch && branch !== '?' && branch !== 'HEAD') await gitOr(root, '', 'fetch', '--quiet', 'origin', branch);
  const [status, counts, tags, head, subject, at] = await Promise.all([
    gitOr(root, '', 'status', '--porcelain'),
    git(root, 'rev-list', '--left-right', '--count', `HEAD...origin/${branch}`).catch(() => null),
    gitOr(root, '', 'tag', '--points-at', 'HEAD'),
    gitOr(root, '', 'rev-parse', '--short', 'HEAD'),
    gitOr(root, '', 'log', '-1', '--format=%s'),
    gitOr(root, '0', 'log', '-1', '--format=%ct'),
  ]);
  const version = readVersion(root);
  const release = branch === 'master';
  const channel: Channel | null = Object.hasOwn(CHANNELS, branch) ? CHANNELS[branch as keyof typeof CHANNELS] : null;
  const stamp = new Date(Number(at) * 1000).toISOString().replace(/\D/g, '').slice(0, 14);
  const [ahead, behind] = counts ? counts.split(/\s+/).map(Number) : [0, 0];
  return {
    root,
    branch,
    version,
    // As buildVersion of scripts/version.mjs: staging is a beta, the rest of the work a dev build.
    buildVersion: release ? version : `${version}-${channel === 'staging' ? 'beta' : 'dev'}.${stamp}`,
    channel,
    release,
    dirty: status ? status.split('\n').filter(Boolean) : [],
    ahead,
    behind,
    noUpstream: counts === null,
    tagged: tags.split('\n').includes(`v${version}`),
    head,
    subject,
    hasKey: !!releaseEnv(root).DIBE_RELEASE_KEY,
    endpoint: endpointOf(root, configuredEndpoint),
  };
}
