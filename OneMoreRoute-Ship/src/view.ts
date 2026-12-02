// The Ship window, an editor tab: the checkout, a ship form, the run, and the builds on the backend. State goes to the webview whole.
import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { Builds, readBuilds } from './backend';
import { RepoState, endpointOf, readRepo, releaseEnv } from './repo';
import { ShipOptions, Shipper } from './ship';

type FromView =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'ship'; options: ShipOptions }
  | { type: 'cancel' }
  | { type: 'terminal' }
  | { type: 'log' }
  | { type: 'popout' }
  | { type: 'copy'; text: string };

export const PANEL = 'omrShip.window';

export class ShipView implements vscode.WebviewPanelSerializer {
  private panel?: vscode.WebviewPanel;
  private repo: RepoState | null = null;
  private repoError = '';
  private builds: Builds | null = null;
  private buildsError = '';
  private buildsLoading = false;
  private buildsAt = 0;
  private readonly shipper: Shipper;
  private pending?: NodeJS.Timeout;

  constructor(private readonly ctx: vscode.ExtensionContext, private readonly root: string, private readonly log: vscode.OutputChannel) {
    this.shipper = new Shipper(() => this.post(), (line) => log.appendLine(line));
  }

  /** Opens the tab, or brings it forward; `ownWindow` moves it into a VS Code window of its own. */
  async open(ownWindow = false): Promise<void> {
    if (this.panel) this.panel.reveal(undefined, false);
    else this.attach(vscode.window.createWebviewPanel(PANEL, 'Ship', vscode.ViewColumn.Active, { retainContextWhenHidden: true }));
    if (ownWindow) await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
  }

  /** A tab VS Code kept open over a reload. */
  async deserializeWebviewPanel(panel: vscode.WebviewPanel): Promise<void> {
    this.attach(panel);
  }

  private attach(panel: vscode.WebviewPanel): void {
    this.panel?.dispose();
    this.panel = panel;
    const media = vscode.Uri.joinPath(this.ctx.extensionUri, 'media');
    panel.title = 'Ship';
    panel.iconPath = vscode.Uri.joinPath(media, 'ship.svg');
    panel.webview.options = { enableScripts: true, localResourceRoots: [media] };
    panel.webview.html = this.html(panel.webview, media);
    panel.webview.onDidReceiveMessage((m: FromView) => this.handle(m));
    panel.onDidChangeViewState(() => { if (panel.visible) void this.refreshRepo(false); });
    panel.onDidDispose(() => { if (this.panel === panel) this.panel = undefined; });
  }

  private config() {
    const c = vscode.workspace.getConfiguration('omrShip');
    return { endpoint: c.get<string>('endpoint', ''), limit: c.get<number>('buildsLimit', 25) };
  }

  /** Reads the checkout again, and the builds unless a ship is running (its output is what matters then). */
  async refresh(fetch = true): Promise<void> {
    await Promise.all([this.refreshRepo(fetch), this.shipper.active ? Promise.resolve() : this.refreshBuilds()]);
  }

  async refreshRepo(fetch: boolean): Promise<void> {
    try {
      this.repo = await readRepo(this.root, this.config().endpoint, fetch);
      this.repoError = '';
    } catch (e) {
      this.repoError = (e as Error).message;
    }
    this.post();
  }

  /** A change in the checkout (a commit, a switch, an edit of versions.ts): read it again shortly, without asking GitHub. */
  soon(): void {
    clearTimeout(this.pending);
    this.pending = setTimeout(() => void this.refreshRepo(false), 400);
  }

  async refreshBuilds(): Promise<void> {
    const key = releaseEnv(this.root).DIBE_RELEASE_KEY;
    if (!key) { this.buildsError = 'No DIBE_RELEASE_KEY in .env.release.local or the environment.'; this.post(); return; }
    this.buildsLoading = true;
    this.post();
    try {
      const { endpoint, limit } = this.config();
      this.builds = await readBuilds(endpointOf(this.root, endpoint), key, limit);
      this.buildsError = '';
      this.buildsAt = Date.now();
    } catch (e) {
      this.buildsError = (e as Error).message;
    }
    this.buildsLoading = false;
    this.post();
  }

  private async handle(m: FromView): Promise<void> {
    switch (m.type) {
      case 'ready': this.post(); return void this.refresh(true);
      case 'refresh': return void this.refresh(true);
      case 'ship': return void this.ship(m.options);
      case 'cancel': return void this.cancel();
      case 'terminal': return void vscode.commands.executeCommand('omrShip.openTerminal');
      case 'log': return this.log.show(true);
      case 'popout': return void this.open(true);
      case 'copy': await vscode.env.clipboard.writeText(m.text); vscode.window.setStatusBarMessage('Copied', 1500); return;
    }
  }

  async ship(asked: ShipOptions): Promise<void> {
    // The systems go into a shell command line: only the names ship.mjs knows, in its order.
    const options: ShipOptions = { platforms: ['mac', 'win', 'linux'].filter((p) => asked.platforms?.includes(p)), downloads: asked.downloads === true };
    await this.refreshRepo(true);
    const r = this.repo;
    if (!r) return;
    const blocked = blockers(r, this.builds);
    if (blocked.length) { void vscode.window.showErrorMessage(`Not ready to ship: ${blocked.join(' ')}`); return; }
    if (!options.platforms.length) { void vscode.window.showErrorMessage('Pick at least one system.'); return; }
    const what = [
      `the desktop app (${options.platforms.join(', ')}) on the channel ${r.channel}`,
      ...(r.release ? ['itch.io html'] : []),
      ...(r.release && options.downloads ? ['itch.io downloads'] : []),
    ];
    const go = await vscode.window.showWarningMessage(
      `Ship ${r.branch} ${r.buildVersion}?`,
      { modal: true, detail: `Sends ${what.join(', ')}. Builds go up as drafts and are published together at the end.\n\nCommit ${r.head}: ${r.subject}` },
      'Ship',
    );
    if (go !== 'Ship') return;
    this.log.clear();
    try {
      this.shipper.start(this.root, r.branch, r.buildVersion, options, releaseEnv(this.root));
    } catch (e) {
      void vscode.window.showErrorMessage((e as Error).message);
      return;
    }
    const run = this.shipper.run!;
    const done = new Promise<void>((resolve) => {
      const t = setInterval(() => { if (run.state !== 'running') { clearInterval(t); resolve(); } }, 500);
    });
    await done;
    if (run.state === 'done') {
      void vscode.window.showInformationMessage(run.summary);
      void this.refresh(true);
    } else if (run.state === 'failed') {
      void vscode.window.showErrorMessage(run.summary, 'Show log').then((a) => a && this.log.show(true));
    }
  }

  async cancel(): Promise<void> {
    if (!this.shipper.active) return;
    const ok = await vscode.window.showWarningMessage('Stop the ship?', { modal: true, detail: 'Drafts already uploaded stay as drafts on the backend; nothing is published.' }, 'Stop');
    if (ok === 'Stop') this.shipper.cancel();
  }

  get running(): boolean {
    return this.shipper.active;
  }

  private post(): void {
    if (!this.panel) return;
    void this.panel.webview.postMessage({
      type: 'state',
      repo: this.repo,
      repoError: this.repoError,
      blockers: this.repo ? blockers(this.repo, this.builds) : [],
      run: this.shipper.run,
      builds: this.builds,
      buildsError: this.buildsError,
      buildsLoading: this.buildsLoading,
      buildsAt: this.buildsAt,
      limit: this.config().limit,
      project: vscode.workspace.name ?? 'OneMoreRoute',
    });
  }

  private html(webview: vscode.Webview, media: vscode.Uri): string {
    const nonce = randomBytes(16).toString('base64');
    const uri = (...p: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(media, ...p));
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${uri('codicons', 'codicon.css')}">
<link rel="stylesheet" href="${uri('view.css')}">
</head><body><div id="app"></div>
<script nonce="${nonce}" src="${uri('view.js')}"></script>
</body></html>`;
  }

  dispose(): void {
    clearTimeout(this.pending);
    this.shipper.dispose();
    this.panel?.dispose();
  }
}

/** What ship.mjs would refuse, said before it starts. */
export function blockers(r: RepoState, builds: Builds | null): string[] {
  const out: string[] = [];
  if (!r.channel) out.push(`${r.branch === 'development' ? 'development is not shipped: the cut takes it to staging.' : `Ship from staging or master, not ${r.branch}.`}`);
  if (r.dirty.length) out.push(`Commit first (${r.dirty.length} changed file${r.dirty.length > 1 ? 's' : ''}).`);
  if (r.noUpstream) out.push('No origin branch to compare with.');
  else if (r.ahead || r.behind) out.push(`Push or pull first (${r.ahead} ahead, ${r.behind} behind).`);
  if (r.release && !r.tagged) out.push(`Tag the release first: v${r.version} is not on this commit.`);
  if (!r.hasKey) out.push('No DIBE_RELEASE_KEY in .env.release.local.');
  // The backend takes no more files for a published version (ship.mjs, notPublished).
  if (builds?.builds.some((b) => b.channel === r.channel && b.version === r.buildVersion && b.status === 'published')) {
    out.push(`${r.buildVersion} is published already: ship a new commit, or bump the version in the interactive menu.`);
  }
  return out;
}
