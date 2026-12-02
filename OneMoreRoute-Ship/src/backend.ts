// The builds of the desktop app on the Dibe backend, read with the game's release key (never sent elsewhere).
export interface BuildFile { platform: string; arch: string; fileName: string; sizeBytes: number; downloadCount: number }
export interface Build {
  id: string;
  channel: string;
  version: string;
  notes: string | null;
  status: 'draft' | 'published' | 'archived';
  rolloutPercent: number;
  pinned: boolean;
  publishedAt: string | null;
  createdAt: string;
  platforms: string[];
  totalBytes: number;
  downloads: number;
  files: BuildFile[];
}
export interface Channel { name: string; keepLast: number; builds: number; published: number }
export interface Builds { feedUrl: string; builds: Build[]; channels: Channel[]; /** The newest published build of each channel. */ heads: Build[] }

async function get<T>(endpoint: string, key: string, path: string): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${endpoint}${path}`, { headers: { Authorization: `Bearer ${key}` }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${path}`);
    return (await res.json()) as T;
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('The backend did not answer in 15 s.');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function readBuilds(endpoint: string, key: string, limit: number): Promise<Builds> {
  const channels = await get<{ channels: Channel[] }>(endpoint, key, '/api/v1/builds/channels').catch(() => ({ channels: [] as Channel[] }));
  const names = channels.channels.length ? channels.channels.map((c) => c.name) : ['latest', 'development'];
  // A list per channel: the newest builds of all channels together would leave a quiet channel (latest) out.
  const lists = await Promise.all(names.map((c) => get<{ feedUrl: string; builds: Build[] }>(endpoint, key, `/api/v1/builds?channel=${encodeURIComponent(c)}&limit=${limit}`)));
  const slim = (b: Build): Build => ({
    id: b.id, channel: b.channel, version: b.version, notes: b.notes, status: b.status, rolloutPercent: b.rolloutPercent,
    pinned: b.pinned, publishedAt: b.publishedAt, createdAt: b.createdAt, platforms: b.platforms, totalBytes: b.totalBytes,
    downloads: b.downloads,
    files: (b.files ?? []).map((f) => ({ platform: f.platform, arch: f.arch, fileName: f.fileName, sizeBytes: f.sizeBytes, downloadCount: f.downloadCount })),
  });
  const builds = lists.flatMap((l) => l.builds.map(slim)).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const heads = names.map((c) => builds.find((b) => b.channel === c && b.status === 'published')).filter((b): b is Build => !!b);
  return {
    feedUrl: lists[0]?.feedUrl ?? '',
    builds,
    heads,
    channels: channels.channels.map((c) => ({ name: c.name, keepLast: c.keepLast, builds: c.builds, published: c.published })),
  };
}
