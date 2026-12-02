// Runs scripts/ship.mjs without a terminal (its flag mode) and follows its steps: it prints `› <title>` as each begins.
import { ChildProcess, spawn } from 'node:child_process';

export type StepState = 'running' | 'done' | 'failed';
export interface Step { title: string; state: StepState; began: number; ended: number }
export interface ShipOptions { platforms: string[]; downloads: boolean }
export interface Run {
  options: ShipOptions;
  branch: string;
  version: string;
  began: number;
  ended: number;
  steps: Step[];
  /** The last lines of output, for the step that runs now. */
  tail: string[];
  /** Lines printed before the first step and after the last: what ship says it skipped, or why it stopped. */
  notes: string[];
  state: 'running' | 'done' | 'failed' | 'cancelled';
  summary: string;
}

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

/**
 * A step ends when the next begins, but the mac lane runs beside Windows and Linux (ship.mjs, `lanes`): the mac build
 * ends only with its own next step (its itch.io download) or with the publish that waits for every lane.
 */
function endsWith(running: Step, next: string): boolean {
  if (/for mac$/.test(running.title)) return /mac download|^Publishing the app/.test(next);
  return true;
}

export class Shipper {
  run: Run | null = null;
  private child: ChildProcess | null = null;
  private partial = '';

  constructor(private readonly onChange: () => void, private readonly onLine: (line: string) => void) {}

  get active(): boolean {
    return this.run?.state === 'running';
  }

  start(root: string, branch: string, version: string, options: ShipOptions, env: Record<string, string>): void {
    if (this.active) throw new Error('A ship is running already.');
    const args = ['scripts/ship.mjs', `--platforms=${options.platforms.join(',')}`, ...(options.downloads ? ['--downloads'] : [])];
    this.run = { options, branch, version, began: Date.now(), ended: 0, steps: [], tail: [], notes: [], state: 'running', summary: '' };
    this.partial = '';
    this.onLine(`$ node ${args.join(' ')}   (${new Date().toLocaleString()})`);
    // Through a login shell, so pnpm, butler and node are found as in a terminal; every argument is our own.
    const shell = process.env.SHELL || '/bin/zsh';
    const command = `exec node ${args.map((a) => `'${a}'`).join(' ')}`;
    this.child = spawn(shell, ['-l', '-c', command], {
      cwd: root,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env, CI: '', FORCE_COLOR: '0' },
    });
    this.child.stdout?.on('data', (d: Buffer) => this.take(d.toString()));
    this.child.stderr?.on('data', (d: Buffer) => this.take(d.toString()));
    this.child.on('error', (e) => { this.take(`\n${e.message}\n`); this.finish(1); });
    this.child.on('close', (code, signal) => this.finish(signal ? null : code ?? 1));
    this.onChange();
  }

  cancel(): void {
    if (!this.child?.pid || !this.active) return;
    this.run!.state = 'cancelled';
    try { process.kill(-this.child.pid, 'SIGTERM'); } catch { this.child.kill('SIGTERM'); }
    this.onChange();
  }

  private take(chunk: string): void {
    const run = this.run;
    if (!run) return;
    const text = (this.partial + chunk).replace(ANSI, '');
    const lines = text.split('\n');
    this.partial = lines.pop() ?? '';
    for (const raw of lines) {
      const line = raw.split('\r').filter((x) => x.trim()).pop() ?? '';
      this.onLine(raw.replace(/\r/g, ''));
      if (!line.trim()) continue;
      const begins = /^› (.+)$/.exec(line);
      if (begins) {
        const now = Date.now();
        for (const s of run.steps) if (s.state === 'running' && endsWith(s, begins[1])) { s.state = 'done'; s.ended = now; }
        run.steps.push({ title: begins[1], state: 'running', began: now, ended: 0 });
        run.tail = [];
      } else if (run.steps.length) {
        run.tail.push(line);
        if (run.tail.length > 14) run.tail.shift();
        if (/^(Shipped |Content not |Failed: )/.test(line)) run.notes.push(line);
      } else {
        run.notes.push(line);
      }
    }
    this.onChange();
  }

  private finish(code: number | null): void {
    const run = this.run;
    if (!run || run.ended) return;
    if (this.partial) this.take('\n');
    run.ended = Date.now();
    if (run.state !== 'cancelled') run.state = code === 0 ? 'done' : 'failed';
    const failedTitle = /^Failed: (.+?) \(/.exec(run.notes.find((n) => n.startsWith('Failed: ')) ?? '')?.[1];
    for (const s of run.steps) {
      if (s.state !== 'running') continue;
      s.ended = run.ended;
      s.state = run.state === 'done' ? 'done' : (!failedTitle || s.title === failedTitle) ? 'failed' : 'done';
    }
    run.summary = run.state === 'done'
      ? run.notes.find((n) => n.startsWith('Shipped ')) ?? 'Shipped.'
      : run.state === 'cancelled' ? 'Cancelled.' : run.notes.filter((n) => !n.startsWith('Content not ')).pop() ?? `Stopped (exit ${code}).`;
    this.onLine(`— ${run.state} after ${Math.round((run.ended - run.began) / 1000)} s —`);
    this.child = null;
    this.onChange();
  }

  dispose(): void {
    this.cancel();
  }
}
