// Copies the codicon font and stylesheet into media/, where the webview may load them.
import { copyFileSync, mkdirSync } from 'node:fs';
const from = new URL('../node_modules/@vscode/codicons/dist/', import.meta.url);
const to = new URL('../media/codicons/', import.meta.url);
mkdirSync(to, { recursive: true });
for (const f of ['codicon.css', 'codicon.ttf']) copyFileSync(new URL(f, from), new URL(f, to));
