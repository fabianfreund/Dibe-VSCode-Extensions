import * as vscode from 'vscode';
import { isShipRepo } from './repo';
import { PANEL, ShipView } from './view';

export function activate(ctx: vscode.ExtensionContext): void {
  const root = vscode.workspace.workspaceFolders?.map((f) => f.uri.fsPath).find(isShipRepo);
  if (!root) return;
  void vscode.commands.executeCommand('setContext', 'omrShip.enabled', true);
  const log = vscode.window.createOutputChannel('OneMoreRoute Ship');
  const view = new ShipView(ctx, root, log);
  ctx.subscriptions.push(log, view, vscode.window.registerWebviewPanelSerializer(PANEL, view));

  ctx.subscriptions.push(
    vscode.commands.registerCommand('omrShip.open', () => view.open()),
    vscode.commands.registerCommand('omrShip.openWindow', () => view.open(true)),
    vscode.commands.registerCommand('omrShip.refresh', () => view.refresh(true)),
    vscode.commands.registerCommand('omrShip.showLog', () => log.show(true)),
    vscode.commands.registerCommand('omrShip.openTerminal', () => {
      const t = vscode.window.createTerminal({ name: 'Ship', cwd: root, iconPath: new vscode.ThemeIcon('rocket') });
      t.show();
      t.sendText('pnpm ship');
    }),
  );

  // The checkout changed: a commit, a switch, a push, an edit of the version.
  const watch = (glob: string) => {
    const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, glob));
    w.onDidChange(() => view.soon());
    w.onDidCreate(() => view.soon());
    w.onDidDelete(() => view.soon());
    ctx.subscriptions.push(w);
  };
  watch('.git/{HEAD,index,refs/heads/**,refs/remotes/origin/**,refs/tags/**}');
  watch('packages/client/src/versions.ts');
  watch('.env.release.local');
  ctx.subscriptions.push(vscode.window.onDidChangeWindowState((s) => { if (s.focused) view.soon(); }));

  // Always in the status bar: opens the Ship tab, and shows a ship running.
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  item.command = 'omrShip.open';
  item.tooltip = 'Open Ship';
  item.show();
  ctx.subscriptions.push(item);
  const tick = () => { item.text = view.running ? '$(sync~spin) Shipping…' : '$(rocket) Ship'; };
  tick();
  const timer = setInterval(tick, 1000);
  ctx.subscriptions.push({ dispose: () => clearInterval(timer) });
}

export function deactivate(): void {}
