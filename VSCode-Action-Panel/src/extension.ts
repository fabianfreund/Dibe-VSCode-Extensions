import * as vscode from "vscode";
import {
  ActionDefinition,
  LoadedActionData,
  MergedActionCategory,
  MergedActionDefinition,
  addUserAction,
  ensureActionPanelFiles,
  loadActionData,
  openActionPanelDirectory,
  removeGeneratedAction,
  removeUserAction,
  toId
} from "./model";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const currentVersion = getExtensionVersion(context);
  const installState = await updateInstallState(context, currentVersion);
  const treeProvider = new ActionPanelTreeProvider(installState);
  const treeView = vscode.window.createTreeView("actionPanel.sidebar", { treeDataProvider: treeProvider });

  context.subscriptions.push(
    treeView,
    vscode.commands.registerCommand("actionPanel.refresh", async () => {
      await treeProvider.refresh();
    }),
    vscode.commands.registerCommand("actionPanel.search", async () => {
      await showActionSearch();
    }),
    vscode.commands.registerCommand("actionPanel.openConfig", async () => {
      const workspaceFolder = getWorkspaceFolder();
      if (!workspaceFolder) {
        return;
      }

      await openActionPanelDirectory(workspaceFolder);
      await treeProvider.refresh();
    }),
    vscode.commands.registerCommand("actionPanel.addUserAction", async () => {
      const workspaceFolder = getWorkspaceFolder();
      if (!workspaceFolder) {
        return;
      }

      const categoryLabel = await vscode.window.showInputBox({
        prompt: "Category name",
        placeHolder: "Local"
      });

      if (!categoryLabel) {
        return;
      }

      const label = await vscode.window.showInputBox({
        prompt: "Action label",
        placeHolder: "npm install"
      });

      if (!label) {
        return;
      }

      const command = await vscode.window.showInputBox({
        prompt: "Shell command",
        placeHolder: "npm install"
      });

      if (!command) {
        return;
      }

      const workingDirectory = await vscode.window.showInputBox({
        prompt: "Working directory (optional, relative to workspace)",
        placeHolder: "."
      });

      const description = await vscode.window.showInputBox({
        prompt: "Description (optional)",
        placeHolder: "Install project dependencies"
      });

      const action: ActionDefinition = {
        id: toId(label),
        label,
        command,
        description: description || undefined,
        workingDirectory: workingDirectory || undefined
      };

      await addUserAction(workspaceFolder, action, categoryLabel);
      await treeProvider.refresh();
      vscode.window.showInformationMessage(`Added "${label}" to ${categoryLabel}.`);
    }),
    vscode.commands.registerCommand("actionPanel.runAction", async (action?: MergedActionDefinition) => {
      const target = getActionFromTreeSelection(treeView, action);
      if (!target) {
        return;
      }

      const workspaceFolder = getWorkspaceFolder();
      if (!workspaceFolder) {
        return;
      }

      const terminal = vscode.window.createTerminal({
        name: `Action Panel: ${target.label}`,
        cwd: resolveWorkingDirectory(workspaceFolder, target.workingDirectory)
      });

      terminal.show(true);
      terminal.sendText(buildCommandLine(target), true);
    }),
    vscode.commands.registerCommand("actionPanel.removeUserAction", async (action?: MergedActionDefinition) => {
      const target = getActionFromTreeSelection(treeView, action);
      const workspaceFolder = getWorkspaceFolder();
      if (!workspaceFolder || !target || target.source !== "user") {
        return;
      }

      const confirmed = await vscode.window.showWarningMessage(
        `Remove user action "${target.label}"?`,
        { modal: true },
        "Remove"
      );

      if (confirmed !== "Remove") {
        return;
      }

      const removed = await removeUserAction(workspaceFolder, target.id, target.categoryId);
      if (!removed) {
        void vscode.window.showWarningMessage(`User action "${target.label}" was not found.`);
        return;
      }

      await treeProvider.refresh();
    }),
    vscode.commands.registerCommand("actionPanel.removeGeneratedAction", async (action?: MergedActionDefinition) => {
      const target = getActionFromTreeSelection(treeView, action);
      const workspaceFolder = getWorkspaceFolder();
      if (!workspaceFolder || !target || target.source !== "generated") {
        return;
      }

      const confirmed = await vscode.window.showWarningMessage(
        `Remove generated action "${target.label}"?`,
        { modal: true },
        "Remove"
      );

      if (confirmed !== "Remove") {
        return;
      }

      const removed = await removeGeneratedAction(workspaceFolder, target.id, target.categoryId);
      if (!removed) {
        void vscode.window.showWarningMessage(`Generated action "${target.label}" was not found.`);
        return;
      }

      await treeProvider.refresh();
    })
  );

  const watcher = vscode.workspace.createFileSystemWatcher("**/.dibe/action-panel/*.json");
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(() => void treeProvider.refresh()),
    watcher.onDidCreate(() => void treeProvider.refresh()),
    watcher.onDidDelete(() => void treeProvider.refresh())
  );

  await treeProvider.refresh();
}

export function deactivate(): void {}

class ActionPanelTreeProvider implements vscode.TreeDataProvider<ActionPanelItem> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<ActionPanelItem | undefined>();
  private actionData: LoadedActionData = { categories: [] };

  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  constructor(private readonly installState: InstallState) {}

  async refresh(): Promise<void> {
    const workspaceFolder = getWorkspaceFolder(false);
    if (!workspaceFolder) {
      this.actionData = { categories: [] };
      this.onDidChangeTreeDataEmitter.fire(undefined);
      return;
    }

    try {
      await ensureActionPanelFiles(workspaceFolder);
      this.actionData = await loadActionData(workspaceFolder);
    } catch (error) {
      this.actionData = { categories: [] };
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`Action Panel could not load actions: ${message}`);
    }

    this.onDidChangeTreeDataEmitter.fire(undefined);
  }

  getTreeItem(element: ActionPanelItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: ActionPanelItem): Thenable<ActionPanelItem[]> {
    if (!element) {
      const topLevelCustomActions = this.actionData.categories
        .filter((category) => isLegacyCustomCategory(category))
        .flatMap((category) => category.actions.map((action) => new ActionTreeItem(action)));

      return Promise.resolve([
        new UpgradeStatusTreeItem(this.installState),
        ...this.actionData.categories
          .filter((category) => !isLegacyCustomCategory(category))
          .map((category) => new CategoryTreeItem(category)),
        ...topLevelCustomActions
      ]);
    }

    if (element instanceof CategoryTreeItem) {
      return Promise.resolve(element.category.actions.map((action) => new ActionTreeItem(action)));
    }

    return Promise.resolve([]);
  }
}

abstract class ActionPanelItem extends vscode.TreeItem {}

class UpgradeStatusTreeItem extends ActionPanelItem {
  constructor(installState: InstallState) {
    const label = installState.isUpgrade && installState.previousVersion
      ? `Updated from ${installState.previousVersion} to ${installState.currentVersion}`
      : `Installed version ${installState.currentVersion}`;

    super(label, vscode.TreeItemCollapsibleState.None);
    this.contextValue = "actionPanel.status";
    this.description = "Use the search icon in the title bar";
    this.tooltip = label;
    this.iconPath = new vscode.ThemeIcon("info");
  }
}

class CategoryTreeItem extends ActionPanelItem {
  constructor(readonly category: MergedActionCategory) {
    super(category.label, vscode.TreeItemCollapsibleState.Expanded);
    this.contextValue = category.source === "user" ? "actionPanel.category.user" : "actionPanel.category";
    this.description = category.description;
    this.tooltip = category.description ?? category.label;
    this.iconPath = category.source === "user"
      ? new vscode.ThemeIcon("folder", new vscode.ThemeColor("charts.green"))
      : new vscode.ThemeIcon("folder-library");
  }
}

class ActionTreeItem extends ActionPanelItem {
  constructor(readonly action: MergedActionDefinition) {
    super(action.label, vscode.TreeItemCollapsibleState.None);
    this.contextValue = action.source === "user"
      ? "actionPanel.action.user"
      : "actionPanel.action.generated";
    this.description = action.description;
    this.tooltip = new vscode.MarkdownString(
      [`**${action.command}**`, action.description].filter(Boolean).join("\n\n")
    );
    this.iconPath = action.source === "user"
      ? new vscode.ThemeIcon("play-circle", new vscode.ThemeColor("charts.green"))
      : new vscode.ThemeIcon("play-circle");
    this.command = {
      command: "actionPanel.runAction",
      title: "Run Action",
      arguments: [action]
    };
  }
}

interface ActionQuickPickItem extends vscode.QuickPickItem {
  action: MergedActionDefinition;
}

interface InstallState {
  currentVersion: string;
  previousVersion?: string;
  isUpgrade: boolean;
}

function getWorkspaceFolder(showWarning = true): vscode.WorkspaceFolder | undefined {
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];

  if (!workspaceFolder && showWarning) {
    void vscode.window.showWarningMessage("Action Panel requires an open workspace folder.");
  }

  return workspaceFolder;
}

function resolveWorkingDirectory(
  workspaceFolder: vscode.WorkspaceFolder,
  relativeWorkingDirectory?: string
): string {
  if (!relativeWorkingDirectory) {
    return workspaceFolder.uri.fsPath;
  }

  return vscode.Uri.joinPath(workspaceFolder.uri, relativeWorkingDirectory).fsPath;
}

function buildCommandLine(action: MergedActionDefinition): string {
  const extraArgs = action.args?.join(" ") ?? "";
  return [action.command, extraArgs].filter(Boolean).join(" ");
}

function getActionFromTreeSelection(
  treeView: vscode.TreeView<ActionPanelItem>,
  action?: MergedActionDefinition
): MergedActionDefinition | undefined {
  if (action) {
    return action;
  }

  const selected = treeView.selection[0];
  return selected instanceof ActionTreeItem ? selected.action : undefined;
}

function isLegacyCustomCategory(category: MergedActionCategory): boolean {
  return category.source === "user" && category.id === "custom";
}

async function showActionSearch(): Promise<void> {
  const workspaceFolder = getWorkspaceFolder();
  if (!workspaceFolder) {
    return;
  }

  try {
    await ensureActionPanelFiles(workspaceFolder);
    const actionData = await loadActionData(workspaceFolder);
    const items: ActionQuickPickItem[] = actionData.categories.flatMap((category) =>
      category.actions.map((action) => ({
        label: action.label,
        description: category.label,
        detail: action.command,
        action
      }))
    );

    const selection = await vscode.window.showQuickPick(items, {
      matchOnDescription: true,
      matchOnDetail: true,
      placeHolder: "Search actions"
    });

    if (selection) {
      await vscode.commands.executeCommand("actionPanel.runAction", selection.action);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    void vscode.window.showErrorMessage(`Action Panel search failed: ${message}`);
  }
}

function getExtensionVersion(context: vscode.ExtensionContext): string {
  const rawVersion = context.extension.packageJSON.version;
  return typeof rawVersion === "string" && rawVersion.trim() !== "" ? rawVersion : "0.0.0";
}

async function updateInstallState(
  context: vscode.ExtensionContext,
  currentVersion: string
): Promise<InstallState> {
  const previousVersion = context.globalState.get<string>("actionPanel.installedVersion");
  const isUpgrade = !!previousVersion && previousVersion !== currentVersion;

  if (previousVersion !== currentVersion) {
    await context.globalState.update("actionPanel.installedVersion", currentVersion);
  }

  return {
    currentVersion,
    previousVersion,
    isUpgrade
  };
}
